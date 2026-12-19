# 南昌校区统一空间数据资产 v1.0

本目录是南昌工学院 Demo 的统一数据资产登记入口。数据按坐标系、来源和审核状态分层保存；候选数据不自动进入默认场景渲染。

## 本版数据基线

- 目标范围：南昌工学院与原南昌应用技术师范学院连片物理空间；排除南昌医学院九龙湖校区。
- 168 要素 Overpass 导出：主要地理候选来源。
- 339 要素 Overpass 导出：历史宽范围来源；其中 24 个南昌医学院建筑面不得并入目标场景。
- 平面图数字化：41 个组团包络，原始坐标系 IMAGE_PIXEL；旧配准已失效，当前不做地理定位。
- OSM 建筑：6 个 footprint 候选，尚未逐栋影像核验。
- 道路 7、水体 2、运动设施 4、景观/土地利用 3。
- 校内 POI 候选 0；原始唯一点位“南昌工业工程学校”已按空间复核排除。
- 高德：目前仅恢复到一个南昌工学院 POI 锚点（GCJ-02），没有恢复到建筑 footprint 或完整 POI 导出。
- 官方 2024 校园导览图：用于地标拓扑与相对布局参考，不是测绘底图。
- 新发现 2026 级新生报到指南中的校园平面图与手绘地图（转载页面注明来源为南昌工学院）：作为更新的整体占地与功能区布局参考，已登记为 SRC-006；尚未数字化，且无比例尺、坐标系或测绘控制点。

## 坐标与匹配政策

1. IMAGE_PIXEL 与 EPSG:4326 几何必须分层保存；只有通过独立控制点验证的变换才能转换。
2. 平面图组团几何使用原图像素坐标，source_pixel_vertices 为原始数字化顶点；不得按经纬度解释。
3. 高德 GCJ-02 坐标不得直接与 WGS84 比较；必须先做坐标转换并记录转换方法。
4. 不接受未经审核的 POI—建筑最近邻自动绑定。
5. 建筑匹配至少记录 match_method、distance_m、confidence、review_status、source_ids。
6. 建筑高度缺失时保持 null；不得伪造实测高度。

## 数据目录

- metadata.json：范围、统计、坐标政策和缺口。
- source-catalog.json：来源登记、坐标系和许可。
- entity-index.json：实体类型和审核状态汇总。
- building-entity-inventory.json：47 个实体的逐实体清单（41 个平面图组团 + 6 个 OSM 建筑候选）。
- plan/building-cluster-zones-pixel.geojson：41 个 IMAGE_PIXEL 组团包络；不是单栋屋顶轮廓。
- plan/individual-building-roof-envelope-candidates-v1.geojson：50 个建筑/屋顶体量候选；其中 4 个可由图上标签确认名称的建筑、另 3 个未命名中央教学区屋顶体量已进行第二轮边缘描绘；学生生活活动中心东侧独立翼楼新增为待核名候选。全部仍需人工复核，不是测绘屋顶轮廓。
- geo/：地理坐标候选层，包括建筑、道路、水体、运动设施、景观/土地利用和 POI。
- source/：来源审计、官方来源登记和地标登记。

## 已纳入仓库的 GeoJSON

- geo/campus-boundary-candidate.geojson（1；分析裁切掩膜，不是测绘边界）
- geo/buildings-osm-candidate.geojson（6；待影像核验）
- geo/roads-candidate.geojson（7）
- geo/water-candidate.geojson（2）
- geo/sports-candidate.geojson（4）
- geo/landscape-landuse-candidate.geojson（3；土地利用/景观候选，不统一视为绿地）
- geo/pois-candidate.geojson（0；已排除校外 POI）
- geo/greenery-round6-empty.geojson（0；仅表示该轮采集无结果，不代表校园没有绿化）

## 尚未完成

2026 级新生报到指南中的新版校园平面图已完成来源发现与登记，但尚未完成栅格校正、建筑占地矢量化和与 OSM 地理图层的独立配准。当前 Three.js 场景仍使用 2024 导览图的相对布局示意；新版地图尚未接入渲染。

50 个建筑包络候选中仍有部分复合体量尚未完成逐栋拆分和边缘精修；没有经独立控制点验证的地理配准；没有完整且经影像核验的建筑屋顶轮廓；没有人工确认的组团—建筑匹配；没有可验证的建筑高度；没有完成卫星影像逐栋核验。不得将本数据包表述为完整校园 GIS 底图。

## 许可

OSM 衍生数据遵循 ODbL。展示署名：© OpenStreetMap contributors — https://www.openstreetmap.org/copyright。分发衍生数据库前评估 ODbL 义务。
