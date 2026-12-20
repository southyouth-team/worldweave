#!/usr/bin/env python3
"""Overture Maps third-party validation of registered-campus-v1 footprints (2026-12-20).

Read-only against demo data. Reads local-coordinate GeoJSON written by
project_overture.mjs (which reuses demos/nanchang-campus/src/data/coordinates.js)
and writes CSV/JSON artifacts next to this script.

Data: Overture Maps release 2026-12-16.0 (ODbL 1.0; sources: east_asian_buildings
CC-BY-4.0 DOI 10.5281/zenodo.8174931 and OpenStreetMap ODbL 1.0 snapshot 2026-11-29).
"""
from __future__ import annotations

import csv
import json
import math
import statistics
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from shapely import make_valid
from shapely.geometry import shape
from shapely.ops import unary_union

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
REG_PATH = ROOT / "src/data/registered-campus-v1/named-building-footprints-2026.geojson"
OSM_DIR = HERE.parent / "2026-12-20-osm"

BUILDING_KINDS = {"academic", "dorm", "dining", "service", "culture", "admin", "library", "building", "sports"}
OPEN_KINDS = {"plaza", "sports-field", "gate"}

RELIABLE_CRITERIA = {
    "kind": "building-like (exclude plaza, sports-field, gate)",
    "group_area_min_m2": 300,
    "area_ratio_reg_over_group_max": 5,
    "group_containment_min": 0.5,
}


def load_fc(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def valid(g):
    return g if g.is_valid else make_valid(g)


def r(v, d=2):
    if v is None:
        return None
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    return round(float(v), d)


def poly_metrics(a, b):
    inter = a.intersection(b).area
    union = a.union(b).area
    return {
        "intersection_m2": inter,
        "union_m2": union,
        "iou": inter / union if union > 0 else 0.0,
        "overlap_of_a": inter / a.area if a.area > 0 else 0.0,
        "overlap_of_b": inter / b.area if b.area > 0 else 0.0,
    }


def mar_orientation(g):
    """Minimum-area-rectangle long-axis orientation (deg, x-east/y-south frame, mod 180, [-90,90))."""
    rect = g.minimum_rotated_rectangle
    pts = list(rect.exterior.coords)
    edges = []
    for i in range(len(pts) - 1):
        dx = pts[i + 1][0] - pts[i][0]
        dy = pts[i + 1][1] - pts[i][1]
        edges.append((math.hypot(dx, dy), math.atan2(dy, dx)))
    edges.sort(reverse=True)
    long_len, ang = edges[0]
    short_len = max(edges[-1][0], 1e-9)
    deg = math.degrees(ang)
    deg = ((((deg + 90) % 180) + 180) % 180) - 90
    return {
        "long_axis_deg": deg,
        "long_side_m": long_len,
        "short_side_m": short_len,
        "aspect_ratio": long_len / short_len,
    }


def angle_diff(a, b):
    d = abs(((a - b) % 180 + 180) % 180)
    if d > 90:
        d = 180 - d
    return d


def pct(sorted_vals, q):
    if not sorted_vals:
        return None
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    pos = (len(sorted_vals) - 1) * q
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return sorted_vals[lo]
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (pos - lo)


def dist_stats(vals):
    if not vals:
        return None
    s = sorted(vals)
    mean = statistics.mean(s)
    return {
        "n": len(s),
        "min": r(s[0]),
        "p25": r(pct(s, 0.25)),
        "median": r(statistics.median(s)),
        "p75": r(pct(s, 0.75)),
        "p90": r(pct(s, 0.90)),
        "max": r(s[-1]),
        "mean": r(mean),
        "rms": r(math.sqrt(sum(v * v for v in s) / len(s))),
    }


def fit_translation(pairs):
    src = np.array([p[0] for p in pairs], dtype=float)
    dst = np.array([p[1] for p in pairs], dtype=float)
    d = dst - src
    dx, dy = d.mean(axis=0)
    res = np.linalg.norm(d - np.array([dx, dy]), axis=1)
    return {
        "dx": dx, "dy": dy, "magnitude": math.hypot(dx, dy),
        "residuals_m": res.tolist(),
        "rmse": float(np.sqrt((res ** 2).mean())),
        "mean_residual": float(res.mean()),
        "max_residual": float(res.max()),
    }


def fit_similarity(pairs):
    """2D similarity mapping src (registered) -> dst (Overture): [X;Y] = [[a,-b],[b,a]][x;y] + [tx;ty]."""
    src = np.array([p[0] for p in pairs], dtype=float)
    dst = np.array([p[1] for p in pairs], dtype=float)
    ms, md = src.mean(0), dst.mean(0)
    p, q = src - ms, dst - md
    denom = float((p * p).sum())
    a = float((p[:, 0] * q[:, 0] + p[:, 1] * q[:, 1]).sum() / denom)
    b = float((p[:, 0] * q[:, 1] - p[:, 1] * q[:, 0]).sum() / denom)
    R = np.array([[a, -b], [b, a]])
    t = md - R @ ms
    res = np.linalg.norm(src @ R.T + t - dst, axis=1)
    scale = math.hypot(a, b)
    rot = math.degrees(math.atan2(b, a))
    return {
        "matrix": {"a": a, "b": b, "c": -b, "d": a, "tx": float(t[0]), "ty": float(t[1])},
        "scale": scale,
        "rotation_deg": rot,
        "rotation_mapview_note": "local frame x=east,y=south; positive atan2(b,a) = clockwise on north-up map",
        "tx": float(t[0]), "ty": float(t[1]),
        "residuals_m": res.tolist(),
        "rmse": float(np.sqrt((res ** 2).mean())),
        "mean_residual": float(res.mean()),
        "max_residual": float(res.max()),
    }


def fit_affine(pairs):
    src = np.array([p[0] for p in pairs], dtype=float)
    dst = np.array([p[1] for p in pairs], dtype=float)
    A = np.column_stack([src, np.ones(len(src))])
    coef, _, rank, sv = np.linalg.lstsq(A, dst, rcond=None)
    pred = A @ coef
    res = np.linalg.norm(pred - dst, axis=1)
    M = coef[:2].T
    t = coef[2]
    e1, e2 = M[:, 0], M[:, 1]
    sx, sy = float(np.linalg.norm(e1)), float(np.linalg.norm(e2))
    ang_between = math.degrees(math.acos(max(-1.0, min(1.0, float(e1 @ e2) / (sx * sy)))))
    return {
        "matrix": {"a": float(M[0, 0]), "b": float(M[0, 1]), "c": float(M[1, 0]), "d": float(M[1, 1]),
                   "tx": float(t[0]), "ty": float(t[1])},
        "rank": int(rank),
        "singular_values": [float(v) for v in sv],
        "col_x_scale": sx, "col_y_scale": sy,
        "col_x_angle_deg": math.degrees(math.atan2(e1[1], e1[0])),
        "col_y_angle_deg": math.degrees(math.atan2(e2[1], e2[0])),
        "col_angle_between_deg": ang_between,
        "residuals_m": res.tolist(),
        "rmse": float(np.sqrt((res ** 2).mean())),
        "mean_residual": float(res.mean()),
        "max_residual": float(res.max()),
    }


def main():
    log_lines = []

    def log(*a):
        s = " ".join(str(x) for x in a)
        print(s, flush=True)
        log_lines.append(s)

    # ------------------------------------------------------------------
    # Load inputs
    # ------------------------------------------------------------------
    reg_fc = load_fc(REG_PATH)
    registered = []
    for f in reg_fc["features"]:
        p = f["properties"]
        g = valid(shape(f["geometry"]))
        registered.append({"p": p, "g": g, "id": p["id"], "name": p["name"], "kind": p["kind"]})

    boundary_fc = load_fc(HERE / "demo-campus-boundary-local-2026-12-20.geojson")
    boundary = unary_union([valid(shape(f["geometry"])) for f in boundary_fc["features"]])

    ov_fc = load_fc(HERE / "overture-buildings-local-2026-12-20.geojson")
    overture_all = []
    for f in ov_fc["features"]:
        g = valid(shape(f["geometry"]))
        srcs = f["properties"].get("sources") or []
        src0 = srcs[0] if srcs else {}
        overture_all.append({
            "id": f["id"], "f": f, "g": g,
            "resource": src0.get("resource"), "provider": src0.get("provider"),
            "dataset": src0.get("dataset"), "license": src0.get("license"),
            "source_version": src0.get("version"), "record_id": src0.get("record_id"),
            "area": g.area, "centroid": g.centroid,
        })
    overture_parts = load_fc(HERE / "overture-building-parts-local-2026-12-20.geojson")["features"]
    water_fc = load_fc(HERE / "overture-water-local-2026-12-20.geojson")
    handdrawn_water_fc = load_fc(HERE / "handdrawn-context-water-local-2026-12-20.geojson")
    extract_meta = json.loads((HERE / "raw/overture-extract-metadata.json").read_text(encoding="utf-8"))

    # OSM validation outputs (for direct OSM-vs-Overture comparison; optional)
    osm_local_path = OSM_DIR / "osm-buildings-local-2026-12-20.geojson"
    osm_water_path = OSM_DIR / "osm-water-local-2026-12-20.geojson"
    osm_buildings = []
    if osm_local_path.exists():
        for f in load_fc(osm_local_path)["features"]:
            g = valid(shape(f["geometry"]))
            osm_buildings.append({"f": f, "g": g, "osm_id": f["properties"].get("osm_id"),
                                  "name": f["properties"].get("name"), "area": g.area, "centroid": g.centroid})

    # ------------------------------------------------------------------
    # Boundary + Overture inside/outside classification
    # ------------------------------------------------------------------
    inside = []
    for o in overture_all:
        c = o["centroid"]
        inter_frac = o["g"].intersection(boundary).area / o["area"] if o["area"] > 0 else 0.0
        o["inside_centroid"] = bool(boundary.contains(c))
        o["intersection_with_boundary_frac"] = inter_frac
        o["inside_boundary"] = o["inside_centroid"]  # no building straddles the boundary (checked below)
        if o["inside_boundary"]:
            inside.append(o)

    n_straddle = sum(
        1 for o in overture_all
        if (not o["inside_centroid"]) and o["intersection_with_boundary_frac"] > 0.01
    )
    inside_union = unary_union([o["g"] for o in inside])
    inside_area_sum = sum(o["area"] for o in inside)
    by_source_inside = {}
    for o in inside:
        key = o["resource"]
        d = by_source_inside.setdefault(key, {"count": 0, "area_m2": 0.0, "union_area_m2": 0.0})
        d["count"] += 1
        d["area_m2"] += o["area"]
    for key in by_source_inside:
        geoms = [o["g"] for o in inside if o["resource"] == key]
        by_source_inside[key]["union_area_m2"] = unary_union(geoms).area
        # add other source metadata present in this group
        sample = next(o for o in inside if o["resource"] == key)
        by_source_inside[key].update({
            "dataset": sample["dataset"], "license": sample["license"],
            "source_version": sample["source_version"], "provider": sample["provider"],
        })

    buckets = [(0, 100), (100, 300), (300, 500), (500, 1000), (1000, 2000), (2000, 5000), (5000, float("inf"))]
    size_buckets = []
    for lo, hi in buckets:
        geoms = [o["g"] for o in inside if lo <= o["area"] < hi]
        size_buckets.append({
            "min_m2": lo, "max_m2": None if hi == float("inf") else hi,
            "count": len(geoms), "area_m2": r(sum(g.area for g in geoms), 1),
        })

    # attribute availability (bbox-wide and inside-campus)
    def attr_summary(feats):
        n = len(feats)
        named = sum(1 for f in feats if f["properties"].get("names"))
        has_class = sum(1 for f in feats if f["properties"].get("class"))
        has_h = sum(1 for f in feats if f["properties"].get("height") is not None)
        has_hmin = sum(1 for f in feats if f["properties"].get("min_height") is not None)
        has_fl = sum(1 for f in feats if f["properties"].get("num_floors") is not None)
        has_parts = sum(1 for f in feats if f["properties"].get("has_parts"))
        has_conf = sum(1 for f in feats if any((s or {}).get("confidence") is not None for s in (f["properties"].get("sources") or [])))
        names_sample = sorted({(f["properties"].get("names") or {}).get("primary") for f in feats if f["properties"].get("names")})[:40]
        return {"count": n, "with_names": named, "with_class_subtype": has_class,
                "with_height": has_h, "with_min_height": has_hmin, "with_num_floors": has_fl,
                "has_parts_true": has_parts, "with_source_confidence": has_conf,
                "names_sample": names_sample}

    overture_attr_bbox = attr_summary([o["f"] for o in overture_all])
    overture_attr_inside = attr_summary([o["f"] for o in inside])

    source_counts_bbox = {}
    for o in overture_all:
        key = f"{o['resource']}|{o['license']}|{o['source_version']}"
        source_counts_bbox[key] = source_counts_bbox.get(key, 0) + 1

    # ------------------------------------------------------------------
    # Registered-side precomputation
    # ------------------------------------------------------------------
    reg_total_area = sum(x["g"].area for x in registered)
    reg_area_prop_sum = sum(x["p"].get("area_m2_approx") or 0 for x in registered)
    for x in registered:
        x["area"] = x["g"].area
        x["centroid"] = x["g"].centroid
        x["mar"] = mar_orientation(x["g"])

    # ------------------------------------------------------------------
    # Matching: unique assignment of each Overture building -> registered footprint
    # ------------------------------------------------------------------
    for x in registered:
        x["assigned"] = []
        x["overlapping"] = []

    for o in inside:
        cands = []
        for x in registered:
            inter = o["g"].intersection(x["g"]).area
            if inter <= 1.0:
                continue
            x["overlapping"].append((o, inter))
            if x["g"].contains(o["centroid"]) or inter / o["area"] >= 0.5:
                cands.append((inter, x))
        if cands:
            cands.sort(key=lambda t: -t[0])
            inter, owner = cands[0]
            o["assigned_registered_id"] = owner["id"]
            o["assigned_registered_name"] = owner["name"]
            o["overlap_with_assigned_m2"] = inter
            o["overlap_frac_of_overture"] = inter / o["area"]
            o["overture_centroid_inside_assigned"] = bool(owner["g"].contains(o["centroid"]))
            owner["assigned"].append(o)
        else:
            o["assigned_registered_id"] = None
            o["assigned_registered_name"] = None
            o["overlap_with_assigned_m2"] = 0.0
            o["overlap_frac_of_overture"] = 0.0
            o["overture_centroid_inside_assigned"] = False

    # nearest registered for each Overture building inside boundary
    for o in inside:
        best = None
        for x in registered:
            d = o["centroid"].distance(x["centroid"])
            if best is None or d < best[0]:
                best = (d, x)
        o["nearest_registered_id"] = best[1]["id"]
        o["nearest_registered_name"] = best[1]["name"]
        o["nearest_registered_centroid_dist_m"] = best[0]
        # max-overlap registered
        best_ov = None
        for x in registered:
            if not o["g"].intersects(x["g"]):
                continue
            inter = o["g"].intersection(x["g"]).area
            if inter > 1.0 and (best_ov is None or inter > best_ov[0]):
                best_ov = (inter, x)
        o["max_overlap_registered_id"] = best_ov[1]["id"] if best_ov else None
        o["max_overlap_registered_name"] = best_ov[1]["name"] if best_ov else None
        o["max_overlap_m2"] = best_ov[0] if best_ov else 0.0
        o["max_overlap_frac"] = (best_ov[0] / o["area"]) if best_ov else 0.0

    # registered rows
    rows = []
    for x in registered:
        p = x["p"]
        g = x["g"]
        assigned = x["assigned"]
        n_ov = len(x["overlapping"])
        any_ov_area = sum(i for _, i in x["overlapping"])
        row = {
            "id": x["id"], "name": x["name"], "kind": x["kind"],
            "confidence": p.get("confidence"), "geometry_accuracy": p.get("geometry_accuracy"),
            "registered_area_m2": g.area,
            "registered_centroid": [x["centroid"].x, x["centroid"].y],
            "n_overture_overlapping": n_ov,
            "overlap_with_any_overture_m2": any_ov_area,
            "overlap_fraction_any": any_ov_area / g.area if g.area > 0 else None,
            "n_assigned": len(assigned),
            "group_area_m2": None, "area_ratio_reg_over_group": None,
            "group_centroid": None, "delta_overture_minus_reg": None, "centroid_dist_m": None,
            "intersection_m2": None, "iou": None, "overlap_of_group": None,
            "coverage_of_registered": None, "iou_nested_ceiling": None, "iou_over_ceiling": None,
            "reg_mar": x["mar"], "group_mar": None, "orientation_diff_deg": None,
            "group_n": len(assigned), "group_sources": sorted({o["resource"] for o in assigned}),
            "group_named": sum(1 for o in assigned if (o["f"]["properties"].get("names") or {}).get("primary")),
        }
        if assigned:
            ug = unary_union([o["g"] for o in assigned])
            gc = ug.centroid
            grp_area = sum(o["area"] for o in assigned)
            inter = g.intersection(ug).area
            union = g.union(ug).area
            ratio = g.area / grp_area if grp_area > 0 else None
            iou = inter / union if union > 0 else 0.0
            ceiling = (1.0 / ratio) if ratio else None  # max IoU if group were fully inside registered
            row.update({
                "group_area_m2": grp_area,
                "area_ratio_reg_over_group": ratio,
                "group_centroid": [gc.x, gc.y],
                "delta_overture_minus_reg": [gc.x - x["centroid"].x, gc.y - x["centroid"].y],
                "centroid_dist_m": math.hypot(gc.x - x["centroid"].x, gc.y - x["centroid"].y),
                "intersection_m2": inter, "iou": iou,
                "overlap_of_group": inter / grp_area if grp_area > 0 else None,
                "coverage_of_registered": inter / g.area if g.area > 0 else None,
                "iou_nested_ceiling": ceiling,
                "iou_over_ceiling": (iou / ceiling) if (ceiling and ceiling > 0) else None,
                "group_mar": mar_orientation(ug),
                "orientation_diff_deg": angle_diff(x["mar"]["long_axis_deg"], mar_orientation(ug)["long_axis_deg"]),
            })
        # nearest Overture centroid (inside boundary)
        best = min(((x["centroid"].distance(o["centroid"]), o) for o in inside), key=lambda t: t[0])
        row["nearest_overture_centroid_dist_m"] = best[0]
        row["nearest_overture_id"] = best[1]["id"]
        # registered centroid inside any overture building
        cont = [o for o in inside if o["g"].contains(x["centroid"])]
        row["registered_centroid_inside_overture"] = bool(cont)
        row["registered_centroid_inside_overture_ids"] = [o["id"] for o in cont]
        # reliable?
        reasons = []
        if p["kind"] not in BUILDING_KINDS:
            reasons.append("kind_open_or_gate")
        if not assigned:
            reasons.append("no_assigned_group")
        else:
            if row["group_area_m2"] < RELIABLE_CRITERIA["group_area_min_m2"]:
                reasons.append("group_area<300m2")
            if row["area_ratio_reg_over_group"] > RELIABLE_CRITERIA["area_ratio_reg_over_group_max"]:
                reasons.append("area_ratio>5")
            if row["overlap_of_group"] is not None and row["overlap_of_group"] < RELIABLE_CRITERIA["group_containment_min"]:
                reasons.append("group_containment<50%")
        row["reliable_pair"] = len(reasons) == 0
        row["reliable_exclusion_reasons"] = reasons
        rows.append(row)

    reliable = [row for row in rows if row["reliable_pair"]]

    # OSM-inside overlap per registered (for OSM vs Overture comparison)
    osm_inside = [o for o in osm_buildings if boundary.contains(o["centroid"])]
    osm_inside_union = unary_union([o["g"] for o in osm_inside]) if osm_inside else None
    for row, x in zip(rows, registered):
        row["overlap_with_osm_inside_m2"] = (
            x["g"].intersection(osm_inside_union).area if osm_inside_union is not None else None
        )

    # ------------------------------------------------------------------
    # Coverage summaries
    # ------------------------------------------------------------------
    def coverage_summary(overture_set, label):
        any_ov_ids = []
        for x in registered:
            tot = 0.0
            for o in overture_set:
                if x["g"].intersects(o["g"]):
                    tot += x["g"].intersection(o["g"]).area
            if tot > 1.0:
                any_ov_ids.append(x["id"])
        nearest = sorted(min(x["centroid"].distance(o["centroid"]) for o in overture_set) for x in registered)
        centroid_in = sum(1 for x in registered if any(o["g"].contains(x["centroid"]) for o in overture_set))
        return {
            "label": label,
            "overture_building_count": len(overture_set),
            "overture_area_m2": sum(o["area"] for o in overture_set),
            "registered_with_any_overlap": len(any_ov_ids),
            "registered_with_any_overlap_ids": any_ov_ids,
            "registered_centroid_inside_overture": centroid_in,
            "nearest_centroid_lt30m": sum(1 for d in nearest if d < 30),
            "nearest_centroid_lt50m": sum(1 for d in nearest if d < 50),
            "nearest_centroid_median_m": statistics.median(nearest),
            "nearest_centroid": dist_stats(nearest),
        }

    cov_overture = coverage_summary(inside, "Overture buildings inside boundary")
    cov_osm = coverage_summary(osm_inside, "OSM buildings inside boundary")

    by_kind = {}
    for x, row in zip(registered, rows):
        d = by_kind.setdefault(x["kind"], {"total": 0, "any_overlap": 0, "assigned_group": 0, "reliable": 0, "zero_overlap": 0})
        d["total"] += 1
        if row["overlap_with_any_overture_m2"] > 1:
            d["any_overlap"] += 1
        else:
            d["zero_overlap"] += 1
        if row["n_assigned"] > 0:
            d["assigned_group"] += 1
        if row["reliable_pair"]:
            d["reliable"] += 1

    zero_overlap_rows = [
        {
            "id": row["id"], "name": row["name"], "kind": row["kind"],
            "area_m2": r(row["registered_area_m2"], 1),
            "nearest_overture_centroid_dist_m": r(row["nearest_overture_centroid_dist_m"], 1),
            "nearest_overture_id": row["nearest_overture_id"],
        }
        for row in rows if row["overlap_with_any_overture_m2"] <= 1
    ]

    assigned_overture = [o for o in inside if o["assigned_registered_id"]]
    unassigned_overture = [o for o in inside if not o["assigned_registered_id"]]
    unassigned_large = sorted(
        [o for o in unassigned_overture if o["area"] >= 300], key=lambda o: -o["area"]
    )
    unassigned_summary = {
        "total_unassigned": len(unassigned_overture),
        "unassigned_area_m2": sum(o["area"] for o in unassigned_overture),
        "unassigned_lt300_count": sum(1 for o in unassigned_overture if o["area"] < 300),
        "unassigned_ge300_count": len(unassigned_large),
        "unassigned_ge300_area_m2": sum(o["area"] for o in unassigned_large),
        "unassigned_ge300": [
            {
                "overture_id": o["id"], "source": o["resource"],
                "area_m2": r(o["area"], 1),
                "centroid": [r(o["centroid"].x, 1), r(o["centroid"].y, 1)],
                "max_overlap_registered_id": o["max_overlap_registered_id"],
                "max_overlap_registered_name": o["max_overlap_registered_name"],
                "max_overlap_m2": r(o["max_overlap_m2"], 1),
                "max_overlap_frac": r(o["max_overlap_frac"], 3),
                "nearest_registered_id": o["nearest_registered_id"],
                "nearest_registered_name": o["nearest_registered_name"],
                "nearest_registered_centroid_dist_m": r(o["nearest_registered_centroid_dist_m"], 1),
            }
            for o in unassigned_large
        ],
    }

    # ------------------------------------------------------------------
    # Fit sets
    # ------------------------------------------------------------------
    def pairs_of(sub):
        return [(row["registered_centroid"], row["group_centroid"]) for row in sub]

    def fit_block(sub):
        pairs = pairs_of(sub)
        return {
            "n": len(sub),
            "member_ids": [row["id"] for row in sub],
            "member_names": [row["name"] for row in sub],
            "raw_offsets": {
                "mean_dx": statistics.mean(row["delta_overture_minus_reg"][0] for row in sub),
                "mean_dy": statistics.mean(row["delta_overture_minus_reg"][1] for row in sub),
                "median_dx": statistics.median(row["delta_overture_minus_reg"][0] for row in sub),
                "median_dy": statistics.median(row["delta_overture_minus_reg"][1] for row in sub),
                "distance_stats": dist_stats([row["centroid_dist_m"] for row in sub]),
            },
            "translation": fit_translation(pairs),
            "similarity": fit_similarity(pairs),
            "affine": fit_affine(pairs),
        }

    reliable_without_outlier = [row for row in reliable if row["centroid_dist_m"] < 50]
    all_assigned = [row for row in rows if row["n_assigned"] > 0]
    fits = {
        "mapping_direction": "registered centroid -> Overture group centroid; transform describes how registered would move to coincide with Overture",
        "local_frame": "x=east, y=south (metres); positive dx = east, positive dy = south",
        "reliable_set": {
            "criteria": RELIABLE_CRITERIA,
            "note": "building-like registered footprint with an assigned Overture group (unique majority/containment assignment), group area >= 300 m2, registered/group area ratio <= 5, group containment >= 50%",
            **fit_block(reliable),
        },
        "reliable_without_gt50m_outlier": fit_block(reliable_without_outlier),
        "all_assigned_groups_raw_only": {
            "n": len(all_assigned),
            "member_ids": [row["id"] for row in all_assigned],
            "raw_offsets": {
                "distance_stats": dist_stats([row["centroid_dist_m"] for row in all_assigned]),
                "mean_dx": statistics.mean(row["delta_overture_minus_reg"][0] for row in all_assigned),
                "mean_dy": statistics.mean(row["delta_overture_minus_reg"][1] for row in all_assigned),
                "median_dx": statistics.median(row["delta_overture_minus_reg"][0] for row in all_assigned),
                "median_dy": statistics.median(row["delta_overture_minus_reg"][1] for row in all_assigned),
            },
            "warning": "includes tiny EAB sheds/partial structures inside large coarse envelopes; not used for registration bias",
        },
    }
    # sensitivity table across thresholds
    sens = []
    for ratio_max in (3, 4, 5, 6, 7):
        for cont_min in (0.5, 0.6, 0.7):
            sub = [
                row for row in rows
                if row["kind"] in BUILDING_KINDS and row["n_assigned"] > 0
                and row["group_area_m2"] >= 300
                and row["area_ratio_reg_over_group"] <= ratio_max
                and row["overlap_of_group"] >= cont_min
            ]
            if len(sub) < 3:
                sens.append({"ratio_max": ratio_max, "containment_min": cont_min, "n": len(sub)})
                continue
            pairs = pairs_of(sub)
            sim = fit_similarity(pairs)
            tr = fit_translation(pairs)
            sens.append({
                "ratio_max": ratio_max, "containment_min": cont_min, "n": len(sub),
                "raw_dist_stats": dist_stats([row["centroid_dist_m"] for row in sub]),
                "translation_dx": r(tr["dx"]), "translation_dy": r(tr["dy"]),
                "translation_rmse": r(tr["rmse"]),
                "similarity_scale": r(sim["scale"], 5), "similarity_rotation_deg": r(sim["rotation_deg"], 3),
                "similarity_rmse": r(sim["rmse"]),
            })
    fits["sensitivity"] = sens

    # aggregates over reliable set
    reliable_stats = {}
    if reliable:
        reliable_stats = {
            "n": len(reliable),
            "centroid_dist": dist_stats([row["centroid_dist_m"] for row in reliable]),
            "iou": dist_stats([row["iou"] for row in reliable]),
            "iou_over_ceiling": dist_stats([row["iou_over_ceiling"] for row in reliable]),
            "overlap_of_group": dist_stats([row["overlap_of_group"] for row in reliable]),
            "coverage_of_registered": dist_stats([row["coverage_of_registered"] for row in reliable]),
            "area_ratio_reg_over_group": dist_stats([row["area_ratio_reg_over_group"] for row in reliable]),
            "orientation_diff_deg": dist_stats([row["orientation_diff_deg"] for row in reliable]),
            "delta_dx": dist_stats([row["delta_overture_minus_reg"][0] for row in reliable]),
            "delta_dy": dist_stats([row["delta_overture_minus_reg"][1] for row in reliable]),
        }

    assigned_stats = {
        "n": len(all_assigned),
        "centroid_dist": dist_stats([row["centroid_dist_m"] for row in all_assigned]),
        "iou": dist_stats([row["iou"] for row in all_assigned]),
        "area_ratio": dist_stats([row["area_ratio_reg_over_group"] for row in all_assigned]),
    }

    # ------------------------------------------------------------------
    # Water comparison
    # ------------------------------------------------------------------
    water = []
    for f in water_fc["features"]:
        g = valid(shape(f["geometry"]))
        p = f["properties"]
        nm = (p.get("names") or {}).get("primary") if p.get("names") else None
        srcs = p.get("sources") or []
        inter_b = g.intersection(boundary).area
        water.append({
            "id": f["id"], "name": nm, "class": p.get("class"), "subtype": p.get("subtype"),
            "g": g, "area": g.area, "centroid": g.centroid,
            "intersects_boundary": inter_b > 1.0, "intersection_with_boundary_m2": inter_b,
            "sources": srcs,
        })

    handdrawn = []
    for f in handdrawn_water_fc["features"]:
        g = valid(shape(f["geometry"]))
        handdrawn.append({"id": f["properties"]["id"], "name": f["properties"]["name"], "g": g,
                          "area": g.area, "centroid": g.centroid})

    osm_water = []
    if osm_water_path.exists():
        for f in load_fc(osm_water_path)["features"]:
            g = valid(shape(f["geometry"]))
            osm_water.append({"osm_id": f["properties"].get("osm_id"), "name": f["properties"].get("name"),
                              "g": g, "area": g.area, "centroid": g.centroid})

    water_rows = []
    for w in water:
        wm = w["g"].intersection(boundary)
        entry = {
            "overture_id": w["id"], "name": w["name"], "class": w["class"], "subtype": w["subtype"],
            "area_m2": r(w["area"], 1),
            "centroid": [r(w["centroid"].x, 2), r(w["centroid"].y, 2)],
            "intersects_campus_boundary": w["intersects_boundary"],
            "intersection_with_boundary_m2": r(wm.area, 1),
            "source_resources": sorted({(s or {}).get("resource") for s in w["sources"]}),
            "source_licenses": sorted({(s or {}).get("license") for s in w["sources"]}),
        }
        # compare to OSM water
        best_osm = None
        for ow in osm_water:
            inter = w["g"].intersection(ow["g"]).area
            if best_osm is None or inter > best_osm[0]:
                best_osm = (inter, ow)
        if best_osm and best_osm[0] > 1:
            ow = best_osm[1]
            iou = best_osm[0] / w["g"].union(ow["g"]).area
            entry["osm_match"] = {
                "osm_id": ow["osm_id"], "osm_name": ow["name"],
                "iou": r(iou, 6), "area_ratio": r(w["area"] / ow["area"], 6) if ow["area"] else None,
                "centroid_dist_m": r(w["centroid"].distance(ow["centroid"]), 3),
            }
        # compare to handdrawn water (best by centroid distance among overlapping)
        comps = []
        for h in handdrawn:
            m = poly_metrics(w["g"], h["g"])
            if m["intersection_m2"] <= 1:
                continue
            comps.append({
                "handdrawn_id": h["id"], "handdrawn_name": h["name"],
                "handdrawn_area_m2": r(h["area"], 1),
                "handdrawn_centroid": [r(h["centroid"].x, 2), r(h["centroid"].y, 2)],
                "delta_overture_minus_handdrawn": [r(w["centroid"].x - h["centroid"].x, 2), r(w["centroid"].y - h["centroid"].y, 2)],
                "centroid_dist_m": r(w["centroid"].distance(h["centroid"]), 2),
                "iou": r(m["iou"], 4),
                "overlap_of_overture": r(m["overlap_of_a"], 4),
                "overlap_of_handdrawn": r(m["overlap_of_b"], 4),
                "area_ratio_overture_over_handdrawn": r(w["area"] / h["area"], 3),
            })
        entry["handdrawn_matches"] = comps
        water_rows.append(entry)

    in_campus_water = [w for w in water if w["intersects_boundary"]]
    water_vs_registered = []
    for w in in_campus_water:
        for x in registered:
            inter = w["g"].intersection(x["g"]).area
            if inter > 1:
                water_vs_registered.append({
                    "overture_water_id": w["id"], "overture_water_name": w["name"],
                    "registered_id": x["id"], "registered_name": x["name"],
                    "intersection_m2": r(inter, 1),
                    "fraction_of_registered": r(inter / x["area"], 4),
                })
    # handdrawn water without Overture match
    handdrawn_unmatched = []
    for h in handdrawn:
        if not any(poly_metrics(w["g"], h["g"])["intersection_m2"] > 1 for w in water):
            handdrawn_unmatched.append({"id": h["id"], "name": h["name"], "area_m2": r(h["area"], 1)})

    # ------------------------------------------------------------------
    # OSM consistency (Overture OSM-sourced features vs OSM raw validation pull)
    # ------------------------------------------------------------------
    osm_consistency = {"available": bool(osm_buildings)}
    if osm_buildings:
        osm_by_id = {o["osm_id"]: o for o in osm_buildings}
        ov_osm = [o for o in overture_all if o["resource"] == "planet"]
        matched, identical, shifted, missing_from_ov, unmatched = [], [], [], [], []
        ov_record_ids = set()
        for o in ov_osm:
            rid = o["record_id"] or ""
            wid = "way/" + rid.split("@")[0].lstrip("w") if rid.startswith("w") else rid
            ov_record_ids.add(wid)
            if wid not in osm_by_id:
                unmatched.append({"overture_id": o["id"], "record_id": rid, "name": (o["f"]["properties"].get("names") or {}).get("primary")})
                continue
            rf = osm_by_id[wid]
            m = poly_metrics(o["g"], rf["g"])
            dx = o["centroid"].x - rf["centroid"].x
            dy = o["centroid"].y - rf["centroid"].y
            rec = {
                "overture_id": o["id"], "osm_id": wid,
                "name": (o["f"]["properties"].get("names") or {}).get("primary"),
                "iou": r(m["iou"], 5),
                "area_overture_m2": r(o["area"], 1), "area_osm_m2": r(rf["area"], 1),
                "delta_overture_minus_osm": [r(dx, 2), r(dy, 2)],
                "centroid_dist_m": r(math.hypot(dx, dy), 2),
            }
            matched.append(rec)
            if m["iou"] > 0.99:
                identical.append(rec)
            else:
                shifted.append(rec)
        for oid, o in osm_by_id.items():
            if oid not in ov_record_ids:
                missing_from_ov.append({
                    "osm_id": oid, "name": o["name"], "area_m2": r(o["area"], 1),
                    "centroid": [r(o["centroid"].x, 1), r(o["centroid"].y, 1)],
                })
        osm_inside_ids = {o["osm_id"] for o in osm_inside}
        west_ov = [r for r in matched if r["osm_id"] in osm_inside_ids]
        osm_consistency.update({
            "overture_osm_sourced_count": len(ov_osm),
            "osm_raw_count": len(osm_buildings),
            "matched_by_record_id": len(matched),
            "identical_iou_gt_0_99": len(identical),
            "shifted_iou_le_0_99": len(shifted),
            "overture_osm_unmatched": unmatched,
            "osm_raw_missing_from_overture": missing_from_ov,
            "inside_demo_boundary_pairs": west_ov,
            "inside_demo_boundary_all_identical": all(r["iou"] > 0.99 for r in west_ov) if west_ov else None,
            "shifted_pairs": sorted(shifted, key=lambda x: (-x["centroid_dist_m"])),
        })

    # OSM metadata timestamps pulled from Overpass (for timeliness explanation)
    osm_meta_check = {}
    for name in ("osm-meta-check-2026-12-20.json", "osm-node-meta-check-2026-12-20.json"):
        p = HERE / "raw" / name
        if p.exists():
            try:
                d = json.loads(p.read_text(encoding="utf-8"))
                osm_meta_check[name] = {
                    "osm_base": (d.get("osm3s") or {}).get("timestamp_osm_base"),
                    "elements": [
                        {"type": e["type"], "id": e["id"], "version": e.get("version"),
                         "timestamp": e.get("timestamp"), "name": (e.get("tags") or {}).get("name")}
                        for e in d.get("elements", [])
                    ][:40],
                }
            except Exception:  # noqa: BLE001
                pass

    # ------------------------------------------------------------------
    # Assemble results JSON
    # ------------------------------------------------------------------
    output_meta = extract_meta.get("files", [])
    results = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "validation_target": "src/data/registered-campus-v1/named-building-footprints-2026.geojson (78 footprints) + map-context-2026.json hand-drawn water",
        "overture_release": "2026-12-16.0",
        "overture_attribution": "© Overture Maps Foundation contributors, ODbL 1.0; per-feature sources: east_asian_buildings (CC-BY-4.0, DOI 10.5281/zenodo.8174931, version 2024-11-01) and OpenStreetMap (ODbL 1.0, planet snapshot 2026-11-29T00:00:00Z)",
        "coordinate_chain": "WGS84 -> UTM 50N (EPSG:32650) -> campus-local metres via demos/nanchang-campus/src/data/coordinates.js wgs84ToLocal; origin WGS84(115.755E, 28.610N), x=east, y=south",
        "bbox_wgs84": extract_meta.get("bbox_wgs84"),
        "inputs": {
            "registered_footprints": str(REG_PATH.relative_to(ROOT)).replace("\\", "/"),
            "boundary_local_copy": "demo-campus-boundary-local-2026-12-20.geojson",
            "overture_buildings_local": "overture-buildings-local-2026-12-20.geojson",
            "overture_building_parts_local": "overture-building-parts-local-2026-12-20.geojson",
            "overture_water_local": "overture-water-local-2026-12-20.geojson",
            "handdrawn_water_local": "handdrawn-context-water-local-2026-12-20.geojson",
        },
        "extract": {
            "release": extract_meta.get("release"),
            "access_method": extract_meta.get("access_method"),
            "files": output_meta,
        },
        "boundary": {
            "area_m2": r(boundary.area, 1),
            "bounds_xy": [r(v, 1) for v in boundary.bounds],
            "note": "Round 6 merged OSM college-area candidate boundary (way/317074068 + way/317074070); analysis clip only, not an official surveyed boundary",
        },
        "registered_summary": {
            "count": len(registered),
            "total_area_m2": r(reg_total_area, 1),
            "total_area_property_m2": r(reg_area_prop_sum, 1),
            "kinds": {k: sum(1 for x in registered if x["kind"] == k) for k in sorted({x["kind"] for x in registered})},
            "building_like_count": sum(1 for x in registered if x["kind"] in BUILDING_KINDS),
            "open_gate_sportsfield_count": sum(1 for x in registered if x["kind"] in OPEN_KINDS),
        },
        "overture_extract": {
            "release": "2026-12-16.0",
            "bbox_wgs84": extract_meta.get("bbox_wgs84"),
            "buildings_in_bbox": len(overture_all),
            "buildings_by_source_bbox": source_counts_bbox,
            "building_parts_in_bbox": len(overture_parts),
            "water_in_bbox": len(water),
            "attribute_availability_bbox": overture_attr_bbox,
            "attribute_availability_inside_campus": overture_attr_inside,
        },
        "coverage": {
            "overture_buildings_inside_boundary": {
                "count": len(inside),
                "area_sum_m2": r(inside_area_sum, 1),
                "union_area_m2": r(inside_union.area, 1),
                "count_straddling_boundary_with_centroid_outside": n_straddle,
                "by_source": {
                    k: {"count": v["count"], "area_m2": r(v["area_m2"], 1), "union_area_m2": r(v["union_area_m2"], 1),
                        "dataset": v.get("dataset"), "license": v.get("license"), "source_version": v.get("source_version")}
                    for k, v in by_source_inside.items()
                },
                "area_buckets": size_buckets,
                "area_share_of_boundary": r(inside_union.area / boundary.area, 4),
                "area_ratio_vs_registered_total": r(inside_union.area / reg_total_area, 4),
                "count_ge_300m2": sum(1 for o in inside if o["area"] >= 300),
                "area_ge_300m2": r(sum(o["area"] for o in inside if o["area"] >= 300), 1),
                "count_lt_300m2": sum(1 for o in inside if o["area"] < 300),
                "area_lt_300m2": r(sum(o["area"] for o in inside if o["area"] < 300), 1),
            },
            "registered_covered_by_overture": {
                "any_overlap_gt_1m2": sum(1 for row in rows if row["overlap_with_any_overture_m2"] > 1),
                "any_overlap_ids": [row["id"] for row in rows if row["overlap_with_any_overture_m2"] > 1],
                "overlap_ge_10pct_of_registered_any": sum(1 for row in rows if row["overlap_fraction_any"] is not None and row["overlap_fraction_any"] >= 0.1),
                "overlap_ge_25pct_of_registered_any": sum(1 for row in rows if row["overlap_fraction_any"] is not None and row["overlap_fraction_any"] >= 0.25),
                "assigned_group_coverage_ge_10pct": sum(1 for row in rows if row["coverage_of_registered"] is not None and row["coverage_of_registered"] >= 0.1),
                "registered_centroid_inside_overture": sum(1 for row in rows if row["registered_centroid_inside_overture"]),
                "assigned_group": sum(1 for row in rows if row["n_assigned"] > 0),
                "reliable_pair": len(reliable),
                "nearest_centroid_lt30m": sum(1 for row in rows if row["nearest_overture_centroid_dist_m"] < 30),
                "nearest_centroid_lt50m": sum(1 for row in rows if row["nearest_overture_centroid_dist_m"] < 50),
                "nearest_centroid_stats": dist_stats([row["nearest_overture_centroid_dist_m"] for row in rows]),
                "total_intersection_area_m2": r(sum(row["overlap_with_any_overture_m2"] for row in rows), 1),
                "share_of_registered_total_area": r(sum(row["overlap_with_any_overture_m2"] for row in rows) / reg_total_area, 4),
                "by_kind": by_kind,
                "zero_overlap": zero_overlap_rows,
                "zero_overlap_building_like": [x for x in zero_overlap_rows if x["kind"] in BUILDING_KINDS],
                "zero_overlap_open_or_gate": [x for x in zero_overlap_rows if x["kind"] in OPEN_KINDS],
            },
            "overture_assignment": {
                "assigned_count": len(assigned_overture),
                "assigned_area_m2": r(sum(o["area"] for o in assigned_overture), 1),
                "unassigned": unassigned_summary,
            },
            "osm_inside_boundary_comparison": cov_osm,
            "overture_inside_boundary_comparison": cov_overture,
        },
        "matching": {
            "assignment_rule": "each Overture building inside the boundary is assigned to the registered footprint with the largest intersection area among footprints where intersection > 1 m2 AND (registered polygon contains the Overture centroid OR intersection >= 50% of the Overture building area); otherwise unassigned",
            "reliable_criteria": RELIABLE_CRITERIA,
            "assigned_group_stats_all_44": assigned_stats,
            "reliable_stats": reliable_stats,
            "reliable_rows": [row for row in rows if row["reliable_pair"]],
        },
        "fits": fits,
        "water": {
            "overture_water_in_bbox": len(water),
            "overture_water_intersecting_campus_boundary": len(in_campus_water),
            "water_features": water_rows,
            "registered_overlaps_with_campus_water": water_vs_registered,
            "handdrawn_water_without_overture_match": handdrawn_unmatched,
            "note": "in this AOI all Overture water features are sourced from OpenStreetMap and are geometrically identical (IoU=1) to the OSM validation pull; numbers match OSM_VALIDATION_2026-12-20.md",
        },
        "osm_consistency": osm_consistency,
        "osm_metadata_checks": osm_meta_check,
        "overture_quality_notes": [
            "Overture release 2026-12-16.0; its OSM source snapshot is version 2026-11-29T00:00:00Z; its dominant campus source east_asian_buildings is version 2024-11-01 (CC-BY-4.0).",
            "Overture building attributes in this AOI: names on 66 OSM-derived features only (42 house numbers #39-#80, 22 named 南昌医学院 school buildings, 1 unnamed school, 2 named non-class features 山图村委会/璜溪; 0 inside the demo campus); class/subtype on 65 OSM-derived features (42 house/residential + 23 school/education, 1 of the school features unnamed); height/min_height/num_floors null for all 1398 features; has_parts false for all; no source confidence values.",
            "building_part has 0 features inside the AOI (row-group stats + bbox filter; nearest part centroid 14.5 km from campus centre) -> no part nesting/double counting here.",
            "Overture is not an independent source for the 6 OSM-derived buildings inside the demo campus (identical, IoU=1.0000), nor for 南昌医学院's OSM-derived buildings (same OSM ways, geometry shifted 12.8-58.6 m relative to the 2026-12-19 OSM pull due to OSM node edits on 2026-11-29 07:27Z, after Overture's snapshot cutoff).",
            "east_asian_buildings footprints have undocumented positional accuracy in the data; they are imagery-derived and cannot be assumed survey-grade ground truth.",
        ],
    }

    (HERE / "overture-validation-results.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2, default=str), encoding="utf-8"
    )

    # ------------------------------------------------------------------
    # CSVs
    # ------------------------------------------------------------------
    def fmt(v, d=2):
        if v is None:
            return ""
        if isinstance(v, (list, tuple)):
            return ";".join(fmt(x, d) for x in v)
        if isinstance(v, bool):
            return "true" if v else "false"
        if isinstance(v, float):
            return str(round(v, d))
        if isinstance(v, dict):
            return json.dumps(v, ensure_ascii=False)
        return str(v)

    reg_csv = HERE / "registered-comparison.csv"
    with open(reg_csv, "w", newline="", encoding="utf-8-sig") as fh:
        cols = [
            "id", "name", "kind", "confidence", "geometry_accuracy", "registered_area_m2",
            "registered_centroid_x", "registered_centroid_y",
            "any_overlap", "overlap_with_any_overture_m2", "overlap_fraction_any", "overlap_with_osm_inside_m2",
            "n_overture_overlapping", "n_assigned", "group_area_m2", "area_ratio_reg_over_group",
            "group_centroid_x", "group_centroid_y", "delta_x_overture_minus_reg", "delta_y_overture_minus_reg",
            "centroid_dist_m", "intersection_m2", "iou", "overlap_of_group", "coverage_of_registered",
            "iou_nested_ceiling", "iou_over_ceiling",
            "reg_long_axis_deg", "group_long_axis_deg", "orientation_diff_deg",
            "nearest_overture_centroid_dist_m", "nearest_overture_id",
            "registered_centroid_inside_overture", "registered_centroid_inside_overture_ids",
            "reliable_pair", "reliable_exclusion_reasons", "group_n", "group_sources", "group_named",
        ]
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader()
        for row in rows:
            gc = row["group_centroid"] or [None, None]
            d = row["delta_overture_minus_reg"] or [None, None]
            gmar = row["group_mar"] or {}
            w.writerow({
                "id": row["id"], "name": row["name"], "kind": row["kind"],
                "confidence": row["confidence"], "geometry_accuracy": row["geometry_accuracy"],
                "registered_area_m2": fmt(row["registered_area_m2"], 1),
                "registered_centroid_x": fmt(row["registered_centroid"][0], 2),
                "registered_centroid_y": fmt(row["registered_centroid"][1], 2),
                "any_overlap": fmt(row["overlap_with_any_overture_m2"] > 1),
                "overlap_with_any_overture_m2": fmt(row["overlap_with_any_overture_m2"], 1),
                "overlap_fraction_any": fmt(row["overlap_fraction_any"], 4),
                "overlap_with_osm_inside_m2": fmt(row["overlap_with_osm_inside_m2"], 1),
                "n_overture_overlapping": row["n_overture_overlapping"],
                "n_assigned": row["n_assigned"],
                "group_area_m2": fmt(row["group_area_m2"], 1),
                "area_ratio_reg_over_group": fmt(row["area_ratio_reg_over_group"], 3),
                "group_centroid_x": fmt(gc[0], 2), "group_centroid_y": fmt(gc[1], 2),
                "delta_x_overture_minus_reg": fmt(d[0], 2), "delta_y_overture_minus_reg": fmt(d[1], 2),
                "centroid_dist_m": fmt(row["centroid_dist_m"], 2),
                "intersection_m2": fmt(row["intersection_m2"], 1),
                "iou": fmt(row["iou"], 4),
                "overlap_of_group": fmt(row["overlap_of_group"], 4),
                "coverage_of_registered": fmt(row["coverage_of_registered"], 4),
                "iou_nested_ceiling": fmt(row["iou_nested_ceiling"], 4),
                "iou_over_ceiling": fmt(row["iou_over_ceiling"], 4),
                "reg_long_axis_deg": fmt(row["reg_mar"]["long_axis_deg"], 2),
                "group_long_axis_deg": fmt(gmar.get("long_axis_deg"), 2),
                "orientation_diff_deg": fmt(row["orientation_diff_deg"], 2),
                "nearest_overture_centroid_dist_m": fmt(row["nearest_overture_centroid_dist_m"], 2),
                "nearest_overture_id": row["nearest_overture_id"],
                "registered_centroid_inside_overture": fmt(row["registered_centroid_inside_overture"]),
                "registered_centroid_inside_overture_ids": fmt(row["registered_centroid_inside_overture_ids"]),
                "reliable_pair": fmt(row["reliable_pair"]),
                "reliable_exclusion_reasons": ";".join(row["reliable_exclusion_reasons"]),
                "group_n": row["group_n"], "group_sources": ";".join(row["group_sources"]),
                "group_named": row["group_named"],
            })

    ov_csv = HERE / "overture-buildings-comparison.csv"
    with open(ov_csv, "w", newline="", encoding="utf-8-sig") as fh:
        cols = [
            "overture_id", "source_resource", "source_dataset", "source_license", "source_record_id",
            "inside_demo_boundary", "area_m2", "centroid_x", "centroid_y",
            "name", "class", "subtype", "has_parts", "height", "num_floors",
            "assigned_registered_id", "assigned_registered_name", "overlap_with_assigned_m2",
            "overlap_frac_of_overture", "overture_centroid_inside_assigned",
            "max_overlap_registered_id", "max_overlap_registered_name", "max_overlap_m2", "max_overlap_frac",
            "nearest_registered_id", "nearest_registered_name", "nearest_registered_centroid_dist_m",
            "intersection_with_boundary_frac",
        ]
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader()
        for o in sorted(overture_all, key=lambda o: (not o["inside_boundary"], -o["area"])):
            p = o["f"]["properties"]
            nm = (p.get("names") or {}).get("primary") if p.get("names") else None
            w.writerow({
                "overture_id": o["id"], "source_resource": o["resource"], "source_dataset": o["dataset"],
                "source_license": o["license"], "source_record_id": o["record_id"],
                "inside_demo_boundary": fmt(o["inside_boundary"]),
                "area_m2": fmt(o["area"], 1),
                "centroid_x": fmt(o["centroid"].x, 2), "centroid_y": fmt(o["centroid"].y, 2),
                "name": nm or "", "class": p.get("class") or "", "subtype": p.get("subtype") or "",
                "has_parts": fmt(p.get("has_parts")), "height": fmt(p.get("height")), "num_floors": fmt(p.get("num_floors")),
                "assigned_registered_id": o.get("assigned_registered_id") or "",
                "assigned_registered_name": o.get("assigned_registered_name") or "",
                "overlap_with_assigned_m2": fmt(o.get("overlap_with_assigned_m2"), 1),
                "overlap_frac_of_overture": fmt(o.get("overlap_frac_of_overture"), 4),
                "overture_centroid_inside_assigned": fmt(o.get("overture_centroid_inside_assigned")),
                "max_overlap_registered_id": o.get("max_overlap_registered_id") or "",
                "max_overlap_registered_name": o.get("max_overlap_registered_name") or "",
                "max_overlap_m2": fmt(o.get("max_overlap_m2"), 1),
                "max_overlap_frac": fmt(o.get("max_overlap_frac"), 4),
                "nearest_registered_id": o.get("nearest_registered_id") or "",
                "nearest_registered_name": o.get("nearest_registered_name") or "",
                "nearest_registered_centroid_dist_m": fmt(o.get("nearest_registered_centroid_dist_m"), 2),
                "intersection_with_boundary_frac": fmt(o["intersection_with_boundary_frac"], 6),
            })

    water_csv = HERE / "water-comparison.csv"
    with open(water_csv, "w", newline="", encoding="utf-8-sig") as fh:
        cols = [
            "overture_id", "name", "class", "subtype", "area_m2", "centroid_x", "centroid_y",
            "intersects_campus_boundary", "osm_id", "osm_iou", "handdrawn_id", "handdrawn_name",
            "handdrawn_area_m2", "delta_x_overture_minus_handdrawn", "delta_y_overture_minus_handdrawn",
            "centroid_dist_m", "iou", "overlap_of_overture", "area_ratio_overture_over_handdrawn",
        ]
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader()
        for e in water_rows:
            osm = e.get("osm_match") or {}
            hms = e.get("handdrawn_matches") or [None]
            for hm in hms:
                hm = hm or {}
                dd = hm.get("delta_overture_minus_handdrawn") or [None, None]
                w.writerow({
                    "overture_id": e["overture_id"], "name": e["name"] or "", "class": e["class"] or "",
                    "subtype": e["subtype"] or "", "area_m2": fmt(e["area_m2"], 1),
                    "centroid_x": fmt(e["centroid"][0], 2), "centroid_y": fmt(e["centroid"][1], 2),
                    "intersects_campus_boundary": fmt(e["intersects_campus_boundary"]),
                    "osm_id": osm.get("osm_id") or "", "osm_iou": fmt(osm.get("iou"), 4),
                    "handdrawn_id": hm.get("handdrawn_id") or "", "handdrawn_name": hm.get("handdrawn_name") or "",
                    "handdrawn_area_m2": fmt(hm.get("handdrawn_area_m2"), 1),
                    "delta_x_overture_minus_handdrawn": fmt(dd[0]),
                    "delta_y_overture_minus_handdrawn": fmt(dd[1]),
                    "centroid_dist_m": fmt(hm.get("centroid_dist_m")),
                    "iou": fmt(hm.get("iou"), 4), "overlap_of_overture": fmt(hm.get("overlap_of_overture"), 4),
                    "area_ratio_overture_over_handdrawn": fmt(hm.get("area_ratio_overture_over_handdrawn"), 3),
                })

    # ------------------------------------------------------------------
    # Console log summary
    # ------------------------------------------------------------------
    log("=== Overture validation summary ===")
    log("overture release: 2026-12-16.0 | bbox:", extract_meta.get("bbox_wgs84"))
    log("Overture buildings in bbox:", len(overture_all), "| building_parts:", len(overture_parts), "| water:", len(water))
    log("Overture buildings inside demo boundary:", len(inside), "| area:", r(inside_area_sum, 1), "m2 | union:", r(inside_union.area, 1), "m2 | by source:", {k: v["count"] for k, v in by_source_inside.items()})
    log("Boundary area:", r(boundary.area, 1), "m2 | registered total area:", r(reg_total_area, 1), "m2")
    log("Registered any overlap:", results["coverage"]["registered_covered_by_overture"]["any_overlap_gt_1m2"], "/78")
    log("Registered centroid inside overture:", results["coverage"]["registered_covered_by_overture"]["registered_centroid_inside_overture"], "/78")
    log("Registered assigned group:", results["coverage"]["registered_covered_by_overture"]["assigned_group"], "/78 | reliable:", len(reliable))
    log("Registered any-overlap >=10% / >=25% of registered area:", results["coverage"]["registered_covered_by_overture"]["overlap_ge_10pct_of_registered_any"], "/", results["coverage"]["registered_covered_by_overture"]["overlap_ge_25pct_of_registered_any"])
    log("Registered nearest overture centroid <30m/<50m:", results["coverage"]["registered_covered_by_overture"]["nearest_centroid_lt30m"], "/", results["coverage"]["registered_covered_by_overture"]["nearest_centroid_lt50m"])
    log("OSM inside boundary:", len(osm_inside), "buildings,", r(sum(o["area"] for o in osm_inside), 1), "m2; registered any overlap with OSM inside:", cov_osm["registered_with_any_overlap"], "/78")
    log("Assigned Overture buildings:", len(assigned_overture), "| unassigned:", len(unassigned_overture), "(>=300m2:", len(unassigned_large), ")")
    log("Reliable set n =", len(reliable))
    if reliable:
        log(" reliable centroid dist:", reliable_stats["centroid_dist"])
        log(" reliable IoU:", reliable_stats["iou"])
        log(" reliable IoU/ceiling:", reliable_stats["iou_over_ceiling"])
        log(" reliable orientation diff:", reliable_stats["orientation_diff_deg"])
        rel = fits["reliable_set"]
        log(" translation: dx=%.2f dy=%.2f |d|=%.2f RMSE=%.2f" % (rel["translation"]["dx"], rel["translation"]["dy"], rel["translation"]["magnitude"], rel["translation"]["rmse"]))
        log(" similarity: scale=%.5f rot=%.3f deg RMSE=%.2f" % (rel["similarity"]["scale"], rel["similarity"]["rotation_deg"], rel["similarity"]["rmse"]))
        log(" affine: RMSE=%.2f M=%s" % (rel["affine"]["rmse"], rel["affine"]["matrix"]))
    w_in = [e for e in water_rows if e["intersects_campus_boundary"]]
    for e in w_in:
        log("water", e["name"] or e["overture_id"][:8], "area", e["area_m2"], "osm_iou", (e.get("osm_match") or {}).get("iou"))
        for hm in e.get("handdrawn_matches", []):
            log("   vs", hm["handdrawn_id"], "dist", hm["centroid_dist_m"], "delta", hm["delta_overture_minus_handdrawn"], "iou", hm["iou"])
    if osm_consistency.get("available"):
        log("OSM consistency: overture OSM-sourced", osm_consistency["overture_osm_sourced_count"], "matched", osm_consistency["matched_by_record_id"],
            "identical", osm_consistency["identical_iou_gt_0_99"], "shifted", osm_consistency["shifted_iou_le_0_99"],
            "missing from overture", osm_consistency["osm_raw_missing_from_overture"])
    (HERE / "run-log.txt").write_text("\n".join(log_lines) + "\n", encoding="utf-8")
    print("\nwrote overture-validation-results.json, registered-comparison.csv, overture-buildings-comparison.csv, water-comparison.csv")


if __name__ == "__main__":
    main()
