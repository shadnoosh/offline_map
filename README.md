# Isfahan Offline Map

A fully offline, OpenStreetMap-styled web map built from your `isfahan.gpkg`
data. Runs locally with Python — no internet connection needed once it's set
up (no tiles are fetched from any server; everything is drawn from local
vector data).

Features:
- OSM-like rendering: colored roads by class, buildings, parks, water,
  landuse — with detail that increases as you zoom in, just like
  openstreetmap.org
- Address / place search (in Persian and English) powered by a local search
  index built from your data — no external geocoding service. This now
  includes your reverse-geocoded address CSV, so you can search down to
  specific streets and businesses (e.g. "گل فروشی توتک"), not just named
  OSM features.
- Click anywhere to drop a labeled pin with an optional note; pins are
  draggable and persist across restarts (saved to `data/pins.json`)

## 1. Install dependencies

Requires Python 3.9+.

```bash
pip install -r requirements.txt
```

(If `pip install fiona` fails because GDAL isn't on your system, install
GDAL first — e.g. `sudo apt install gdal-bin libgdal-dev` on Ubuntu/Debian,
or `brew install gdal` on macOS — then retry.)

## 2. Build the map data (only needed once, or whenever you update the gpkg)

The `source_data/isfahan.gpkg` file is already included. This step converts
it into the GeoJSON + search index the web app reads:

```bash
python3 convert_data.py
```

This regenerates the files in `static/data/`.

## 3. Run the app

```bash
python3 app.py
```

Then open **http://127.0.0.1:5000** in your browser. Everything — map tiles
(vector), the Leaflet library, search, and pins — is served from your own
machine, so once dependencies are installed this works with no internet
connection at all.

## Project structure

```
offline_map/
├── app.py                 Flask server (pages + search/pins API)
├── convert_data.py        Converts isfahan.gpkg -> GeoJSON + search index
├── requirements.txt
├── source_data/
│   ├── isfahan.gpkg       Your original data (full city coverage)
│   ├── adresses.csv       Reverse-geocoded Persian addresses (merged into
│   │                       search — enriches named points and adds ~480
│   │                       standalone street/business addresses)
│   └── map.osm            Your original OSM XML extract (small sub-area,
│                           not currently used — the gpkg covers a much
│                           larger area with the same underlying data)
├── static/
│   ├── data/               Generated GeoJSON + search_index.json
│   ├── vendor/leaflet/     Local copy of the Leaflet JS library
│   ├── css/style.css
│   └── js/app.js           All map rendering, search, and pin logic
├── templates/index.html
└── data/pins.json          Your saved pins (persisted here)
```

## Notes / things you can tweak

- **Map center / zoom**: edit the `center`/`zoom` values in
  `static/js/app.js` (top of file) — currently centered on Isfahan.
- **Road / area colors**: see the `ROAD_STYLE`, `LANDUSE_FILL`,
  `NATURAL_FILL`, `LEISURE_FILL` objects in `static/js/app.js`.
- **Zoom thresholds** (when buildings/POIs/minor roads appear): see
  `applyZoomVisibility()` in `static/js/app.js`.
- **Search matching**: currently substring match over name (Persian),
  name:en, and address, in `app.py`'s `/api/search` route — swap in a fuzzy
  matcher (e.g. `rapidfuzz`) if you want typo-tolerant search.
- If you get a fresh `.gpkg` export later (e.g. a bigger area), just replace
  `source_data/isfahan.gpkg` and re-run `python3 convert_data.py`.
