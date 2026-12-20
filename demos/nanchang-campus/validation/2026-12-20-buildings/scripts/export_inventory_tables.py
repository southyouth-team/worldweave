import csv, json, os, sys
from shapely.geometry import shape
sys.stdout.reconfigure(encoding='utf-8')
SCRATCH = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(SCRATCH, 'build-out')
v2 = json.load(open(os.path.join(OUT, 'named-building-footprints-2026-v2.geojson'), encoding='utf-8'))
REPO = os.environ.get('WORLDWEAVE_REPO') or os.path.abspath(os.path.join(SCRATCH, '..', '..', '..', '..', '..'))
v1 = json.load(open(os.path.join(REPO, 'src/data/registered-campus-v1/named-building-footprints-2026.geojson'), encoding='utf-8'))
cross = json.load(open(os.path.join(SCRATCH, 'crosswalk.json'), encoding='utf-8'))
ov_by_code = {o['code']: o for o in cross['overture']}
reg_by_code = {r['code']: r for r in cross['registered']}

# ---- Overture decisions ----
used = {}
for f in v2['features']:
    for c in f['properties']['overture_codes']:
        used.setdefault(c, []).append(f['properties']['id'])
manual = {
 'O018': ('ignored_small_ancillary', '', '东北体育场西南侧红顶小附属房（107.5 m²），非独立主体建筑，忽略。'),
 'O019': ('ignored_non_building', '', '室外篮球场/硬化球场群（2,054.2 m²），EAB 误检为非建筑；对应注册 排球场（is_flat）。'),
 'O020': ('ignored_small_ancillary', '', '球场边小构筑物/设备房（98.5 m²），忽略。'),
 'O032': ('ignored_small_ancillary', '', '世纪广场旁微小构筑物（17.9 m²），忽略。'),
 'O046': ('ignored_small_ancillary', '', '望月湖东岸小构筑物（20.1 m²），忽略。'),
 'O048': ('ignored_small_ancillary', '', '球场北侧小构筑物（33.6 m²），忽略。'),
 'O051': ('ignored_small_ancillary', '', '望月湖公园小亭（33.6 m²），忽略。'),
 'O054': ('ignored_small_ancillary', '', '博文广场东侧小亭/构筑物（71.7 m²），忽略。'),
 'O057': ('pending_confirmation_ignored_in_render', '', '博雅广场内小体量亭/构筑物（206.0 m²），影像清晰但性质不明，未纳入建筑渲染，列入待确认。'),
 'O076': ('ignored_small_ancillary', '', '天工书院东北角小附属房（80.6 m²），忽略。'),
 'O093': ('ignored_small_ancillary', '', '西南施工条带内小型结构（151.1 m²，影像为施工期），忽略；兰蕙楼位置以 AMap POI+手绘为准保留 v1 包络。'),
 'O099': ('ignored_small_ancillary', '', '西南施工条带内临时结构（134.4 m²），忽略。'),
 'O100': ('ignored_small_ancillary', '', '西南施工条带内临时结构（33.6 m²），忽略。'),
 'O104': ('ignored_small_ancillary', '', '体育场西南角小附属房（172.4 m²），忽略。'),
 'O106': ('merged_explained_not_in_outline', 'bld-theatre', '天工剧院南侧门廊/雨棚条带（215.1 m²），并入天工剧院说明，不单独计入轮廓。'),
 'O108': ('ignored_small_ancillary', '', '南侧边界沿街小型商业/岗亭（143.2 m²），忽略。'),
 'O109': ('ignored_small_ancillary', '', '南门东侧沿街小商铺/岗亭（168.0 m²），忽略。'),
 'O111': ('ignored_small_ancillary', '', '南侧沿街小构筑物（67.2 m²），忽略。'),
 'O112': ('ignored_small_ancillary', '', '南侧沿街小构筑物（80.6 m²），忽略。'),
 'O113': ('ignored_small_ancillary', '', '南侧沿街微小构筑物（13.4 m²），忽略。'),
}
rows = []
for code, o in ov_by_code.items():
    if code in used:
        ids = used[code]
        # classify
        if any(i in ('bld-west-slab-north', 'bld-lakeside-north', 'bld-b6-pending', 'bld-gym-indoor-sw', 'bld-south-strip', 'bld-se-annex-long') for i in ids):
            dec, reason = 'new_building_from_overture', '未指派 Overture 真实独立建筑，列入新增（名称/性质按影像与 POI 判定）。'
        elif any(i in ('bld-canteen4', 'bld-duxing') for i in ids):
            dec, reason = 'adopted_or_merged_into_traced', '影像确认真实建筑；v2 以卫星描迹为主并吸收该 Overture 面（EAB 仅覆盖局部/主体）。'
        else:
            dec, reason = 'adopted_or_merged', '与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。'
        rows.append(dict(code=code, overture_id=o['id'], short_id=o['short'], area_m2=o['area_m2'],
                         centroid_x=o['centroid'][0], centroid_y=o['centroid'][1],
                         source_resource=o['source'], v1_assigned_registered_id=o['assigned'],
                         decision=dec, v2_ids=';'.join(ids), reason=reason))
    else:
        dec, v2ids, reason = manual.get(code, ('unclassified', '', ''))
        rows.append(dict(code=code, overture_id=o['id'], short_id=o['short'], area_m2=o['area_m2'],
                         centroid_x=o['centroid'][0], centroid_y=o['centroid'][1],
                         source_resource=o['source'], v1_assigned_registered_id=o['assigned'],
                         decision=dec, v2_ids=v2ids, reason=reason))
rows.sort(key=lambda r: int(r['code'][1:]))
with open(os.path.join(OUT, 'overture-decisions.csv'), 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)

# ---- v1 changes ----
v1_rows = []
for f in v1['features']:
    p = f['properties']; vid = p['id']
    targets = [x for x in v2['features'] if vid in x['properties']['v1_registered_ids']]
    v1g = shape(f['geometry']); a1 = v1g.area; c1 = (v1g.centroid.x, v1g.centroid.y)
    if not targets:
        if vid == 'bld-west6':
            action = 'merged'; to = 'bld-canteen4'; reason = '与 bld-canteen4（第四食堂）包络重叠于同一栋 O064 建筑；合并为一栋，名称暂定第四食堂（待确认）。'
        elif vid == 'bld-kaiwu':
            action = 'removed_pending'; to = ''; reason = '低置信包络与图书馆重叠 71%（1,611.5 m²），影像无法确认独立“开物楼”楼体；移出渲染并列入待确认，不臆造。'
        else:
            action = 'removed_pending'; to = ''; reason = '卫星影像该处为绿地/树林与小路，未见建筑；手绘包络与影像不符，移出渲染并列入待确认。'
    elif len(targets) > 1:
        action = 'split'; to = ';'.join(t['properties']['id'] for t in targets)
        reason = f'大包络/合并体拆为 {len(targets)} 栋真实单体建筑。'
    else:
        t = targets[0]; g2 = shape(t['geometry']); a2 = g2.area; c2 = (g2.centroid.x, g2.centroid.y)
        moved = ((c2[0]-c1[0])**2 + (c2[1]-c1[1])**2) ** 0.5
        ratio = a2 / a1 if a1 else 0
        if t['properties']['source'].startswith('v1_kept'):
            action = 'kept'; reason = '保留旧包络（' + ('西南施工期影像无建筑，AMap POI 支持位置，待确认' if 'pending' in t['properties']['source'] else '低置信/非建筑要素维持原样') + '）。'
        elif moved < 1.5 and abs(ratio - 1) < 0.02:
            action = 'kept_geom_note'; reason = '几何基本沿用（含合并说明）。'
        else:
            action = 'moved_reshaped'
            reason = f'质心移动 {moved:.1f} m，面积 {a1:.0f}→{a2:.0f} m²（{ratio:.2f}×）；按影像/Overture 逐栋校正。'
        to = t['properties']['id']
    v1_rows.append(dict(v1_id=vid, v1_name=p['name'], v1_kind=p['kind'], v1_area_m2=round(a1, 1),
                        v1_centroid_x=round(c1[0], 1), v1_centroid_y=round(c1[1], 1),
                        action=action, v2_ids=to, reason=reason))
with open(os.path.join(OUT, 'v1-to-v2-changes.csv'), 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.DictWriter(f, fieldnames=list(v1_rows[0].keys())); w.writeheader(); w.writerows(v1_rows)

# ---- pending confirmation list ----
pend = []
for f in v2['features']:
    p = f['properties']
    if p['pending_confirmation']:
        pend.append(dict(type='v2_footprint', id=p['id'], name=p['name'], kind=p['kind'],
                         area_m2=p['area_m2_approx'], centroid_x=p['centroid_local_m'][0], centroid_y=p['centroid_local_m'][1],
                         why=p['v2_notes'] or p['description'], evidence=p['evidence_images']))
pend += [
 dict(type='removed_v1', id='bld-kaiwu', name='开物楼', kind='academic', area_m2='', centroid_x='', centroid_y='', why='低置信包络与图书馆重叠 71%，影像无法确认独立楼体；移出渲染，待校方指认位置。', evidence='S_library_sat / T11_library_theatre'),
 dict(type='removed_v1', id='bld-west3', name='西3栋', kind='dorm', area_m2='', centroid_x='', centroid_y='', why='影像该处为绿地/小路，无建筑；移出渲染，待确认。', evidence='S_westend_sat / M_lakeside_sat'),
 dict(type='removed_v1', id='bld-west4', name='西4栋', kind='dorm', area_m2='', centroid_x='', centroid_y='', why='影像该处为树林/小路，无建筑；移出渲染，待确认。', evidence='S_westend_sat / M_lakeside_sat'),
 dict(type='unlocated', id='', name='知行楼', kind='', area_m2='', centroid_x='', centroid_y='', why='两张参考图均读不到名称、高德无同名 POI；不臆造 footprint（沿用 v1 记录）。', evidence='—'),
 dict(type='unlocated', id='', name='电子信息楼', kind='', area_m2='', centroid_x='', centroid_y='', why='两张参考图均读不到名称；不臆造 footprint（沿用 v1 记录）。', evidence='—'),
 dict(type='overture_small', id='O057', name='博雅广场内小亭/构筑物', kind='', area_m2=206.0, centroid_x=377.1, centroid_y=-482.6, why='影像可见小体量屋顶（206 m²），性质不明；未纳入渲染。', evidence='J2_zhongxin_zhishan / T15_mingde_minzu_mingzhi'),
]
with open(os.path.join(OUT, 'pending-confirmation-2026-12-20.csv'), 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.DictWriter(f, fieldnames=list(pend[0].keys())); w.writeheader(); w.writerows(pend)

print('overture rows', len(rows), 'decisions', {d: sum(1 for r in rows if r['decision']==d) for d in sorted({r['decision'] for r in rows})})
print('v1 rows', len(v1_rows), 'actions', {a: sum(1 for r in v1_rows if r['action']==a) for a in sorted({r['action'] for r in v1_rows})})
print('pending rows', len(pend))
