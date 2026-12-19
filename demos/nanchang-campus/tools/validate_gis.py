#!/usr/bin/env python3
"""Validate the candidate GeoJSON layers used by the Nanchang campus demo.

No geometry is repaired or inferred. This is a structural QA gate only.
Run from the repository root:
  python demos/nanchang-campus/tools/validate_gis.py
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "public" / "data" / "gis" / "candidates"
LAYERS = {
    "round6-campus-boundary.geojson": {"Polygon", "MultiPolygon"},
    "round6-buildings.geojson": {"Polygon", "MultiPolygon"},
    "roads.geojson": {"LineString", "MultiLineString"},
    "water.geojson": {"Polygon", "MultiPolygon", "LineString", "MultiLineString"},
    "sports.geojson": {"Polygon", "MultiPolygon", "LineString", "MultiLineString"},
    "pois.geojson": {"Point", "MultiPoint"},
    "greenery.geojson": {"Polygon", "MultiPolygon"},
    "overture-buildings.geojson": {"Polygon", "MultiPolygon"},
    "overture-building-parts.geojson": {"Polygon", "MultiPolygon"},
}


def positions(value):
    if not isinstance(value, list):
        return
    if len(value) >= 2 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in value[:2]):
        yield value
        return
    for child in value:
        yield from positions(child)


def rings(geometry):
    kind, coords = geometry["type"], geometry.get("coordinates")
    if kind == "Polygon":
        return coords or []
    if kind == "MultiPolygon":
        return [ring for polygon in (coords or []) for ring in polygon]
    return []


def validate(path, allowed):
    errors = []
    if not path.exists():
        return 0, ["file missing"]
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        return 0, [f"invalid JSON: {exc}"]
    if data.get("type") != "FeatureCollection" or not isinstance(data.get("features"), list):
        return 0, ["root must be a GeoJSON FeatureCollection with a features array"]
    features = data["features"]
    for index, feature in enumerate(features):
        geometry = feature.get("geometry") if isinstance(feature, dict) else None
        if not isinstance(geometry, dict):
            errors.append(f"feature[{index}]: missing geometry")
            continue
        kind = geometry.get("type")
        if kind not in allowed:
            errors.append(f"feature[{index}]: unexpected geometry type {kind!r}")
        coords = geometry.get("coordinates")
        pts = list(positions(coords))
        if not pts:
            errors.append(f"feature[{index}]: no coordinate positions")
        for point in pts:
            lon, lat = point[0], point[1]
            if not math.isfinite(lon) or not math.isfinite(lat):
                errors.append(f"feature[{index}]: non-finite coordinate")
                break
            if not (-180 <= lon <= 180 and -90 <= lat <= 90):
                errors.append(f"feature[{index}]: coordinate outside WGS84 lon/lat range")
                break
            if not (100 <= lon <= 130 and 15 <= lat <= 55):
                errors.append(f"feature[{index}]: coordinate outside broad China sanity bounds")
                break
        for ring_index, ring in enumerate(rings(geometry)):
            if len(ring) < 4:
                errors.append(f"feature[{index}] ring[{ring_index}]: fewer than 4 positions")
            elif ring[0][:2] != ring[-1][:2]:
                errors.append(f"feature[{index}] ring[{ring_index}]: ring is not closed")
    return len(features), errors


def main():
    failed = False
    print(f"GIS candidate validation: {ROOT}")
    for filename, allowed in LAYERS.items():
        if filename.startswith("overture-") and not (ROOT / filename).exists():
            print(f"SKIP  {filename}: not downloaded yet")
            continue
        count, errors = validate(ROOT / filename, allowed)
        status = "FAIL" if errors else ("EMPTY" if count == 0 else "OK")
        print(f"{status:5} {filename}: {count} feature(s)")
        for error in errors:
            print(f"       - {error}")
        failed |= bool(errors)
    print("NOTE: structural validation only; this does not establish positional accuracy, topology, ownership, or building identity.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
