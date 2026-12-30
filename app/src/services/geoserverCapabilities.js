// Pure JavaScript GeoServer WMS/WCS capability discovery & URL builder.
// Zero DOMParser, React, or OpenLayers imports so it runs identically in Node/Vitest and browsers.

const SERVICE_SUFFIX_RE = /\/(?:wms|wcs|ows|wfs)$/i;

/**
 * Normalizes a user-supplied GeoServer base URL (e.g. strips trailing slashes or /wms suffix).
 * Throws if the URL is invalid or uses a non-http(s) protocol.
 */
export function normalizeGeoServerUrl(rawUrl) {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    throw new Error('GeoServer URL is required.');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid GeoServer URL: "${trimmed}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('GeoServer URL must start with http:// or https://.');
  }

  const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(SERVICE_SUFFIX_RE, '');
  return `${parsed.origin}${cleanPath}`;
}

/**
 * Encodes username:password as Base64 for HTTP Basic Auth in both browsers and Node.
 */
export function buildAuthToken(username, password = '') {
  const user = String(username ?? '');
  if (!user) return '';
  const raw = `${user}:${String(password ?? '')}`;

  if (typeof Buffer !== 'undefined') {
    return Buffer.from(raw, 'utf-8').toString('base64');
  }

  const bytes = new TextEncoder().encode(raw);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Builds HTTP Authorization headers for a GeoServer connection object.
 */
export function buildAuthHeaders(connection) {
  if (!connection) return {};
  const token = connection.authToken || buildAuthToken(connection.username, connection.password);
  if (!token) return {};
  return { Authorization: `Basic ${token}` };
}

/**
 * Builds either a Vite dynamic proxy URL (/geoserver-proxy/<encodedBase>/...) or a direct URL.
 * Set includeAuthQuery=true for OpenLayers <img> tile requests that cannot attach custom headers.
 */
export function buildGeoServerEndpointUrl(
  connection,
  servicePath,
  params = {},
  { includeAuthQuery = false } = {}
) {
  const baseUrl = normalizeGeoServerUrl(connection?.baseUrl);
  const useProxy = connection?.useProxy !== false;
  const cleanService = String(servicePath ?? '').replace(/^\/+/, '');

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }

  if (useProxy && includeAuthQuery) {
    const token = connection?.authToken || buildAuthToken(connection?.username, connection?.password);
    if (token) {
      search.set('_auth', token);
    }
  }

  const qs = search.toString();
  const suffix = qs ? `?${qs}` : '';
  const serviceSegment = cleanService ? `/${cleanService}` : '';

  if (useProxy) {
    return `/geoserver-proxy/${encodeURIComponent(baseUrl)}${serviceSegment}${suffix}`;
  }
  return `${baseUrl}${serviceSegment}${suffix}`;
}

function decodeXmlEntities(str) {
  return String(str ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function localTagName(rawName) {
  const idx = rawName.indexOf(':');
  return idx === -1 ? rawName : rawName.slice(idx + 1);
}

function parseAttributes(attrString) {
  const attrs = {};
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(attrString)) !== null) {
    attrs[localTagName(match[1])] = decodeXmlEntities(match[2] ?? match[3] ?? '');
  }
  return attrs;
}

/**
 * Lightweight pure-JS XML parser producing a minimal tree of { name, attrs, children, text }.
 * Handles namespaces (strips prefix), self-closing tags, comments, processing instructions, and CDATA.
 */
function parseXmlTree(xmlText) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];

  // Match comments, CDATA, processing instructions/declarations, tags, or text
  const tokenRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/?([A-Za-z_][\w:.-]*)((?:\s+[^>"']*(?:"[^"]*"|'[^']*')?)*?)\s*(\/?)>|([^<]+)/g;
  let match;

  while ((match = tokenRe.exec(xmlText)) !== null) {
    const token = match[0];

    if (token.startsWith('<!--') || token.startsWith('<?') || token.startsWith('<!DOCTYPE')) {
      continue;
    }

    if (token.startsWith('<![CDATA[')) {
      stack[stack.length - 1].text += token.slice(9, -3);
      continue;
    }

    if (match[1]) {
      const tagName = localTagName(match[1]);
      if (token.startsWith('</')) {
        for (let i = stack.length - 1; i > 0; i -= 1) {
          if (stack[i].name === tagName) {
            stack.length = i;
            break;
          }
        }
      } else {
        const node = {
          name: tagName,
          attrs: parseAttributes(match[2] || ''),
          children: [],
          text: '',
        };
        stack[stack.length - 1].children.push(node);
        if (match[3] !== '/') {
          stack.push(node);
        }
      }
    } else if (match[4]) {
      stack[stack.length - 1].text += decodeXmlEntities(match[4]);
    }
  }

  return root;
}

function findChild(node, name) {
  return node?.children.find((child) => child.name === name) || null;
}

function findChildren(node, name) {
  return node?.children.filter((child) => child.name === name) || [];
}

function findDescendant(node, name) {
  if (!node) return null;
  for (const child of node.children) {
    if (child.name === name) return child;
    const found = findDescendant(child, name);
    if (found) return found;
  }
  return null;
}

function findDescendants(node, name, out = []) {
  if (!node) return out;
  for (const child of node.children) {
    if (child.name === name) {
      out.push(child);
    }
    findDescendants(child, name, out);
  }
  return out;
}

function validExtent(bbox) {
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

function extractWmsExtent(layerNode) {
  // WMS 1.3.0: EX_GeographicBoundingBox
  const exGeo = findChild(layerNode, 'EX_GeographicBoundingBox');
  if (exGeo) {
    const west = Number(findChild(exGeo, 'westBoundLongitude')?.text?.trim());
    const south = Number(findChild(exGeo, 'southBoundLatitude')?.text?.trim());
    const east = Number(findChild(exGeo, 'eastBoundLongitude')?.text?.trim());
    const north = Number(findChild(exGeo, 'northBoundLatitude')?.text?.trim());
    const parsed = validExtent([west, south, east, north]);
    if (parsed) return parsed;
  }

  // WMS 1.1.1 fallback: LatLonBoundingBox attributes
  const latLonBox = findChild(layerNode, 'LatLonBoundingBox');
  if (latLonBox) {
    const west = Number(latLonBox.attrs.minx);
    const south = Number(latLonBox.attrs.miny);
    const east = Number(latLonBox.attrs.maxx);
    const north = Number(latLonBox.attrs.maxy);
    const parsed = validExtent([west, south, east, north]);
    if (parsed) return parsed;
  }

  return null;
}

export function extractServiceExceptionMessage(xmlText) {
  const tree = parseXmlTree(String(xmlText ?? ''));
  const exc = findDescendant(tree, 'ExceptionText') || findDescendant(tree, 'ServiceException');
  const msg = exc?.text?.trim();
  return msg || null;
}

/**
 * Parses GeoServer WMS GetCapabilities XML (1.3.0 and 1.1.1).
 * Skips container-only wrapper <Layer> nodes that have no direct <Name>.
 */
export function parseWmsCapabilitiesXml(xmlText) {
  const tree = parseXmlTree(String(xmlText ?? ''));
  const capabilityNode = findDescendant(tree, 'Capability');
  if (!capabilityNode) {
    const errMsg = extractServiceExceptionMessage(xmlText);
    if (errMsg) {
      throw new Error(errMsg);
    }
    throw new Error('Invalid WMS GetCapabilities XML (missing <Capability>).');
  }

  const layers = [];

  function walkLayer(layerNode, inheritedExtent, inheritedCrs) {
    const ownExtent = extractWmsExtent(layerNode);
    const effectiveExtent = ownExtent || inheritedExtent;

    const ownCrs = [
      ...findChildren(layerNode, 'CRS').map((n) => n.text.trim()),
      ...findChildren(layerNode, 'SRS').map((n) => n.text.trim()),
    ].filter(Boolean);
    const effectiveCrs = Array.from(new Set([...inheritedCrs, ...ownCrs]));

    const directName = findChild(layerNode, 'Name')?.text?.trim() || '';
    const childLayers = findChildren(layerNode, 'Layer');

    if (directName) {
      const title = findChild(layerNode, 'Title')?.text?.trim() || directName;
      const abstract = findChild(layerNode, 'Abstract')?.text?.trim() || '';
      layers.push({
        name: directName,
        title,
        abstract,
        extentLonLat: effectiveExtent,
        crs: effectiveCrs,
        hasWms: true,
        hasWcs: false,
        wcsId: null,
      });
    }

    for (const child of childLayers) {
      walkLayer(child, effectiveExtent, effectiveCrs);
    }
  }

  for (const topLayer of findChildren(capabilityNode, 'Layer')) {
    walkLayer(topLayer, null, []);
  }

  return layers;
}

function parseCornerPair(text) {
  const parts = String(text ?? '')
    .trim()
    .split(/\s+/)
    .map(Number);
  if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    return null;
  }
  return [parts[0], parts[1]];
}

/**
 * Parses GeoServer WCS GetCapabilities XML (2.0.1 CoverageSummary & 1.0.0 CoverageOfferingBrief).
 * Converts GeoServer WCS 2.0.1 `workspace__layer` identifiers back to `workspace:layer`.
 */
export function parseWcsCapabilitiesXml(xmlText) {
  const tree = parseXmlTree(String(xmlText ?? ''));
  const summaries = findDescendants(tree, 'CoverageSummary');
  const legacyOfferings = findDescendants(tree, 'CoverageOfferingBrief');

  if (summaries.length === 0 && legacyOfferings.length === 0) {
    const errMsg = extractServiceExceptionMessage(xmlText);
    if (errMsg) {
      throw new Error(errMsg);
    }
  }

  const layers = [];

  for (const summary of summaries) {
    const wcsId = findChild(summary, 'CoverageId')?.text?.trim() || '';
    if (!wcsId) continue;

    const name = wcsId.includes(':') ? wcsId : wcsId.replace('__', ':');
    const title = findChild(summary, 'Title')?.text?.trim() || name;

    let extentLonLat = null;
    const wgsBox = findChild(summary, 'WGS84BoundingBox');
    if (wgsBox) {
      const lower = parseCornerPair(findChild(wgsBox, 'LowerCorner')?.text);
      const upper = parseCornerPair(findChild(wgsBox, 'UpperCorner')?.text);
      if (lower && upper) {
        extentLonLat = validExtent([lower[0], lower[1], upper[0], upper[1]]);
      }
    }

    layers.push({
      name,
      wcsId,
      title,
      abstract: findChild(summary, 'Abstract')?.text?.trim() || '',
      extentLonLat,
      crs: [],
      hasWms: false,
      hasWcs: true,
    });
  }

  if (layers.length === 0 && legacyOfferings.length > 0) {
    for (const offering of legacyOfferings) {
      const name = findChild(offering, 'name')?.text?.trim() || '';
      if (!name) continue;
      const title = findChild(offering, 'label')?.text?.trim() || name;

      let extentLonLat = null;
      const env = findChild(offering, 'lonLatEnvelope');
      if (env) {
        const posNodes = findChildren(env, 'pos');
        if (posNodes.length >= 2) {
          const lower = parseCornerPair(posNodes[0].text);
          const upper = parseCornerPair(posNodes[1].text);
          if (lower && upper) {
            extentLonLat = validExtent([lower[0], lower[1], upper[0], upper[1]]);
          }
        }
      }

      layers.push({
        name,
        wcsId: name.replace(/:/g, '__'),
        title,
        abstract: findChild(offering, 'description')?.text?.trim() || '',
        extentLonLat,
        crs: [],
        hasWms: false,
        hasWcs: true,
      });
    }
  }

  return layers;
}

/**
 * Merges WMS and WCS layer descriptor lists by canonical `workspace:layer` name.
 */
export function mergeCapabilities(wmsLayers = [], wcsLayers = []) {
  const byName = new Map();

  for (const wms of wmsLayers) {
    if (!wms?.name) continue;
    byName.set(wms.name, {
      name: wms.name,
      title: wms.title || wms.name,
      abstract: wms.abstract || '',
      extentLonLat: validExtent(wms.extentLonLat),
      crs: Array.isArray(wms.crs) ? [...wms.crs] : [],
      hasWms: true,
      hasWcs: false,
      wcsId: null,
    });
  }

  for (const wcs of wcsLayers) {
    if (!wcs?.name) continue;
    const existing = byName.get(wcs.name);
    if (existing) {
      existing.hasWcs = true;
      existing.wcsId = wcs.wcsId || existing.wcsId;
      if (!existing.extentLonLat) {
        existing.extentLonLat = validExtent(wcs.extentLonLat);
      }
      if (!existing.title || existing.title === existing.name) {
        existing.title = wcs.title || existing.title;
      }
      if (!existing.abstract && wcs.abstract) {
        existing.abstract = wcs.abstract;
      }
    } else {
      byName.set(wcs.name, {
        name: wcs.name,
        title: wcs.title || wcs.name,
        abstract: wcs.abstract || '',
        extentLonLat: validExtent(wcs.extentLonLat),
        crs: Array.isArray(wcs.crs) ? [...wcs.crs] : [],
        hasWms: false,
        hasWcs: true,
        wcsId: wcs.wcsId || wcs.name.replace(/:/g, '__'),
      });
    }
  }

  return Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Discovers published WMS and WCS layers from any GeoServer instance.
 * WCS failure (e.g. HTTP 404 when disabled) degrades gracefully so visual WMS layers still load.
 */
export async function discoverGeoServerLayers(connection, { signal, fetchFn = fetch } = {}) {
  let baseUrl;
  try {
    baseUrl = normalizeGeoServerUrl(connection?.baseUrl);
  } catch (err) {
    return {
      ok: false,
      baseUrl: String(connection?.baseUrl ?? '').trim(),
      layers: [],
      wmsCount: 0,
      wcsCount: 0,
      wcsAvailable: false,
      wmsError: err.message,
      wcsError: null,
      error: err.message,
    };
  }

  const normalizedConn = { ...connection, baseUrl };
  const headers = buildAuthHeaders(normalizedConn);

  const wmsUrl = buildGeoServerEndpointUrl(normalizedConn, 'wms', {
    service: 'WMS',
    request: 'GetCapabilities',
    version: '1.3.0',
  });
  const wcsUrl = buildGeoServerEndpointUrl(normalizedConn, 'wcs', {
    service: 'WCS',
    request: 'GetCapabilities',
    version: '2.0.1',
  });

  const [wmsOutcome, wcsOutcome] = await Promise.all([
    (async () => {
      try {
        const res = await fetchFn(wmsUrl, { headers, signal });
        const text = await res.text();
        if (!res.ok) {
          const exc = extractServiceExceptionMessage(text);
          return { ok: false, error: exc || `WMS returned HTTP ${res.status}.`, layers: [] };
        }
        return { ok: true, error: null, layers: parseWmsCapabilitiesXml(text) };
      } catch (err) {
        return { ok: false, error: err?.message || 'WMS request failed.', layers: [] };
      }
    })(),
    (async () => {
      try {
        const res = await fetchFn(wcsUrl, { headers, signal });
        const text = await res.text();
        if (!res.ok) {
          const exc = extractServiceExceptionMessage(text);
          return { ok: false, error: exc || `WCS returned HTTP ${res.status}.`, layers: [] };
        }
        return { ok: true, error: null, layers: parseWcsCapabilitiesXml(text) };
      } catch (err) {
        return { ok: false, error: err?.message || 'WCS request failed.', layers: [] };
      }
    })(),
  ]);

  if (!wmsOutcome.ok) {
    return {
      ok: false,
      baseUrl,
      layers: [],
      wmsCount: 0,
      wcsCount: 0,
      wcsAvailable: false,
      wmsError: wmsOutcome.error,
      wcsError: wcsOutcome.error,
      error: wmsOutcome.error,
    };
  }

  const layers = mergeCapabilities(wmsOutcome.layers, wcsOutcome.ok ? wcsOutcome.layers : []);
  return {
    ok: true,
    baseUrl,
    layers,
    wmsCount: wmsOutcome.layers.length,
    wcsCount: wcsOutcome.ok ? wcsOutcome.layers.length : 0,
    wcsAvailable: wcsOutcome.ok,
    wmsError: null,
    wcsError: wcsOutcome.error,
    error: null,
  };
}
