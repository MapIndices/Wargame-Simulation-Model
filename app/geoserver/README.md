# GeoServer Setup (WMS Visual Maps & WCS DEM)

**Tactical Route Simulator** can connect to any local or remote GeoServer URL from the **GeoServer** button in the top command bar. It discovers all published WMS visual layers and WCS elevation (DEM) coverages automatically.

For offline local testing, this folder includes scripts to publish both a Yosemite Valley hillshade layer and a Float32 elevation DEM layer under the `ranger` workspace:

- **Visual hillshade:** `ranger:yosemite_hillshade` (`geoserver/data/yosemite_hillshade.tif`)
- **Elevation DEM:** `ranger:yosemite_dem` (`geoserver/data/yosemite_dem.tif`)

If GeoServer is stopped, the app stays usable with a non-blocking status banner, flat-ground mode (no DEM), and secondary USGS backdrops.

## Option A: Run GeoServer with Docker Compose

1. Ensure the GeoTIFF files are placed in `app/geoserver/data/`:
   ```text
   app/geoserver/data/yosemite_hillshade.tif
   app/geoserver/data/yosemite_dem.tif
   ```
2. Start GeoServer from `app/`:
   ```bash
   docker compose up -d
   ```
   Wait until `http://localhost:8080/geoserver/web` responds (admin login: `admin` / `geoserver`).
3. Publish the layers using the REST scripts:
   - **macOS / Linux (Bash):**
     ```bash
     chmod +x geoserver/publish-hillshade.sh geoserver/publish-dem.sh
     ./geoserver/publish-hillshade.sh
     ./geoserver/publish-dem.sh
     ```
   - **Windows (PowerShell):**
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\geoserver\publish-hillshade.ps1
     powershell -ExecutionPolicy Bypass -File .\geoserver\publish-dem.ps1
     ```

## Option B: Run GeoServer Natively or Remotely

1. Point the app's **GeoServer** sheet directly at your server URL (for example `http://my-server:8080/geoserver`), enable the Vite dev proxy toggle to avoid CORS issues, and add optional Basic Auth credentials (kept in memory only).
2. To publish from the CLI to a custom server or workspace, override the environment variables:
   ```bash
   GEOSERVER_URL=http://my-server:8080/geoserver WORKSPACE=ranger TIFF_FILE=/path/to/dem.tif ./geoserver/publish-dem.sh
   ```
3. You can also publish manually in the GeoServer web UI:
   - Create workspace **`ranger`**.
   - Create a **GeoTIFF** store pointing to your hillshade or DEM file.
   - Publish the layer as **`yosemite_hillshade`** or **`yosemite_dem`**.
