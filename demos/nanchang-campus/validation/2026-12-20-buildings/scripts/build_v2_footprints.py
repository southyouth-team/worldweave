"""Build the reconciled building inventory and v2 footprint GeoJSON.

Outputs go to OUT_DIR (default ./build-out in scratch); the repo copy step is separate.
"""
import csv
import json
import math
import os
import sys

from shapely.geometry import Polygon, shape, mapping
from shapely.ops import unary_union

sys.stdout.reconfigure(encoding="utf-8")
SCRATCH = os.path.dirname(os.path.abspath(__file__))
REPO = os.environ.get("WORLDWEAVE_REPO") or os.path.abspath(os.path.join(SCRATCH, "..", "..", "..", "..", ".."))
OUT = os.path.join(SCRATCH, "build-out")
os.makedirs(OUT, exist_ok=True)

V1_PATH = os.path.join(REPO, "src/data/registered-campus-v1/named-building-footprints-2026.geojson")
OV_PATH = os.path.join(REPO, "demos/nanchang-campus/validation/2026-12-20-overture/overture-buildings-local-2026-12-20.geojson")
BOUND_PATH = os.path.join(REPO, "demos/nanchang-campus/validation/2026-12-20-overture/demo-campus-boundary-local-2026-12-20.geojson")

v1 = json.load(open(V1_PATH, encoding="utf-8"))
v1_by_id = {f["properties"]["id"]: f for f in v1["features"]}
cross = json.load(open(os.path.join(SCRATCH, "crosswalk.json"), encoding="utf-8"))
ov_map = {o["code"]: o for o in cross["overture"]}
ov_fc = json.load(open(OV_PATH, encoding="utf-8"))
ov_geom_by_id = {f["properties"]["id"]: shape(f["geometry"]) for f in ov_fc["features"]}
R = {r["code"]: r for r in cross["registered"]}
R_BY_ID = {r["id"]: r for r in cross["registered"]}
for r in cross["registered"]:
    r["v1_id"] = r["id"]


def ov_geom(code):
    o = ov_map[code]
    return ov_geom_by_id[o["id"]]


def ov_union(*codes):
    geoms = [ov_geom(c) for c in codes]
    return unary_union(geoms).buffer(0)


def rect(x0, x1, y0, y1):
    return Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])


def poly(pts):
    return Polygon(pts).buffer(0)


def circle(cx, cy, r, n=24):
    return Polygon([(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)])


def v1_geom(v1_id):
    return shape(v1_by_id[v1_id]["geometry"])


# ---------------------------------------------------------------------------
# v2 building table
# fields: id, name, kind, geom, src, conf, evidence, v1 (list of old ids), ov (list),
#         inherit (v1 id whose props to inherit), overrides dict, note, pending(bool)
# ---------------------------------------------------------------------------
B = []


def add(**kw):
    B.append(kw)


# ===== WEST STRIP (r1c1 / r2c1) =====
add(id="bld-admin", name="行政楼", kind="admin", geom=rect(-914, -870, -790, -760),
    src="satellite_trace", conf="medium", evidence="S_admin_sat / T1_admin_intl / A1_admin_intl",
    v1=["bld-admin"], ov=["O008", "O001", "O009"], inherit="bld-admin",
    overrides={"description": "行政楼院落式合院（两翼红瓦屋顶），按卫星影像描迹；旧包络整体东移约 10 m 并压到道路。"},
    note="由 O008（323.6 m² 西翼）+ O001/O009 碎片与卫星轮廓合并定形；旧 R01 包络修正。")

add(id="bld-intl-1", name="国际交流中心1号楼（西楼）", kind="service", geom=ov_union("O010"),
    src="overture", conf="medium", evidence="T1_admin_intl / S_intl_sat",
    v1=["bld-intl"], ov=["O010"], inherit="bld-intl",
    overrides={"description": "国际交流中心西侧灰瓦合院楼（Overture O010，698.5 m²）。"})
add(id="bld-intl-2", name="国际交流中心2号楼（主楼）", kind="service", geom=ov_union("O002"),
    src="overture", conf="medium", evidence="T1_admin_intl / S_intl_sat",
    v1=["bld-intl"], ov=["O002"], inherit="bld-intl",
    overrides={"description": "国际交流中心橙瓦主楼（Overture O002，967.2 m²）。"})
add(id="bld-intl-3", name="国际交流中心3号楼（北侧长楼）", kind="service", geom=ov_union("O003"),
    src="overture", conf="low", evidence="T1_admin_intl / S_intl_sat",
    v1=["bld-intl"], ov=["O003"], inherit="bld-intl",
    overrides={"description": "国际交流中心北侧沿路蓝色长屋顶附属楼（Overture O003，571.2 m²），性质待确认。"},
    pending=True)

add(id="bld-hospital", name="校医院", kind="service", geom=rect(-728, -699, -801, -753),
    src="satellite_trace", conf="medium", evidence="T2_hospital / A2_hospital",
    v1=["bld-hospital"], ov=["O004"], inherit="bld-hospital",
    overrides={"description": "校医院门诊楼（T 形多翼楼），按卫星影像描迹；高德“南昌工学院校医院”POI(−711.9,−773.3) 落在楼内。"},
    note="旧包络 5,293 m² 东移约 48 m 盖住空地；实际楼体约 1,350 m²，O004(671.8 m²) 仅为其主体片段。")

# four slabs of 综合实验中心 (slabs 2..5) + 西5栋 (slab 6) + new north slab (slab 1)
slab_specs = [
    ("bld-zonghe-lab-1", "综合实验中心1号楼", -626.0, -597.2, "O042", "综合实验中心北起第1栋板楼（原 O042，1798.1 m²）；卫星屋面进深约 28 m，比 OSM 矩形更宽。"),
    ("bld-zonghe-lab-2", "综合实验中心2号楼", -582.0, -550.8, "O050", "综合实验中心第2栋板楼（原 O050，1797.5 m²）。"),
    ("bld-zonghe-lab-3", "综合实验中心3号楼", -539.6, -512.8, "O049", "综合实验中心第3栋板楼（原 O049，1798.6 m²）。"),
    ("bld-zonghe-lab-4", "综合实验中心4号楼", -498.8, -468.8, "O053", "综合实验中心第4栋板楼（原 O053，1798.7 m²）。"),
]
for i, (bid, name, y0, y1, oc, desc) in enumerate(slab_specs, 1):
    add(id=bid, name=name, kind="academic", geom=rect(-940, -836, y0, y1),
        src="satellite_trace_from_overture", conf="medium", evidence="B1_slabs_pavilions / T20_O064",
        v1=["bld-zonghe-lab"], ov=[oc], inherit="bld-zonghe-lab",
        overrides={"description": desc + " 由旧“综合实验中心”大包络（15,241 m²）拆分。"},
        note="拆分自旧 bld-zonghe-lab；位置/朝向按卫星屋面校正（旧包络与 OSM 矩形质心一致，但进深只覆盖南半坡）。")

add(id="bld-west5", name="西5栋", kind="dorm", geom=rect(-940, -838, -457.2, -424.0),
    src="satellite_trace_from_overture", conf="medium", evidence="B1_slabs_pavilions / T20_O064 / N_O064_sat / B2_canteen4_O064",
    v1=["bld-west5"], ov=["O058"], inherit="bld-west5",
    overrides={"description": "西侧板楼排最南一栋（约 102×33 m），对应 OSM way/1391414414 / Overture O058(1,797.5 m²)；旧包络东移约 14 m 且过大。"},
    note="旧 R11 包络 5,178 m² 偏东偏大；按卫星屋面（含北坡）描迹。")

add(id="bld-west-slab-north", name="西区板楼（北端，名称待确认）", kind="dorm", geom=rect(-939, -836, -668.4, -638.4),
    src="satellite_trace_from_overture", conf="low", evidence="B1_slabs_pavilions / T20_O064",
    v1=[], ov=["O030"], inherit=None,
    overrides={"height_m": 16, "floors": 5, "color": "#d3dfe1",
               "description": "最北端一栋 100×27 m 板楼，与综合实验中心 4 栋同型；Overture 未指派（原 c75f12bb，1,797.5 m²，OSM 来源）。名称待校方确认。"},
    note="新增（原 O030 / OSM way/1391414409，先前 OSM 校核报告已指出其无对应注册 footprint）。", pending=True)

add(id="bld-west1", name="西1栋", kind="dorm", geom=ov_union("O044"),
    src="overture", conf="low", evidence="S_westend_sat / M_lakeside_sat / B1_slabs_pavilions",
    v1=["bld-west1"], ov=["O044"], inherit="bld-west1",
    overrides={"height_m": 8, "floors": 2, "description": "湖畔红瓦小楼（原 O044，143.3 m²），与手绘西1栋位置吻合约 17 m；体量远小于旧包络（905 m²）。名称与体量关系待确认。"},
    note="旧“西1栋”为 34×30 m 包络，卫星影像该处仅有一栋 143 m² 红瓦小楼。", pending=True)
add(id="bld-west2", name="西2栋", kind="dorm", geom=ov_union("O043"),
    src="overture", conf="low", evidence="S_westend_sat / M_lakeside_sat / B1_slabs_pavilions",
    v1=["bld-west2"], ov=["O043"], inherit="bld-west2",
    overrides={"height_m": 8, "floors": 2, "description": "湖畔红瓦小楼（原 O043，141.2 m²），与手绘西2栋位置吻合约 13 m。名称与体量关系待确认。"},
    note="旧“西2栋”为 34×27 m 包络，卫星影像该处仅有一栋 141 m² 红瓦小楼。", pending=True)
add(id="bld-lakeside-north", name="湖畔小楼（北，名称待确认）", kind="building", geom=ov_union("O031"),
    src="overture", conf="low", evidence="S_westend_sat / M_lakeside_sat / B1_slabs_pavilions",
    v1=[], ov=["O031"], inherit=None,
    overrides={"height_m": 8, "floors": 2, "color": "#ddd7c8",
               "description": "湖畔最北一栋红瓦小楼（原 318f3035 318f... 179.1 m²），无注册名称对应。"},
    note="新增（原未指派 O031，179.1 m²，真实独立小楼）。", pending=True)

# 第四食堂 = O064 building (old 西6栋 + 第四食堂 envelopes merged)
add(id="bld-canteen4", name="第四食堂", kind="dining",
    geom=poly([(-930, -424), (-858, -424), (-858, -348), (-928, -348), (-928, -406), (-930, -406), (-930, -424)]),
    src="satellite_trace_from_overture", conf="low", evidence="T20_O064 / N_O064_sat / B2_canteen4_O064",
    v1=["bld-canteen4", "bld-west6"], ov=["O064"], inherit="bld-canteen4",
    overrides={"description": "西区大型方形食堂/礼堂体量建筑（约 72×79 m，主屋顶+北翼），Overture O064(3,510.6 m²) 只覆盖主屋顶中部；旧“西6栋”与“第四食堂”两个包络重叠于同一栋楼，合并为一栋并暂定名第四食堂（名称待校方确认）。"},
    note="合并旧 bld-west6（西6栋）与 bld-canteen4（第四食堂）；影像上为同一栋建筑（北翼+主厅），南侧旧包络覆盖空地为误画。", pending=True)

# ===== r1c2 =====
add(id="bld-nanshi-gate", name="南应师大门", kind="gate", geom=rect(-604, -576, -810, -786),
    src="satellite_trace", conf="medium", evidence="T5_wenguan_canteen3 / C1_wenguan_canteen3",
    v1=["bld-nanshi-gate"], ov=[], inherit="bld-nanshi-gate",
    overrides={"description": "北侧校门门楼，按卫星影像移至实际白色门架位置（旧包络偏东约 30 m）。"})

add(id="bld-wenguan", name="文管实训中心（主楼）", kind="academic", geom=unary_union([ov_union("O011"), rect(-575, -503, -800, -784)]).buffer(0),
    src="overture", conf="medium", evidence="T5_wenguan_canteen3 / C1_wenguan_canteen3",
    v1=["bld-wenguan"], ov=["O011"], inherit="bld-wenguan",
    overrides={"description": "回字形合院实训楼（Overture b846dadd，3,446.4 m²，白屋顶四翼围合深色中庭）。"},
    note="旧 R04 包络（5,016.7 m²）覆盖主楼东半+东侧橙瓦楼；此处拆为主楼(O011)与东楼(影像描迹)。")
add(id="bld-wenguan-east", name="文管实训中心（东楼）", kind="academic", geom=rect(-498, -466, -799, -739),
    src="satellite_trace", conf="low", evidence="T5_wenguan_canteen3 / C1_wenguan_canteen3",
    v1=["bld-wenguan"], ov=[], inherit="bld-wenguan",
    overrides={"description": "主楼东侧橙瓦高层楼（约 32×60 m），Overture 无对应面；按卫星影像描迹，与主楼的归属关系待确认。"},
    pending=True)

# 第三食堂 (white-roof block east of 文管东楼)
add(id="bld-canteen3", name="第三食堂", kind="dining", geom=rect(-465, -402, -800, -725),
    src="satellite_trace", conf="low", evidence="T5_wenguan_canteen3 / C1_wenguan_canteen3",
    v1=["bld-canteen3"], ov=[], inherit="bld-canteen3",
    overrides={"description": "第三食堂楼组（约 63×75 m，白屋顶多翼+南侧深色屋顶；高德“工学院第3食堂”“教职工餐厅”“宏越达超市”POI 均在其中）。"},
    note="Overture 未覆盖；旧 R19 包络偏东且与 R04 重叠 851 m²，现按影像收缩/定位于 POI 簇。", pending=True)

add(id="bld-volleyball", name="排球场", kind="sports-field", geom=rect(-487, -438, -718, -650),
    src="satellite_trace", conf="medium", evidence="D1_courts / T7_dorm_cluster_west",
    v1=["bld-volleyball"], ov=["O033"], inherit="bld-volleyball",
    overrides={"is_flat": True, "description": "室外硬化球场/排球场（Overture O033 为球场误检面，非建筑）。"},
    note="平铺场地，修正到实际球场范围；O033/C019 均判为非建筑。")

add(id="bld-tiangonglan", name="天工蓝学习中心", kind="academic", geom=rect(-448, -302, -641, -546),
    src="satellite_trace", conf="medium", evidence="S_tiangonglan_sat / T6_tiangonglan / D2_tiangonglan",
    v1=["bld-tiangonglan"], ov=["O045"], inherit="bld-tiangonglan",
    overrides={"description": "回字形大型教学综合体（约 146×95 m，西侧带内院），按卫星屋面描迹；Overture 仅识别到 O045(143.3 m²) 一小片。"},
    note="旧 R37 包络（15,310.5 m²）偏西南约 35 m，现按影像校正。")

add(id="bld-shiji-plaza", name="世纪广场", kind="plaza", geom=circle(-545, -588, 42),
    src="satellite_trace", conf="medium", evidence="D1_courts / G_teach",
    v1=["bld-shiji-plaza"], ov=[], inherit="bld-shiji-plaza",
    overrides={"is_flat": True, "description": "圆形世纪广场（圆心约(−545,−588)，半径 42 m），按影像校正；旧包络偏东南。"})

# ---- NW dorm rows: left strip 4 rows (x -402..-294) = 28/27/26/25 ----
nw_left = [
    ("bld-b28", "28栋", -800.4, -775.2, "R20", "bld-b28"),
    ("bld-b27-art", "27栋 艺术与传媒设计学院", -762.4, -736.8, "R29", "bld-b27-art"),
    ("bld-b26", "26栋", -716.8, -690.8, "R21", "bld-b26"),
    ("bld-b25", "25栋", -676.8, -648.0, "R22", "bld-b25"),
]
for bid, name, y0, y1, rcode, v1id in nw_left:
    add(id=bid, name=name, kind="dorm" if "27" not in bid else "academic", geom=rect(-402, -294, y0, y1),
        src="satellite_trace_from_overture", conf="medium", evidence="S_dormwest_sat / T7_dorm_cluster_west / S_row28_super",
        v1=[v1id], ov={"R20": ["O005", "O006"], "R29": ["O012"], "R21": ["O022", "O021"], "R22": ["O034", "O035"]}[rcode],
        inherit=v1id,
        overrides={"description": f"{name}：东西两段并排宿舍板楼（总长约 108 m、进深约 25 m），按卫星屋面描迹；Overture 只覆盖南半坡或碎片。"},
        note="旧包络位置偏南/偏小；影像可见东西两段屋顶，合并为同一栋 footprint（中间约 4 m 缝）。")

# ---- NW right strip 4 rows (x -290..-238) = 24/23/22/21 ----
nw_right = [
    ("bld-b24", "24栋", -788, -761, -790, "bld-b24"),
    ("bld-b23", "23栋 南昌工学院创业之家", -752, -722, -750, "bld-b23"),
    ("bld-b22", "22栋", -711, -679, -709, "bld-b22"),
    ("bld-b21-marx", "21栋 马克思主义学院", -672, -641, -661, "bld-b21-marx"),
]
for bid, name, y0, y1, cy, v1id in nw_right:
    add(id=bid, name=name, kind="academic" if "21" in bid else "dorm", geom=rect(-290, -238, y0, y1),
        src="satellite_trace", conf="medium", evidence="S_dormNW_sat / T7_dorm_cluster_west",
        v1=[v1id], ov=[], inherit=v1id,
        overrides={"description": f"{name}：南北向排列的宿舍板楼之一（约 52×28 m），按卫星影像描迹。"},
        note="旧包络偏大偏东；高德马克思主义学院 POI(−331.6,−646.4) 距本楼约 40 m，位置待复核。")

# ---- NW third strip (x -235..-180) = 20/19/17/18 ----
nw_third = [
    ("bld-b20-ai", "20栋 信息与人工智能学院", -795, -758, "O007", "bld-b20-ai"),
    ("bld-b19", "19栋", -745, -718, "O013", "bld-b19"),
    ("bld-b17", "17栋", -706, -674, "O023", "bld-b17"),
    ("bld-b18-mech", "18栋 机械与车辆工程学院", -672, -638, "", "bld-b18-mech"),
]
for bid, name, y0, y1, oc, v1id in nw_third:
    add(id=bid, name=name, kind="academic" if ("20" in bid or "18" in bid) else "dorm", geom=rect(-235, -180, y0, y1),
        src="satellite_trace", conf="medium", evidence="S_dormNW_sat / E2_dorm_east / T8_dorm_cluster_east",
        v1=[v1id], ov=[oc] if oc else [], inherit=v1id,
        overrides={"description": f"{name}：北区宿舍板楼（约 55×30 m），按卫星影像描迹。"},
        note="旧包络位置偏移 20–40 m；影像为较暗条带，轮廓为近似描迹。")

# ---- 15栋 / 16栋 / 6栋(new) / 7栋 / 8栋 / 利亚 ----
add(id="bld-b15", name="15栋", kind="dorm", geom=rect(-175, -72, -737, -712),
    src="satellite_trace", conf="medium", evidence="T8_dorm_cluster_east / S_dorm14_sat",
    v1=["bld-b15"], ov=[], inherit="bld-b15",
    overrides={"description": "东西向宿舍长楼（约 100×25 m），按卫星影像描迹。"},
    note="旧 R27 包络只覆盖东半且偏南。")
add(id="bld-b16-edu", name="16栋 教育学院", kind="academic", geom=rect(-175, -72, -690, -665),
    src="satellite_trace", conf="medium", evidence="T8_dorm_cluster_east",
    v1=["bld-b16-edu"], ov=["O025"], inherit="bld-b16-edu",
    overrides={"description": "东西向教学/宿舍长楼（约 100×25 m）；高德教育学院 POI(−101.2,−669.9) 落在楼内。"},
    note="旧 R34 包络只覆盖东半。O025 为其中一段屋顶。")
add(id="bld-b6-pending", name="学生公寓6栋（待确认名称）", kind="dorm", geom=rect(-57, -10, -728, -711),
    src="overture", conf="low", evidence="T8_dorm_cluster_east / E2_dorm_east",
    v1=[], ov=["O024"], inherit=None,
    overrides={"height_m": 16, "floors": 5, "color": "#d3dfe1",
               "description": "15栋东侧独立长条楼（原 2b4e2190，620.0 m²）；高德“书亦烧仙草(6栋6号)”地址提示可能为 6 栋，待确认。"},
    note="新增（原未指派 O024，620 m²，真实独立建筑）。", pending=True)
add(id="bld-b7-env", name="7栋 建筑与环境工程学院", kind="academic", geom=rect(-58, 35, -702, -673),
    src="satellite_trace", conf="medium", evidence="T8_dorm_cluster_east / E2_dorm_east",
    v1=["bld-b7-env"], ov=["O025"], inherit="bld-b7-env",
    overrides={"description": "东西向长楼（约 90×29 m），按卫星影像描迹；旧包络偏东南；高德人居环境学院 POI(−28.1,−699.5) 落在楼内。"},
    note="O025 覆盖其西段。")
add(id="bld-b8", name="8栋", kind="building", geom=rect(-40, 55, -662, -633),
    src="satellite_trace", conf="medium", evidence="T8_dorm_cluster_east",
    v1=["bld-b8"], ov=["O036"], inherit="bld-b8",
    overrides={"description": "东西向长楼（约 95×29 m），按卫星影像描迹；O036 仅为屋顶小碎片。"})
add(id="bld-liya-gym-west", name="利亚健身房（西侧院落楼）", kind="service", geom=ov_union("O014"),
    src="overture", conf="medium", evidence="T8_dorm_cluster_east / E2_dorm_east",
    v1=["bld-liya-gym"], ov=["O014", "O015"], inherit="bld-liya-gym",
    overrides={"description": "带内院的方形楼（Overture O014，991.5 m²）；旧“利亚健身房”大包络西半。"})
add(id="bld-liya-gym-east", name="利亚健身房（东侧长楼）", kind="service", geom=ov_union("O016"),
    src="overture", conf="medium", evidence="T8_dorm_cluster_east / E2_dorm_east",
    v1=["bld-liya-gym"], ov=["O016"], inherit="bld-liya-gym",
    overrides={"description": "东西向白屋顶长楼（Overture O016，799.3 m²）；旧“利亚健身房”大包络东半。"})

add(id="bld-north-gate", name="北门", kind="gate", geom=v1_geom("bld-north-gate"),
    src="v1_kept", conf="low", evidence="T8_dorm_cluster_east / region-r1c3",
    v1=["bld-north-gate"], ov=[], inherit="bld-north-gate",
    overrides={"description": "北侧校门（手绘图低置信包络，卫星影像为道路/人行横道，门体细节不清；保留原包络待确认）。"},
    pending=True)

# ===== EAST-NORTH (r1c3/r1c4) =====
add(id="bld-canteen5", name="第五食堂", kind="dining", geom=rect(52, 148, -780, -723),
    src="satellite_trace", conf="medium", evidence="S_canteen5_sat / S_canteen5_sat2 / T3a_canteen5",
    v1=["bld-canteen5"], ov=[], inherit="bld-canteen5",
    overrides={"description": "第五食堂/美食广场大平屋顶餐厅（约 96×57 m，屋顶有设备/圆罐/蓝色楼梯间）；高德第五食堂、美食广场、肯德基 POI 均位于其内。"},
    note="旧 R39 包络偏北 50–80 m（盖到北侧道路与树带）；按影像移至实际大屋顶。")
add(id="bld-tianyuan", name="田园餐厅", kind="dining",
    geom=poly([(42, -706), (142, -706), (142, -667), (100, -667), (100, -687), (42, -687)]),
    src="satellite_trace_from_overture", conf="low", evidence="S_canteen5_sat2 / S_canteen123_sat / T3a_canteen5",
    v1=["bld-canteen-complex"], ov=["O039"], inherit="bld-canteen-complex",
    overrides={"description": "田园餐厅所在深色坡屋顶长厅+南侧附楼（约 100×19 m + 42×20 m，L 形）；高德田园餐厅 POI(131.1,−672.2) 落在其南段。"},
    note="拆自旧 bld-canteen-complex 北端；O039(89.5 m²) 为其屋顶碎片。", pending=True)
add(id="bld-canteen1", name="第一食堂", kind="dining", geom=ov_union("O047"),
    src="overture", conf="medium", evidence="S_canteen123_sat / T3b_canteen123",
    v1=["bld-canteen-complex"], ov=["O047"], inherit="bld-canteen-complex",
    overrides={"description": "第一食堂主楼（Overture O047，1,347.8 m²，浅灰屋顶）；高德第一食堂 POI(98.9,−596.5) 落在楼内。"})
add(id="bld-canteen2", name="第二食堂", kind="dining", geom=rect(115, 141, -660, -609),
    src="satellite_trace", conf="medium", evidence="S_canteen123_sat / T3b_canteen123",
    v1=["bld-canteen-complex"], ov=[], inherit="bld-canteen-complex",
    overrides={"description": "第二食堂大厅（约 29×51 m 浅蓝灰大屋顶建筑，Overture 无对应面）；高德第二食堂 POI(124.8,−657.6) 落在楼内。"})
add(id="bld-canteen1-annex", name="第一食堂附属楼（待确认）", kind="service", geom=ov_union("O037"),
    src="overture", conf="low", evidence="S_canteen123_sat / T3b_canteen123",
    v1=["bld-canteen-complex"], ov=["O037", "O038"], inherit=None,
    overrides={"height_m": 8, "floors": 2, "color": "#d6d1c5",
               "description": "第一食堂北侧蓝顶小方楼（O037 120.9 m² + O038 35.8 m²）。"},
    note="拆自旧 bld-canteen-complex；小型附属楼。")

dorm14 = [
    ("bld-b1", "1栋", -773.8, -750.2),
    ("bld-b2", "2栋", -736.0, -708.4),
    ("bld-b3", "3栋", -696.0, -668.8),
    ("bld-b4", "4栋", -656.4, -628.4),
]
for bid, name, y0, y1 in dorm14:
    add(id=bid, name=name, kind="dorm", geom=rect(179, 317, y0, y1),
        src="satellite_trace_from_overture", conf="medium", evidence="S_dorm14_sat / T3c_dorm1to4 / F2_dorm_1to4",
        v1=[bid], ov={"bld-b1": ["O017"], "bld-b2": ["O027"], "bld-b3": ["O026", "O028"], "bld-b4": ["O040", "O041"]}[bid],
        inherit=bid,
        overrides={"description": f"{name}：东西向长宿舍楼（约 138×24 m），按卫星屋面描迹；高德学生公寓2栋/3栋 POI 分别落在第2/3排。"},
        note="旧包络整体偏北约 25–40 m（尤其1栋盖到道路），Overture 指派也随旧包络错位；按卫星屋面校正行位。")

add(id="bld-se-annex-long", name="体育场附属长楼（待确认名称）", kind="service", geom=ov_union("O029"),
    src="overture", conf="low", evidence="S_dorm14_sat / T3c_dorm1to4",
    v1=[], ov=["O029"], inherit=None,
    overrides={"height_m": 6, "floors": 1, "color": "#d6d1c5",
               "description": "东北体育场西侧南北向红色长条楼（原 ba9958c0，514.9 m²，约 11×48 m），疑为看台/附属用房。"},
    note="新增（原 O029，先前被指派对旧 bld-b3，但影像上是一栋独立长条附属楼）。", pending=True)

add(id="bld-ne-stadium", name="东北体育场", kind="sports-field", geom=rect(355, 465, -755, -585),
    src="satellite_trace", conf="medium", evidence="region-r1c4 / F3_duxing_gym / S_dorm14_sat",
    v1=["bld-ne-stadium"], ov=[], inherit="bld-ne-stadium",
    overrides={"is_flat": True, "description": "东北角田径场+足球场（约 110×170 m），按影像校正；高德“赣江体育场”POI 位于其西侧。"})

# ===== r2c2 =====
add(id="bld-teach-1", name="教学楼（北楼）", kind="academic", geom=rect(-544, -467, -491, -466),
    src="satellite_trace", conf="medium", evidence="S_teach_sat / T9_teach / G_teach",
    v1=["bld-teach"], ov=["O059"], inherit="bld-teach",
    overrides={"description": "教学楼北排（约 77×25 m，灰白坡屋顶），按卫星屋面描迹。"})
add(id="bld-teach-2", name="教学楼（中楼）", kind="academic", geom=rect(-543, -466, -455, -421),
    src="satellite_trace", conf="medium", evidence="S_teach_sat / T9_teach / G_teach",
    v1=["bld-teach"], ov=["O066"], inherit="bld-teach",
    overrides={"description": "教学楼中排（约 77×34 m），按卫星屋面描迹。"})
add(id="bld-teach-3", name="教学楼（南楼）", kind="academic", geom=rect(-540, -466, -405, -366),
    src="satellite_trace", conf="medium", evidence="S_teach_sat / T9_teach / G_teach",
    v1=["bld-teach"], ov=["O065", "O071"], inherit="bld-teach",
    overrides={"description": "教学楼南排（约 74×39 m），按卫星屋面描迹。"},
    note="旧 R14 大包络（14,621 m²）实为三排平行教学楼+东侧连廊；拆为 3 栋。")

add(id="bld-bowen-plaza", name="博文广场", kind="plaza", geom=v1_geom("bld-bowen-plaza"),
    src="v1_kept", conf="medium", evidence="region-r1c2 / G_teach",
    v1=["bld-bowen-plaza"], ov=[], inherit="bld-bowen-plaza",
    overrides={"is_flat": True})

# dorm rows 9-14 (one footprint per row, measured satellite bands)
dorm914 = [
    ("bld-b9", "9栋", -500.0, -474.0, ["O061", "O062"], "dorm"),
    ("bld-b10", "10栋", -461.0, -435.0, ["O060", "O068"], "dorm"),
    ("bld-b11", "11栋", -423.0, -397.0, ["O067"], "dorm"),
    ("bld-b12", "12栋", -384.5, -358.0, ["O072"], "dorm"),
    ("bld-b13-pe", "13栋 体育与健康学院", -345.0, -319.0, ["O078"], "academic"),
    ("bld-b14-em", "14栋 经济与管理学院", -305.5, -278.0, ["O086"], "academic"),
]
for bid, name, y0, y1, ovs, kind in dorm914:
    add(id=bid, name=name, kind=kind, geom=rect(-430, -298, y0, y1),
        src="satellite_trace_from_overture", conf="medium", evidence="S_row9_super / S_dorm9to14_sat / T10_dorm_9to14",
        v1=[bid], ov=ovs, inherit=bid,
        overrides={"description": f"{name}：东西向长宿舍板楼（约 132×25 m，两段屋顶并排），按卫星屋面描迹；Overture 屋面多边形整体偏南 15–28 m 且只覆盖南半坡。"},
        note="旧包络与 Overture 均比影像南偏约 15–25 m；以卫星影像屋面为准逐栋纠正。")

# ===== r2c3 / r2c4 / r3c4 (east) =====
add(id="bld-duxing", name="笃行楼", kind="academic",
    geom=poly([(300, -560), (345, -560), (352, -552), (352, -514), (346, -505), (298, -505), (298, -552)]),
    src="satellite_trace", conf="medium", evidence="T14_duxing / S_duxing_sat / F3_duxing_gym",
    v1=["bld-duxing"], ov=["O052", "O056"], inherit="bld-duxing",
    overrides={"description": "大型深色坡屋顶实训/教学楼（约 52×55 m），按卫星影像描迹；Overture 仅识别 O052(56 m²)+O056(470.2 m²) 碎片。"},
    note="旧 R45 包络（8,311 m²）位于本楼东侧停车场/跑道角，整体偏东约 45 m。")

add(id="bld-museum", name="中国工艺美术大师博物馆", kind="culture", geom=rect(250, 285, -500, -440),
    src="satellite_trace", conf="low", evidence="J1_museum_academy / S_museum_sat / T13_museum_academy",
    v1=["bld-museum"], ov=["O055", "O063"], inherit="bld-museum",
    overrides={"description": "博物馆楼组（约 46×60 m 灰瓦多进院落，按影像近似描迹）；高德博物馆 POI(274.2,−457.2) 落在楼内；Overture 仅 461 m² 碎片。"},
    note="旧 R48 包络（7,748 m²）覆盖大片空地与红土；按影像收缩至实际建筑群。", pending=True)

add(id="bld-tiangong-academy", name="天工书院", kind="academic", geom=rect(135, 208, -402, -335),
    src="satellite_trace", conf="low", evidence="J1_museum_academy / S_museum_sat",
    v1=["bld-tiangong-academy"], ov=["O073", "O074", "O075"], inherit="bld-tiangong-academy",
    overrides={"description": "传统院落式小体量建筑群（约 73×67 m，含内院），按影像近似外包矩形描迹；Overture 仅三小块碎片。"},
    note="旧包络（4,535 m²）与影像位置大致一致，但形状为多栋坡屋顶院落，待校方确认是否按建筑群计一栋。", pending=True)

add(id="bld-unnamed-north-academy", name="未命名建筑（博物馆西南、天工书院北侧，待确认）", kind="academic",
    geom=rect(128, 245, -462, -410),
    src="satellite_trace", conf="low", evidence="J1_museum_academy / S_museum_sat",
    v1=[], ov=[], inherit=None,
    overrides={"height_m": 12, "floors": 3, "color": "#e7dcc6",
               "description": "长条形多坡屋顶建筑（约 117×52 m，含内院），位于博物馆西南、天工书院北侧；手绘图、Overture、OSM 均无对应，按卫星影像新增，名称与用途待确认。"},
    note="新增（影像可见真实建筑，约 6,000 m²；证据 J1/S_museum_sat）。", pending=True)

add(id="bld-boya-plaza", name="博雅广场", kind="plaza", geom=v1_geom("bld-boya-plaza"),
    src="v1_kept", conf="medium", evidence="region-r2c4 / J2_zhongxin_zhishan",
    v1=["bld-boya-plaza"], ov=[], inherit="bld-boya-plaza",
    overrides={"is_flat": True})

add(id="bld-zhongxin", name="忠信楼", kind="academic", geom=ov_union("O069"),
    src="overture", conf="medium", evidence="J2_zhongxin_zhishan / T15_mingde_minzu_mingzhi",
    v1=["bld-zhongxin"], ov=["O069", "O070"], inherit="bld-zhongxin",
    overrides={"description": "凹字形合院楼（Overture O069，614.6 m²，约 50×27 m）；高德地下停车场入口位于其东侧广场。"},
    note="旧 R51 包络（7,746 m²）盖住东侧广场与地下停车场，实际楼体在包络西侧；已移正。")

add(id="bld-zhishan", name="至善楼", kind="academic", geom=ov_union("O077"),
    src="overture", conf="medium", evidence="J2_zhongxin_zhishan / T15_mingde_minzu_mingzhi",
    v1=["bld-zhishan"], ov=["O077"], inherit="bld-zhishan",
    overrides={"description": "东西向长楼（Overture O077，1,595.3 m²，约 95×18 m），与卫星影像屋面吻合；旧包络偏大偏东。"})

add(id="bld-mingde", name="明德楼", kind="academic", geom=rect(230, 348, -310, -284),
    src="satellite_trace", conf="medium", evidence="S_east_sat / K1_mingzhi_minzu / T15_mingde_minzu_mingzhi",
    v1=["bld-mingde"], ov=["O082", "O083", "O084", "O085"], inherit="bld-mingde",
    overrides={"description": "东西向长楼（约 118×26 m，局部折线），按卫星屋面描迹；Overture 仅四小块屋顶碎片。"},
    note="旧 R53 包络偏大并南延覆盖空地；按影像收缩。")

add(id="bld-mingzhi", name="明志楼", kind="academic", geom=rect(178, 292, -262, -240),
    src="satellite_trace", conf="low", evidence="K1_mingzhi_minzu / T15_mingde_minzu_mingzhi",
    v1=["bld-mingzhi"], ov=["O090"], inherit="bld-mingzhi",
    overrides={"description": "东西向长楼（约 114×22 m，浅色屋顶），按影像近似描迹；Overture 仅 O090(114.2 m²) 碎片。"},
    note="旧 R54 包络偏南并覆盖红土空地；按影像上移。", pending=True)

add(id="bld-minzu", name="民族活动中心", kind="culture", geom=circle(315, -249, 23.5),
    src="satellite_trace", conf="medium", evidence="S_east_sat / K1_mingzhi_minzu",
    v1=["bld-minzu"], ov=["O091"], inherit="bld-minzu",
    overrides={"description": "圆形穹顶建筑（圆心约(315,−249)，直径约 47 m），按影像描迹；高德少数民族活动中心 POI(313.0,−251.5) 位于圆顶内。"},
    note="旧 R55 包络（9,140 m²）覆盖圆楼+东侧广场/场地；按影像收缩到圆形主体，O091 仅其东北角碎片。")

add(id="bld-minxing", name="敏行楼", kind="academic", geom=ov_union("O096"),
    src="overture", conf="medium", evidence="S_se_sat / K2_minxing_se_south / T16_minxing_se",
    v1=["bld-minxing"], ov=["O096", "O097"], inherit="bld-minxing",
    overrides={"description": "东西向楼（Overture O096，875.3 m²，约 49×19 m）+ 东侧小段 O097。"})

add(id="bld-siqi", name="思齐楼", kind="academic", geom=ov_union("O098"),
    src="overture", conf="medium", evidence="S_se_sat / K2_minxing_se_south / T16_minxing_se",
    v1=["bld-siqi"], ov=["O098"], inherit="bld-siqi",
    overrides={"description": "东西向略带角度长楼（Overture O098，980.4 m²，约 64×24 m）；旧包络偏东南盖到路边。"})

add(id="bld-se-complex-1", name="机械加工中心（西侧实训楼）", kind="academic", geom=ov_union("O102"),
    src="overture", conf="medium", evidence="S_se_sat / K2_minxing_se_south / T16_minxing_se",
    v1=["bld-se-complex"], ov=["O102"], inherit="bld-se-complex",
    overrides={"description": "南北向窄长实训楼（Overture b8700dec，894.2 m²，约 19×50 m）；旧“东南实训组团”大包络拆分之一。"})
add(id="bld-se-complex-2", name="综合实训中心（东南实训组团主楼）", kind="academic", geom=ov_union("O103"),
    src="overture", conf="medium", evidence="S_se_sat / K2_minxing_se_south / T16_minxing_se",
    v1=["bld-se-complex"], ov=["O103"], inherit="bld-se-complex",
    overrides={"description": "蓝屋顶大跨度实训大厅+灰屋顶翼楼（Overture 3693a5d1，3,413.8 m²）；高德“综合实训中心”“新能源车辆学院”POI 位于其南翼。"},
    note="旧 R58 大包络（10,221 m²）拆为两栋；主要 POI 别名归入本栋。")

add(id="bld-se-stadium", name="体育场", kind="sports-field", geom=rect(125, 322, -150, -50),
    src="satellite_trace", conf="medium", evidence="K2_minxing_se_south / region-r3c4",
    v1=["bld-se-stadium"], ov=[], inherit="bld-se-stadium",
    overrides={"is_flat": True, "surface": None, "description": "室外篮球场群（约 165×98 m，多片绿/红色球场），平铺场地；旧包络偏东南且误标 track 跑道类型。"},
    note="卫星影像显示为篮球场群而非田径场；移除 track 造型。")

add(id="bld-east-gate", name="东门", kind="gate", geom=v1_geom("bld-east-gate"),
    src="v1_kept", conf="medium", evidence="region-r2c4 / F3_duxing_gym",
    v1=["bld-east-gate"], ov=[], inherit="bld-east-gate",
    overrides={"description": "东侧校门（手绘包络，位于东侧道路入口；保留原包络）。"})

# ===== r3c2 (SW) =====
add(id="bld-gym-student", name="体育馆（学生活动中心）", kind="sports", geom=rect(-556, -480, -250, -182),
    src="satellite_trace", conf="medium", evidence="L_sw_gym_stadium / T17_gym / region-r3c2",
    v1=["bld-gym-student"], ov=["O092"], inherit="bld-gym-student",
    overrides={"description": "蓝灰屋顶大跨度体育馆（约 76×68 m），按卫星影像描迹；Overture O092(2,059.8 m²) 只覆盖西半屋盖。"},
    note="旧 R15 包络（13,521 m²）偏西偏南并盖到足球场；按影像校正到实际馆体。")

CONSTR_RECTS = {
    "bld-student-service": (-439, -366, -250, -207),
    "bld-lanhui": (-447, -373, -207, -136),
    "bld-heshun": (-439, -386, -136, -99),
    "bld-songzhu": (-443, -390, -99, -51),
}
for v1id, name in [("bld-student-service", "学生服务与素质发展中心"), ("bld-lanhui", "兰蕙楼 29栋"),
                   ("bld-heshun", "和顺楼 30栋"), ("bld-songzhu", "松竹楼 31栋")]:
    add(id=v1id, name=name, kind=v1_by_id[v1id]["properties"]["kind"], geom=rect(*CONSTR_RECTS[v1id]),
        src="v1_kept_pending_confirmation", conf="low", evidence="L_sw_gym_stadium / region-r3c2 / AMap POI",
        v1=[v1id], ov=[], inherit=v1id,
        overrides={"description": v1_by_id[v1id]["properties"].get("description", "") +
                   " 【待确认】卫星影像该条带为较早拍摄（显示为施工/裸土，无建筑）；高德 POI 支持大致位置，保留手绘包络，待校方提供现状或新影像后校正。"},
        note="该西南片区 Esri 影像条带较早（施工期），兰蕙楼/学生服务 POI 落在包络内，暂保留原位置，列入待确认。",
        pending=True)

add(id="bld-stadium", name="天工体育馆（天工体育场）", kind="sports-field", geom=rect(-300, -222, -236, -46),
    src="satellite_trace", conf="medium", evidence="S_stadium_sat / T18_stadium / L_sw_gym_stadium",
    v1=["bld-stadium"], ov=[], inherit="bld-stadium",
    overrides={"is_flat": True, "surface": "track", "description": "400 m 田径场+足球场（约 89×190 m，红色跑道、绿色内场），按影像校正；旧包络偏西北约 66 m。"},
    note="高德“天工体育场”POI(−344,−144.4) 位于场地西侧道路旁，比跑道中心偏西约 85 m（POI 为入口/近似点）。")

add(id="bld-stadium-stand", name="天工体育场看台", kind="sports", geom=rect(-210, -200, -199, -76),
    src="satellite_trace", conf="low", evidence="S_stadium_sat / T18_stadium / S_library_sat",
    v1=[], ov=[], inherit=None,
    overrides={"height_m": 8, "floors": 1, "color": "#d8d2c1",
               "description": "田径场东侧白色膜结构看台雨棚（约 10×123 m），按影像新增。"},
    note="新增（影像可见长条看台顶棚；O101 等碎片不计）。", pending=True)

# ===== r3c3 (south centre) =====
add(id="bld-library", name="图书馆", kind="library", geom=rect(-192, -146, -204, -112),
    src="satellite_trace", conf="medium", evidence="S_library_sat / T11_library_theatre / I1_library_theatre",
    v1=["bld-library"], ov=[], inherit="bld-library",
    overrides={"description": "带中庭的方形图书馆主楼+北侧深色坡屋顶书库（约 46×92 m）；高德图书馆 POI(−152.6,−167.6) 位于其东侧入口。高度/层数仍为展示占位（24层/96 m）。"},
    note="旧 R61 包络（8,520 m²）偏西南且与开物楼、卓越楼重叠；按影像收缩至馆体。")

add(id="bld-finance", name="财务中心", kind="service", geom=rect(-194, -148, -109, -74),
    src="satellite_trace", conf="low", evidence="S_library_sat / T11_library_theatre",
    v1=["bld-finance"], ov=[], inherit="bld-finance",
    overrides={"description": "图书馆南侧深色坡屋顶楼（约 46×35 m），按影像描迹；位于旧财务中心包络内偏西。"},
    note="旧 R67 包络偏西覆盖看台雨棚；按影像移至馆南楼体。", pending=True)

add(id="bld-theatre", name="天工剧院", kind="culture", geom=rect(-132, -68, -160, -95),
    src="satellite_trace", conf="low", evidence="S_library_sat / T11_library_theatre",
    v1=["bld-theatre"], ov=[], inherit="bld-theatre",
    overrides={"description": "图书馆东侧中部大屋顶剧场建筑（约 64×65 m），按影像近似描迹；高德天工剧院 POI(−97.5,−111.9) 落在其内。O106 小条带并入本栋南侧。"},
    note="旧 R66 包络（1,932 m²）偏西且过小；影像建筑体量更大，待校方确认。", pending=True)
add(id="bld-unnamed-east-theatre-north", name="未命名建筑（天工剧院北侧，待确认）", kind="culture",
    geom=rect(-128, -64, -210, -162),
    src="satellite_trace", conf="low", evidence="S_library_sat / T11_library_theatre",
    v1=[], ov=[], inherit=None,
    overrides={"height_m": 10, "floors": 2, "color": "#d8c9b6",
               "description": "天工剧院北侧矩形大屋顶建筑（约 64×48 m）；手绘图/Overture 无对应，按影像新增，名称待确认。"},
    note="新增（影像可见真实建筑；证据 S_library_sat）。", pending=True)

add(id="bld-zhuoyue", name="卓越楼", kind="academic", geom=rect(-146, -108, -92, -62),
    src="satellite_trace", conf="low", evidence="S_library_sat / AMap POI T2卓越楼",
    v1=["bld-zhuoyue"], ov=["O101"], inherit="bld-zhuoyue",
    overrides={"description": "图书馆东南侧楼体（约 42×38 m）；依据高德“T2卓越楼”POI(−140.3,−87.6 / −168.5,−51.5) 与影像屋顶定位，待确认。"},
    note="旧 R65 包络（x −270..−200）盖在体育场东侧看台/跑道上，明显错误；影像无对应标注，按高德 POI 暂定位于图书馆东南侧。", pending=True)

add(id="bld-innovation", name="创新楼", kind="academic",
    geom=poly([(-192, -268), (-158, -330), (-110, -301), (-144, -240)]),
    src="satellite_trace", conf="medium", evidence="S_innovation_sat / T12a_innovation / I2a_zhiyuan_west",
    v1=["bld-innovation"], ov=["O079", "O080", "O081"], inherit="bld-innovation",
    overrides={"description": "米色大平屋顶方形主楼（约 71×56 m，带中央采光中庭，顺时针旋转约 25°），按卫星屋面描迹；Overture 仅 318 m² 碎片。"},
    note="旧 R62 包络（13,544 m²）含水景/广场并偏西南；按影像屋面收缩并纠正朝向。高德“创新楼”POI 落在图书馆旁，为已知 POI 坐标错误。")

add(id="bld-zhiyuan", name="致远楼", kind="academic",
    geom=unary_union([
        poly([(-108, -322), (112, -258), (104, -224), (-112, -288)]),
        ov_geom("O088"), ov_geom("O095"),
    ]).buffer(0),
    src="satellite_trace", conf="low", evidence="S_zhiyuan_sat / I2a_zhiyuan_west / I2b_zhiyuan_east",
    v1=["bld-zhiyuan"], ov=["O088", "O089", "O094", "O095", "O087"], inherit="bld-zhiyuan",
    overrides={"description": "东西向折线长楼（主翼约 220×34 m，斜向）+ 东南翼（O095，2,377 m²）；按卫星影像近似描迹。"},
    note="旧 R63 包络（24,198 m²）含南侧大广场/台阶；Overture 仅四段屋顶碎片。轮廓为近似描迹（low confidence），待校方确认。",
    pending=True)

add(id="bld-south-gate", name="南门", kind="gate", geom=rect(2, 58, -56, -34),
    src="satellite_trace", conf="medium", evidence="I3_south_gate / T19_south_edge",
    v1=["bld-south-gate"], ov=["O107"], inherit="bld-south-gate",
    overrides={"description": "南门门廊雨棚（约 56×22 m），按影像收缩；旧包络 4,407 m² 覆盖整个入口广场。"})

add(id="bld-gym-indoor-sw", name="室内篮球馆（敏泽体育，待确认）", kind="sports", geom=ov_union("O105"),
    src="overture", conf="low", evidence="T11_library_theatre / I3_south_gate",
    v1=[], ov=["O105"], inherit=None,
    overrides={"height_m": 10, "floors": 2, "color": "#d8d2c1",
               "description": "西南部独立长楼（原 59aeb538，788.1 m²，约 24×34 m）；高德“敏泽体育室内篮球馆”POI(−192.8,−73.9) 位于其东北角外，疑为该馆。"},
    note="新增（原未指派 O105，788 m²，真实独立建筑）。", pending=True)

add(id="bld-south-strip", name="南门产教园商业楼（待确认）", kind="service", geom=ov_union("O110"),
    src="overture", conf="low", evidence="T19_south_edge / K2_minxing_se_south",
    v1=[], ov=["O110"], inherit=None,
    overrides={"height_m": 6, "floors": 2, "color": "#d6d1c5",
               "description": "南侧校园边界沿街长条商业/配套楼（原 8573a761，1,198 m²，约 113×11 m）；周边有多个“天工产教园A区”商铺 POI。"},
    note="新增（原未指派 O110，1,198 m²，位于校园南缘；是否纳入校园建筑待校方确认）。", pending=True)


# ---- coverage check: every v1 registered id accounted for ----
used_v1 = set()
for b in B:
    used_v1.update(b.get("v1", []))
removed_v1 = {"bld-kaiwu", "bld-west3", "bld-west4", "bld-west6"}
missing_v1 = [i for i in v1_by_id if i not in used_v1 and i not in removed_v1]
print("v1 ids not referenced by any v2 item and not in removed list:", missing_v1)
print("v1 referenced:", len(used_v1), "removed/merged:", sorted(removed_v1 & set(v1_by_id)))

# ---------------------------------------------------------------------------
# Build v2 features
# ---------------------------------------------------------------------------
KIND_COLORS = {
    "academic": "#e7dcc6", "dorm": "#d3dfe1", "dining": "#e7c9a6", "service": "#d6d1c5",
    "sports": "#d8d2c1", "culture": "#d8c9b6", "library": "#d8dfdc", "admin": "#e7d9cc",
    "building": "#ddd7c8", "gate": "#d8c7a7", "plaza": "#d9cfb8", "sports-field": "#668d70",
}

features = []
inventory_rows = []
for b in B:
    geom = b["geom"].buffer(0)
    if geom.geom_type == "MultiPolygon":
        geom = max(geom.geoms, key=lambda g: g.area)
    if geom.geom_type != "Polygon":
        raise SystemExit(f"bad geometry for {b['id']}: {geom.geom_type}")
    # ensure exterior ring is closed & rounded
    ring = [[round(x, 2), round(y, 2)] for x, y in geom.exterior.coords]
    if ring[0] != ring[-1]:
        ring.append(ring[0])
    props = {}
    if b.get("inherit") and b["inherit"] in v1_by_id:
        props.update(v1_by_id[b["inherit"]]["properties"])
    p = {
        "id": b["id"], "name": b["name"], "kind": b["kind"],
        "source": b["src"],
        "inventory_version": "2026-12-20-v2",
        "v1_registered_ids": b.get("v1", []),
        "overture_codes": b.get("ov", []),
        "evidence_images": b["evidence"],
        "confidence": b["conf"],
        "review_status": "requires_manual_review" if b.get("pending") else "imagery_checked_pending_field_verification",
        "pending_confirmation": bool(b.get("pending")),
        "geometry_accuracy": "roof_outline_satellite_trace" if b["src"].startswith("satellite") else ("overture_polygon" if b["src"] == "overture" else "v1_handdrawn_envelope"),
        "footprint_scope": "roof_outline" if b["kind"] not in ("plaza", "sports-field") else "ground_area",
        "height_status": "estimated_placeholder", "floors_status": "estimated_placeholder",
        "floor_height_basis": "demo_placeholder_not_surveyed",
        "label_visible_in_3d": props.get("label_visible_in_3d", True),
        "poi_aliases": props.get("poi_aliases", []),
        "description": props.get("description", ""),
        "color": props.get("color", KIND_COLORS.get(b["kind"], "#ddd7c8")),
        "height_m": props.get("height_m", 12),
        "floors": props.get("floors", 3),
        "is_flat": bool(props.get("is_flat", False)),
        "surface": props.get("surface"),
    }
    if b["kind"] in ("plaza", "sports-field"):
        p["is_flat"] = True
        p["height_m"] = 0
        p["floors"] = None
    if b["kind"] == "gate":
        p["is_flat"] = False
    p.update(b.get("overrides", {}))
    if p.get("is_flat"):
        p["height_m"] = 0
        p["floors"] = None
    # ordered keys
    ordered = {
        "id": p["id"], "name": p["name"], "kind": p["kind"],
        "source": p["source"], "inventory_version": p["inventory_version"],
        "v1_registered_ids": p["v1_registered_ids"], "overture_codes": p["overture_codes"],
        "evidence_images": p["evidence_images"], "confidence": p["confidence"],
        "review_status": p["review_status"], "pending_confirmation": p["pending_confirmation"],
        "digitization_method": "satellite_imagery_visual_trace_v2" if "satellite" in p["source"] else p["source"],
        "geometry_accuracy": p["geometry_accuracy"], "footprint_scope": p["footprint_scope"],
        "centroid_local_m": [round(geom.centroid.x, 1), round(geom.centroid.y, 1)],
        "area_m2_approx": round(geom.area, 1),
        "height_m": p["height_m"], "height_status": p["height_status"],
        "floors": p["floors"], "floors_status": p["floors_status"],
        "floor_height_basis": p["floor_height_basis"],
        "is_flat": p["is_flat"], "surface": p.get("surface"),
        "label_visible_in_3d": p["label_visible_in_3d"],
        "poi_aliases": p["poi_aliases"], "description": p["description"],
        "color": p["color"], "v2_notes": b.get("note", ""),
    }
    feat = {
        "type": "Feature", "id": b["id"],
        "geometry": {"type": "Polygon", "coordinates": [ring]},
        "properties": ordered,
    }
    features.append(feat)
    inventory_rows.append({
        "v2_id": b["id"], "name": b["name"], "kind": b["kind"],
        "status": "待确认" if b.get("pending") else "已核对",
        "source": p["source"], "confidence": b["conf"],
        "area_m2": ordered["area_m2_approx"],
        "centroid_x": ordered["centroid_local_m"][0], "centroid_y": ordered["centroid_local_m"][1],
        "v1_registered_ids": ";".join(b.get("v1", [])),
        "overture_codes": ";".join(b.get("ov", [])),
        "evidence_images": b["evidence"], "note": b.get("note", ""),
    })

v2 = {
    "type": "FeatureCollection",
    "name": "nanchang-campus-named-building-footprints-2026-v2",
    "schemaVersion": "2.0.0",
    "createdAt": "2026-12-20T18:00:00Z",
    "coordinateSystem": "campus-local",
    "coordinateUnit": "meter",
    "crsNote": "NOT EPSG:4326. Local UTM50-relative metric frame: origin WGS84(115.755, 28.610), x=east, y=south. Do not label as WGS84/CRS84.",
    "supersedes": "named-building-footprints-2026.geojson (v1, 78 features)",
    "reconciliation": {
        "report": "demos/nanchang-campus/BUILDING_INVENTORY_2026-12-20.md",
        "validationDir": "demos/nanchang-campus/validation/2026-12-20-buildings/",
        "imagerySource": "Esri World Imagery (ArcGIS REST World_Imagery MapServer), z19 tiles, fetched 2026-12-20; imagery capture date unknown (mosaic contains strips of different dates)",
        "method": "Per-building reconciliation against Esri World Imagery z19 mosaic + Overture Maps 2026-12-16.0 + OSM 2026-12-19 + AMap POIs + 2026 hand-drawn map. Geometry: Overture polygon when aligned, otherwise satellite-traced approximate roof outline; construction-era SW buildings kept from v1 pending confirmation. No global shift applied to any building.",
        "buildings": sum(1 for f in features if f["properties"]["kind"] not in ("gate", "plaza", "sports-field")),
        "gates": sum(1 for f in features if f["properties"]["kind"] == "gate"),
        "flat_sites": sum(1 for f in features if f["properties"]["kind"] in ("plaza", "sports-field")),
        "totalFeatures": len(features),
        "pendingConfirmationCount": sum(1 for f in features if f["properties"]["pending_confirmation"]),
    },
    "unlocatedNamedLandmarks": v1.get("unlocatedNamedLandmarks", []) + [
        {"name": "开物楼", "reason": "2026 手绘图低置信包络与图书馆重叠 71%（1,611 m²），卫星影像未见可独立确认的“开物楼”楼体；v2 暂移除渲染并列入待确认清单，不臆造位置。"},
        {"name": "西3栋", "reason": "卫星影像该处（x≈−810,y≈−548）为绿地/树林与小路，未见建筑；手绘图包络与影像不符，v2 暂移除并列入待确认清单。"},
        {"name": "西4栋", "reason": "卫星影像该处（x≈−814,y≈−508）为树林/小路，未见建筑；v2 暂移除并列入待确认清单。"},
    ],
    "features": features,
}
json.dump(v2, open(os.path.join(OUT, "named-building-footprints-2026-v2.geojson"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

with open(os.path.join(OUT, "building-inventory-2026-12-20.csv"), "w", encoding="utf-8-sig", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(inventory_rows[0].keys()))
    w.writeheader()
    w.writerows(inventory_rows)
json.dump({"buildings": inventory_rows, "counts": v2["reconciliation"]},
          open(os.path.join(OUT, "building-inventory-2026-12-20.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

print("v2 features:", len(features), v2["reconciliation"])
# overlap check among solid buildings
solid = [(f["properties"]["id"], shape(f["geometry"]), f["properties"]["name"]) for f in features if not f["properties"]["is_flat"]]
ovp = []
for i in range(len(solid)):
    for j in range(i + 1, len(solid)):
        inter = solid[i][1].intersection(solid[j][1]).area
        if inter > 5:
            ovp.append((solid[i][0], solid[i][2], solid[j][0], solid[j][2], round(inter, 1)))
print("solid building overlaps >5m2:", len(ovp))
for r in ovp:
    print("  ", r)
flats = [(f["properties"]["id"], shape(f["geometry"]), f["properties"]["is_flat"]) for f in features if f["properties"]["is_flat"]]
ovf = []
for i in range(len(solid)):
    for j in range(len(flats)):
        inter = solid[i][1].intersection(flats[j][1]).area
        if inter > 100:
            ovf.append((solid[i][0], flats[j][0], round(inter, 1)))
print("solid x flat overlaps >100m2:", ovf)
