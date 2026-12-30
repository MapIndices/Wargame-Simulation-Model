import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const geoserverTarget = process.env.VITE_GEOSERVER_TARGET || 'http://localhost:8080';

const ALLOWED_OGC_PATH_RE = /^(?:[A-Za-z0-9._-]+\/)?(?:wms|wcs|ows)$/i;
const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata',
]);

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function isSameOriginRequest(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === req.headers.host;
  } catch {
    return false;
  }
}

function createGeoServerDynamicProxyMiddleware() {
  return async (req, res) => {
    if (!isSameOriginRequest(req)) {
      sendJson(res, 403, { error: 'Cross-origin requests to /geoserver-proxy are blocked.' });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Only GET and HEAD requests are allowed on /geoserver-proxy.' });
      return;
    }

    const rawUrl = req.url || '';
    const trimmed = rawUrl.startsWith('/') ? rawUrl.slice(1) : rawUrl;
    const queryIdx = trimmed.indexOf('?');
    const pathPart = queryIdx === -1 ? trimmed : trimmed.slice(0, queryIdx);
    const searchPart = queryIdx === -1 ? '' : trimmed.slice(queryIdx + 1);

    const firstSlash = pathPart.indexOf('/');
    const encodedBase = firstSlash === -1 ? pathPart : pathPart.slice(0, firstSlash);
    const restPath = firstSlash === -1 ? '' : pathPart.slice(firstSlash + 1);

    if (!encodedBase) {
      sendJson(res, 400, { error: 'Missing encoded GeoServer base URL in /geoserver-proxy request.' });
      return;
    }

    if (!ALLOWED_OGC_PATH_RE.test(restPath) || restPath.includes('..')) {
      sendJson(res, 403, {
        error: 'Only OGC WMS, WCS, and OWS endpoints are permitted through /geoserver-proxy.',
      });
      return;
    }

    let baseUrl;
    try {
      baseUrl = decodeURIComponent(encodedBase).replace(/\/+$/, '');
      const parsedBase = new URL(baseUrl);
      if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') {
        sendJson(res, 400, { error: 'GeoServer base URL must use http:// or https://.' });
        return;
      }
      if (parsedBase.username || parsedBase.password) {
        sendJson(res, 400, { error: 'Do not embed credentials inside the GeoServer base URL.' });
        return;
      }
      const hostLower = parsedBase.hostname.toLowerCase();
      if (BLOCKED_METADATA_HOSTS.has(hostLower) || hostLower.startsWith('169.254.')) {
        sendJson(res, 403, { error: 'Target host is blocked by proxy policy.' });
        return;
      }
    } catch {
      sendJson(res, 400, { error: 'Invalid encoded GeoServer base URL.' });
      return;
    }

    const params = new URLSearchParams(searchPart);
    const authParam = params.get('_auth');
    if (authParam !== null) {
      params.delete('_auth');
    }

    const upstreamQuery = params.toString();
    const upstreamUrl = `${baseUrl}/${restPath}${upstreamQuery ? `?${upstreamQuery}` : ''}`;

    const headers = {};
    if (req.headers.authorization) {
      headers.Authorization = req.headers.authorization;
    } else if (authParam) {
      headers.Authorization = `Basic ${authParam}`;
    }
    if (req.headers.accept) {
      headers.Accept = req.headers.accept;
    }

    try {
      const upstream = await fetch(upstreamUrl, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers,
      });

      res.statusCode = upstream.status;
      const contentType = upstream.headers.get('content-type');
      if (contentType) {
        res.setHeader('Content-Type', contentType);
      }

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      const body = Buffer.from(await upstream.arrayBuffer());
      res.end(body);
    } catch {
      sendJson(res, 502, {
        error: `Could not reach GeoServer at ${baseUrl}.`,
      });
    }
  };
}

function geoserverDynamicProxyPlugin() {
  const middleware = createGeoServerDynamicProxyMiddleware();
  return {
    name: 'geoserver-dynamic-proxy',
    configureServer(server) {
      server.middlewares.use('/geoserver-proxy', middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/geoserver-proxy', middleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), geoserverDynamicProxyPlugin()],
  server: {
    host: 'localhost',
    proxy: {
      '/geoserver': {
        target: geoserverTarget,
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: 'localhost',
  },
  test: {
    environment: 'node',
  },
});
