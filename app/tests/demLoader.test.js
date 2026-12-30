import { describe, it, expect, vi } from 'vitest';
import {
  parseUncompressedGeoTiff,
  buildWcsDemRequestUrl,
  detectNonDemWarning,
  fetchGeoServerDemGrid,
} from '../src/services/demLoader.js';
import { sampleElevation } from '../src/engine/dem.js';

/**
 * Helper to synthesize a minimal uncompressed classic GeoTIFF in memory for unit tests.
 */
function buildSyntheticGeoTiff({
  width,
  height,
  pixels,
  bitsPerSample = 32,
  sampleFormat = 3,
  littleEndian = true,
  tiepoint = null,
  pixelScale = null,
  noData = null,
  tiled = false,
  tileWidth = 2,
  tileHeight = 2,
}) {
  const bytesPerSample = bitsPerSample / 8;

  // Build pixel payload blocks (single strip or tiles)
  let pixelBlocks = [];
  let blockOffsetsTag = 273;
  let blockCountsTag = 279;

  if (!tiled) {
    const stripBuf = new ArrayBuffer(width * height * bytesPerSample);
    const sView = new DataView(stripBuf);
    for (let i = 0; i < pixels.length; i += 1) {
      const off = i * bytesPerSample;
      if (sampleFormat === 3 && bitsPerSample === 32) sView.setFloat32(off, pixels[i], littleEndian);
      else if (sampleFormat === 2 && bitsPerSample === 16) sView.setInt16(off, pixels[i], littleEndian);
      else sView.setUint8(off, pixels[i]);
    }
    pixelBlocks = [new Uint8Array(stripBuf)];
  } else {
    blockOffsetsTag = 324;
    blockCountsTag = 325;
    const tilesAcross = Math.ceil(width / tileWidth);
    const tilesDown = Math.ceil(height / tileHeight);
    for (let ty = 0; ty < tilesDown; ty += 1) {
      for (let tx = 0; tx < tilesAcross; tx += 1) {
        const tileBuf = new ArrayBuffer(tileWidth * tileHeight * bytesPerSample);
        const tView = new DataView(tileBuf);
        for (let r = 0; r < tileHeight; r += 1) {
          for (let c = 0; c < tileWidth; c += 1) {
            const imgR = ty * tileHeight + r;
            const imgC = tx * tileWidth + c;
            const val = imgR < height && imgC < width ? pixels[imgR * width + imgC] : 0;
            const off = (r * tileWidth + c) * bytesPerSample;
            if (sampleFormat === 3 && bitsPerSample === 32) tView.setFloat32(off, val, littleEndian);
            else if (sampleFormat === 2 && bitsPerSample === 16) tView.setInt16(off, val, littleEndian);
            else tView.setUint8(off, val);
          }
        }
        pixelBlocks.push(new Uint8Array(tileBuf));
      }
    }
  }

  // Prepare tag entries (type: 2=ASCII, 3=SHORT, 4=LONG, 12=DOUBLE)
  const entries = [
    { tag: 256, type: 4, values: [width] },
    { tag: 257, type: 4, values: [height] },
    { tag: 258, type: 3, values: [bitsPerSample] },
    { tag: 259, type: 3, values: [1] }, // Uncompressed
    { tag: 277, type: 3, values: [1] }, // SamplesPerPixel
    { tag: 339, type: 3, values: [sampleFormat] },
  ];

  if (!tiled) {
    entries.push({ tag: 278, type: 4, values: [height] }); // RowsPerStrip
  } else {
    entries.push({ tag: 322, type: 4, values: [tileWidth] });
    entries.push({ tag: 323, type: 4, values: [tileHeight] });
  }

  if (pixelScale) entries.push({ tag: 33550, type: 12, values: pixelScale });
  if (tiepoint) entries.push({ tag: 33922, type: 12, values: tiepoint });
  if (noData !== null) entries.push({ tag: 42113, type: 2, text: `${noData}\0` });

  // Placeholders for block offsets & byte counts (updated after layout)
  const offsetsEntry = { tag: blockOffsetsTag, type: 4, values: new Array(pixelBlocks.length).fill(0) };
  const countsEntry = {
    tag: blockCountsTag,
    type: 4,
    values: pixelBlocks.map((b) => b.byteLength),
  };
  entries.push(offsetsEntry, countsEntry);
  entries.sort((a, b) => a.tag - b.tag);

  const typeSize = (type) => ({ 2: 1, 3: 2, 4: 4, 12: 8 })[type];
  const ifdOffset = 8;
  const ifdSize = 2 + entries.length * 12 + 4;
  let extraOffset = ifdOffset + ifdSize;

  const extraOffsets = new Map();
  for (const e of entries) {
    const byteLen = e.type === 2 ? e.text.length : e.values.length * typeSize(e.type);
    if (byteLen > 4) {
      extraOffsets.set(e.tag, extraOffset);
      extraOffset += byteLen + (byteLen % 2); // keep 2-byte aligned
    }
  }

  const blockStart = extraOffset;
  let cursor = blockStart;
  for (let i = 0; i < pixelBlocks.length; i += 1) {
    offsetsEntry.values[i] = cursor;
    cursor += pixelBlocks[i].byteLength;
  }

  const totalSize = cursor;
  const out = new ArrayBuffer(totalSize);
  const view = new DataView(out);
  const bytes = new Uint8Array(out);

  // Header
  view.setUint16(0, littleEndian ? 0x4949 : 0x4d4d, false);
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, ifdOffset, littleEndian);

  // IFD
  view.setUint16(ifdOffset, entries.length, littleEndian);
  entries.forEach((e, idx) => {
    const off = ifdOffset + 2 + idx * 12;
    const count = e.type === 2 ? e.text.length : e.values.length;
    const byteLen = count * typeSize(e.type);
    view.setUint16(off, e.tag, littleEndian);
    view.setUint16(off + 2, e.type, littleEndian);
    view.setUint32(off + 4, count, littleEndian);

    const writePos = byteLen <= 4 ? off + 8 : extraOffsets.get(e.tag);
    if (byteLen > 4) {
      view.setUint32(off + 8, writePos, littleEndian);
    }

    if (e.type === 2) {
      for (let i = 0; i < e.text.length; i += 1) {
        view.setUint8(writePos + i, e.text.charCodeAt(i));
      }
    } else if (e.type === 3) {
      e.values.forEach((v, i) => view.setUint16(writePos + i * 2, v, littleEndian));
    } else if (e.type === 4) {
      e.values.forEach((v, i) => view.setUint32(writePos + i * 4, v, littleEndian));
    } else if (e.type === 12) {
      e.values.forEach((v, i) => view.setFloat64(writePos + i * 8, v, littleEndian));
    }
  });

  // Next IFD = 0
  view.setUint32(ifdOffset + 2 + entries.length * 12, 0, littleEndian);

  // Write pixel blocks
  pixelBlocks.forEach((blk, i) => {
    bytes.set(blk, offsetsEntry.values[i]);
  });

  return out;
}

describe('demLoader', () => {
  it('decodes stripped Float32 GeoTIFF with tiepoint, pixelScale, and GDAL_NODATA', () => {
    // 2x2 grid covering lon [10, 12], lat [20, 22]
    const buf = buildSyntheticGeoTiff({
      width: 2,
      height: 2,
      pixels: [1200, 1400, 1000, -9999],
      bitsPerSample: 32,
      sampleFormat: 3,
      pixelScale: [1, 1, 0],
      tiepoint: [0, 0, 0, 10, 22, 0],
      noData: -9999,
    });

    const grid = parseUncompressedGeoTiff(buf, { layerName: 'test:dem' });
    expect(grid.layerName).toBe('test:dem');
    expect(grid.width).toBe(2);
    expect(grid.height).toBe(2);
    expect(grid.bboxLonLat).toEqual([10, 20, 12, 22]);
    expect(grid.noData).toBe(-9999);
    expect(grid.minElev).toBe(1000);
    expect(grid.maxElev).toBe(1400);

    // Interop with engine/dem.js sampleElevation()
    expect(sampleElevation(grid, [10, 22])).toBe(1200);
    expect(sampleElevation(grid, [12, 22])).toBe(1400);
    expect(sampleElevation(grid, [10, 20])).toBe(1000);
    expect(sampleElevation(grid, [12, 20])).toBe(null); // noData
  });

  it('decodes stripped Int16 big-endian GeoTIFF using fallback bbox', () => {
    const buf = buildSyntheticGeoTiff({
      width: 2,
      height: 2,
      pixels: [500, 600, 450, 550],
      bitsPerSample: 16,
      sampleFormat: 2,
      littleEndian: false,
    });

    const grid = parseUncompressedGeoTiff(buf, {
      fallbackBboxLonLat: [-119.6, 37.7, -119.5, 37.8],
      layerName: 'ranger:int16',
    });
    expect(grid.bboxLonLat).toEqual([-119.6, 37.7, -119.5, 37.8]);
    expect(grid.minElev).toBe(450);
    expect(grid.maxElev).toBe(600);
    expect(sampleElevation(grid, [-119.55, 37.75])).toBe(525);
  });

  it('decodes tiled Float32 GeoTIFF with partial edge tiles', () => {
    // 3x3 image stored in 2x2 tiles (edge tiles padded)
    const pixels = [100, 200, 300, 400, 500, 600, 700, 800, 900];
    const buf = buildSyntheticGeoTiff({
      width: 3,
      height: 3,
      pixels,
      bitsPerSample: 32,
      sampleFormat: 3,
      tiled: true,
      tileWidth: 2,
      tileHeight: 2,
      pixelScale: [0.5, 0.5, 0],
      tiepoint: [0, 0, 0, 0, 1.5, 0],
    });

    const grid = parseUncompressedGeoTiff(buf, { layerName: 'test:tiled' });
    expect(Array.from(grid.values)).toEqual(pixels);
    expect(grid.minElev).toBe(100);
    expect(grid.maxElev).toBe(900);
  });

  it('builds WCS 1.0.0 URL when extent exists and WCS 2.0.1 fallback otherwise', () => {
    const conn = { baseUrl: 'http://localhost:8080/geoserver', useProxy: true };
    const url100 = buildWcsDemRequestUrl(
      conn,
      { name: 'ranger:yosemite_dem', extentLonLat: [-119.62, 37.715, -119.535, 37.765] },
      { maxSize: 256 }
    );
    expect(url100).toContain('service=WCS');
    expect(url100).toContain('version=1.0.0');
    expect(url100).toContain('coverage=ranger%3Ayosemite_dem');
    expect(url100).toContain('RESPONSE_CRS=EPSG%3A4326');
    expect(url100).toContain('FORMAT=GeoTIFF');

    const url201 = buildWcsDemRequestUrl(conn, { name: 'ops:sector_dem', wcsId: 'ops__sector_dem' });
    expect(url201).toContain('version=2.0.1');
    expect(url201).toContain('coverageId=ops__sector_dem');

    // Cropping a global DEM to a local region sends only the intersected BBOX
    const croppedUrl = buildWcsDemRequestUrl(
      conn,
      { name: 'world:global_dem', extentLonLat: [-180, -90, 180, 90] },
      { maxSize: 512, cropBboxLonLat: [10.5, 20.8, 11.2, 21.4] }
    );
    expect(croppedUrl).toContain('BBOX=10.5%2C20.8%2C11.2%2C21.4');

    expect(() =>
      buildWcsDemRequestUrl(
        conn,
        { name: 'ranger:yosemite_dem', extentLonLat: [-119.62, 37.715, -119.535, 37.765] },
        { cropBboxLonLat: [10.5, 20.8, 11.2, 21.4] }
      )
    ).toThrow(/overlap/i);
  });

  it('fetchGeoServerDemGrid handles valid GeoTIFF, XML exception, and HTTP 500', async () => {
    const tifBuf = buildSyntheticGeoTiff({
      width: 2,
      height: 2,
      pixels: [1100, 1200, 1300, 1400],
      bitsPerSample: 32,
      sampleFormat: 3,
      pixelScale: [0.01, 0.01, 0],
      tiepoint: [0, 0, 0, -119.6, 37.8, 0],
    });

    const conn = { baseUrl: 'http://localhost:8080/geoserver', useProxy: true };
    const desc = { name: 'ranger:dem', extentLonLat: [-119.6, 37.78, -119.58, 37.8] };

    const okRes = await fetchGeoServerDemGrid(conn, desc, {
      fetchFn: vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => tifBuf })),
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.grid.minElev).toBe(1100);
    expect(okRes.grid.maxElev).toBe(1400);

    const xmlBytes = new TextEncoder().encode(
      '<ServiceExceptionReport><ServiceException>Coverage not found</ServiceException></ServiceExceptionReport>'
    ).buffer;
    const xmlRes = await fetchGeoServerDemGrid(conn, desc, {
      fetchFn: vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => xmlBytes })),
    });
    expect(xmlRes.ok).toBe(false);
    expect(xmlRes.error).toContain('Coverage not found');

    const httpRes = await fetchGeoServerDemGrid(conn, desc, {
      fetchFn: vi.fn(async () => ({
        ok: false,
        status: 500,
        arrayBuffer: async () => new ArrayBuffer(0),
      })),
    });
    expect(httpRes.ok).toBe(false);
    expect(httpRes.error).toContain('500');
  });

  it('detectNonDemWarning flags hillshade names and 8-bit unsigned rasters without blocking Float32 DEMs', async () => {
    expect(
      detectNonDemWarning({
        layerName: 'ranger:yosemite_dem',
        bitsPerSample: 32,
        sampleFormat: 3,
      })
    ).toBeNull();

    expect(
      detectNonDemWarning({
        layerName: 'ranger:yosemite_hillshade',
        bitsPerSample: 8,
        sampleFormat: 1,
      })
    ).toMatch(/hillshade/i);

    expect(
      detectNonDemWarning({
        layerName: 'ops:layer_a',
        bitsPerSample: 8,
        sampleFormat: 1,
      })
    ).toMatch(/8-bit unsigned/i);

    const grayBuf = buildSyntheticGeoTiff({
      width: 2,
      height: 2,
      pixels: [40, 120, 200, 250],
      bitsPerSample: 8,
      sampleFormat: 1,
      pixelScale: [0.01, 0.01, 0],
      tiepoint: [0, 0, 0, -119.6, 37.8, 0],
    });
    const res = await fetchGeoServerDemGrid(
      { baseUrl: 'http://localhost:8080/geoserver', useProxy: true },
      { name: 'ops:layer_a', extentLonLat: [-119.6, 37.78, -119.58, 37.8] },
      { fetchFn: vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => grayBuf })) }
    );
    expect(res.ok).toBe(true);
    expect(res.warning).toMatch(/8-bit unsigned/i);
  });
});
