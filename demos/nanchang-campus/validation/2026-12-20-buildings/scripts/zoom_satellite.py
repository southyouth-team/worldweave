"""High-res zoom crop with satellite + overlays.

Usage: python zoom.py NAME X0 X1 Y0 Y1 [mode] [px_per_m] [grid_m]
mode: both | reg | ov | sat | satreg | satov
"""
import json
import os
import sys

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as MplPolygon
from matplotlib.lines import Line2D
import numpy as np
from PIL import Image
from shapely.geometry import shape
from shapely.ops import unary_union

sys.stdout.reconfigure(encoding="utf-8")
SCRATCH = os.path.dirname(os.path.abspath(__file__))
REPO = os.environ.get("WORLDWEAVE_REPO") or os.path.abspath(os.path.join(SCRATCH, "..", "..", "..", "..", ".."))
OUT = os.path.join(SCRATCH, "zooms")
os.makedirs(OUT, exist_ok=True)

plt.rcParams["font.family"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False

GRID_XMIN, GRID_YMIN, GRID_STEP = -1040.0, -900.0, 0.4
IMAGERY_DIR = os.environ.get("CAMPUS_IMAGERY_SCRATCH") or SCRATCH
MOSAIC = np.asarray(Image.open(os.path.join(IMAGERY_DIR, "mosaic-local-z19.png")).convert("RGB"))


def load():
    cross = json.load(open(os.path.join(SCRATCH, "crosswalk.json"), encoding="utf-8"))
    reg_fc = json.load(open(os.path.join(REPO, "src/data/registered-campus-v1/named-building-footprints-2026.geojson"), encoding="utf-8"))
    reg_geoms = {f["properties"]["id"]: shape(f["geometry"]) for f in reg_fc["features"]}
    reg = {}
    for r in cross["registered"]:
        r = dict(r)
        r["geom"] = reg_geoms[r["id"]]
        x0, y0, x1, y1 = r["geom"].bounds
        r["bbox"] = (x0, y0, x1, y1)
        reg[r["code"]] = r
    ov_fc = json.load(open(os.path.join(REPO, "demos/nanchang-campus/validation/2026-12-20-overture/overture-buildings-local-2026-12-20.geojson"), encoding="utf-8"))
    ov_geoms = {f["properties"]["id"]: shape(f["geometry"]) for f in ov_fc["features"]}
    ov = {}
    for o in cross["overture"]:
        o = dict(o)
        o["geom"] = ov_geoms[o["id"]]
        x0, y0, x1, y1 = o["geom"].bounds
        o["bbox"] = (x0, y0, x1, y1)
        ov[o["code"]] = o
    osm_fc = json.load(open(os.path.join(REPO, "demos/nanchang-campus/validation/2026-12-20-osm/osm-buildings-local-2026-12-20.geojson"), encoding="utf-8"))
    bfc = json.load(open(os.path.join(REPO, "demos/nanchang-campus/validation/2026-12-20-overture/demo-campus-boundary-local-2026-12-20.geojson"), encoding="utf-8"))
    bound = unary_union([shape(f["geometry"]) for f in bfc["features"]])
    osm = [shape(f["geometry"]) for f in osm_fc["features"] if bound.contains(shape(f["geometry"]).centroid)]
    return reg, ov, osm, bound


def draw_poly(ax, geom, **kw):
    polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
    for p in polys:
        if p.geom_type != "Polygon":
            continue
        ax.add_patch(MplPolygon(np.asarray(p.exterior.coords), closed=True, **kw))


def main():
    name = sys.argv[1]
    x0, x1, y0, y1 = map(float, sys.argv[2:6])
    mode = sys.argv[6] if len(sys.argv) > 6 else "both"
    ppm = float(sys.argv[7]) if len(sys.argv) > 7 else 0.16  # metres per pixel (display scale)
    grid_m = float(sys.argv[8]) if len(sys.argv) > 8 else 10.0
    reg, ov, osm, bound = load()
    show_reg = mode in ("both", "reg", "satreg")
    show_ov = mode in ("both", "ov", "satov")
    if mode == "sat":
        show_reg = show_ov = False

    c0 = max(0, int(round((x0 - GRID_XMIN) / GRID_STEP)))
    c1 = min(MOSAIC.shape[1], int(round((x1 - GRID_XMIN) / GRID_STEP)))
    r0 = max(0, int(round((y0 - GRID_YMIN) / GRID_STEP)))
    r1 = min(MOSAIC.shape[0], int(round((y1 - GRID_YMIN) / GRID_STEP)))
    arr = MOSAIC[r0:r1, c0:c1]
    w_px = (x1 - x0) / ppm
    h_px = (y1 - y0) / ppm
    dpi = 110
    fig, ax = plt.subplots(figsize=(w_px / dpi, h_px / dpi), dpi=dpi)
    ax.imshow(arr, extent=(GRID_XMIN + c0 * GRID_STEP, GRID_XMIN + c1 * GRID_STEP,
                           GRID_YMIN + r1 * GRID_STEP, GRID_YMIN + r0 * GRID_STEP), origin="upper")
    ax.set_xlim(x0, x1)
    ax.set_ylim(y1, y0)
    ax.set_aspect("equal")
    for g in np.arange(np.ceil(x0 / grid_m) * grid_m, x1, grid_m):
        ax.axvline(g, color="white", lw=0.35, alpha=0.32)
    for g in np.arange(np.ceil(y0 / grid_m) * grid_m, y1, grid_m):
        ax.axhline(g, color="white", lw=0.35, alpha=0.32)
    major = 50 if (x1 - x0) > 160 else (20 if (x1 - x0) > 70 else 10)
    ax.set_xticks(np.arange(np.ceil(x0 / major) * major, x1 + 0.1, major))
    ax.set_yticks(np.arange(np.ceil(y0 / major) * major, y1 + 0.1, major))
    ax.tick_params(labelsize=8, colors="black", length=3, pad=2)

    draw_poly(ax, bound, fill=False, edgecolor="white", lw=1.5, ls=(0, (7, 4)), alpha=0.85)
    for g in osm:
        c = g.centroid
        if x0 <= c.x <= x1 and y0 <= c.y <= y1:
            draw_poly(ax, g, facecolor="none", edgecolor="#ffe600", lw=1.5)
    if show_ov:
        for o in ov.values():
            cx, cy = o["centroid"]
            bx0, by0, bx1, by1 = o["bbox"]
            if bx1 < x0 or bx0 > x1 or by1 < y0 or by0 > y1:
                continue
            draw_poly(ax, o["geom"], facecolor=(0.0, 0.85, 1.0, 0.10), edgecolor="#00d8f0", lw=1.25)
            tag = o["code"][1:] + ("→" + o["assigned"][1:] if o["assigned"] else "") + f" {o['area_m2']:.0f}m²"
            ax.text(cx, cy, tag, fontsize=6.3, color="#003b45", ha="center", va="center",
                    bbox=dict(boxstyle="round,pad=0.12", fc="#8dfaff", ec="none", alpha=0.78))
    if show_reg:
        for r in reg.values():
            bx0, by0, bx1, by1 = r["bbox"]
            if bx1 < x0 or bx0 > x1 or by1 < y0 or by0 > y1:
                continue
            draw_poly(ax, r["geom"], facecolor=(1.0, 0.15, 0.15, 0.08), edgecolor="#ff2020", lw=1.6)
            nm = f"{r['code']} {r['name']}"
            ax.text(r["centroid"][0], r["centroid"][1], nm, fontsize=7.2, color="white", ha="center", va="center",
                    bbox=dict(boxstyle="round,pad=0.14", fc="#b00000", ec="none", alpha=0.78))
    ax.set_title(f"{name}  x[{x0},{x1}] y[{y0},{y1}]  {mode}", fontsize=8)
    fig.tight_layout(pad=0.3)
    out = os.path.join(OUT, f"{name}.png")
    fig.savefig(out)
    plt.close(fig)
    print("wrote", out)


if __name__ == "__main__":
    main()
