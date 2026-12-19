# 南昌工学院 Demo GIS 数据说明

数据根目录：`public/data/gis/`

- `candidates/round6-campus-boundary.geojson`：两个相邻院校范围合并后的 OSM 候选边界，仅用于分析裁切，不是正式测绘边界。
- `metadata.json`：来源、统计、空间范围和质量限制。
- `layers/`：仅放经过核验、可供 Demo 稳定消费的正式图层。
- `candidates/`：未核验候选数据，默认不得作为权威校园底图。

本轮统计：建筑 6、道路 7、水体 2、绿地 0、运动场地 4、POI 1。建筑轮廓仍需影像核验；绿地 0 是数据缺口，不代表没有绿化。建筑高度未提供。

授权：本数据包含 OpenStreetMap 数据，遵循 ODbL。展示时保留 © OpenStreetMap contributors — https://www.openstreetmap.org/copyright。分发衍生数据库前评估 ODbL 义务。
