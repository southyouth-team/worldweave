# 南昌工学院 GIS 数据底座

本目录用于承载用户提供的 Overpass Turbo GeoJSON 导出及其派生图层。数据核验结果：原始导出 339 个要素（Polygon 99、LineString 231、Point 9）；筛选建筑 24 个 Polygon、道路 52 条 LineString、水体 1 个 Polygon、绿地/休闲区域 8 个 Polygon、POI 1 个 Point、设施区域 1 个 Polygon。

## 空间参考

- 原始坐标：WGS84，经纬度；原始数据不得原位改写。
- 投影：UTM 50N / EPSG:32650。
- 局部原点：115.755°E、28.61°N（工程坐标原点，不是测绘控制点）。
- Three.js：X 向东、Z 向南，单位米；Y 为建筑高度。
- 转换函数：`src/data/coordinates.js`，提供 `wgs84ToUtm50`、`wgs84ToLocal`、`projectFeatureCollection`。

## 数据质量限制

1. 本次导出没有可确认的南昌工学院官方校园边界 Polygon。采集范围只是分析窗口，不是校园边界。
2. 道路要素范围超出分析窗口，后续必须按核验后的校园边界筛选/裁切。
3. 建筑高度没有提供，不得将估算高度描述为实测数据。
4. POI 点不能替代建筑 footprint。
5. GIS 几何尚未与当前演示场景完成空间配准。本阶段不覆盖现有手工描绘布局，避免未经校准的错位叠加。

## 署名与许可

数据来自 OpenStreetMap，按 ODbL 提供。公开展示时保留：`© OpenStreetMap contributors — https://www.openstreetmap.org/copyright`。分发衍生数据库前评估 ODbL 署名及相同方式共享义务。

## 下一阶段

获取校方总平面图/正射影像/正式边界，以多个非共线控制点校准；验收建筑轮廓、道路连通性、水体岸线和校内外分类后，再将 GeoJSON 图层接入 Three.js。
