# 2026-12-20-buildings：建筑清单对账与 v2 footprint 产物

本目录是 `demos/nanchang-campus/BUILDING_INVENTORY_2026-12-20.md` 的配套数据、脚本与证据图。**未提交、未 push**；旧三份报告与旧 validation 目录未改动。

## 数据来源与署名

- **Esri World Imagery**（ArcGIS REST `World_Imagery/MapServer`，z19 瓦片，2026-12-20 拉取；官方影像拍摄日期未知，拼接图含不同时期条带）。瓦片缓存与拼接原图只在本地 scratch（`$CAMPUS_IMAGERY_SCRATCH` 或系统 temp），**不在仓库**；本目录只保留叠加示意图。
- **Overture Maps** release `2026-12-16.0`：© Overture Maps Foundation contributors，ODbL 1.0；校园内 107 栋来自 `east_asian_buildings`（CC-BY-4.0，DOI `10.5281/zenodo.8174931`，version `2024-11-01`），6 栋来自 OpenStreetMap（© OpenStreetMap contributors，ODbL 1.0，快照 `2026-11-29`）。原始逐栋数据见 `../2026-12-20-overture/`。
- **OpenStreetMap** 2026-12-19 拉取：© OpenStreetMap contributors，ODbL 1.0（原始数据见 `../2026-12-20-osm/`）。
- **高德 POI**：经 Demo 现有浏览器端 AMap 代码检索，仅用于名称/位置佐证；完整 POI 列表未写入仓库。
- 2026 手绘图配准结果：沿用 `src/data/registered-campus-v1/`（未改动）。

## 文件说明

| 文件 | 说明 |
|---|---|
| `named-building-footprints-2026-v2.geojson` | v2 footprint（与 `src/data/registered-campus-v2/named-building-footprints-2026-v2.geojson` 同内容）：96 要素 = 85 建筑 + 4 校门 + 7 平面场地，campus-local 米制 |
| `building-inventory-2026-12-20.csv` / `.json` | 完整建筑清单/台账 102 行：96 个渲染要素（逐栋含 action、与旧 v1 的质心偏移/面积比、几何来源、Overture 编号、证据图、片区图、备注）+ 6 行未渲染/未定位（开物楼、西3、西4、O057、知行楼、电子信息楼） |
| `overture-decisions.csv` | 校园边界内 113 栋 Overture 建筑逐栋结论（adopted / merged / new / ignored / pending）与理由 |
| `v1-to-v2-changes.csv` | 旧 78 个注册 footprint 逐栋去向（保留/移动/拆分/合并/删除）、旧面积/质心、移动量/面积比 |
| `pending-confirmation-2026-12-20.csv` | 34 行待主人/校方确认清单（28 个 v2 footprint + 3 移出 + 2 未定位 + 1 广场小亭） |
| `registered-footprints-crosswalk.csv` | R01–R78 ↔ 旧 v1 id ↔ v2 id 对照 |
| `crosswalk.json` | O001–O113 / R01–R78 / OSM 6 栋 的编号、质心、指派关系快照（构建脚本输入） |
| `imagery-metadata.json` | 影像来源 URL 模板、z19、442 瓦片、本地网格、获取时间（UTC/本地）、分辨率与日期局限说明 |
| `evidence-figures.csv` | 证据图索引 |
| `figures/` | 叠加示意图与证据放大图（01–06 总览/象限，10–28 关键证据，29–31 Demo 截图） |
| `scripts/` | 可复算脚本（见下） |

## 复算

```bash
cd demos/nanchang-campus/validation/2026-12-20-buildings/scripts
export CAMPUS_IMAGERY_SCRATCH=/path/to/scratch   # 瓦片/拼接图输出目录（勿放仓库）
export WORLDWEAVE_REPO=/path/to/worldweave       # 默认自动向上 5 级推断
python fetch_esri_tiles.py        # 拉取 442 张 z19 瓦片并重建 campus-local 0.4m 网格拼接图
python zoom_satellite.py NAME X0 X1 Y0 Y1 both 0.12   # 可选：生成局部放大叠加图
python build_v2_footprints.py     # 生成 v2 footprint、清单，并断言无实体建筑重叠
python export_inventory_tables.py # Overture 结论 / v1→v2 去向 / 待确认表
python export_inventory_ledger.py # 完整建筑清单 CSV/JSON（带 action、偏移、面积比）
python plot_v2_overlays.py        # 总览/象限/前后对比图（输出到 scripts/v2plots）
```

依赖：Python 3.13、`requests`、`Pillow`、`numpy`、`matplotlib`、`shapely`。脚本默认从仓库相对路径读取 v1 / Overture / OSM 数据；`crosswalk.json` 随本目录提供。

## 口径提醒

- campus-local 米制（x 东、y 南，原点 WGS84 115.755E/28.610N，UTM 50N 相对坐标），不是 EPSG:4326；场景变换仍为 `scene-base-map-transform.json`，**无全局平移**。
- 所有高度/层数为 `estimated_placeholder`，本轮不解决高度。
- 本项目为第三方影像/开放数据/手绘图目视对账，**非测绘成果**；不用于权属、导航、消防或工程安全用途。
