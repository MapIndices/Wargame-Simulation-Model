#!/usr/bin/env bash
set -euo pipefail

GEOSERVER_URL="${GEOSERVER_URL:-http://localhost:8080/geoserver}"
GEOSERVER_USER="${GEOSERVER_USER:-admin}"
GEOSERVER_PASS="${GEOSERVER_PASS:-geoserver}"
WORKSPACE="${WORKSPACE:-ranger}"
STORE_NAME="${STORE_NAME:-yosemite_dem}"
LAYER_NAME="${LAYER_NAME:-yosemite_dem}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TIFF_FILE="${TIFF_FILE:-${SCRIPT_DIR}/data/yosemite_dem.tif}"

if [[ ! -f "${TIFF_FILE}" ]]; then
  echo "Error: GeoTIFF file not found at: ${TIFF_FILE}" >&2
  echo "Place your Yosemite DEM GeoTIFF at app/geoserver/data/yosemite_dem.tif" >&2
  echo "or pass TIFF_FILE=/path/to/dem.tif ./geoserver/publish-dem.sh" >&2
  exit 1
fi

echo "Checking GeoServer at ${GEOSERVER_URL}..."
if ! curl -sf -u "${GEOSERVER_USER}:${GEOSERVER_PASS}" \
  "${GEOSERVER_URL}/rest/about/version.json" >/dev/null; then
  echo "Error: GeoServer is not reachable at ${GEOSERVER_URL}." >&2
  echo "Start GeoServer first (docker compose up -d or a native install on port 8080)." >&2
  exit 1
fi

echo "Creating workspace '${WORKSPACE}' (if missing)..."
curl -s -o /dev/null -w "%{http_code}" -u "${GEOSERVER_USER}:${GEOSERVER_PASS}" \
  -X POST -H "Content-type: text/xml" \
  -d "<workspace><name>${WORKSPACE}</name></workspace>" \
  "${GEOSERVER_URL}/rest/workspaces" | grep -qE '^(201|409)$' || {
    echo "Error: Failed to create or verify workspace '${WORKSPACE}'." >&2
    exit 1
  }

echo "Uploading and publishing DEM '${WORKSPACE}:${LAYER_NAME}' from ${TIFF_FILE}..."
HTTP_CODE="$(curl -s -o /dev/null -w "%{http_code}" -u "${GEOSERVER_USER}:${GEOSERVER_PASS}" \
  -X PUT -H "Content-type: image/tiff" \
  --data-binary "@${TIFF_FILE}" \
  "${GEOSERVER_URL}/rest/workspaces/${WORKSPACE}/coveragestores/${STORE_NAME}/file.geotiff?configure=first&coverageName=${LAYER_NAME}")"

if [[ "${HTTP_CODE}" != "201" && "${HTTP_CODE}" != "200" ]]; then
  echo "Error: Publishing failed with HTTP ${HTTP_CODE}." >&2
  exit 1
fi

echo "Published successfully: ${WORKSPACE}:${LAYER_NAME}"
echo "WMS GetCapabilities: ${GEOSERVER_URL}/wms?service=WMS&request=GetCapabilities"
echo "WCS GetCapabilities: ${GEOSERVER_URL}/wcs?service=WCS&version=2.0.1&request=GetCapabilities"
