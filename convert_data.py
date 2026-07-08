"""
Converts isfahan.gpkg (standard ogr2ogr OSM export schema) into clean GeoJSON
files ready for a Leaflet frontend, plus a lightweight search index (JSON)
covering points, buildings, and other named polygons.
"""
import fiona
import json
import csv
import re
import os
from collections import defaultdict
from shapely.geometry import shape, mapping
from shapely.ops import transform

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE_DIR, "source_data", "isfahan.gpkg")
ADDR_CSV = os.path.join(BASE_DIR, "source_data", "adresses.csv")
OUT_DIR = os.path.join(BASE_DIR, "static", "data")

HSTORE_RE = re.compile(r'"((?:[^"\\]|\\.)*)"=>"((?:[^"\\]|\\.)*)"')


def parse_other_tags(s):
    """Parse the ogr2ogr hstore-ish 'other_tags' string into a dict."""
    if not s:
        return {}
    out = {}
    for k, v in HSTORE_RE.findall(s):
        out[k.replace('\\"', '"')] = v.replace('\\"', '"')
    return out


def clean_props(props):
    """Merge other_tags into a flat dict, drop empties, keep it small."""
    d = {}
    other = props.pop("other_tags", None)
    for k, v in props.items():
        if v not in (None, ""):
            d[k] = v
    d.update(parse_other_tags(other))
    return d


def best_name(d):
    return d.get("name") or d.get("name:en") or d.get("addr:housename") or None


def convert_layer(layer, out_name, keep_geom_types=None, max_features=None):
    feats = []
    with fiona.open(SRC, layer=layer) as src:
        for feat in src:
            geom = feat["geometry"]
            if geom is None:
                continue
            if keep_geom_types and geom["type"] not in keep_geom_types:
                continue
            props = clean_props(dict(feat["properties"]))
            feats.append({
                "type": "Feature",
                "geometry": mapping(geom) if not isinstance(geom, dict) else geom,
                "properties": props,
            })
    fc = {"type": "FeatureCollection", "features": feats}
    with open(f"{OUT_DIR}/{out_name}.geojson", "w", encoding="utf-8") as f:
        json.dump(fc, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{out_name}: {len(feats)} features")
    return feats


def centroid_latlon(geom):
    try:
        g = shape(geom)
        c = g.centroid
        return c.y, c.x
    except Exception:
        return None, None


def load_address_csv():
    """Load the reverse-geocoded Persian address CSV.
    Returns (id2addr, grouped_entries):
      id2addr: osm_id (str) -> address row, for enriching named points/polygons
      grouped_entries: one search entry per unique address_compact, with
        lat/lon averaged across all nodes sharing that address (keeps the
        search index from being swamped by hundreds of identical repeats).
    """
    if not os.path.exists(ADDR_CSV):
        print(f"No address CSV found at {ADDR_CSV}, skipping.")
        return {}, []

    rows = []
    with open(ADDR_CSV, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row.get("status") != "OK":
                continue
            try:
                row["lat"] = float(row["lat"])
                row["lon"] = float(row["lon"])
            except (TypeError, ValueError):
                continue
            rows.append(row)

    id2addr = {row["osm_id"]: row for row in rows if row.get("osm_id")}

    groups = defaultdict(list)
    for row in rows:
        key = (row.get("address_compact") or row.get("address") or "").strip()
        if key:
            groups[key].append(row)

    grouped_entries = []
    for compact, group_rows in groups.items():
        lat = sum(r["lat"] for r in group_rows) / len(group_rows)
        lon = sum(r["lon"] for r in group_rows) / len(group_rows)
        full_address = group_rows[0].get("address") or compact
        grouped_entries.append({
            "name": compact,
            "name_en": None,
            "category": "address",
            "address": full_address,
            "lat": round(lat, 6),
            "lon": round(lon, 6),
        })

    print(f"address csv: {len(rows)} rows -> {len(grouped_entries)} unique addresses")
    return id2addr, grouped_entries


def build_search_index():
    """Combine points + multipolygons (+ lines with names, e.g. roads) into
    one search index with name, category, and lat/lon."""
    entries = []
    id2addr, address_entries = load_address_csv()

    def add_from(layer, category_fields):
        with fiona.open(SRC, layer=layer) as src:
            for feat in src:
                geom = feat["geometry"]
                if geom is None:
                    continue
                props = clean_props(dict(feat["properties"]))
                name = best_name(props)
                if not name:
                    continue
                category = None
                for cf in category_fields:
                    if props.get(cf):
                        category = f"{cf}={props[cf]}"
                        break
                lat, lon = centroid_latlon(geom)
                if lat is None:
                    continue
                addr_parts = [
                    props.get("addr:housenumber"),
                    props.get("addr:street"),
                ]
                address = " ".join([p for p in addr_parts if p]) or props.get("address")
                if not address:
                    csv_row = id2addr.get(str(props.get("osm_id")))
                    if csv_row:
                        address = csv_row.get("address")
                entries.append({
                    "name": name,
                    "name_en": props.get("name:en"),
                    "category": category or layer,
                    "address": address,
                    "lat": round(lat, 6),
                    "lon": round(lon, 6),
                })

    add_from("points", ["amenity", "shop", "tourism", "man_made", "highway", "place"])
    add_from("multipolygons", ["amenity", "shop", "tourism", "building", "landuse",
                                "leisure", "natural", "boundary", "aeroway", "office", "historic"])
    add_from("lines", ["highway", "railway", "waterway"])

    entries.extend(address_entries)

    with open(f"{OUT_DIR}/search_index.json", "w", encoding="utf-8") as f:
        json.dump(entries, f, ensure_ascii=False, separators=(",", ":"))
    print(f"search_index: {len(entries)} entries")


if __name__ == "__main__":
    os.makedirs(OUT_DIR, exist_ok=True)

    convert_layer("multipolygons", "polygons")
    convert_layer("multilinestrings", "multilines")
    convert_layer("lines", "lines")
    convert_layer("points", "points")
    build_search_index()
