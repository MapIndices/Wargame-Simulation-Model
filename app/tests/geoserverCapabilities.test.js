import { describe, it, expect, vi } from 'vitest';
import {
  normalizeGeoServerUrl,
  buildAuthToken,
  buildAuthHeaders,
  buildGeoServerEndpointUrl,
  parseWmsCapabilitiesXml,
  parseWcsCapabilitiesXml,
  mergeCapabilities,
  discoverGeoServerLayers,
} from '../src/services/geoserverCapabilities.js';

const SAMPLE_WMS_130 = `<?xml version="1.0" encoding="UTF-8"?>
<WMS_Capabilities version="1.3.0" xmlns="http://www.opengis.net/wms">
  <Capability>
    <Layer>
      <Title>GeoServer Web Map Service</Title>
      <CRS>EPSG:4326</CRS>
      <CRS>EPSG:3857</CRS>
      <Layer queryable="1">
        <Name>ranger:yosemite_hillshade</Name>
        <Title>Yosemite Hillshade</Title>
        <Abstract>8-bit shaded relief</Abstract>
        <EX_GeographicBoundingBox>
          <westBoundLongitude>-119.62</westBoundLongitude>
          <eastBoundLongitude>-119.535</eastBoundLongitude>
          <southBoundLatitude>37.715</southBoundLatitude>
          <northBoundLatitude>37.765</northBoundLatitude>
        </EX_GeographicBoundingBox>
      </Layer>
      <Layer>
        <Title>Workspace Wrapper Without Name</Title>
        <Layer queryable="1">
          <Name>ops:sector_dem</Name>
          <Title>Sector DEM</Title>
          <EX_GeographicBoundingBox>
            <westBoundLongitude>10.1</westBoundLongitude>
            <eastBoundLongitude>10.4</eastBoundLongitude>
            <southBoundLatitude>20.5</southBoundLatitude>
            <northBoundLatitude>20.8</northBoundLatitude>
          </EX_GeographicBoundingBox>
        </Layer>
      </Layer>
    </Layer>
  </Capability>
</WMS_Capabilities>`;

const SAMPLE_WMS_111 = `<?xml version="1.0" encoding="UTF-8"?>
<WMT_MS_Capabilities version="1.1.1">
  <Capability>
    <Layer>
      <Title>Legacy WMS</Title>
      <SRS>EPSG:4326</SRS>
      <Layer>
        <Name>custom:base_map</Name>
        <Title>Base Map</Title>
        <LatLonBoundingBox minx="10.0" miny="20.0" maxx="11.5" maxy="21.0" />
      </Layer>
    </Layer>
  </Capability>
</WMT_MS_Capabilities>`;

const SAMPLE_WCS_201 = `<?xml version="1.0" encoding="UTF-8"?>
<wcs:Capabilities version="2.0.1" xmlns:wcs="http://www.opengis.net/wcs/2.0" xmlns:ows="http://www.opengis.net/ows/2.0">
  <wcs:Contents>
    <wcs:CoverageSummary>
      <ows:Title>Sector DEM Coverage</ows:Title>
      <ows:WGS84BoundingBox>
        <ows:LowerCorner>10.1 20.5</ows:LowerCorner>
        <ows:UpperCorner>10.4 20.8</ows:UpperCorner>
      </ows:WGS84BoundingBox>
      <wcs:CoverageId>ops__sector_dem</wcs:CoverageId>
    </wcs:CoverageSummary>
    <wcs:CoverageSummary>
      <ows:Title>Only WCS Layer</ows:Title>
      <ows:WGS84BoundingBox>
        <ows:LowerCorner>-120.0 37.0</ows:LowerCorner>
        <ows:UpperCorner>-119.0 38.0</ows:UpperCorner>
      </ows:WGS84BoundingBox>
      <wcs:CoverageId>dem__standalone</wcs:CoverageId>
    </wcs:CoverageSummary>
  </wcs:Contents>
</wcs:Capabilities>`;

describe('geoserverCapabilities', () => {
  it('normalizes URLs and rejects invalid protocols', () => {
    expect(normalizeGeoServerUrl('http://localhost:8080/geoserver/')).toBe(
      'http://localhost:8080/geoserver'
    );
    expect(normalizeGeoServerUrl('https://gis.example.com/geoserver/wms?service=WMS')).toBe(
      'https://gis.example.com/geoserver'
    );
    expect(normalizeGeoServerUrl('http://192.0.2.5:8080/geoserver/ows/')).toBe(
      'http://192.0.2.5:8080/geoserver'
    );
    expect(() => normalizeGeoServerUrl('ftp://gis.example.com/geoserver')).toThrow();
    expect(() => normalizeGeoServerUrl('')).toThrow();
  });

  it('builds auth tokens, headers, and proxy/direct endpoint URLs', () => {
    const token = buildAuthToken('admin', 'geoserver');
    expect(token).toBe(Buffer.from('admin:geoserver', 'utf-8').toString('base64'));
    expect(buildAuthHeaders({ username: 'admin', password: 'geoserver' })).toEqual({
      Authorization: `Basic ${token}`,
    });
    expect(buildAuthHeaders({})).toEqual({});

    const conn = {
      baseUrl: 'http://remote.host:8080/geoserver/',
      useProxy: true,
      username: 'admin',
      password: 'test-password',
    };
    const proxyUrl = buildGeoServerEndpointUrl(
      conn,
      'wms',
      { service: 'WMS', request: 'GetMap', layers: 'ranger:dem' },
      { includeAuthQuery: true }
    );
    expect(proxyUrl).toContain(
      `/geoserver-proxy/${encodeURIComponent('http://remote.host:8080/geoserver')}/wms?`
    );
    expect(proxyUrl).toContain('service=WMS');
    expect(proxyUrl).toContain(`_auth=${encodeURIComponent(buildAuthToken('admin', 'test-password'))}`);

    const directUrl = buildGeoServerEndpointUrl(
      { ...conn, useProxy: false },
      '/wcs',
      { service: 'WCS', version: '2.0.1' },
      { includeAuthQuery: true }
    );
    expect(directUrl).toBe('http://remote.host:8080/geoserver/wcs?service=WCS&version=2.0.1');
  });

  it('parses WMS 1.3.0 and 1.1.1 XML while skipping container-only wrappers', () => {
    const layers130 = parseWmsCapabilitiesXml(SAMPLE_WMS_130);
    expect(layers130).toHaveLength(2);
    expect(layers130[0]).toMatchObject({
      name: 'ranger:yosemite_hillshade',
      title: 'Yosemite Hillshade',
      extentLonLat: [-119.62, 37.715, -119.535, 37.765],
      hasWms: true,
      hasWcs: false,
    });
    expect(layers130[0].crs).toEqual(['EPSG:4326', 'EPSG:3857']);
    expect(layers130[1]).toMatchObject({
      name: 'ops:sector_dem',
      extentLonLat: [10.1, 20.5, 10.4, 20.8],
    });

    const layers111 = parseWmsCapabilitiesXml(SAMPLE_WMS_111);
    expect(layers111).toHaveLength(1);
    expect(layers111[0]).toMatchObject({
      name: 'custom:base_map',
      extentLonLat: [10, 20, 11.5, 21],
    });
  });

  it('parses WCS 2.0.1 XML and merges workspace__layer with WMS layers', () => {
    const wms = parseWmsCapabilitiesXml(SAMPLE_WMS_130);
    const wcs = parseWcsCapabilitiesXml(SAMPLE_WCS_201);
    expect(wcs).toHaveLength(2);
    expect(wcs[0]).toMatchObject({
      name: 'ops:sector_dem',
      wcsId: 'ops__sector_dem',
      extentLonLat: [10.1, 20.5, 10.4, 20.8],
      hasWcs: true,
    });

    const merged = mergeCapabilities(wms, wcs);
    expect(merged).toHaveLength(3);
    const sector = merged.find((l) => l.name === 'ops:sector_dem');
    expect(sector.hasWms).toBe(true);
    expect(sector.hasWcs).toBe(true);
    expect(sector.wcsId).toBe('ops__sector_dem');
  });

  it('discovers layers gracefully when WCS returns 404 and reports failure when WMS fails', async () => {
    const fetchWcsDisabled = vi.fn(async (url) => {
      if (url.includes('/wms?')) {
        return { ok: true, status: 200, text: async () => SAMPLE_WMS_130 };
      }
      return { ok: false, status: 404, text: async () => 'Not Found' };
    });

    const res = await discoverGeoServerLayers(
      { baseUrl: 'http://localhost:8080/geoserver', useProxy: true },
      { fetchFn: fetchWcsDisabled }
    );
    expect(res.ok).toBe(true);
    expect(res.layers).toHaveLength(2);
    expect(res.wcsAvailable).toBe(false);
    expect(res.wcsError).toContain('404');

    const fetchWmsFailed = vi.fn(async () => ({
      ok: false,
      status: 502,
      text: async () => '<ServiceExceptionReport><ServiceException>Upstream down</ServiceException></ServiceExceptionReport>',
    }));

    const fail = await discoverGeoServerLayers(
      { baseUrl: 'http://localhost:8080/geoserver', useProxy: true },
      { fetchFn: fetchWmsFailed }
    );
    expect(fail.ok).toBe(false);
    expect(fail.error).toContain('Upstream down');
  });
});
