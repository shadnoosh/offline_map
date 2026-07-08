"""
Offline Isfahan Map — Flask backend.

Serves a Leaflet-based, OSM-styled map from local GeoJSON (converted from
isfahan.gpkg), an address/POI search endpoint over a local search index,
and persistent user pins. No internet connection is required at runtime.
"""
import json
import os
import re
import threading

from flask import Flask, jsonify, request, send_from_directory

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "static", "data")
PINS_FILE = os.path.join(BASE_DIR, "data", "pins.json")

app = Flask(__name__, static_folder="static", template_folder="templates")

_pins_lock = threading.Lock()

# ---- Load search index once at startup ----------------------------------
with open(os.path.join(DATA_DIR, "search_index.json"), encoding="utf-8") as f:
    SEARCH_INDEX = json.load(f)

# Precompute lowercase search blobs for fast substring matching
for _e in SEARCH_INDEX:
    blob = " ".join(filter(None, [_e.get("name"), _e.get("name_en"), _e.get("address")]))
    _e["_blob"] = blob.lower()


def _ensure_pins_file():
    os.makedirs(os.path.dirname(PINS_FILE), exist_ok=True)
    if not os.path.exists(PINS_FILE):
        with open(PINS_FILE, "w", encoding="utf-8") as f:
            json.dump([], f)


def _load_pins():
    _ensure_pins_file()
    with open(PINS_FILE, encoding="utf-8") as f:
        return json.load(f)


def _save_pins(pins):
    with open(PINS_FILE, "w", encoding="utf-8") as f:
        json.dump(pins, f, ensure_ascii=False, indent=2)


# ---- Pages ----------------------------------------------------------------
@app.route("/")
def index():
    return send_from_directory(app.template_folder, "index.html")


# ---- Search API -------------------------------------------------------------
CATEGORY_LABELS = {
    "amenity": "Amenity", "shop": "Shop", "tourism": "Tourism",
    "building": "Building", "landuse": "Land use", "leisure": "Leisure",
    "natural": "Natural", "highway": "Road", "railway": "Railway",
    "waterway": "Waterway", "man_made": "Man-made", "place": "Place",
    "office": "Office", "historic": "Historic", "boundary": "Boundary",
    "aeroway": "Airport", "address": "Address",
}


def _category_label(cat):
    if not cat:
        return "Place"
    key = cat.split("=", 1)[0]
    if key == "address":
        return "Address"
    return CATEGORY_LABELS.get(key, key.replace("_", " ").title())


@app.route("/api/search")
def search():
    q = (request.args.get("q") or "").strip().lower()
    if len(q) < 2:
        return jsonify([])

    results = []
    for e in SEARCH_INDEX:
        if q in e["_blob"]:
            score = 0
            name = (e.get("name") or "").lower()
            name_en = (e.get("name_en") or "").lower()
            if name.startswith(q):
                score = 3
            elif name_en.startswith(q):
                score = 2
            else:
                score = 1
            results.append((score, e))

    results.sort(key=lambda r: -r[0])
    top = results[:25]
    return jsonify([
        {
            "name": e.get("name") or e.get("name_en"),
            "name_en": e.get("name_en"),
            "category": _category_label(e.get("category")),
            "address": e.get("address"),
            "lat": e["lat"],
            "lon": e["lon"],
        }
        for _, e in top
    ])


# ---- Pins API ---------------------------------------------------------------
@app.route("/api/pins", methods=["GET"])
def get_pins():
    with _pins_lock:
        return jsonify(_load_pins())


@app.route("/api/pins", methods=["POST"])
def add_pin():
    payload = request.get_json(force=True)
    lat = payload.get("lat")
    lon = payload.get("lon")
    if lat is None or lon is None:
        return jsonify({"error": "lat and lon are required"}), 400

    with _pins_lock:
        pins = _load_pins()
        new_id = (max((p["id"] for p in pins), default=0)) + 1
        pin = {
            "id": new_id,
            "lat": lat,
            "lon": lon,
            "label": payload.get("label") or f"Pin {new_id}",
            "note": payload.get("note", ""),
        }
        pins.append(pin)
        _save_pins(pins)
    return jsonify(pin), 201


@app.route("/api/pins/<int:pin_id>", methods=["PUT"])
def update_pin(pin_id):
    payload = request.get_json(force=True)
    with _pins_lock:
        pins = _load_pins()
        for p in pins:
            if p["id"] == pin_id:
                p["label"] = payload.get("label", p["label"])
                p["note"] = payload.get("note", p.get("note", ""))
                if "lat" in payload:
                    p["lat"] = payload["lat"]
                if "lon" in payload:
                    p["lon"] = payload["lon"]
                _save_pins(pins)
                return jsonify(p)
    return jsonify({"error": "not found"}), 404


@app.route("/api/pins/<int:pin_id>", methods=["DELETE"])
def delete_pin(pin_id):
    with _pins_lock:
        pins = _load_pins()
        remaining = [p for p in pins if p["id"] != pin_id]
        if len(remaining) == len(pins):
            return jsonify({"error": "not found"}), 404
        _save_pins(remaining)
    return jsonify({"ok": True})


if __name__ == "__main__":
    _ensure_pins_file()
    app.run(host="127.0.0.1", port=5000, debug=False)
