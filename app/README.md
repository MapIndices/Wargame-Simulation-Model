# Tactical Route Simulator

A multi-base, multi-unit tactical map editor and deterministic simulation tool built with React, Vite, OpenLayers, GeoServer (WMS + WCS), and Vitest. It connects to any local or remote GeoServer instance, supports custom bases, routes, and units on any region, and runs DEM-based high-ground advantage without external native dependencies.

## Prerequisites

- Node.js (v18+) and npm
- Docker Desktop (optional, for running local GeoServer via `docker compose`)

## Running Locally

### 1. Start Local GeoServer (optional)

From inside `app/`:

```bash
docker compose up -d
```

Wait ~30–60 seconds for GeoServer to start at `http://localhost:8080/geoserver/web` (`admin` / `geoserver`), then publish the sample Yosemite hillshade and Float32 DEM layers (`ranger:yosemite_hillshade` and `ranger:yosemite_dem`):

- **macOS / Linux:**
  ```bash
  ./geoserver/publish-hillshade.sh
  ./geoserver/publish-dem.sh
  ```
- **Windows (PowerShell):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\geoserver\publish-hillshade.ps1
  powershell -ExecutionPolicy Bypass -File .\geoserver\publish-dem.ps1
  ```

See [geoserver/README.md](geoserver/README.md) for manual GeoServer UI and remote server setup.

### 2. Start the Web App

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

### Available Scripts

- `npm run dev` — Start the Vite dev server (includes `/geoserver` and dynamic `/geoserver-proxy` middleware to avoid CORS errors for any GeoServer URL)
- `npm test` — Run the Vitest unit and integration test suite
- `npm run build` — Build the production bundle into `dist/`
- `npm run preview` — Preview the production build locally

## Key Features

- **Universal GeoServer Connection:** Open the **GeoServer** button in the top command bar to connect any `http://` or `https://` GeoServer (with optional memory-only Basic Auth and Vite proxy toggle). Visual maps (WMS) and elevation DEMs (WCS) are selected independently — and the same layer can be used for both.
- **Interactive Map Editor (`Editor` tab):** Place, rename, recolor, drag (with live route endpoint snapping), and delete multiple bases; draw custom freehand or waypoint routes (two-way or one-way) with terrain tags (`Flat`, `Ridge`, `Slope`, `Valley`); add multiple units per base with start delays, `0–95%` route start offsets, or off-route custom start points clicked on the map.
- **Asymmetric Diplomacy & Betrayal:** Configure directed `Base X → Base Y` Friendly/Hostile stances and optional per-unit overrides. Any shot fired (hit or miss) flips the target base to Hostile against the attacker.
- **DEM High-Ground Advantage & Cropping:** When a WCS DEM coverage is loaded (decoded directly in JavaScript with no extra packages), the simulator displays live altitude, supports **Crop DEM** to fetch only the active scenario area from large/global DEMs, warns if a non-DEM raster (e.g., 8-bit hillshade) is selected, and grants scaled high-ground bonuses (up to `+20%` vision, `+15` hit percentage points, and `+20%` defense at `+100 m`). Without a DEM, the app runs cleanly in flat-ground mode.
- **Concealment & Probabilistic Combat:** Separate detection and attack ranges (both rendered as concentric geodesic rings by default, toggleable in the **Overlays** legend), seeded deterministic PRNG rolls for detection and hit accuracy, hiding (`+20%/s` up to `maxHidePercent`) transitioning to half-speed stalking, simultaneous damage, resting stamina recovery, and exact seed-based replay from **Run History**.
- **Optional Yosemite Sample:** Click **Yosemite Sample** in the top bar at any time to load the 2-base, 5-route OpenStreetMap Yosemite Valley scenario.

## Map Layers & Offline Fallback

If GeoServer is unavailable, the map stays usable with a non-blocking banner and three secondary keyless USGS backdrops (`USGS Shaded Relief`, `USGS 3DEP Hillshade`, and `USGS US Topo`) plus an **Offline / Blank Canvas** option.
