# Round 6 — 南昌工学院 Demo OSM 空间归属审计

## 本轮处理范围

输入：用户上传的 Overpass Turbo `export (1).geojson`，共 168 个要素。
目标：建立南昌工学院南昌校区 Demo 的连续物理校园工作范围，并剔除南昌医学院九龙湖校区的错误归属数据。

## 空间归属结论

- OSM 学校范围 `way/317074070`（南昌工学院）与 `way/317074068`（原南昌应用技术师范学院）作为相邻连片空间合并，用于本 Demo 的工作范围裁切。
- 合并范围只是 OSM institution-area candidate，不是校方权属边界、测绘边界或工程控制面。
- `building=school` 的 24 个建筑面，其质心落在南昌医学院九龙湖校区 `way/1023100301` 范围内，已排除，不得用于本 Demo。
- 合并范围内保留 6 个 `building=yes` 面作为候选，全部待影像逐栋核验。
- 位于范围外的山图村委会及周边住宅建筑排除。

## 候选图层统计

| 图层 | 要素数 | 几何 | QA 状态 |
|---|---:|---|---|
| 校园工作范围 | 1 | Polygon | 仅作裁切掩膜 |
| 建筑 | 6 | Polygon | 未逐栋影像核验 |
| 道路 | 7 | LineString | 裁切候选 |
| 水体 | 2 | Polygon | 裁切候选 |
| 运动设施 | 4 | Polygon | 裁切候选 |
| 绿地 | 0 | Polygon | 数据缺口 |
| POI | 1 | Point | 语义待复核 |

## 入库路径

- `public/data/gis/candidates/round6-campus-boundary.geojson`
- `public/data/gis/candidates/round6-buildings.geojson`
- `public/data/gis/candidates/roads.geojson`
- `public/data/gis/candidates/water.geojson`
- `public/data/gis/candidates/sports.geojson`
- `public/data/gis/candidates/greenery.geojson`
- `public/data/gis/candidates/pois.geojson`

所有图层保持候选状态，不自动提升为正式业务图层。

## 已采取的防误用措施

原 `public/data/gis/layers/buildings.geojson` 中 24 个 `building=school` 面被错误地作为南昌工学院建筑使用。空间复核确认其实际归属为南昌医学院九龙湖校区，已将正式建筑层清空，并保留候选层供后续核验。禁止在核验前恢复这些面。

## 尚未解决

1. 六个建筑候选需要最新卫星影像或校方可定位资料逐栋确认。
2. 需获取 Overture Buildings 或其他可靠建筑 footprint 数据补足覆盖。
3. 道路、水体、运动设施需复核实际现状与拓扑。
4. 绿地面数据缺失，需另找可信来源。
5. 需通过可定位控制点完成 OSM 与现有 3D 场景配准；在此之前不可直接叠加到现有手绘场景。

## 来源与许可

- 用户提供 Overpass Turbo GeoJSON（168 features）。
- OSM 学校范围：`way/317074068`、`way/317074070`。
- 排除范围：南昌医学院九龙湖校区 `way/1023100301`。
- OSM 数据遵循 ODbL。署名：`© OpenStreetMap contributors — https://www.openstreetmap.org/copyright`。
- 发布衍生数据库前评估 ODbL share-alike 义务。

## QA 图

本地核验图：`qa-round6-osm-campus.png`（当前尚未提交至 GitHub；待完成二进制资源写入后补入）。
