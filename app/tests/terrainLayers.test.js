import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TERRAIN_LAYER_ID,
  TERRAIN_LAYERS,
  YOSEMITE_VIEW,
  getTerrainLayerById,
} from '../src/scenarios/terrainLayers.js';

describe('terrainLayers configuration', () => {
  it('defaults to local GeoServer WMS 1.3.0 proxied at /geoserver/wms', () => {
    expect(DEFAULT_TERRAIN_LAYER_ID).toBe('geoserver-hillshade');

    const defaultLayer = getTerrainLayerById(DEFAULT_TERRAIN_LAYER_ID);
    expect(defaultLayer.protocol).toBe('wms');
    expect(defaultLayer.url).toBe('/geoserver/wms');
    expect(defaultLayer.params.VERSION).toBe('1.3.0');
    expect(defaultLayer.params.FORMAT).toBe('image/png');
    expect(defaultLayer.params.TRANSPARENT).toBe(true);
    expect(defaultLayer.params.LAYERS).toBe('ranger:yosemite_hillshade');
  });

  it('includes the local GeoServer layer plus all three secondary USGS layers', () => {
    const ids = TERRAIN_LAYERS.map((layer) => layer.id);
    expect(ids).toEqual([
      'geoserver-hillshade',
      'usgs-shaded-relief',
      'usgs-3dep-wms',
      'usgs-topo',
    ]);

    expect(getTerrainLayerById('usgs-shaded-relief')).toMatchObject({
      protocol: 'xyz',
      url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}',
    });

    expect(getTerrainLayerById('usgs-3dep-wms')).toMatchObject({
      protocol: 'wms',
      url: 'https://elevation.nationalmap.gov/arcgis/services/3DEPElevation/ImageServer/WmsServer',
      params: expect.objectContaining({
        LAYERS: '3DEPElevation:Hillshade Gray',
        FORMAT: 'image/png',
        VERSION: '1.3.0',
      }),
    });

    expect(getTerrainLayerById('usgs-topo')).toMatchObject({
      protocol: 'xyz',
      url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}',
    });
  });

  it('centers the map view inside Yosemite Valley bounds', () => {
    const [lon, lat] = YOSEMITE_VIEW.centerLonLat;
    expect(lon).toBeGreaterThanOrEqual(-119.65);
    expect(lon).toBeLessThanOrEqual(-119.5);
    expect(lat).toBeGreaterThanOrEqual(37.7);
    expect(lat).toBeLessThanOrEqual(37.78);
  });

  it('falls back safely to the default layer when given an unknown ID', () => {
    expect(getTerrainLayerById('does-not-exist').id).toBe(DEFAULT_TERRAIN_LAYER_ID);
  });
});
