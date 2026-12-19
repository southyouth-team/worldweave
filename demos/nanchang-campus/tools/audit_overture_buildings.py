#!/usr/bin/env python3
"""Create a reproducible QA inventory for downloaded Overture building candidates."""
from __future__ import annotations
import csv, json
from collections import Counter
import hashlib
from datetime import datetime, timezone
from pathlib import Path
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[1]
GIS = ROOT / "public" / "data" / "gis"
CANDIDATES = GIS / "candidates"
INPUTS = {"building": CANDIDATES / "overture-buildings.geojson",
          "building_part": CANDIDATES / "overture-building-parts.geojson"}

def load_collection(path):
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("type") != "FeatureCollection":
        raise ValueError(f"{path.name} is not a GeoJSON FeatureCollection")
    return data.get("features", [])

def first_value(props, *keys):
    for key in keys:
        value = props.get(key)
        if value not in (None, "", [], {}):
            return value
    return None

def source_names(props):
    values = []
    for item in props.get("sources") or []:
        if isinstance(item, dict):
            values.append(str(item.get("dataset") or item.get("property") or "unknown"))
        else:
            values.append(str(item))
    return values

def main():
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "scope": "Overture candidates intersecting the Round 6 OSM campus-area candidate",
        "warning": "Triage only; no positional accuracy, building identity, completeness, or official boundary is certified.",
        "layers": {}
    }
    csv_rows = []
    layer_ids = {}
    layer_parent_ids = {}
    for kind, path in INPUTS.items():
        features = load_collection(path)
        if features is None:
            report["layers"][kind] = {"status": "not_downloaded", "count": 0}
            continue
        ids, sources, classes, geometry_hashes = Counter(), Counter(), Counter(), Counter()
        referenced_parent_ids = set()
        height_present = floors_present = invalid = empty = 0
        areas, parent_ids = [], set()
        for feature in features:
            props = feature.get("properties") or {}
            fid = feature.get("id") or props.get("id")
            if fid:
                ids[str(fid)] += 1
            sources.update(source_names(props))
            classes[str(first_value(props, "class", "subtype", "type") or "unknown")] += 1
            height = first_value(props, "height", "roof_height")
            floors = first_value(props, "num_floors", "num_floors_underground")
            height_present += height is not None
            floors_present += floors is not None
            parent = props.get("building_id")
            if parent:
                parent_ids.add(str(parent))
                referenced_parent_ids.add(str(parent))
            area = None
            bounds = None
            if feature.get("geometry"):
                try:
                    geom = shape(feature["geometry"])
                    if geom.is_empty:
                        empty += 1
                    elif not geom.is_valid:
                        invalid += 1
                    else:
                        area = float(geom.area)
                        geometry_hashes[hashlib.sha1(geom.normalize().wkb).hexdigest()] += 1
                        bounds = [float(v) for v in geom.bounds]
                        areas.append(area)
                except Exception:
                    invalid += 1
            csv_rows.append({
                "feature_type": kind, "feature_id": fid or "",
                "building_id": parent or "",
                "name": first_value(props, "names", "name") or "",
                "class": first_value(props, "class", "subtype", "type") or "",
                "height_source_value": height if height is not None else "",
                "num_floors_source_value": floors if floors is not None else "",
                "sources": ";".join(source_names(props)),
                "area_degrees_squared": area if area is not None else "",
                "bounds_wgs84": json.dumps(bounds) if bounds else "",
                "review_status": props.get("review_status", "")
            })
        report["layers"][kind] = {
            "status": "downloaded", "count": len(features),
            "unique_feature_ids": len(ids),
            "duplicate_id_records": sum(n - 1 for n in ids.values() if n > 1),
            "exact_duplicate_geometry_records": sum(n - 1 for n in geometry_hashes.values() if n > 1),
            "invalid_geometry_count": invalid, "empty_geometry_count": empty,
            "source_frequency": dict(sources), "class_frequency": dict(classes),
            "features_with_source_height": height_present,
            "features_with_source_floor_count": floors_present,
            "building_parent_ids_referenced": len(parent_ids) if kind == "building_part" else None,
            "area_degrees_squared_min": min(areas) if areas else None,
            "area_degrees_squared_max": max(areas) if areas else None,
            "height_policy": "source values only; missing heights are not inferred"
        }
        layer_ids[kind] = set(ids)
        layer_parent_ids[kind] = referenced_parent_ids
    if "building_part" in layer_parent_ids and "building" in layer_ids:
        parent_ids = layer_parent_ids["building_part"]
        known_building_ids = layer_ids["building"]
        report["building_part_parent_linkage"] = {
            "parts_with_parent_id": len(parent_ids),
            "parent_ids_matching_downloaded_buildings": len(parent_ids & known_building_ids),
            "orphan_parent_ids": sorted(parent_ids - known_building_ids),
            "note": "Only compares IDs in this clipped download; missing parents may exist outside the download bbox or be absent from this release."
        }
    if csv_rows:
        with (GIS / "overture-building-review.csv").open("w", newline="", encoding="utf-8-sig") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(csv_rows[0]))
            writer.writeheader()
            writer.writerows(csv_rows)
    (GIS / "overture-qa-report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    lines = ["# Overture 建筑候选 QA 清单", "",
             f"- 生成时间：{report['generated_at']}",
             "- 范围：与 Round 6 OSM 校园范围候选相交的数据",
             "- 声明：仅用于候选数据分诊，不证明位置精度、建筑身份、完整性或官方边界。", ""]
    for kind, stats in report["layers"].items():
        lines.extend([f"## {kind}", ""])
        if stats["status"] != "downloaded":
            lines.extend(["尚未下载。", ""])
            continue
        for label, key in [
            ("要素数", "count"), ("唯一 ID 数", "unique_feature_ids"),
            ("重复 ID 记录", "duplicate_id_records"), ("完全重复几何记录", "exact_duplicate_geometry_records"), ("无效几何", "invalid_geometry_count"),
            ("空几何", "empty_geometry_count"), ("含来源高度值", "features_with_source_height"),
            ("含来源楼层值", "features_with_source_floor_count")]:
            lines.append(f"- {label}：{stats[key]}")
        lines.append(f"- 来源分布：{json.dumps(stats['source_frequency'], ensure_ascii=False)}")
        lines.append(f"- 分类分布：{json.dumps(stats['class_frequency'], ensure_ascii=False)}")
        lines.append("")
    if csv_rows:
        lines.extend(["## 逐要素复核表", "", "CSV：overture-building-review.csv", ""])
    (GIS / "OVERTURE_QA_REPORT.md").write_text("\n".join(lines), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    print(f"Wrote QA report under {GIS}")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
