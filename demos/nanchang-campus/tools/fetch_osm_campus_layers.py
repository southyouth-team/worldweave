#!/usr/bin/env python3
"""Fetch and classify current OpenStreetMap campus features for the Nanchang demo.

The campus polygon is used only as a QA/clip mask. Output remains candidate data;
nothing is promoted to survey-grade or authoritative campus geometry.
"""
from __future__ import annotations
import json, os, sys, time, urllib.parse, urllib.request
from pathlib import Path

try:
    import osm2geojson
    from shapely.geometry import shape, mapping
    from shapely.ops import unary_union
except ImportError as exc:
    raise SystemExit("Install dependencies: pip install osm2geojson shapely") from exc

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public/data/gis"
CANDIDATES = DATA / "candidates"
BOUNDARY_FILE = CANDIDATES / "round6-campus-boundary.geojson"
OUT = CANDIDATES
OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.nchc.org.tw/api/interpreter",
]

def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))

def fetch_overpass(query):
    body = urllib.parse.urlencode({"data": query}).encode()
    last = None
    for endpoint in OVERPASS_ENDPOINTS:
        for attempt in range(3):
            try:
                req = urllib.request.Request(endpoint, data=body, headers={
                    "User-Agent": "WorldWeave-NanchangCampusDemo/1.0 (OSM data QA)"
                })
                with urllib.request.urlopen(req, timeout=240) as response:
                    return json.loads(response.read().decode("utf-8"))
            except Exception as exc:
                last = exc
                time.sleep(2 + attempt * 3)
    raise RuntimeError(f"All Overpass endpoints failed: {last}")

def main():
    boundary_fc = read_json(BOUNDARY_FILE)
    boundary = unary_union([shape(f["geometry"]) for f in boundary_fc["features"]])
    minx, miny, maxx, maxy = boundary.bounds
    # Small query buffer catches edge-crossing features before clipping.
    pad = 0.00035
    bbox = (miny-pad, minx-pad, maxy+pad, maxx+pad)
    south, west, north, east = bbox
    query = f"""[out:json][timeout:180];
(
  way["building"]({south},{west},{north},{east});
  relation["building"]({south},{west},{north},{east});
  way["highway"]({south},{west},{north},{east});
  way["natural"="water"]({south},{west},{north},{east});
  way["waterway"]({south},{west},{north},{east});
  way["leisure"~"pitch|sports_centre|track"]({south},{west},{north},{east});
  way["landuse"~"grass|forest|meadow|recreation_ground|village_green"]({south},{west},{north},{east});
  way["natural"~"wood|grassland|scrub"]({south},{west},{north},{east});
  way["leisure"~"park|garden"]({south},{west},{north},{east});
  node["amenity"]({south},{west},{north},{east});
  node["tourism"]({south},{west},{north},{east});
  node["building"]({south},{west},{north},{east});
);
out body geom;
"""
    raw = fetch_overpass(query)
    (DATA / "osm-live-overpass-raw.json").write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    fc = osm2geojson.json2geojson(raw)
    groups = {k: [] for k in ["buildings","roads","water","sports","greenery","pois"]}
    rejected = 0
    for feature in fc.get("features", []):
        geom = feature.get("geometry")
        props = feature.get("properties") or {}
        if not geom:
            continue
        try:
            g = shape(geom)
            if g.is_empty or not g.is_valid:
                g = g.buffer(0)
            clipped = g.intersection(boundary)
            if clipped.is_empty:
                continue
            # Preserve original tags and OSM identity; mark every result as a candidate.
            def emit(geom_part):
                if geom_part.is_empty or geom_part.geom_type not in ("Polygon","MultiPolygon","LineString","MultiLineString","Point"):
                    return
                p = dict(props)
                p.update({
                    "source": "OpenStreetMap Overpass live query",
                    "review_status": "candidate_requires_visual_ground_truth_check",
                    "clip_status": "intersected_with_osm_institution_area_candidate",
                    "license": "ODbL",
                })
                groups[target].append({"type":"Feature","geometry":mapping(geom_part),"properties":p})
            target = None
            if props.get("building") and clipped.geom_type in ("Polygon","MultiPolygon"):
                target = "buildings"
            elif props.get("highway") and clipped.geom_type in ("LineString","MultiLineString"):
                target = "roads"
            elif (props.get("natural") == "water" or props.get("waterway") or props.get("landuse") == "reservoir") and clipped.geom_type in ("Polygon","MultiPolygon","LineString","MultiLineString"):
                target = "water"
            elif props.get("leisure") in ("pitch","sports_centre","track") and clipped.geom_type in ("Polygon","MultiPolygon","LineString","MultiLineString"):
                target = "sports"
            elif (props.get("landuse") in ("grass","forest","meadow","recreation_ground","village_green") or props.get("natural") in ("wood","grassland","scrub") or props.get("leisure") in ("park","garden")) and clipped.geom_type in ("Polygon","MultiPolygon"):
                target = "greenery"
            elif clipped.geom_type == "Point" and any(k in props for k in ("amenity","tourism","building")):
                target = "pois"
            if target:
                emit(clipped)
        except Exception:
            rejected += 1
    for name, features in groups.items():
        path = OUT / f"osm-live-{name}.geojson"
        payload = {"type":"FeatureCollection","name":f"osm-live-{name}-candidate","features":features}
        path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",",":")), encoding="utf-8")
    meta = {
        "source":"OpenStreetMap Overpass API",
        "queried_at_utc":time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "query_bbox_wgs84":[west,south,east,north],
        "clip_mask":"round6-campus-boundary.geojson",
        "clip_mask_status":"OSM institution-area candidate; not official survey boundary",
        "counts":{k:len(v) for k,v in groups.items()},
        "rejected_or_unprocessed":rejected,
        "license":"ODbL",
        "status":"candidate_data_requires_visual_review",
    }
    (DATA / "osm-live-download-metadata.json").write_text(json.dumps(meta,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps(meta,ensure_ascii=False,indent=2))

if __name__ == "__main__":
    main()
