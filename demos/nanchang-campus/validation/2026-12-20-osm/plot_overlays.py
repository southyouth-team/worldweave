#!/usr/bin/env python3
"""Render OSM-vs-registered overlay figures from validation GeoJSON/JSON artifacts."""
from __future__ import annotations

import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon as MplPolygon, Rectangle
from matplotlib.lines import Line2D

OUT = Path(__file__).resolve().parent
ROOT = OUT.parents[3]
REG = ROOT / "src/data/registered-campus-v1/named-building-footprints-2026.geojson"

plt.rcParams["font.sans-serif"] = ["Microsoft YaHei", "SimHei", "DejaVu Sans"]
plt.rcParams["axes.unicode_minus"] = False
plt.rcParams["figure.dpi"] = 160
plt.rcParams["savefig.dpi"] = 170

C = {
    "reg_fill": "#e9e3d8",
    "reg_edge": "#8d857a",
    "hi_fill": "#f8dd7a",
    "hi_edge": "#b38b00",
    "osm_bld_fill": "#e74c3c",
    "osm_bld_edge": "#b03a2e",
    "osm_school_fill": "#f5b041",
    "osm_school_edge": "#ca6f1e",
    "osm_water_fill": "#4a90e2",
    "osm_water_edge": "#1f5fa8",
    "hd_water_fill": "#85c1e9",
    "hd_water_edge": "#2471a3",
    "osm_sport_fill": "#58d68d",
    "osm_sport_edge": "#1e8449",
    "boundary": "#222222",
    "nmc": "#ca6f1e",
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
    for f in fc["features"]:
        if only is not None and not only(f):
            continue
        for ring in rings(f):
            xs = [p[0] for p in ring]
            ys = [p[1] for p in ring]
            if facecolor != "none":
                ax.fill(xs, ys, facecolor=facecolor, alpha=alpha, zorder=zorder, linewidth=0)
            if edgecolor:
                ax.plot(xs, ys, color=edgecolor, lw=lw, ls=ls, zorder=zorder + 0.1)


def setup(ax, xlim, ylim, title, subtitle=None, fig=None):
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


def scale_north(ax, scale_m=100, x0_frac=0.04, y0_frac=0.06):
    x0, x1 = ax.get_xlim()
    y1, y0 = ax.get_ylim()  # inverted axis: get_ylim = (max_y, min_y)
    # Convert axes-fraction placement into data coordinates
    xa = x0 + (x1 - x0) * x0_frac
    ya = y0 + (y1 - y0) * y0_frac  # y0 is bottom (larger y)
    ax.plot([xa, xa + scale_m], [ya, ya], color="#222", lw=2.2, solid_capstyle="butt", zorder=20)
    ax.plot([xa, xa], [ya - 8, ya + 8], color="#222", lw=1.2, zorder=20)
    ax.plot([xa + scale_m, xa + scale_m], [ya - 8, ya + 8], color="#222", lw=1.2, zorder=20)
    ax.text(xa + scale_m / 2, ya - 16, f"{scale_m} m", ha="center", va="bottom", fontsize=7.5, color="#222", zorder=21)
    # north arrow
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


# Load layers
reg_fc = load_fc(REG)
osm_bld = load_fc(OUT / "osm-buildings-local-2026-12-20.geojson")
osm_water = load_fc(OUT / "osm-water-local-2026-12-20.geojson")
osm_sports = load_fc(OUT / "osm-sports-local-2026-12-20.geojson")
osm_inst = load_fc(OUT / "osm-institutions-local-2026-12-20.geojson")
boundary = load_fc(OUT / "demo-campus-boundary-local-2026-12-20.geojson")
hd_water = load_fc(OUT / "handdrawn-context-water-local-2026-12-20.geojson")
results = json.loads((OUT / "osm-validation-results.json").read_text(encoding="utf-8"))

osm_demo = {"features": [f for f in osm_bld["features"] if f["properties"]["location_class"] == "demo_campus"]}
osm_school = {"features": [f for f in osm_bld["features"] if f["properties"]["location_class"] == "nanchang_medical_college_campus"]}
osm_water_campus = {"features": [f for f in osm_water["features"] if f["properties"]["in_demo_campus_boundary"]]}
osm_sports_campus = {"features": [f for f in osm_sports["features"] if f["properties"]["in_demo_campus_boundary"]]}

reg_by_id = {f["properties"]["id"]: f for f in reg_fc["features"]}


def reg_centroid(fid):
    return reg_by_id[fid]["properties"]["centroid_local_m"]


# ===========================================================================
# Figure 1 — overview: where OSM features actually are
# ===========================================================================
fig, ax = plt.subplots(figsize=(10.6, 8.2))
setup(ax, (-1090, 930), (-940, 720),
      "OSM 覆盖范围 vs 注册 78 个 footprint（campus-local 米制，等比例）",
      "灰=2026 手绘图配准 footprint；红=本校园内 OSM 建筑（6 个无名）；橙=OSM building=school（24 个，全部在南昌医学院九龙湖校区内）；蓝=OSM 水体；绿=OSM 运动场")

# 南昌医学院 polygon + boundary
for f in osm_inst["features"]:
    if f["properties"]["name"] and "南昌医学院" in f["properties"]["name"]:
        draw_fc(ax, {"features": [f]}, facecolor=C["nmc"], edgecolor=C["nmc"], lw=1.6, alpha=0.07, zorder=1)
        draw_fc(ax, {"features": [f]}, facecolor="none", edgecolor=C["nmc"], lw=1.6, ls="--", zorder=2)
for ring in rings(osm_inst["features"][0]) if False else []:
    pass
draw_fc(ax, boundary, facecolor="none", edgecolor=C["boundary"], lw=1.3, ls="--", zorder=3)

# registered
draw_fc(ax, reg_fc, facecolor=C["reg_fill"], edgecolor=C["reg_edge"], lw=0.55, alpha=0.95, zorder=4)
# context water
draw_fc(ax, hd_water, facecolor="none", edgecolor=C["hd_water_edge"], lw=1.0, ls=":", zorder=5)
# OSM water / sports / buildings
draw_fc(ax, osm_water_campus, facecolor=C["osm_water_fill"], edgecolor=C["osm_water_edge"], lw=1.2, alpha=0.35, zorder=6)
draw_fc(ax, osm_sports_campus, facecolor=C["osm_sport_fill"], edgecolor=C["osm_sport_edge"], lw=1.0, alpha=0.25, zorder=6)
draw_fc(ax, osm_school, facecolor=C["osm_school_fill"], edgecolor=C["osm_school_edge"], lw=0.85, alpha=0.18, zorder=7)
draw_fc(ax, osm_demo, facecolor=C["osm_bld_fill"], edgecolor=C["osm_bld_edge"], lw=1.2, alpha=0.35, zorder=8)

# labels
label(ax, -90, 455, "南昌医学院（九龙湖校区）\nOSM way/1023100301\n24 个 OSM building=school 全部在此", dx=0, dy=0, fontsize=8.5, color="#9c4a10", weight="bold", bbox=True)
label(ax, -190, -430, "本校园工作范围\n(OSM way/317074068+070 合并)", dx=-420, dy=65, fontsize=8, color="#222", weight="bold", bbox=True)
ax.annotate("仅 6 个无名 OSM 建筑（西侧，way/1391414409–14）", xy=(-888, -560), xytext=(-1055, -905),
            fontsize=8, color=C["osm_bld_edge"], weight="bold", ha="left", va="center",
            bbox=dict(boxstyle="round,pad=0.3", facecolor="white", edgecolor="#e6b0aa", alpha=0.9),
            arrowprops=dict(arrowstyle="->", color=C["osm_bld_edge"], lw=1.3), zorder=25)
label(ax, -136, -486, "OSM 望月湖\nway/1282006508", dx=200, dy=-45, fontsize=7.5, color=C["osm_water_edge"], bbox=True)
label(ax, 367, -563, "注册 笃行楼", dx=38, dy=38, fontsize=7, color="#444", bbox=True)
label(ax, 378, 310, "OSM 笃行楼（同名，属于南昌医学院）", dx=185, dy=0, fontsize=7.5, color="#9c4a10", bbox=True)
# link the two 笃行楼 to draw attention to the 872 m false name match
ax.annotate("", xy=(367, -520), xytext=(378, 270), arrowprops=dict(arrowstyle="<->", color="#9c4a10", lw=0.9, ls=(0, (4, 3))), zorder=9)
label(ax, 430, -140, "872 m\n（同名不同地）", dx=75, dy=20, fontsize=7, color="#9c4a10", bbox=True)

scale_north(ax, 200, x0_frac=0.80, y0_frac=0.93)
handles = [
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["reg_fill"], markeredgecolor=C["reg_edge"], markersize=9, label="注册 footprint（78）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["osm_bld_fill"], markeredgecolor=C["osm_bld_edge"], markersize=9, alpha=0.7, label="OSM 建筑·本校园（6，无名）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["osm_school_fill"], markeredgecolor=C["osm_school_edge"], markersize=9, alpha=0.6, label="OSM building=school·南昌医学院（24）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["osm_water_fill"], markeredgecolor=C["osm_water_edge"], markersize=9, alpha=0.6, label="OSM 水体（本校园 2）"),
    Line2D([0], [0], marker="s", color="none", markerfacecolor=C["osm_sport_fill"], markeredgecolor=C["osm_sport_edge"], markersize=9, alpha=0.6, label="OSM 运动场（本校园 4）"),
    Line2D([0], [0], color=C["hd_water_edge"], ls=":", lw=1.4, label="手绘图水体粗描（对照）"),
    Line2D([0], [0], color=C["boundary"], ls="--", lw=1.3, label="Demo 校园工作范围"),
    Line2D([0], [0], color=C["nmc"], ls="--", lw=1.5, label="南昌医学院范围"),
]
ax.legend(handles=handles, loc="lower left", fontsize=6.8, frameon=True, framealpha=0.92, ncol=2, borderpad=0.6)
fig.tight_layout(rect=[0, 0, 1, 0.94])
fig.savefig(OUT / "01-overview-osm-vs-registered.png", bbox_inches="tight")
plt.close(fig)

# ===========================================================================
# Figure 2 — west strip zoom: 6 OSM buildings vs registered envelopes
# ===========================================================================
fig, ax = plt.subplots(figsize=(9.6, 9.0))
setup(ax, (-990, -690), (-840, -280),
      "西侧 OSM 6 栋无名建筑 vs 注册 footprint（局部放大）",
      "OSM 6 栋均为约 101.0×17.8 m 的矩形板楼（building=yes，长轴≈0°），注册图为手绘粗包络；红字为 OSM way 尾号")
# context pond
draw_fc(ax, {"features": [f for f in hd_water["features"] if f["properties"]["id"] == "west-pond-upper"]},
        facecolor=C["hd_water_fill"], edgecolor=C["hd_water_edge"], lw=1.0, alpha=0.12, ls="--", zorder=2)
draw_fc(ax, {"features": [f for f in osm_water_campus["features"] if f["properties"]["osm_id"] == "way/317070822"]},
        facecolor=C["osm_water_fill"], edgecolor=C["osm_water_edge"], lw=1.2, alpha=0.30, zorder=3)
# registered footprints
draw_fc(ax, reg_fc, facecolor=C["reg_fill"], edgecolor=C["reg_edge"], lw=0.65, alpha=0.95, zorder=4)
# highlight matched registered
draw_fc(ax, {"features": [reg_by_id["bld-zonghe-lab"], reg_by_id["bld-west5"]]},
        facecolor=C["hi_fill"], edgecolor=C["hi_edge"], lw=1.2, alpha=0.55, zorder=5)
# OSM buildings
draw_fc(ax, osm_demo, facecolor=C["osm_bld_fill"], edgecolor=C["osm_bld_edge"], lw=1.4, alpha=0.30, zorder=6)
# registered labels (keep them off the OSM slabs)
ax.text(-952, -557, "综合实验中心\n（注册粗包络）", rotation=90, ha="center", va="center", fontsize=7.4, color="#5a4300",
        bbox=dict(boxstyle="round,pad=0.2", facecolor="white", edgecolor="none", alpha=0.82), zorder=31)
for fid, dx, dy in [
    ("bld-west1", 36, 0), ("bld-west2", 36, 0), ("bld-west3", 36, 0), ("bld-west4", 36, 0),
    ("bld-west5", 48, 10), ("bld-west6", 48, 8), ("bld-admin", -6, -22), ("bld-intl", 4, 28), ("bld-canteen4", 6, 22),
]:
    f = reg_by_id.get(fid)
    if not f: continue
    c = f["properties"]["centroid_local_m"]
    nm = f["properties"]["name"].replace("（", "\n（")
    label(ax, c[0], c[1], nm, dx=dx, dy=dy, fontsize=7.2, color="#4a453d", bbox=True)
# OSM labels
for f in osm_demo["features"]:
    p = f["properties"]; c = p["centroid_local_m"]; tail = p["osm_id"].split("/")[-1]
    label(ax, c[0], c[1], f"OSM {tail}", dx=0, dy=0, fontsize=6.8, color="#7b241c", weight="bold")
scale_north(ax, 50, x0_frac=0.86, y0_frac=0.07)
notes = (
    "OSM 6 栋均为 101.0×17.8 m 矩形板楼（约 1,798 m²/栋，长轴≈0°），全部为 building=yes 无名候选。\n"
    "组级对应（疑似）：OSM 1410–1413 四连排 vs 注册“综合实验中心”粗包络 — 质心距 16.58 m，Δ(OSM−注册)=(−13.55, +9.57) m；\n"
    "    OSM 76% 落在包络内；注册包络 15,241 m² 为 OSM 四栋合计 7,193 m² 的 2.12 倍。\n"
    "OSM 1414 vs 注册“西5栋” — 质心距 16.93 m，Δ=(−14.40, +8.90) m；OSM 94% 落在包络内；IoU 0.321（包络面积为 OSM 的 2.88 倍）。\n"
    "OSM 1409 与任何注册 footprint 无重叠（距“综合实验中心”质心 95.4 m、距“西1栋”93.8 m），可能是手绘图漏绘或未对齐的一栋；\n"
    "    OSM 1413 仅 47% 落在“综合实验中心”内；“西6栋”及“西1–4栋”在 OSM 中无对应建筑。\n"
    "以上对应均为“疑似”，不作事实；“综合实验中心”本身为 low confidence 粗包络。"
)
fig.text(0.02, 0.012, notes, fontsize=7.4, color="#333", ha="left", va="bottom", linespacing=1.55,
         bbox=dict(boxstyle="round,pad=0.45", facecolor="#fffbe8", edgecolor="#d9c26a", lw=0.8))
fig.tight_layout(rect=[0, 0.18, 1, 0.94])
fig.savefig(OUT / "02-west-buildings-zoom.png", bbox_inches="tight")
plt.close(fig)

# ===========================================================================
# Figure 3 — water validation (2 panels)
# ===========================================================================
fig, axes = plt.subplots(1, 2, figsize=(13.4, 7.2), gridspec_kw={"width_ratios": [1.15, 1]})
ax = axes[0]
setup(ax, (-350, 130), (-710, -130), "A. 望月湖：OSM 岸线 vs 手绘图粗描", "OSM way/1282006508（44,177 m²）对照 moon-lake-outer（93,843 m²）")
draw_fc(ax, reg_fc, facecolor=C["reg_fill"], edgecolor=C["reg_edge"], lw=0.6, alpha=0.95, zorder=3)
draw_fc(ax, {"features": [reg_by_id["bld-innovation"], reg_by_id["bld-library"]]},
        facecolor=C["hi_fill"], edgecolor=C["hi_edge"], lw=1.2, alpha=0.6, zorder=4)
draw_fc(ax, hd_water, facecolor=C["hd_water_fill"], edgecolor=C["hd_water_edge"], lw=1.5, ls="--", alpha=0.16, zorder=5,
        only=lambda f: f["properties"]["id"] == "moon-lake-outer")
draw_fc(ax, {"features": [f for f in osm_water_campus["features"] if f["properties"]["osm_id"] == "way/1282006508"]},
        facecolor=C["osm_water_fill"], edgecolor=C["osm_water_edge"], lw=1.8, alpha=0.32, zorder=6)
for fid, dx, dy in [("bld-library", -22, 12), ("bld-innovation", -10, -46), ("bld-zhishan", 16, 6), ("bld-mingde", 12, 0), ("bld-zhongxin", 14, 0)]:
    c = reg_centroid(fid)
    nm = reg_by_id[fid]["properties"]["name"]
    label(ax, c[0], c[1], nm, dx=dx, dy=dy, fontsize=7.2, color="#4a453d", bbox=True)
label(ax, -136, -486, "OSM 望月湖", dx=-105, dy=-155, fontsize=8, color=C["osm_water_edge"], weight="bold", bbox=True)
label(ax, -145, -441, "手绘图 moon-lake-outer", dx=100, dy=108, fontsize=7.3, color=C["hd_water_edge"], bbox=True)
scale_north(ax, 100)

ax = axes[1]
setup(ax, (-930, -610), (-790, -420), "B. 西湖（北）水体：OSM vs 手绘图粗描", "OSM way/317070822（无名，12,337 m²）对照 west-pond-upper（23,030 m²）")
draw_fc(ax, reg_fc, facecolor=C["reg_fill"], edgecolor=C["reg_edge"], lw=0.6, alpha=0.95, zorder=3)
draw_fc(ax, {"features": [reg_by_id["bld-zonghe-lab"], reg_by_id["bld-west5"], reg_by_id["bld-west6"], reg_by_id["bld-west1"], reg_by_id["bld-west2"], reg_by_id["bld-west3"], reg_by_id["bld-west4"]]},
        facecolor="#d5dbe0", edgecolor="#7e8a94", lw=0.8, alpha=0.8, zorder=3)
draw_fc(ax, hd_water, facecolor=C["hd_water_fill"], edgecolor=C["hd_water_edge"], lw=1.5, ls="--", alpha=0.16, zorder=5,
        only=lambda f: f["properties"]["id"] == "west-pond-upper")
draw_fc(ax, {"features": [f for f in osm_water_campus["features"] if f["properties"]["osm_id"] == "way/317070822"]},
        facecolor=C["osm_water_fill"], edgecolor=C["osm_water_edge"], lw=1.8, alpha=0.32, zorder=6)
for fid, dx, dy in [("bld-west1", 36, 0), ("bld-west2", 36, 0), ("bld-west3", 36, 0), ("bld-west4", 36, 0), ("bld-zonghe-lab", 0, -46), ("bld-west5", 28, 20), ("bld-west6", 28, 0)]:
    c = reg_centroid(fid)
    nm = reg_by_id[fid]["properties"]["name"]
    label(ax, c[0], c[1], nm, dx=dx, dy=dy, fontsize=7.0, color="#4a453d", bbox=True)
label(ax, -755.5, -652.9, "OSM 水体", dx=-40, dy=52, fontsize=8, color=C["osm_water_edge"], weight="bold", bbox=True)
label(ax, -749.7, -633.9, "手绘 西湖（北）", dx=58, dy=-45, fontsize=7.3, color=C["hd_water_edge"], bbox=True)
scale_north(ax, 50, x0_frac=0.80, y0_frac=0.08)
fig.text(0.02, 0.012,
         "A. 望月湖 — 质心差 45.96 m（Δ = OSM−手绘 = +9.8 E, −44.9 S，即 OSM 质心在手绘质心以北 44.9 m）；IoU 0.357；OSM 岸线 82% 落在手绘粗描内；面积比 0.471。\n"
         "     注：手绘 moon-lake-outer 为含湖心绿地的外环粗描（93,843 m²），OSM 望月湖水面为 44,177 m²；手绘“望月湖”粗描与注册“创新楼”footprint 重叠 7,818 m²，与 OSM 水面仅重叠 578 m²。\n"
         "B. 西湖（北）— OSM 无名水体 way/317070822：质心差 19.87 m（Δ = −5.9 E, −19.0 S，即 OSM 在北 19.0 m）；IoU 0.344；OSM 水体 73% 落在手绘粗描内；面积比 0.536。\n"
         "     手绘“西湖（南）”west-pond-lower 在 OSM 中无对应水体；OSM 与手绘水体均为示意/人工描边，不能当作测绘岸线。",
         fontsize=7.5, color="#1b3b5f", ha="left", va="bottom", linespacing=1.55,
         bbox=dict(boxstyle="round,pad=0.45", facecolor="#eef6fc", edgecolor="#a9cce3", lw=0.8))
fig.tight_layout(rect=[0, 0.15, 1, 0.94])
fig.savefig(OUT / "03-water-validation.png", bbox_inches="tight")
plt.close(fig)

# ===========================================================================
# Figure 4 — sports pitches vs registered sports footprints
# ===========================================================================
fig, ax = plt.subplots(figsize=(9.8, 8.9))
setup(ax, (-710, -200), (-790, -10),
      "OSM 运动场（4 个）vs 注册体育类 footprint",
      "OSM 3 个足球场 + 1 个篮球场；注册体育/场地类 footprint 高亮；二者无可靠一一对应")
draw_fc(ax, reg_fc, facecolor=C["reg_fill"], edgecolor=C["reg_edge"], lw=0.55, alpha=0.95, zorder=3)
hi_ids = ["bld-gym-student", "bld-stadium", "bld-volleyball", "bld-se-stadium", "bld-student-service", "bld-teach", "bld-zonghe-lab"]
draw_fc(ax, {"features": [reg_by_id[i] for i in hi_ids if i in reg_by_id]},
        facecolor=C["hi_fill"], edgecolor=C["hi_edge"], lw=1.2, alpha=0.55, zorder=4)
draw_fc(ax, osm_sports_campus, facecolor=C["osm_sport_fill"], edgecolor=C["osm_sport_edge"], lw=1.5, alpha=0.30, zorder=6)
for f in osm_sports_campus["features"]:
    p = f["properties"]; c = p["centroid_local_m"]; tail = p["osm_id"].split("/")[-1]
    sport = p["osm_tags"].get("sport", "?")
    label(ax, c[0], c[1], f"OSM {tail}\n{sport}", dx=0, dy=0, fontsize=6.8, color="#145a32", weight="bold")
for fid, dx, dy in [("bld-gym-student", 0, -36), ("bld-stadium", 0, 36), ("bld-volleyball", 28, 28), ("bld-student-service", 65, 0), ("bld-teach", 30, 0), ("bld-zonghe-lab", -40, -25)]:
    c = reg_centroid(fid)
    nm = reg_by_id[fid]["properties"]["name"]
    label(ax, c[0], c[1], nm.replace("（", "\n（"), dx=dx, dy=dy, fontsize=7.0, color="#4a453d", bbox=True)
scale_north(ax, 100, x0_frac=0.82, y0_frac=0.30)
fig.text(0.02, 0.012,
         "OSM 1391414405–1407（足球场，3 块）：距最近注册体育类 footprint 分别为 77.6 / 132.0 / 152.6 m；仅 1405 与“体育馆（学生活动中心）”包络重叠 IoU 0.101（占 OSM 球场 10%）。\n"
         "OSM 1391414408（篮球场）：在注册“排球场”以西 104.1 m，IoU = 0；注册“天工体育馆（天工体育场）”距三块 OSM 足球场均 > 150 m，无重叠。\n"
         "结论：OSM 球场与手绘图体育设施不能可靠对应，可能是手绘图未绘/漏绘的场地，也可能存在局部相对位移；不作配准真值。",
         fontsize=7.5, color="#14532d", ha="left", va="bottom", linespacing=1.55,
         bbox=dict(boxstyle="round,pad=0.45", facecolor="#eefaf1", edgecolor="#a9dfbf", lw=0.8))
fig.tight_layout(rect=[0, 0.125, 1, 0.94])
fig.savefig(OUT / "04-sports-validation.png", bbox_inches="tight")
plt.close(fig)

print("wrote figures to", OUT)
