import csv, json, math, os, sys, collections
from shapely.geometry import shape
sys.stdout.reconfigure(encoding='utf-8')
SCRATCH = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(SCRATCH, 'build-out')
REPO = r'E:/workspace/worldweave'
v2 = json.load(open(os.path.join(OUT, 'named-building-footprints-2026-v2.geojson'), encoding='utf-8'))
v1 = json.load(open(os.path.join(REPO, 'src/data/registered-campus-v1/named-building-footprints-2026.geojson'), encoding='utf-8'))
v1_by_id = {f['properties']['id']: f for f in v1['features']}
cross = json.load(open(os.path.join(SCRATCH, 'crosswalk.json'), encoding='utf-8'))
reg_by_v1 = {r['id']: r for r in cross['registered']}
v2_by_v1 = collections.defaultdict(list)
for f in v2['features']:
    for vid in f['properties']['v1_registered_ids']:
        v2_by_v1[vid].append(f['properties']['id'])
split_v1 = {k: v for k, v in v2_by_v1.items() if len(v) > 1}

def region_fig(x, y):
    if x < -240:
        return '03-quad-NW.jpg' if y < -430 else '05-quad-SW.jpg'
    return '04-quad-NE.jpg' if y < -430 else '06-quad-SE.jpg'

rows = []
for i, f in enumerate(v2['features'], 1):
    p = f['properties']; g = shape(f['geometry'])
    c = (g.centroid.x, g.centroid.y)
    vids = p['v1_registered_ids']
    ovs = p['overture_codes']
    if not vids:
        action = '新增'; matched = ''; shift = ''; ratio = ''
    elif any(v in split_v1 for v in vids):
        action = '拆分'; matched = ';'.join(vids)
        # shift vs old matching v1
        v0 = vids[0]; g1 = shape(v1_by_id[v0]['geometry'])
        shift = round(math.hypot(c[0]-g1.centroid.x, c[1]-g1.centroid.y), 1)
        ratio = round(g.area / g1.area, 2) if g1.area else ''
    else:
        v0 = vids[0]; g1 = shape(v1_by_id[v0]['geometry'])
        shift = round(math.hypot(c[0]-g1.centroid.x, c[1]-g1.centroid.y), 1)
        ratio = round(g.area / g1.area, 2) if g1.area else ''
        matched = v0
        if v0 == 'bld-west6':
            action = '合并'
        elif p['source'].startswith('v1_kept'):
            action = '保留（待确认）' if p['pending_confirmation'] else '保留'
        elif shift < 1.5 and abs(ratio - 1) < 0.02:
            action = '保留'
        else:
            action = '移动'
    if p['pending_confirmation'] and action == '移动':
        action = '移动（待确认）'
    if p['pending_confirmation'] and action == '拆分':
        action = '拆分（部分待确认）'
    if p['pending_confirmation'] and action == '新增':
        action = '新增（待确认）'
    listing = '平面场地' if p['kind'] in ('plaza', 'sports-field') else ('校门' if p['kind'] == 'gate' else '建筑')
    rows.append(dict(
        inventory_id=f"B{i:03d}", v2_id=p['id'], name=p['name'], kind=p['kind'], listing_type=listing,
        action=action, rendered='yes', status='待确认' if p['pending_confirmation'] else '已核对',
        area_m2=p['area_m2_approx'], centroid_x=p['centroid_local_m'][0], centroid_y=p['centroid_local_m'][1],
        geom_source=p['source'], confidence=p['confidence'],
        v1_registered_ids=';'.join(vids), shift_from_v1_m=shift, area_ratio_v2_v1=ratio,
        overture_codes=';'.join(ovs), evidence_images=p['evidence_images'],
        region_figure=region_fig(*c), note=(p.get('v2_notes') or '') or p.get('description', ''),
    ))
# append non-rendered ledger rows
extra = [
 dict(inventory_id='', v2_id='', name='开物楼', kind='academic', listing_type='建筑', action='删除（待确认）', rendered='no', status='待确认',
      area_m2='', centroid_x='', centroid_y='', geom_source='v1_removed', confidence='low', v1_registered_ids='bld-kaiwu',
      shift_from_v1_m='', area_ratio_v2_v1='', overture_codes='', evidence_images='16-evidence-library-theatre / 22-evidence-innovation',
      region_figure='06-quad-SE.jpg', note='旧低置信包络与图书馆重叠 71%（1,611.5 m²），影像未见可独立确认楼体；移出渲染，待校方指认。'),
 dict(inventory_id='', v2_id='', name='西3栋', kind='dorm', listing_type='建筑', action='删除（待确认）', rendered='no', status='待确认',
      area_m2='', centroid_x='', centroid_y='', geom_source='v1_removed', confidence='low', v1_registered_ids='bld-west3',
      shift_from_v1_m='', area_ratio_v2_v1='', overture_codes='', evidence_images='10-evidence-west-slabs-pavilions',
      region_figure='03-quad-NW.jpg', note='影像该处（−810,−548）为绿地/小路，无建筑；移出渲染。'),
 dict(inventory_id='', v2_id='', name='西4栋', kind='dorm', listing_type='建筑', action='删除（待确认）', rendered='no', status='待确认',
      area_m2='', centroid_x='', centroid_y='', geom_source='v1_removed', confidence='low', v1_registered_ids='bld-west4',
      shift_from_v1_m='', area_ratio_v2_v1='', overture_codes='', evidence_images='10-evidence-west-slabs-pavilions',
      region_figure='03-quad-NW.jpg', note='影像该处（−814,−508）为树林/小路，无建筑；移出渲染。'),
 dict(inventory_id='', v2_id='', name='博雅广场内小亭/构筑物 (O057)', kind='', listing_type='构筑物', action='待确认（未渲染）', rendered='no', status='待确认',
      area_m2=206.0, centroid_x=377.1, centroid_y=-482.6, geom_source='overture', confidence='low', v1_registered_ids='',
      shift_from_v1_m='', area_ratio_v2_v1='', overture_codes='O057', evidence_images='18-evidence-mingde-minzu',
      region_figure='06-quad-SE.jpg', note='影像可见小体量屋顶（206 m²），性质不明；未纳入渲染。'),
 dict(inventory_id='', v2_id='', name='知行楼', kind='', listing_type='地标', action='未定位（不臆造）', rendered='no', status='待确认',
      area_m2='', centroid_x='', centroid_y='', geom_source='unlocated', confidence='', v1_registered_ids='',
      shift_from_v1_m='', area_ratio_v2_v1='', overture_codes='', evidence_images='—', region_figure='—',
      note='两张参考图均读不到名称、高德无同名 POI；沿用 v1 未定位记录。'),
 dict(inventory_id='', v2_id='', name='电子信息楼', kind='', listing_type='地标', action='未定位（不臆造）', rendered='no', status='待确认',
      area_m2='', centroid_x='', centroid_y='', geom_source='unlocated', confidence='', v1_registered_ids='',
      shift_from_v1_m='', area_ratio_v2_v1='', overture_codes='', evidence_images='—', region_figure='—',
      note='两张参考图均读不到名称；沿用 v1 未定位记录。'),
]
rows += extra
with open(os.path.join(OUT, 'building-inventory-2026-12-20.csv'), 'w', encoding='utf-8-sig', newline='') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
json.dump({'inventory': rows, 'reconciliation': v2['reconciliation']}, open(os.path.join(OUT, 'building-inventory-2026-12-20.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('rows', len(rows), 'actions', dict(collections.Counter(r['action'] for r in rows)))
print('rendered buildings/gates/flats:', sum(1 for r in rows if r['rendered']=='yes' and r['listing_type']=='建筑'), sum(1 for r in rows if r['rendered']=='yes' and r['listing_type']=='校门'), sum(1 for r in rows if r['rendered']=='yes' and r['listing_type']=='平面场地'))
