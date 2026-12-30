// Zero-dependency pure JavaScript GeoTIFF WCS DEM loader & decoder.
// Uses DataView directly (no geotiff/proj4 packages) so node_modules stays minimal & portable.

import {
  buildAuthHeaders,
  buildGeoServerEndpointUrl,
  extractServiceExceptionMessage,
} from './geoserverCapabilities.js';

const TIFF_TYPE_SIZES = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

function readTagValues(view, entryOffset, type, count, littleEndian) {
  const unitSize = TIFF_TYPE_SIZES[type];
  if (!unitSize || count <= 0) return [];

  const totalBytes = unitSize * count;
  const dataOffset = totalBytes <= 4 ? entryOffset + 8 : view.getUint32(entryOffset + 8, littleEndian);

  if (dataOffset + totalBytes > view.byteLength) {
    throw new Error('GeoTIFF IFD tag value extends past end of file.');
  }

  if (type === 2) {
    const bytes = new Uint8Array(view.buffer, view.byteOffset + dataOffset, count);
    let str = '';
    for (let i = 0; i < bytes.length; i += 1) {
      if (bytes[i] === 0) break;
      str += String.fromCharCode(bytes[i]);
    }
    return str.trim();
  }

  const values = [];
  for (let i = 0; i < count; i += 1) {
    const off = dataOffset + i * unitSize;
    switch (type) {
      case 1:
      case 7:
        values.push(view.getUint8(off));
        break;
      case 3:
        values.push(view.getUint16(off, littleEndian));
        break;
      case 4:
        values.push(view.getUint32(off, littleEndian));
        break;
      case 5: {
        const num = view.getUint32(off, littleEndian);
        const den = view.getUint32(off + 4, littleEndian);
        values.push(den === 0 ? 0 : num / den);
        break;
      }
      case 6:
        values.push(view.getInt8(off));
        break;
      case 8:
        values.push(view.getInt16(off, littleEndian));
        break;
      case 9:
        values.push(view.getInt32(off, littleEndian));
        break;
      case 10: {
        const num = view.getInt32(off, littleEndian);
        const den = view.getInt32(off + 4, littleEndian);
        values.push(den === 0 ? 0 : num / den);
        break;
      }
      case 11:
        values.push(view.getFloat32(off, littleEndian));
        break;
      case 12:
        values.push(view.getFloat64(off, littleEndian));
        break;
      default:
        break;
    }
  }
  return values;
}

function readSampleValue(view, offset, bitsPerSample, sampleFormat, littleEndian) {
  if (sampleFormat === 3) {
    if (bitsPerSample === 32) return view.getFloat32(offset, littleEndian);
    if (bitsPerSample === 64) return view.getFloat64(offset, littleEndian);
  } else if (sampleFormat === 2) {
    if (bitsPerSample === 8) return view.getInt8(offset);
    if (bitsPerSample === 16) return view.getInt16(offset, littleEndian);
    if (bitsPerSample === 32) return view.getInt32(offset, littleEndian);
  } else {
    if (bitsPerSample === 8) return view.getUint8(offset);
    if (bitsPerSample === 16) return view.getUint16(offset, littleEndian);
    if (bitsPerSample === 32) return view.getUint32(offset, littleEndian);
  }
  throw new Error(
    `Unsupported GeoTIFF sample encoding (sampleFormat=${sampleFormat}, bitsPerSample=${bitsPerSample}).`
  );
}

function isValidElevation(val, noData) {
  if (!Number.isFinite(val)) return false;
  if (noData !== null && Number.isFinite(noData) && Math.abs(val - noData) <= 1e-4) {
    return false;
  }
  return true;
}

function validateBbox(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4) return null;
  const [west, south, east, north] = bbox;
  if (
    !Number.isFinite(west) ||
    !Number.isFinite(south) ||
    !Number.isFinite(east) ||
    !Number.isFinite(north) ||
    east <= west ||
    north <= south
  ) {
    return null;
  }
  return [west, south, east, north];
}

/**
 * Decodes an uncompressed classic GeoTIFF (stripped or tiled) into a row-major Float32 ElevationGrid.
 * Reads band 0 and matches the ElevationGrid contract used by engine/dem.js `sampleElevation()`.
 */
export function parseUncompressedGeoTiff(
  input,
  { fallbackBboxLonLat = null, layerName = '' } = {}
) {
  let buffer;
  let byteOffset = 0;
  let byteLength = 0;

  if (input instanceof ArrayBuffer) {
    buffer = input;
    byteLength = input.byteLength;
  } else if (ArrayBuffer.isView(input)) {
    buffer = input.buffer;
    byteOffset = input.byteOffset;
    byteLength = input.byteLength;
  } else {
    throw new Error('GeoTIFF input must be an ArrayBuffer or TypedArray.');
  }

  if (byteLength < 8) {
    throw new Error('GeoTIFF buffer is too small.');
  }

  const view = new DataView(buffer, byteOffset, byteLength);
  const byteOrder = view.getUint16(0, false);
  let littleEndian;
  if (byteOrder === 0x4949) {
    littleEndian = true;
  } else if (byteOrder === 0x4d4d) {
    littleEndian = false;
  } else {
    throw new Error('Invalid TIFF header byte order (expected II or MM).');
  }

  const magic = view.getUint16(2, littleEndian);
  if (magic === 43) {
    throw new Error('BigTIFF (magic 43) is not supported; request a classic uncompressed GeoTIFF.');
  }
  if (magic !== 42) {
    throw new Error(`Invalid TIFF magic number: ${magic} (expected 42).`);
  }

  const ifdOffset = view.getUint32(4, littleEndian);
  if (ifdOffset + 2 > view.byteLength) {
    throw new Error('Invalid GeoTIFF IFD offset.');
  }

  const entryCount = view.getUint16(ifdOffset, littleEndian);
  const tags = {};

  for (let i = 0; i < entryCount; i += 1) {
    const entryOffset = ifdOffset + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) {
      throw new Error('Truncated GeoTIFF IFD entry.');
    }
    const tag = view.getUint16(entryOffset, littleEndian);
    const type = view.getUint16(entryOffset + 2, littleEndian);
    const count = view.getUint32(entryOffset + 4, littleEndian);

    if (
      tag === 256 || // ImageWidth
      tag === 257 || // ImageLength
      tag === 258 || // BitsPerSample
      tag === 259 || // Compression
      tag === 273 || // StripOffsets
      tag === 277 || // SamplesPerPixel
      tag === 278 || // RowsPerStrip
      tag === 279 || // StripByteCounts
      tag === 322 || // TileWidth
      tag === 323 || // TileLength
      tag === 324 || // TileOffsets
      tag === 325 || // TileByteCounts
      tag === 339 || // SampleFormat
      tag === 33550 || // ModelPixelScaleTag
      tag === 33922 || // ModelTiepointTag
      tag === 42113 // GDAL_NODATA
    ) {
      tags[tag] = readTagValues(view, entryOffset, type, count, littleEndian);
    }
  }

  const width = tags[256]?.[0];
  const height = tags[257]?.[0];
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('GeoTIFF is missing valid ImageWidth/ImageLength tags.');
  }

  const compression = tags[259]?.[0] ?? 1;
  if (compression !== 1) {
    throw new Error(
      `Unsupported GeoTIFF compression (${compression}). Configure WCS to serve uncompressed GeoTIFF.`
    );
  }

  const bitsArray = tags[258] || [8];
  const bitsPerSample = bitsArray[0];
  if (![8, 16, 32, 64].includes(bitsPerSample)) {
    throw new Error(`Unsupported BitsPerSample value: ${bitsPerSample}.`);
  }

  const samplesPerPixel = tags[277]?.[0] ?? 1;
  const sampleFormat = tags[339]?.[0] ?? 1;
  const pixelByteStride =
    bitsArray.length >= samplesPerPixel
      ? bitsArray.slice(0, samplesPerPixel).reduce((sum, b) => sum + b / 8, 0)
      : (bitsPerSample / 8) * samplesPerPixel;

  // Validate encoding upfront before iterating pixels
  readSampleValue(new DataView(new ArrayBuffer(8)), 0, bitsPerSample, sampleFormat, littleEndian);

  let noData = null;
  if (typeof tags[42113] === 'string' && tags[42113].length > 0) {
    const parsedNoData = Number(tags[42113]);
    if (Number.isFinite(parsedNoData)) {
      noData = parsedNoData;
    }
  }

  // Derive bboxLonLat from GeoTIFF ModelTiepoint + ModelPixelScale tags when present
  let bboxLonLat = null;
  const pixelScale = tags[33550];
  const tiepoint = tags[33922];
  if (pixelScale?.length >= 2 && tiepoint?.length >= 6 && pixelScale[0] > 0 && pixelScale[1] > 0) {
    const west = tiepoint[3] - tiepoint[0] * pixelScale[0];
    const north = tiepoint[4] + tiepoint[1] * pixelScale[1];
    const east = west + width * pixelScale[0];
    const south = north - height * pixelScale[1];
    bboxLonLat = validateBbox([west, south, east, north]);
  }
  if (!bboxLonLat) {
    bboxLonLat = validateBbox(fallbackBboxLonLat);
  }
  if (!bboxLonLat) {
    throw new Error('GeoTIFF is missing georeferencing bounds and no fallback bbox was provided.');
  }

  const values = new Float32Array(width * height);
  const stripOffsets = tags[273];
  const tileOffsets = tags[324];

  if (Array.isArray(stripOffsets) && stripOffsets.length > 0) {
    const rowsPerStrip = tags[278]?.[0] ?? height;
    for (let s = 0; s < stripOffsets.length; s += 1) {
      const stripStartRow = s * rowsPerStrip;
      const stripEndRow = Math.min(height, stripStartRow + rowsPerStrip);
      let cursor = stripOffsets[s];

      for (let row = stripStartRow; row < stripEndRow; row += 1) {
        const rowBase = row * width;
        for (let col = 0; col < width; col += 1) {
          if (cursor + bitsPerSample / 8 > view.byteLength) {
            throw new Error('Truncated GeoTIFF strip pixel data.');
          }
          values[rowBase + col] = readSampleValue(
            view,
            cursor,
            bitsPerSample,
            sampleFormat,
            littleEndian
          );
          cursor += pixelByteStride;
        }
      }
    }
  } else if (Array.isArray(tileOffsets) && tileOffsets.length > 0) {
    const tileWidth = tags[322]?.[0];
    const tileHeight = tags[323]?.[0];
    if (!tileWidth || !tileHeight) {
      throw new Error('Tiled GeoTIFF is missing TileWidth or TileLength.');
    }

    const tilesAcross = Math.ceil(width / tileWidth);
    const tilesDown = Math.ceil(height / tileHeight);

    for (let ty = 0; ty < tilesDown; ty += 1) {
      for (let tx = 0; tx < tilesAcross; tx += 1) {
        const tileIndex = ty * tilesAcross + tx;
        const tileBaseOffset = tileOffsets[tileIndex];
        if (!Number.isInteger(tileBaseOffset)) {
          throw new Error(`Missing offset for GeoTIFF tile ${tileIndex}.`);
        }

        const startRow = ty * tileHeight;
        const startCol = tx * tileWidth;
        const copyRows = Math.min(tileHeight, height - startRow);
        const copyCols = Math.min(tileWidth, width - startCol);

        for (let r = 0; r < copyRows; r += 1) {
          const dstRowBase = (startRow + r) * width + startCol;
          const srcRowBase = tileBaseOffset + r * tileWidth * pixelByteStride;
          for (let c = 0; c < copyCols; c += 1) {
            const offset = srcRowBase + c * pixelByteStride;
            if (offset + bitsPerSample / 8 > view.byteLength) {
              throw new Error('Truncated GeoTIFF tile pixel data.');
            }
            values[dstRowBase + c] = readSampleValue(
              view,
              offset,
              bitsPerSample,
              sampleFormat,
              littleEndian
            );
          }
        }
      }
    }
  } else {
    throw new Error('GeoTIFF has neither StripOffsets nor TileOffsets.');
  }

  let minElev = Infinity;
  let maxElev = -Infinity;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (isValidElevation(v, noData)) {
      if (v < minElev) minElev = v;
      if (v > maxElev) maxElev = v;
    }
  }

  return {
    layerName: layerName || '',
    width,
    height,
    bboxLonLat,
    values,
    noData,
    minElev: minElev === Infinity ? null : Math.round(minElev * 10) / 10,
    maxElev: maxElev === -Infinity ? null : Math.round(maxElev * 10) / 10,
    bitsPerSample,
    sampleFormat,
  };
}

function computeAspectDimensions(extentLonLat, maxSize) {
  const [west, south, east, north] = extentLonLat;
  const midLatRad = (((south + north) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.1, Math.cos(midLatRad));
  const geoW = (east - west) * cosLat;
  const geoH = north - south;

  if (geoW >= geoH) {
    return {
      width: maxSize,
      height: Math.max(2, Math.round((geoH / geoW) * maxSize)),
    };
  }
  return {
    width: Math.max(2, Math.round((geoW / geoH) * maxSize)),
    height: maxSize,
  };
}

function intersectBboxes(boxA, boxB) {
  const west = Math.max(boxA[0], boxB[0]);
  const south = Math.max(boxA[1], boxB[1]);
  const east = Math.min(boxA[2], boxB[2]);
  const north = Math.min(boxA[3], boxB[3]);
  return east > west && north > south ? [west, south, east, north] : null;
}

/**
 * Builds a WCS GetCoverage request URL requesting an EPSG:4326 GeoTIFF DEM.
 * Optionally pass `cropBboxLonLat` ([west, south, east, north]) to crop a region
 * (e.g. from computeScenarioBbox) server-side instead of fetching the whole layer.
 * Prefers WCS 1.0.0 when an extent is known (best compatibility with GeoServer),
 * with a WCS 2.0.1 fallback otherwise.
 */
export function buildWcsDemRequestUrl(
  connection,
  layerDescriptor,
  { maxSize = 512, includeAuthQuery = false, cropBboxLonLat = null } = {}
) {
  const name = layerDescriptor?.name || '';
  const layerExtent = validateBbox(layerDescriptor?.extentLonLat);
  const cropExtent = validateBbox(cropBboxLonLat);

  let extent = layerExtent;
  if (cropExtent && layerExtent) {
    extent = intersectBboxes(layerExtent, cropExtent);
    if (!extent) {
      throw new Error('Requested DEM crop box does not overlap the selected layer extent.');
    }
  } else if (cropExtent) {
    extent = cropExtent;
  }

  if (extent) {
    const { width, height } = computeAspectDimensions(extent, Math.max(2, Math.round(maxSize)));
    return buildGeoServerEndpointUrl(
      connection,
      'wcs',
      {
        service: 'WCS',
        version: '1.0.0',
        request: 'GetCoverage',
        coverage: name,
        CRS: 'EPSG:4326',
        RESPONSE_CRS: 'EPSG:4326',
        BBOX: extent.join(','),
        WIDTH: width,
        HEIGHT: height,
        FORMAT: 'GeoTIFF',
      },
      { includeAuthQuery }
    );
  }

  return buildGeoServerEndpointUrl(
    connection,
    'wcs',
    {
      service: 'WCS',
      version: '2.0.1',
      request: 'GetCoverage',
      coverageId: layerDescriptor?.wcsId || name.replace(/:/g, '__'),
      format: 'image/tiff',
      outputCrs: 'http://www.opengis.net/def/crs/EPSG/0/4326',
    },
    { includeAuthQuery }
  );
}

function hasTiffMagicBytes(buffer) {
  if (!buffer || buffer.byteLength < 4) return false;
  const view = new DataView(buffer);
  const byteOrder = view.getUint16(0, false);
  if (byteOrder === 0x4949) return view.getUint16(2, true) === 42 || view.getUint16(2, true) === 43;
  if (byteOrder === 0x4d4d) return view.getUint16(2, false) === 42 || view.getUint16(2, false) === 43;
  return false;
}

function decodeTextSnippet(buffer) {
  try {
    return new TextDecoder('utf-8').decode(buffer.slice(0, 4096));
  } catch {
    return '';
  }
}

const NON_DEM_NAME_RE = /hillshade|shaded|relief|ortho|satellite|imagery|topo|rgb/i;

/**
 * Returns a non-blocking warning string if a decoded GeoTIFF looks like a visual
 * map/hillshade raster rather than a real elevation DEM (or null if it looks valid).
 */
export function detectNonDemWarning(grid) {
  if (!grid) return null;

  if (grid.layerName && NON_DEM_NAME_RE.test(grid.layerName)) {
    return `Layer "${grid.layerName}" looks like a visual map/hillshade rather than an elevation DEM — values may be brightness instead of meters.`;
  }

  if (grid.bitsPerSample === 8 && grid.sampleFormat === 1) {
    return '8-bit unsigned raster (0–255) detected — verify this is real elevation in meters and not a hillshade or visual image.';
  }

  return null;
}

/**
 * Fetches and decodes a DEM elevation grid from GeoServer WCS.
 * Pass `cropBboxLonLat` to request only a specific [west, south, east, north] region server-side.
 * Returns { ok: true, grid, error: null, warning } or { ok: false, grid: null, error, warning: null }.
 */
export async function fetchGeoServerDemGrid(
  connection,
  layerDescriptor,
  { maxSize = 512, signal, fetchFn = fetch, cropBboxLonLat = null } = {}
) {
  let url;
  try {
    url = buildWcsDemRequestUrl(connection, layerDescriptor, { maxSize, cropBboxLonLat });
  } catch (err) {
    return { ok: false, grid: null, error: err.message, warning: null };
  }

  const headers = buildAuthHeaders(connection);

  try {
    const res = await fetchFn(url, { headers, signal });
    const buffer = await res.arrayBuffer();

    if (!res.ok) {
      const text = decodeTextSnippet(buffer);
      const exc = extractServiceExceptionMessage(text);
      return {
        ok: false,
        grid: null,
        error: exc || `WCS GetCoverage returned HTTP ${res.status}.`,
        warning: null,
      };
    }

    if (!hasTiffMagicBytes(buffer)) {
      const text = decodeTextSnippet(buffer);
      const exc = extractServiceExceptionMessage(text);
      return {
        ok: false,
        grid: null,
        error: exc || 'GeoServer WCS did not return a valid GeoTIFF response.',
        warning: null,
      };
    }

    const fallbackBboxLonLat =
      validateBbox(cropBboxLonLat) || layerDescriptor?.extentLonLat || null;
    const grid = parseUncompressedGeoTiff(buffer, {
      fallbackBboxLonLat,
      layerName: layerDescriptor?.name || '',
    });

    return { ok: true, grid, error: null, warning: detectNonDemWarning(grid) };
  } catch (err) {
    return {
      ok: false,
      grid: null,
      error: err?.message || 'Failed to load DEM from GeoServer WCS.',
      warning: null,
    };
  }
}
