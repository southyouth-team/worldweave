# registered-campus-v2：逐栋对账后的建筑 footprint（2026-12-20）

本目录是 Demo 当前渲染使用的建筑/场地数据版本，坐标系与 `../registered-campus-v1/` 完全一致（WGS84 → UTM 50N → campus-local 米制，原点 `WGS84(115.755, 28.610)`，x=东、y=南；场景变换仍为 `scene-base-map-transform.json`，**没有全局平移**）。

## 文件

- `named-building-footprints-2026-v2.geojson`：96 个要素 = **85 栋建筑 + 4 个校门（gate） + 7 个平面场地（3 plaza + 4 sports-field）**。
  - v1（`../registered-campus-v1/named-building-footprints-2026.geojson`，78 个 = 67 建筑 + 4 门 + 7 平面）**保留未动**，作为来源链与回溯依据；`src/poi/registeredCampus.js` 已改为读取本目录 v2。

## 数据来源与口径

- 对账依据：Esri World Imagery z19 卫星影像（2026-12-20 拉取；**官方影像拍摄日期未知**，拼接图中含不同时期条带，西南角条带较早、为施工/裸土状态）、Overture Maps release `2026-12-16.0`（EAB CC-BY-4.0 + OSM ODbL）、OSM 2026-12-19、高德 POI（浏览器端现有 AMap 代码拉取）以及 2026 手绘图配准结果。
- 几何来源（`properties.source`）：
  - `overture`：直接采用 Overture 建筑多边形（与影像屋面吻合）；
  - `satellite_trace` / `satellite_trace_from_overture`：按卫星影像屋面人工读图描迹的近似轮廓（精度约 ±2–5 m）；
  - `v1_kept` / `v1_kept_pending_confirmation`：保留 v1 包络（后者为西南施工期影像无建筑、依高德 POI 与手绘暂留的 4 栋，待确认）。
- 每个要素属性包含：`id`、`name`、`kind`、`source`、`v1_registered_ids`（对应/拆分来源的 v1 id）、`overture_codes`（本仓库 `O###` 编号，对照 `demos/nanchang-campus/validation/2026-12-20-buildings/` 下的 crosswalk/decision 表）、`evidence_images`（核对用片区/放大图编号）、`confidence`、`pending_confirmation`、`centroid_local_m`、`area_m2_approx`、`height_m` / `floors`（仍为 `estimated_placeholder` 展示占位）、`is_flat` / `surface`、`poi_aliases`、`description`、`v2_notes`。
- 对账与变化明细见 `demos/nanchang-campus/BUILDING_INVENTORY_2026-12-20.md` 及 `demos/nanchang-campus/validation/2026-12-20-buildings/`。

## 重要限制

- 本数据为第三方影像/开放数据/手绘图逐栋目视对账结果，**不是测绘成果**，不得用于权属、导航、消防或工程安全用途。
- 高度/层数仍是展示占位估算，本轮不解决高度。
- 标 `pending_confirmation: true` 的 28 个要素（含名称归属、轮廓近似或影像时效不确定）需校方/主人确认；另有 3 个 v1 footprint（开物楼、西3栋、西4栋）因影像无法确认已移出渲染并列入待确认清单。
- Esri World Imagery 拍摄日期未知且局部条带存在时间差/接缝；高德 POI 定位为近似落点（数十米误差）。
