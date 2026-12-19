# 南昌校区统一空间数据资产 v1.0

本目录是统一数据资产登记入口。完整原始资料包（约 15 MB）独立交付，包含原始 Overpass 导出、Round3 平面图像素几何、参考图、QA 资料及完整建筑实体清单。

## 本版数据基线

- 目标范围：南昌工学院与原南昌应用技术师范学院连片物理空间；排除南昌医学院九龙湖校区。
- 168 要素 Overpass 导出：主要地理候选来源。
- 339 要素 Overpass 导出：历史宽范围来源；其中 24 个南昌医学院建筑面不得并入目标场景。
- Round3 平面图：41 个建筑组团包络，坐标系为 IMAGE_PIXEL；旧配准已失效。
- OSM 建筑：6 个 footprint 候选，尚未逐栋影像核验。
- 高德：目前仅恢复到一个南昌工学院 POI 锚点（GCJ-02），没有恢复到建筑 footprint 或完整 POI 导出。
- 官方 2024 校园导览图：用于地标拓扑与相对布局参考，不是测绘底图。

## 坐标与匹配政策

1. IMAGE_PIXEL 与 EPSG:4326 几何必须分层保存；只有通过独立控制点验证的变换才能转换。
2. 高德 GCJ-02 坐标不得直接与 WGS84 比较；必须先做坐标转换并记录转换方法。
3. 不接受未经审核的 POI—建筑最近邻自动绑定。
4. 建筑匹配至少记录 match_method、distance_m、confidence、review_status、source_ids。
5. 建筑高度缺失时保持 null；不得伪造实测高度。

## 数据目录约定

- `asset-registry/v1/metadata.json`：范围、统计、坐标政策和缺口。
- `asset-registry/v1/source-catalog.json`：来源登记、坐标系和许可。
- `asset-registry/v1/entity-index.json`：实体类型和审核状态汇总。
- 完整原始资料包中的 `geo/`、`plan/`、`source/`、`qa/` 保留原始数据及处理追溯。

## 许可

OSM 衍生数据遵循 ODbL。展示署名：© OpenStreetMap contributors — https://www.openstreetmap.org/copyright。分发衍生数据库前评估 ODbL 义务。


## 已纳入仓库的 GeoJSON

本版将 Round6 候选图层复制到 `geo/` 子目录，便于独立审查，不接入默认渲染：
- `campus-boundary-candidate.geojson`（1）
- `buildings-osm-candidate.geojson`（6）
- `roads-candidate.geojson`（7）
- `water-candidate.geojson`（2）
- `sports-candidate.geojson`（4）
- `pois-candidate.geojson`（0；已排除校外南昌工业工程学校 POI）
- `greenery-round6-empty.geojson`（0；仅表示该轮采集无结果）

注意：统一数据包中另有 3 个 landscape/landuse 候选；它们不等同于经核验的绿地，后续应单独导入并审查。
