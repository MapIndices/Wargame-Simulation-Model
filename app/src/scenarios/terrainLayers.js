export const YOSEMITE_VIEW = {
  centerLonLat: [-119.5778, 37.7388],
  zoom: 13.5,
  minZoom: 10,
  maxZoom: 18,
};

export const DEFAULT_TERRAIN_LAYER_ID = 'geoserver-hillshade';

export function getGeoServerLayerName() {
  return (
    (typeof import.meta !== 'undefined' &&
      import.meta.env &&
      import.meta.env.VITE_GEOSERVER_LAYER) ||
    'ranger:yosemite_hillshade'
  );
}

export const TERRAIN_LAYERS = [
  {
    id: 'geoserver-hillshade',
    label: 'Local GeoServer Hillshade (WMS · default)',
    protocol: 'wms',
    url: '/geoserver/wms',
    params: {
      LAYERS: getGeoServerLayerName(),
      FORMAT: 'image/png',
      VERSION: '1.3.0',
      TRANSPARENT: true,
    },
    attributions: 'Local GeoServer WMS (Yosemite Hillshade)',
    isLocalGeoServer: true,
  },
  {
    id: 'usgs-shaded-relief',
    label: 'USGS Shaded Relief (XYZ · secondary)',
    protocol: 'xyz',
    url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}',
    attributions:
      'Tiles courtesy of the <a href="https://usgs.gov/" target="_blank" rel="noreferrer">U.S. Geological Survey</a>',
    isLocalGeoServer: false,
  },
  {
    id: 'usgs-3dep-wms',
    label: 'USGS 3DEP Hillshade (WMS · secondary)',
    protocol: 'wms',
    url: 'https://elevation.nationalmap.gov/arcgis/services/3DEPElevation/ImageServer/WmsServer',
    params: {
      LAYERS: '3DEPElevation:Hillshade Gray',
      FORMAT: 'image/png',
      VERSION: '1.3.0',
      TRANSPARENT: true,
    },
    attributions: 'USGS The National Map: 3D Elevation Program (3DEP)',
    isLocalGeoServer: false,
  },
  {
    id: 'usgs-topo',
    label: 'USGS US Topo (XYZ · secondary)',
    protocol: 'xyz',
    url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}',
    attributions:
      'Tiles courtesy of the <a href="https://usgs.gov/" target="_blank" rel="noreferrer">U.S. Geological Survey</a>',
    isLocalGeoServer: false,
  },
];

export function getTerrainLayerById(id) {
  return TERRAIN_LAYERS.find((layer) => layer.id === id) || TERRAIN_LAYERS[0];
}
