"""Plot v2 footprints on the satellite mosaic: overview + 4 quadrants + before/after."""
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

sys.stdout.reconfigure(encoding="utf-8")
SCRATCH = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(SCRATCH, "v2plots")
os.makedirs(OUT, exist_ok=True)
plt.rcParams["font.family"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False

GRID_XMIN, GRID_YMIN, GRID_STEP = -1040.0, -900.0, 0.4
IMAGERY_DIR = os.environ.get("CAMPUS_IMAGERY_SCRATCH") or SCRATCH
MOSAIC = np.asarray(Image.open(os.path.join(IMAGERY_DIR, "mosaic-local-z19.png")).convert("RGB"))
V2 = json.load(open(os.path.join(SCRATCH, "build-out", "named-building-footprints-2026-v2.geojson"), encoding="utf-8"))
REPO = os.environ.get("WORLDWEAVE_REPO") or os.path.abspath(os.path.join(SCRATCH, "..", "..", "..", "..", ".."))
V1 = json.load(open(os.path.join(REPO, "src/data/registered-campus-v1/named-building-footprints-2026.geojson"), encoding="utf-8"))

KIND_COLOR = {
    "academic": "#ff4d4d", "dorm": "#4d79ff", "dining": "#ff9f1a", "service": "#c07cff",
    "sports": "#2ee66b", "culture": "#ff2fd0", "library": "#00e5ff", "admin": "#ffd400",
    "building": "#ffffff", "gate": "#cccccc", "plaza": "#a0a0a0", "sports-field": "#79c36b",
}


def draw_poly(ax, geom, **kw):
    polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms)
    for p in polys:
        if p.geom_type == "Polygon":
            ax.add_patch(MplPolygon(np.asarray(p.exterior.coords), closed=True, **kw))


def plot_crop(ax, x0, x1, y0, y1, *, v2_on=True, v1_on=False, labels=True, label_size=6.0, lw=1.3):
    c0 = max(0, int(round((x0 - GRID_XMIN) / GRID_STEP)))
    c1 = min(MOSAIC.shape[1], int(round((x1 - GRID_XMIN) / GRID_STEP)))
    r0 = max(0, int(round((y0 - GRID_YMIN) / GRID_STEP)))
    r1 = min(MOSAIC.shape[0], int(round((y1 - GRID_YMIN) / GRID_STEP)))
    arr = MOSAIC[r0:r1, c0:c1]
    ax.imshow(arr, extent=(GRID_XMIN + c0 * GRID_STEP, GRID_XMIN + c1 * GRID_STEP,
                           GRID_YMIN + r1 * GRID_STEP, GRID_YMIN + r0 * GRID_STEP), origin="upper")
    ax.set_xlim(x0, x1); ax.set_ylim(y1, y0); ax.set_aspect("equal")
    for g in np.arange(np.ceil(x0 / 50) * 50, x1, 50):
        ax.axvline(g, color="white", lw=0.35, alpha=0.3)
    for g in np.arange(np.ceil(y0 / 50) * 50, y1, 50):
        ax.axhline(g, color="white", lw=0.35, alpha=0.3)
    if v1_on:
        for f in V1["features"]:
            g = shape(f["geometry"])
            if g.bounds[2] < x0 or g.bounds[0] > x1 or g.bounds[3] < y0 or g.bounds[1] > y1:
                continue
            draw_poly(ax, g, facecolor="none", edgecolor="#ff2020", lw=0.9, ls="--", alpha=0.75)
    if v2_on:
        for f in V2["features"]:
            p = f["properties"]; g = shape(f["geometry"])
            if g.bounds[2] < x0 or g.bounds[0] > x1 or g.bounds[3] < y0 or g.bounds[1] > y1:
                continue
            col = KIND_COLOR.get(p["kind"], "#ffffff")
            flat = p.get("is_flat")
            rr, gg_, bb = int(col[1:3], 16) / 255, int(col[3:5], 16) / 255, int(col[5:7], 16) / 255
            draw_poly(ax, g, facecolor=(rr, gg_, bb, 0.16), edgecolor=col, lw=1.1 if flat else lw, ls="--" if flat else "-")
            if labels:
                nm = p["name"]
                if len(nm) > 14:
                    nm = nm[:13] + "…"
                tag = nm + (" ⚠" if p.get("pending_confirmation") else "")
                c = g.centroid
                ax.text(c.x, c.y, tag, fontsize=label_size, color="white", ha="center", va="center",
                        bbox=dict(boxstyle="round,pad=0.12", fc="#0b2a3a", ec="none", alpha=0.72))
    ax.set_xticks(np.arange(np.ceil(x0 / 100) * 100, x1 + 1, 100))
    ax.set_yticks(np.arange(np.ceil(y0 / 100) * 100, y1 + 1, 100))
    ax.tick_params(labelsize=7)


def main():
    # overview
    fig, ax = plt.subplots(figsize=(16, 10.2), dpi=130)
    plot_crop(ax, -1010, 510, -860, 60, labels=False, lw=1.2)
    ax.set_title("v2 footprints on Esri World Imagery z19 (2026-12-20) — 96 features (85 buildings + 4 gates + 7 flat)", fontsize=10)
    handles = [Line2D([0], [0], color=KIND_COLOR[k], lw=2, label=k) for k in ["academic", "dorm", "dining", "service", "culture", "sports", "library", "admin", "gate", "plaza", "sports-field"]]
    ax.legend(handles=handles, loc="lower right", fontsize=7, ncol=2, facecolor="#1b1b1b", labelcolor="white", framealpha=0.8)
    fig.tight_layout(pad=0.3)
    fig.savefig(os.path.join(OUT, "v2-overview.png")); plt.close(fig)

    # quadrants with labels
    quads = [("NW", -1000, -230, -840, -420), ("NE", -250, 500, -840, -420),
             ("SW", -1000, -200, -460, 30), ("SE", -260, 500, -460, 30)]
    for name, x0, x1, y0, y1 in quads:
        fig, ax = plt.subplots(figsize=(15, 10), dpi=130)
        plot_crop(ax, x0, x1, y0, y1, labels=True, label_size=6.5)
        ax.set_title(f"v2 footprints — {name}", fontsize=10)
        fig.tight_layout(pad=0.3)
        fig.savefig(os.path.join(OUT, f"v2-quad-{name}.png")); plt.close(fig)
        print("wrote", name)

    # before/after overview: v1 dashed red, v2 solid green
    fig, ax = plt.subplots(figsize=(16, 10.2), dpi=130)
    plot_crop(ax, -1010, 510, -860, 60, labels=False, lw=1.1, v1_on=True)
    # redraw v2 in bright green for contrast
    for f in V2["features"]:
        g = shape(f["geometry"])
        draw_poly(ax, g, facecolor="none", edgecolor="#25ff5a", lw=1.0)
    ax.set_title("Before/after: v1 registered envelopes (red dashed) vs v2 footprints (green) on Esri World Imagery z19", fontsize=10)
    handles = [Line2D([0], [0], color="#ff2020", lw=1.4, ls="--", label="v1 registered (78)"),
               Line2D([0], [0], color="#25ff5a", lw=1.6, label="v2 footprints (96)")]
    ax.legend(handles=handles, loc="lower right", fontsize=8, facecolor="#1b1b1b", labelcolor="white", framealpha=0.8)
    fig.tight_layout(pad=0.3)
    fig.savefig(os.path.join(OUT, "v1-vs-v2-overview.png")); plt.close(fig)
    print("done")


if __name__ == "__main__":
    main()
