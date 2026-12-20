#!/usr/bin/env python3
"""Render Overture-vs-registered overlay figures from validation artifacts."""
from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.lines import Line2D
from matplotlib.patches import Circle

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
REG = ROOT / "src/data/registered-campus-v1/named-building-footprints-2026.geojson"
OSM_DIR = HERE.parent / "2026-12-20-osm"

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False
plt.rcParams["figure.dpi"] = 160
plt.rcParams["savefig.dpi"] = 170

C = {
    "reg_fill": "#e9e3d8",
    "reg_edge": "#8d857a",
    "hi_fill": "#f8dd7a",
    "hi_edge": "#b38b00",
    "ov_eab_fill": "#3d8fd6",
    "ov_eab_edge": "#1b4f72",
    "ov_osm_fill": "#e74c3c",
    "ov_osm_edge": "#922b21",
    "ov_out_fill": "#c9cdd1",
    "ov_out_edge": "#9aa0a6",
    "ov_water_fill": "#4a90e2",
    "ov_water_edge": "#1f5fa8",
    "hd_water_fill": "#85c1e9",
    "hd_water_edge": "#2471a3",
    "boundary": "#222222",
    "zero_edge": "#c0392b",
    "zero_fill": "#f5b7b1",
    "arrow": "#7d3c98",
    "arrow_reliable": "#1a5276",
    "arrow_mean": "#c0392b",
}


def load_fc(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def rings(feature):
    g = feature["geometry"]
    if g["type"] == "Polygon":
        return g["coordinates"]
    if g["type"] == "MultiPolygon":
        return [r for poly in g["coordinates"] for r in poly]
    return []


def draw_fc(ax, fc, facecolor="none", edgecolor="black", lw=1.0, alpha=0.3, ls="-", zorder=2, only=None):
    feats = fc["features"] if isinstance(fc, dict) else fc
    for f in feats:
        if only is not None and not only(f):
            continue
        for ring in rings(f):
            xs = [p[0] for p in ring]
            ys = [p[1] for p in ring]
            if facecolor != "none":
                ax.fill(xs, ys, facecolor=facecolor, alpha=alpha, zorder=zorder, linewidth=0)
            if edgecolor:
                ax.plot(xs, ys, color=edgecolor, lw=lw, ls=ls, zorder=zorder + 0.1)


def setup(ax, xlim, ylim, title, subtitle=None):
    ax.set_xlim(*xlim)
    ax.set_ylim(ylim[1], ylim[0])  # y = south metres: invert so north is up
    ax.set_aspect("equal")
    ax.set_facecolor("#fbfaf7")
    ax.grid(True, color="#e5e1d8", lw=0.5, zorder=0)
    ax.set_axisbelow(True)
    for s in ("top", "right"):
        ax.spines[s].set_visible(False)
    ax.spines["left"].set_color("#9a948a")
    ax.spines["bottom"].set_color("#9a948a")
    ax.tick_params(labelsize=7, colors="#555")
    ax.set_xlabel("campus-local x / 东向米", fontsize=8, color="#444")
    ax.set_ylabel("campus-local y / 南向米（图上方为北）", fontsize=8, color="#444")
    ax.set_title("")
    ax.text(0, 1.055, title, transform=ax.transAxes, fontsize=12, fontweight="bold", color="#222", ha="left", va="bottom")
    if subtitle:
        ax.text(0, 1.010, subtitle, transform=ax.transAxes, fontsize=7.3, color="#555", ha="left", va="bottom")


def scale_north(ax, scale_m=200, x0_frac=0.04, y0_frac=0.06):
    x0, x1 = ax.get_xlim()
    y1, y0 = ax.get_ylim()
    xa = x0 + (x1 - x0) * x0_frac
    ya = y0 + (y1 - y0) * y0_frac
    ax.plot([xa, xa + scale_m], [ya, ya], color="#222", lw=2.2, solid_capstyle="butt", zorder=20)
    ax.plot([xa, xa], [ya - 8, ya + 8], color="#222", lw=1.2, zorder=20)
    ax.plot([xa + scale_m, xa + scale_m], [ya - 8, ya + 8], color="#222", lw=1.2, zorder=20)
    ax.text(xa + scale_m / 2, ya - 16, f"{scale_m} m", ha="center", va="bottom", fontsize=7.5, color="#222", zorder=21)
    nx = x1 - (x1 - x0) * 0.06
    ny = y0 + (y1 - y0) * 0.065
    ax.annotate("N", xy=(nx, ny - 42), xytext=(nx, ny), ha="center", va="center", fontsize=8, fontweight="bold",
                arrowprops=dict(arrowstyle="-|>", color="#222", lw=1.4), zorder=21)


def label(ax, x, y, text, dx=0, dy=0, fontsize=7, color="#333", ha="center", va="center", weight="normal", zorder=30, bbox=False):
    kw = {}
    if bbox:
        kw["bbox"] = dict(boxstyle="round,pad=0.18", facecolor="white", edgecolor="none", alpha=0.78)
    ax.annotate(text, xy=(x, y), xytext=(x + dx, y + dy), fontsize=fontsize, color=color, ha=ha, va=va,
                fontweight=weight, zorder=zorder, **kw)


def short_name(name):
    for sep in ("／", "（", " "):
        if sep in name:
            name = name.split(sep)[0]
    if "·" in name:
        name = name.split("·")[0] + "…"
    return name[:12]


# ---------------------------------------------------------------------------
# Load layers
# ---------------------------------------------------------------------------
reg_fc = load_fc(REG)
ov_bld = load_fc(HERE / "overture-buildings-local-2026-12-20.geojson")
ov_water = load_fc(HERE / "overture-water-local-2026-12-20.geojson")
boundary = load_fc(HERE / "demo-campus-boundary-local-2026-12-20.geojson")
hd_water = load_fc(HERE / "handdrawn-context-water-local-2026-12-20.geojson")
results = json.loads((HERE / "overture-validation-results.json").read_text(encoding="utf-8"))
rows_by_id = {}
import csv as _csv
with open(HERE / "registered-comparison.csv", encoding="utf-8-sig", newline="") as fh:
    for row in _csv.DictReader(fh):
        rows_by_id[row["id"]] = row
ov_by_id = {f["id"]: f for f in ov_bld["features"]}
reg_by_id = {f["properties"]["id"]: f for f in reg_fc["features"]}

# classify overture buildings inside boundary using the results CSV
ov_csv_inside_ids = set()
with open(HERE / "overture-buildings-comparison.csv", encoding="utf-8-sig", newline="") as fh:
    for row in _csv.DictReader(fh):
        if row["inside_demo_boundary"] == "true":
            ov_csv_inside_ids.add(row["overture_id"])

ov_inside_feats = [f for f in ov_bld["features"] if f["id"] in ov_csv_inside_ids]
ov_outside_feats = [f for f in ov_bld["features"] if f["id"] not in ov_csv_inside_ids]
ov_inside_eab = {"features": [f for f in ov_inside_feats if f["properties"]["sources"][0]["resource"] == "east_asian_buildings"]}
ov_inside_osm = {"features": [f for f in ov_inside_feats if f["properties"]["sources"][0]["resource"] == "planet"]}
ov_out_fc = {"features": ov_outside_feats}
ov_water_in = {"features": [
    f for f in ov_water["features"]
    if f["id"] in {w["overture_id"] for w in results["water"]["water_features"] if w["intersects_campus_boundary"]}
]}

reliable_ids = [r["id"] for r in results["matching"]["reliable_rows"]]
reliable_set = set(reliable_ids)
assigned_ids = [rid for rid, row in rows_by_id.items() if row["n_assigned"] not in ("", "0")]
zero_overlap_ids = {x["id"] for x in results["coverage"]["registered_covered_by_overture"]["zero_overlap"]}

# ===========================================================================
# Figure 1 — overview: Overture coverage vs registered 78 footprints
# ===========================================================================
fig, ax = plt.subplots(figsize=(11.4, 9.0))
setup(ax, (-1090, 930), (-940, 720),
      "Overture 建筑覆盖范围 vs 注册 78 个 footprint（campus-local 米制，等比例）",
      "灰底=78 个注册 footprint（手绘配准粗包络）；蓝=Overture 校园内 EAB 建筑（107）；红=Overture 校园内 OSM 来源建筑（6）；浅灰=校园外 Overture 建筑；虚线=Demo 校园工作范围")
draw_fc(ax, boundary, facecolor="none", edgecolor=C["boundary"], lw=1.3, ls="--", zorder=3)
draw_fc(ax, ov_out_fc, facecolor=C["ov_out_fill"], edgecolor=None, lw=0, alpha=0.35, zorder=2)
draw_fc(ax, reg_fc, facecolor=C["reg_fill"], edgecolor=C["reg_edge"], lw=0.55, alpha=0.95, zorder=4)
draw_fc(ax, ov_water_in, facecolor=C["ov_water_fill"], edgecolor=C["ov_water_edge"], lw=1.1, alpha=0.30, zorder=5)
draw_fc(ax, ov_inside_eab, facecolor=C["ov_eab_fill"], edgecolor=C["ov_eab_edge"], lw=0.35, alpha=0.62, zorder=6)
draw_fc(ax, ov_inside_osm, facecolor=C["ov_osm_fill"], edgecolor=C["ov_osm_edge"], lw=0.6, alpha=0.65, zorder=7)
for f in reg_fc["features"]:
    p = f["properties"]
    label(ax, p["centroid_local_m"][0], p["centroid_local_m"][1], short_name(p["name"]), fontsize=4.6, color="#5a4630", zorder=30)

ax.text(-1085, -905, "校园内：Overture 建筑 113 栋 / 78,031 m²\n（107 EAB + 6 OSM；6 栋 OSM 与 OSM 校核相同）",
        fontsize=8, color="#1b4f72", weight="bold", ha="left", va="top",
        bbox=dict(boxstyle="round,pad=0.35", facecolor="white", edgecolor="#aed6f1", alpha=0.95), zorder=25)
ax.text(-1085, 700, "校园外：Overture 建筑 1,285 栋（含南昌医学院的 OSM 来源 school 建筑）",
        fontsize=7.6, color="#555", ha="left", va="bottom",
        bbox=dict(boxstyle="round,pad=0.3", facecolor="white", edgecolor="#cfd3d6", alpha=0.9), zorder=25)
label(ax, 250, 560, "南昌医学院（九龙湖校区）一带\nOverture 中为 OSM 来源 school 建筑（快照滞后，见图 05）", dx=0, dy=0, fontsize=8, color="#9c4a10", bbox=True)
label(ax, 560, -868, "Demo 校园工作范围（OSM 合并候选边界）", dx=0, dy=0, fontsize=7.5, color="#222", weight="bold", bbox=True)
scale_north(ax, 200, x0_frac=0.85, y0_frac=0.93)
handles = [
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["reg_fill"], markeredgecolor=C["reg_edge"], markersize=9, label="注册 footprint（78）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["ov_eab_fill"], markeredgecolor=C["ov_eab_edge"], markersize=9, alpha=0.75, label="Overture · east_asian_buildings（校园内 107）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["ov_osm_fill"], markeredgecolor=C["ov_osm_edge"], markersize=9, alpha=0.75, label="Overture · OSM 来源（校园内 6）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["ov_out_fill"], markeredgecolor=C["ov_out_edge"], markersize=9, alpha=0.6, label="Overture 校园外建筑（1,285）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["ov_water_fill"], markeredgecolor=C["ov_water_edge"], markersize=9, alpha=0.6, label="Overture 水体（校园内 2）"),
    Line2D([0], [0], color=C["boundary"], ls="--", lw=1.3, label="Demo 校园工作范围（合并候选）"),
]
fig.legend(handles=handles, loc="lower center", fontsize=7.0, frameon=True, framealpha=0.95, ncol=3, borderpad=0.6, bbox_to_anchor=(0.5, 0.0))
fig.tight_layout(rect=[0, 0.055, 1, 0.94])
fig.savefig(HERE / "01-overview-overture-vs-registered.png", bbox_inches="tight")
plt.close(fig)
print("wrote 01-overview-overture-vs-registered.png")

# ===========================================================================
# Figure 2 — reliable matches (19 pairs): registered group vs Overture group + offsets
# ===========================================================================
fig, ax = plt.subplots(figsize=(11.2, 8.8))
setup(ax, (-1000, 520), (-870, 40),
      "Overture 可靠匹配 19 组：注册粗包络 vs Overture 建筑组，及质心偏移",
      "金色=可靠匹配的注册 footprint；蓝=对应 Overture 组（需重叠/质心规则唯一指派）；箭头=注册质心 → Overture 组质心；其余 footprint 淡灰")
# faint background
draw_fc(ax, boundary, facecolor="none", edgecolor=C["boundary"], lw=1.3, ls="--", zorder=3)
draw_fc(ax, reg_fc, facecolor="#f2eee6", edgecolor="#c9c2b4", lw=0.45, alpha=0.7, zorder=2)
draw_fc(ax, ov_inside_eab, facecolor="#aac9e6", edgecolor=None, alpha=0.35, zorder=3)
draw_fc(ax, ov_inside_osm, facecolor="#e6b0aa", edgecolor=None, alpha=0.35, zorder=3)

for rid in reliable_ids:
    row = rows_by_id[rid]
    rf = reg_by_id[rid]
    draw_fc(ax, {"features": [rf]}, facecolor=C["hi_fill"], edgecolor=C["hi_edge"], lw=1.3, alpha=0.60, zorder=5)
    rc = [float(row["registered_centroid_x"]), float(row["registered_centroid_y"])]
    gc = [float(row["group_centroid_x"]), float(row["group_centroid_y"])]
    dx, dy = gc[0] - rc[0], gc[1] - rc[1]
    ax.annotate("", xy=(gc[0], gc[1]), xytext=(rc[0], rc[1]),
                arrowprops=dict(arrowstyle="-|>", color=(C["zero_edge"] if row["id"] == "bld-b2" else C["arrow_reliable"]),
                                lw=1.5, shrinkA=0, shrinkB=0, mutation_scale=12), zorder=12)
    ax.plot(rc[0], rc[1], marker="o", ms=3.2, color=C["hi_edge"], zorder=13)
    ax.plot(gc[0], gc[1], marker="o", ms=3.2, color=C["arrow_reliable"], zorder=13)
    short = short_name(row["name"])
    label(ax, gc[0], gc[1], f"{short}\n{float(row['centroid_dist_m']):.0f} m", dx=0, dy=-17, fontsize=5.9,
          color=("#922b21" if row["id"] == "bld-b2" else "#1a5276"), weight="bold", bbox=True, zorder=31)

# overlay assigned Overture groups on top
with open(HERE / "overture-buildings-comparison.csv", encoding="utf-8-sig", newline="") as fh:
    assigned_to_reliable = {}
    for row in _csv.DictReader(fh):
        if row["inside_demo_boundary"] == "true" and row["assigned_registered_id"] in reliable_set:
            assigned_to_reliable.setdefault(row["assigned_registered_id"], []).append(row["overture_id"])
for rid, ids in assigned_to_reliable.items():
    feats = [ov_by_id[i] for i in ids if i in ov_by_id]
    draw_fc(ax, {"features": feats}, facecolor=C["ov_eab_fill"], edgecolor=C["ov_eab_edge"], lw=0.8, alpha=0.55, zorder=8)
    # OSM-sourced group members (综合实验中心/西5栋) should be red
    feats_osm = [f for f in feats if f["properties"]["sources"][0]["resource"] == "planet"]
    if feats_osm:
        draw_fc(ax, {"features": feats_osm}, facecolor=C["ov_osm_fill"], edgecolor=C["ov_osm_edge"], lw=0.8, alpha=0.55, zorder=9)

scale_north(ax, 200, x0_frac=0.86, y0_frac=0.94)
handles = [
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["hi_fill"], markeredgecolor=C["hi_edge"], markersize=9, label="可靠匹配注册 footprint（19）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["ov_eab_fill"], markeredgecolor=C["ov_eab_edge"], markersize=9, alpha=0.75, label="匹配的 Overture 组（EAB）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["ov_osm_fill"], markeredgecolor=C["ov_osm_edge"], markersize=9, alpha=0.75, label="匹配的 Overture 组（OSM 来源）"),
    Line2D([0], [0], color=C["arrow_reliable"], lw=1.6, marker=">", markersize=6, label="注册质心 → Overture 组质心"),
    Line2D([0], [0], color=C["boundary"], ls="--", lw=1.3, label="Demo 校园工作范围"),
]
ax.legend(handles=handles, loc="lower left", fontsize=6.8, frameon=True, framealpha=0.92, ncol=2, borderpad=0.6)
ax.text(0, -0.075, "注：2 栋（红箭头，58.3 m）为可靠集合中唯一的 >50 m 离群；可靠集合中位偏移 16.9 m、均值 19.0 m、RMS 22.9 m。"
                   "注册粗包络面积约为 Overture 组的 2.1–4.7 倍，故 IoU（0.12–0.42）受面积比限制，不是形状错位。",
        transform=ax.transAxes, fontsize=6.8, color="#555", ha="left", va="top")
fig.tight_layout(rect=[0, 0.03, 1, 0.94])
fig.savefig(HERE / "02-reliable-matches.png", bbox_inches="tight")
plt.close(fig)
print("wrote 02-reliable-matches.png")

# ===========================================================================
# Figure 3 — all assigned offsets + zero-overlap gaps + offset scatter
# ===========================================================================
fig = plt.figure(figsize=(14.5, 8.2))
gs = fig.add_gridspec(1, 2, width_ratios=[1.75, 1.0], wspace=0.10)
ax = fig.add_subplot(gs[0, 0])
axs = fig.add_subplot(gs[0, 1])
setup(ax, (-1000, 520), (-870, 40),
      "44 个已指派组的质心偏移 与 18 个零重叠注册 footprint",
      "箭头=注册质心→Overture 组质心（深蓝=19 个可靠匹配；灰=其余 25 个已指派组）；红框=与校园内 Overture 建筑完全无重叠（>1 m²）的 18 个")
draw_fc(ax, boundary, facecolor="none", edgecolor=C["boundary"], lw=1.3, ls="--", zorder=3)
draw_fc(ax, reg_fc, facecolor="#f2eee6", edgecolor="#c9c2b4", lw=0.45, alpha=0.75, zorder=2)
draw_fc(ax, ov_inside_eab, facecolor="#aac9e6", edgecolor=None, alpha=0.30, zorder=3)
draw_fc(ax, ov_inside_osm, facecolor="#e6b0aa", edgecolor=None, alpha=0.30, zorder=3)
for zid in zero_overlap_ids:
    draw_fc(ax, {"features": [reg_by_id[zid]]}, facecolor=C["zero_fill"], edgecolor=C["zero_edge"], lw=1.5, alpha=0.55, zorder=6)
for rid in reliable_ids:
    draw_fc(ax, {"features": [reg_by_id[rid]]}, facecolor=C["hi_fill"], edgecolor=C["hi_edge"], lw=1.1, alpha=0.45, zorder=5)
for rid in assigned_ids:
    row = rows_by_id[rid]
    rc = [float(row["registered_centroid_x"]), float(row["registered_centroid_y"])]
    gc = [float(row["group_centroid_x"]), float(row["group_centroid_y"])]
    reliable = rid in reliable_set
    ax.annotate("", xy=(gc[0], gc[1]), xytext=(rc[0], rc[1]),
                arrowprops=dict(arrowstyle="-|>", color=(C["arrow_reliable"] if reliable else "#9a9a9a"),
                                lw=(1.5 if reliable else 0.9), shrinkA=0, shrinkB=0, mutation_scale=11,
                                alpha=(0.95 if reliable else 0.75)), zorder=12)
for zid in zero_overlap_ids:
    p = reg_by_id[zid]["properties"]
    label(ax, p["centroid_local_m"][0], p["centroid_local_m"][1], short_name(p["name"]), dx=0, dy=-15, fontsize=6.0,
          color=C["zero_edge"], weight="bold", bbox=True, zorder=31)
scale_north(ax, 200, x0_frac=0.86, y0_frac=0.94)
h1 = [
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["hi_fill"], markeredgecolor=C["hi_edge"], markersize=9, label="19 个可靠匹配（金）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["zero_fill"], markeredgecolor=C["zero_edge"], markersize=9, label="18 个零重叠（红）"),
    Line2D([0], [0], color=C["arrow_reliable"], lw=1.6, marker=">", markersize=6, label="可靠匹配偏移箭头"),
    Line2D([0], [0], color="#9a9a9a", lw=1.0, marker=">", markersize=5, label="其他已指派组箭头"),
]
ax.legend(handles=h1, loc="lower left", fontsize=6.8, frameon=True, framealpha=0.92, ncol=2, borderpad=0.6)

# scatter panel: delta vectors (Overture - registered) in metres
setup(axs, (-65, 20), (-35, 30),
      "质心偏移矢量（Overture − 注册）",
      "x 东向、y 南向；深蓝=可靠 19 组，灰=其他已指派组；红圈=2026 配准 RMSE 47.46 m")
axs.set_xlabel("Δx / 东向米（正=Overture 在东）", fontsize=8, color="#444")
axs.set_ylabel("Δy / 南向米（正=Overture 在南）", fontsize=8, color="#444")
axs.axhline(0, color="#999", lw=0.7, zorder=1)
axs.axvline(0, color="#999", lw=0.7, zorder=1)
axs.add_patch(Circle((0, 0), 47.46, fill=False, edgecolor=C["arrow_mean"], lw=1.4, ls="--", zorder=2))
axs.text(-41, -30, "2026 配准 RMSE 47.46 m（半径）", fontsize=6.6, color=C["arrow_mean"], ha="left", va="center")
scatter_label_ids = {"bld-b2", "bld-b7-env", "bld-b14-em", "bld-se-complex", "bld-zonghe-lab",
                     "bld-west5", "bld-intl", "bld-zhishan", "bld-siqi", "bld-minxing", "bld-b13-pe"}
for rid in assigned_ids:
    row = rows_by_id[rid]
    dx = float(row["delta_x_overture_minus_reg"])
    dy = float(row["delta_y_overture_minus_reg"])
    reliable = rid in reliable_set
    axs.plot(dx, dy, marker="o", ms=(5.2 if reliable else 3.2),
             color=(C["arrow_reliable"] if reliable else "#9a9a9a"), alpha=(0.95 if reliable else 0.6), zorder=6)
    if rid in scatter_label_ids:
        nm = short_name(row["name"])
        scatter_offsets = {
            "bld-b2": ((-6, -6), "right"), "bld-b7-env": ((-6, 5), "right"),
            "bld-b14-em": ((5, 2), "left"), "bld-se-complex": ((5, 2), "left"),
            "bld-zhishan": ((5, -8), "left"), "bld-siqi": ((-6, -8), "right"),
            "bld-minxing": ((-6, 8), "right"), "bld-intl": ((4, 9), "left"),
            "bld-b13-pe": ((6, 2), "left"), "bld-zonghe-lab": ((6, -2), "left"),
            "bld-west5": ((-6, 10), "right"),
        }
        off, ha = scatter_offsets.get(rid, ((4, 4), "left"))
        axs.annotate(nm, xy=(dx, dy), xytext=off, textcoords="offset points", fontsize=5.6, ha=ha,
                     color=("#922b21" if rid == "bld-b2" else "#1a5276"), zorder=10)
mean_dx = results["fits"]["reliable_set"]["raw_offsets"]["mean_dx"]
mean_dy = results["fits"]["reliable_set"]["raw_offsets"]["mean_dy"]
axs.annotate("", xy=(mean_dx, mean_dy), xytext=(0, 0),
             arrowprops=dict(arrowstyle="-|>", color=C["arrow_mean"], lw=2.0, mutation_scale=14), zorder=9)
axs.text(-6, 18, f"均值 ({mean_dx:.1f}, {mean_dy:+.1f}) m", fontsize=6.8, color=C["arrow_mean"], fontweight="bold", ha="center", va="center")
axs.text(-2, 26, "9–13 栋簇：5–12 m（小偏移）", fontsize=6.2, color="#1a5276", ha="center", va="center")
axs.plot(0, 0, marker="+", ms=9, color="#222", zorder=9)
fig.tight_layout(rect=[0, 0, 1, 0.94])
fig.savefig(HERE / "03-offsets-and-gaps.png", bbox_inches="tight")
plt.close(fig)
print("wrote 03-offsets-and-gaps.png")

# ===========================================================================
# Figure 4 — water validation
# ===========================================================================
fig, axes = plt.subplots(1, 2, figsize=(12.0, 5.8))
panel_defs = [
    ("moon-lake-outer", "望月湖：手绘外环（粗描） vs Overture 水体（=OSM）", (-360, 130), (-640, -330)),
    ("west-pond-upper", "西湖（北）：手绘粗描 vs Overture 水体（=OSM）", (-930, -590), (-760, -530)),
]
for axw, (hd_id, title, xlim, ylim) in zip(axes, panel_defs):
    setup(axw, xlim, ylim, title, None)
    hd = [f for f in hd_water["features"] if f["properties"]["id"] == hd_id]
    draw_fc(axw, {"features": hd}, facecolor=C["hd_water_fill"], edgecolor=C["hd_water_edge"], lw=1.5, alpha=0.35, ls="--", zorder=3)
    # find matching overture water by centroid proximity to handdrawn
    hd_c = [sum(p[0] for p in rings(hd[0])[0][:-1]) / (len(rings(hd[0])[0]) - 1),
            sum(p[1] for p in rings(hd[0])[0][:-1]) / (len(rings(hd[0])[0]) - 1)]
    ow = None
    for w in results["water"]["water_features"]:
        if w["handdrawn_matches"] and any(m["handdrawn_id"] == hd_id for m in w["handdrawn_matches"]):
            ow = w
    of = [f for f in ov_water_in["features"] if f["id"] == ow["overture_id"]]
    draw_fc(axw, {"features": of}, facecolor=C["ov_water_fill"], edgecolor=C["ov_water_edge"], lw=1.5, alpha=0.45, zorder=4)
    m = next(x for x in ow["handdrawn_matches"] if x["handdrawn_id"] == hd_id)
    oc = ow["centroid"]
    axw.plot(hd_c[0], hd_c[1], marker="o", ms=5, color=C["hd_water_edge"], zorder=8)
    axw.plot(oc[0], oc[1], marker="o", ms=5, color=C["ov_water_edge"], zorder=8)
    axw.annotate("", xy=(oc[0], oc[1]), xytext=(hd_c[0], hd_c[1]),
                 arrowprops=dict(arrowstyle="-|>", color="#922b21", lw=1.8, mutation_scale=13), zorder=9)
    label(axw, hd_c[0], hd_c[1], f"手绘粗描 {hd[0]['properties']['name']}\n{m['handdrawn_area_m2']:,.0f} m²", dx=0, dy=36 if hd_id == "moon-lake-outer" else 26,
          fontsize=7.2, color=C["hd_water_edge"], bbox=True)
    label(axw, oc[0], oc[1], f"Overture(={ow['osm_match']['osm_id']})\n{ow['area_m2']:,.0f} m²", dx=0, dy=-36 if hd_id == "moon-lake-outer" else -24,
          fontsize=7.2, color=C["ov_water_edge"], bbox=True)
    dx, dy = m["delta_overture_minus_handdrawn"]
    axw.text(0.02, 0.98,
             f"质心距 {m['centroid_dist_m']:.2f} m\nΔ(Overture−手绘)=({dx:+.2f}, {dy:+.2f}) m\nIoU {m['iou']:.3f}；面积比 {m['area_ratio_overture_over_handdrawn']:.3f}",
             transform=axw.transAxes, fontsize=7.0, ha="left", va="top",
             bbox=dict(boxstyle="round,pad=0.3", facecolor="white", edgecolor="#cccccc", alpha=0.92))
    scale_north(axw, 100, x0_frac=0.84, y0_frac=0.92)
handles = [
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["hd_water_fill"], markeredgecolor=C["hd_water_edge"], markersize=9, label="手绘 2026 粗描水体"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["ov_water_fill"], markeredgecolor=C["ov_water_edge"], markersize=9, label="Overture 水体（全部为 OSM 来源）"),
    Line2D([0], [0], color="#922b21", lw=1.7, marker=">", markersize=6, label="手绘质心 → Overture 质心"),
]
fig.legend(handles=handles, loc="lower center", ncol=3, fontsize=7.2, frameon=True, bbox_to_anchor=(0.5, -0.015))
fig.suptitle("水体对照：Overture water（与 OSM 校核完全相同）vs 手绘粗描", fontsize=12, fontweight="bold", x=0.02, ha="left", y=1.02)
fig.tight_layout(rect=[0, 0.04, 1, 0.96])
fig.savefig(HERE / "04-water-validation.png", bbox_inches="tight")
plt.close(fig)
print("wrote 04-water-validation.png")

# ===========================================================================
# Figure 5 — OSM snapshot lag: Overture's OSM-sourced geometry vs live OSM pull
# ===========================================================================
osm_bld_path = OSM_DIR / "osm-buildings-local-2026-12-20.geojson"
if osm_bld_path.exists() and results["osm_consistency"].get("available"):
    osm_bld = load_fc(osm_bld_path)
    osm_school = {"features": [f for f in osm_bld["features"] if f["properties"].get("location_class") == "nanchang_medical_college_campus"]}
    # Overture OSM-sourced features outside the demo campus (shifted pairs) in the 南昌医学院 area
    ov_osm_all = [f for f in ov_bld["features"] if f["properties"]["sources"][0]["resource"] == "planet"]
    # use results shifted pairs for Overture ids
    shifted_ids = {p["overture_id"] for p in results["osm_consistency"]["shifted_pairs"]}
    ov_school_feats = [f for f in ov_osm_all if f["id"] in shifted_ids]
    fig, ax = plt.subplots(figsize=(10.4, 7.6))
    setup(ax, (-470, 520), (-10, 470),
          "Overture 的 OSM 来源几何 vs 2026-12-19 实时 OSM（南昌医学院建筑）",
          "蓝=实时 OSM（2026-12-19 Overpass）；橙=Overture release 2026-12-16.0 的 OSM 来源面（快照 2026-11-29T00:00Z）；箭头=OSM→Overture 位移；节点在 2026-11-29 07:27Z 被 OSM 编辑")
    draw_fc(ax, osm_school, facecolor="#aed6f1", edgecolor="#1f5fa8", lw=1.1, alpha=0.35, zorder=4)
    draw_fc(ax, {"features": ov_school_feats}, facecolor="#f5cba7", edgecolor="#ca6f1e", lw=1.1, alpha=0.45, zorder=5, ls="--")
    for p in results["osm_consistency"]["shifted_pairs"]:
        fid = p["overture_id"]
        rec = next((f for f in ov_school_feats if f["id"] == fid), None)
        if rec is None:
            continue
        # locate OSM feature by osm_id
        of = next((f for f in osm_school["features"] if f["properties"].get("osm_id") == p["osm_id"]), None)
        if of is None:
            continue
        oc = of["properties"]["centroid_local_m"]
        # overture centroid from local geojson
        g = rec["geometry"]["coordinates"][0]
        ox = sum(q[0] for q in g[:-1]) / (len(g) - 1)
        oy = sum(q[1] for q in g[:-1]) / (len(g) - 1)
        ax.annotate("", xy=(ox, oy), xytext=(oc[0], oc[1]),
                    arrowprops=dict(arrowstyle="-|>", color="#7d3c98", lw=1.3, mutation_scale=10, shrinkA=0, shrinkB=0), zorder=9)
        if p["name"] in ("笃行楼", "学6栋", "学生活动中心", "学术报告厅", "综合楼", "明辨楼", "博学楼", "慎思楼", "弘毅楼", "自强楼") or p["name"] is None:
            label(ax, ox, oy, f"{p['name'] or '无名'} {p['centroid_dist_m']:.0f} m", dx=0, dy=24, fontsize=6.2, color="#6c3483", bbox=True, weight="bold")
    scale_north(ax, 100, x0_frac=0.86, y0_frac=0.92)
    handles = [
        Line2D([0], [0], marker="s", color="none", markerfacecolor="#aed6f1", markeredgecolor="#1f5fa8", markersize=9, label="实时 OSM 建筑面（2026-12-19，24 个 school）"),
        Line2D([0], [0], marker="s", color="none", markerfacecolor="#f5cba7", markeredgecolor="#ca6f1e", markersize=9, label="Overture OSM 来源面（快照 2026-11-29T00:00Z）"),
        Line2D([0], [0], color="#7d3c98", lw=1.4, marker=">", markersize=6, label="OSM → Overture 位移（22 个 shifted，12.8–58.6 m）"),
    ]
    ax.legend(handles=handles, loc="lower left", fontsize=6.8, frameon=True, framealpha=0.92, ncol=1, borderpad=0.6)
    fig.tight_layout(rect=[0, 0, 1, 0.94])
    fig.savefig(HERE / "05-osm-snapshot-lag.png", bbox_inches="tight")
    plt.close(fig)
    print("wrote 05-osm-snapshot-lag.png")
else:
    print("skip 05-osm-snapshot-lag.png (OSM validation inputs not found)")
