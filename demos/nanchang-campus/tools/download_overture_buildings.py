#!/usr/bin/env python3
"""Download Overture building footprints for the Nanchang campus Demo AOI.

Run from any working directory:
  python -m pip install overturemaps shapely
  python demos/nanchang-campus/tools/download_overture_buildings.py

The study bbox is only a download window. The Round 6 OSM college-area polygon
is used as a candidate filter, not as an official surveyed campus boundary.
"""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import urllib.request
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GIS = ROOT / "public" / "data" / "gis"
BOUNDARY = GIS / "candidates" / "round6-campus-boundary.geojson"
BBOX_BUFFER_DEGREES = 0.0008  # small retrieval margin around the candidate boundary


def main() -> int:
    try:
        from shapely.geometry import shape, mapping
        from shapely.ops import unary_union
    except ImportError:
        print("Install dependencies: python -m pip install overturemaps shapely", file=sys.stderr)
        return 2

    if not BOUNDARY.exists():
        print(f"Missing candidate boundary: {BOUNDARY}", file=sys.stderr)
        return 2

    boundary_doc = json.loads(BOUNDARY.read_text(encoding="utf-8"))
    geometries = [
        shape(feature["geometry"])
        for feature in boundary_doc.get("features", [])
        if feature.get("geometry")
    ]
    if not geometries:
        print("Candidate boundary contains no usable geometry.", file=sys.stderr)
        return 2
    campus_candidate = unary_union(geometries)
    min_lon, min_lat, max_lon, max_lat = campus_candidate.bounds
    buffer = BBOX_BUFFER_DEGREES
    bbox = (min_lon - buffer, min_lat - buffer, max_lon + buffer, max_lat + buffer)

    output_dir = GIS / "candidates"
    output_dir.mkdir(parents=True, exist_ok=True)
    results = []
    latest_release = None
    try:
        with urllib.request.urlopen("https://stac.overturemaps.org/catalog.json", timeout=12) as response:
            latest_release = json.loads(response.read().decode("utf-8")).get("latest")
    except Exception as exc:
        print(f"Could not resolve Overture release metadata directly; CLI will still resolve latest: {exc}", file=sys.stderr)

    with tempfile.TemporaryDirectory(prefix="worldweave-overture-") as temp_dir:
        for feature_type, filename in (
            ("building", "overture-buildings.geojson"),
            ("building_part", "overture-building-parts.geojson"),
        ):
            raw_file = Path(temp_dir) / f"{feature_type}.geojson"
            command = [
                "overturemaps", "download",
                f"--bbox={','.join(f'{value:.7f}' for value in bbox)}",
                "-f", "geojson",
                f"--type={feature_type}",
                "-o", str(raw_file),
            ]
            print("Running:", " ".join(command), flush=True)
            completed = subprocess.run(command, check=False)
            if completed.returncode != 0:
                print(f"Overture download failed: {feature_type}", file=sys.stderr)
                return completed.returncode or 1

            raw = json.loads(raw_file.read_text(encoding="utf-8"))
            kept = []
            rejected = Counter()
            seen_ids = set()
            source_counts = Counter()
            for feature in raw.get("features", []):
                geometry_json = feature.get("geometry")
                if not geometry_json:
                    rejected["missing_geometry"] += 1
                    continue
                try:
                    geometry = shape(geometry_json)
                    if geometry.is_empty:
                        rejected["empty_geometry"] += 1
                        continue
                    if not geometry.is_valid:
                        rejected["invalid_geometry"] += 1
                        continue
                    if not geometry.intersects(campus_candidate):
                        rejected["outside_candidate_scope"] += 1
                        continue
                except Exception:
                    rejected["geometry_parse_error"] += 1
                    continue

                feature_id = feature.get("id")
                if feature_id and feature_id in seen_ids:
                    rejected["duplicate_feature_id"] += 1
                    continue
                if feature_id:
                    seen_ids.add(feature_id)

                properties = dict(feature.get("properties") or {})
                source_list = properties.get("sources") or []
                for source in source_list:
                    if isinstance(source, dict):
                        source_counts[str(source.get("dataset") or source.get("property") or "unknown")] += 1
                    else:
                        source_counts[str(source)] += 1
                properties.update({
                    "review_status": "candidate_requires_visual_and_source_review",
                    "campus_scope": "nanchang_gong_demo_contiguous_physical_campus",
                    "georeference_status": "source_native_overture_geometry",
                    "height_status": "source_value_only_no_inference",
                    "overture_feature_type": feature_type,
                })
                kept.append({
                    "type": "Feature",
                    "id": feature_id,
                    "geometry": mapping(geometry),
                    "properties": properties,
                })

            destination = output_dir / filename
            destination.write_text(
                json.dumps({
                    "type": "FeatureCollection",
                    "name": destination.stem,
                    "features": kept,
                }, ensure_ascii=False, separators=(",", ":")),
                encoding="utf-8",
            )
            results.append({
                "type": feature_type,
                "bbox_features": len(raw.get("features", [])),
                "intersecting_candidates": len(kept),
                "rejected": dict(rejected),
                "source_record_counts": dict(source_counts),
                "output": f"candidates/{filename}",
            })

    metadata = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source": "Overture Maps Buildings theme via official overturemaps Python CLI",
        "source_docs": [
            "https://docs.overturemaps.org/getting-data/",
            "https://docs.overturemaps.org/getting-data/overturemaps-py/",
            "https://docs.overturemaps.org/guides/buildings/",
        ],
        "release": latest_release,
        "release_selection": "latest release resolved by Overture client at runtime; release field is read independently from Overture STAC when reachable",
        "study_bbox_wgs84": list(bbox),
        "bbox_method": "candidate boundary bounds plus a fixed 0.0008 degree retrieval margin",
        "boundary_filter": "Round 6 merged OSM college-area candidate; not an official surveyed boundary",
        "results": results,
        "quality_policy": [
            "building and building_part remain separate to avoid double extrusion",
            "all features remain candidates pending visual/source QA",
            "download counts include bbox records, retained spatial candidates, rejection reasons, and source-record frequencies",
            "source-provided height attributes are preserved; missing heights are not inferred",
            "retain source attribution and review ODbL obligations before redistribution",
        ],
    }
    (GIS / "overture-download-metadata.json").write_text(
        json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(metadata, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
