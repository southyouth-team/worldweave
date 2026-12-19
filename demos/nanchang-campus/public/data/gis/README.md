# 南昌工学院 Demo GIS 数据说明

数据根目录：`public/data/gis/`。当前入库的是候选数据，不等于已验收的校园底图。

## 候选图层

| 文件 | 要素数 | 类型 | 当前状态 |
|---|---:|---|---|
| `candidates/round6-campus-boundary.geojson` | 1 | Polygon | OSM 校园范围候选，仅作裁切掩膜 |
| `candidates/round6-buildings.geojson` | 6 | Polygon | 建筑候选，待影像逐栋核验 |
| `candidates/roads.geojson` | 7 | LineString | 裁切道路候选 |
| `candidates/water.geojson` | 2 | Polygon | 水体候选 |
| `candidates/sports.geojson` | 4 | Polygon | 运动场地候选 |
| `candidates/greenery.geojson` | 0 | Polygon | 当前源数据缺口 |
| `candidates/pois.geojson` | 1 | Point | POI 候选，语义待复核 |

## 使用约束

- 两个相邻院校范围合并为南昌工学院 Demo 连续物理空间；原机构来源标签保留。
- 南昌医学院九龙湖校区不纳入本 Demo。
- 候选边界不是官方权属或测绘边界，仅用于分析裁切。
- 建筑轮廓未逐栋影像核验，不得渲染成权威建筑 footprint；建筑高度未提供。
- POI 点不代表建筑位置或建筑轮廓。
- 绿地要素数为 0 只代表当前导出缺少可用绿地面，不代表校园没有绿化。
- Round 3 基于错误图片配准得到的 41 个建筑包络坐标已作废，不得重新引入。
- 不得使用随机或规则阵列几何填补缺失建筑。

## 来源与授权

源数据为用户提供的 Overpass Turbo GeoJSON，含 OpenStreetMap 数据，遵循 ODbL。地图展示保留：

`© OpenStreetMap contributors — https://www.openstreetmap.org/copyright`

分发衍生数据库前评估 ODbL share-alike 义务。
