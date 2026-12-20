# OSM 校核数据与复算说明（2026-12-20）

本目录是 `demos/nanchang-campus/OSM_VALIDATION_2026-12-20.md` 的支撑数据和复算脚本。**只做校核，没有修改 `src/data/registered-campus-v1/`、`src/main.js` 或 `demos/nanchang-campus/public/data/gis/` 下的现有文件。**

## 数据来源与许可

- 数据：OpenStreetMap，通过 Overpass API 于 **2026-12-20 00:08（北京时间）** 拉取；`osm3s.timestamp_osm_base = 2026-12-19T16:08:46Z`。
- 查询 bbox（WGS84）：`28.598–28.625°N, 115.735–115.780°E`。
- 查询要素：`way/relation["building"]`、`way["building:part"]`、`way/relation["natural"="water"]`、`way["waterway"="riverbank"]`、`way/relation["leisure"~"pitch|track|stadium|sports_centre|playground"]`、`way["landuse"="education"]`、`way["amenity"="university"]`；`out tags geom`。
- 原始返回：89 个带几何的 way（74 建筑、9 水体、4 运动场、2 `amenity=university` 面）。
- 许可与署名：**© OpenStreetMap contributors，ODbL 1.0**（https://www.openstreetmap.org/copyright）。衍生 GeoJSON 的每个 feature 均带 `source`、`license`、`attribution`、`osm_timestamp` 字段。

复现拉取命令（一次请求，未循环刷取）：

```bash
curl -sS --max-time 90 -A "worldweave-campus-check/1.0" -H "Accept: application/json" \
  -G "https://overpass-api.de/api/interpreter" \
  --data-urlencode 'data=[out:json][timeout:60];(way["building"](28.598,115.735,28.625,115.780);relation["building"](28.598,115.735,28.625,115.780);way["building:part"](28.598,115.735,28.625,115.780);way["natural"="water"](28.598,115.735,28.625,115.780);relation["natural"="water"](28.598,115.735,28.625,115.780);way["waterway"="riverbank"](28.598,115.735,28.625,115.780);way["leisure"~"pitch|track|stadium|sports_centre|playground"](28.598,115.735,28.625,115.780);relation["leisure"~"pitch|track|stadium|sports_centre|playground"](28.598,115.735,28.625,115.780);way["landuse"="education"](28.598,115.735,28.625,115.780);way["amenity"="university"](28.598,115.735,28.625,115.780););out tags geom;' \
  -o osm-raw-2026-12-20.json
```

## 文件

| 文件 | 说明 |
|---|---|
| `osm-raw-2026-12-20.json` | Overpass 原始返回（ODbL，保留 `osm3s` 时间戳与版权声明） |
| `validate_osm.mjs` | 校核计算脚本：同一坐标链 WGS84→UTM50→campus-local，名称匹配、IoU/质心/面积/朝向、水体/运动场/边界对比、变换拟合 |
| `plot_overlays.py` | 叠加图绘制脚本（matplotlib，读取下面本地坐标 GeoJSON） |
| `osm-validation-results.json` | 全部结构化结果（含 74 个 OSM 建筑、24 个南昌医学院建筑逐栋行、6 个本校园建筑候选、水体、运动场、拟合结果） |
| `building-comparison.csv` | 逐栋对比表（全部 74 个 OSM 建筑最近/最佳候选 + 3 条名称关系） |
| `osm-buildings-wgs84-2026-12-20.geojson` | 74 个 OSM 建筑（WGS84 经纬度，直出 Overpass 坐标） |
| `osm-buildings-local-2026-12-20.geojson` | 同 74 个建筑，campus-local 米制（x=东、y=南） |
| `osm-water-wgs84-2026-12-20.geojson` / `osm-water-local-2026-12-20.geojson` | 9 个 OSM 水体 |
| `osm-sports-wgs84-2026-12-20.geojson` / `osm-sports-local-2026-12-20.geojson` | 4 个 OSM 运动场 |
| `osm-institutions-local-2026-12-20.geojson` | OSM `amenity=university` 面（含 `way/1023100301` 南昌医学院九龙湖校区） |
| `demo-campus-boundary-local-2026-12-20.geojson` | 仓库现有 `round6-campus-boundary.geojson`（OSM `way/317074068`+`317074070` 合并候选）的本地坐标副本；仅用于显示/裁切参照 |
| `handdrawn-context-water-local-2026-12-20.geojson` | `map-context-2026.json` 中手绘图水体粗描的本地坐标副本（对照用，非 OSM） |
| `01-overview-osm-vs-registered.png` | 全景：78 个 footprint、6 个本校园 OSM 建筑、24 个南昌医学院 OSM 建筑、水体/运动场/边界 |
| `02-west-buildings-zoom.png` | 西侧 6 个 OSM 建筑与注册粗包络局部放大 |
| `03-water-validation.png` | 望月湖与西湖（北）水体对照 |
| `04-sports-validation.png` | 4 个 OSM 运动场与注册体育类 footprint 对照 |
| `run-log.txt` | 最近一次 `validate_osm.mjs` 控制台输出 |

## 复算

```bash
# 仓库根目录；根目录 node_modules 已有 polygon-clipping@0.15.7
node demos/nanchang-campus/validation/2026-12-20-osm/validate_osm.mjs
python demos/nanchang-campus/validation/2026-12-20-osm/plot_overlays.py
```

坐标链完全复用 `demos/nanchang-campus/src/data/coordinates.js` 的 `wgs84ToLocal`（原点 `WGS84 115.755°E, 28.610°N`；UTM 50N 相对米制；x=东，y=南）。面积用 shoelace 公式，质心用面积加权质心公式，交并面积用 `polygon-clipping`，朝向用最小外接矩形长轴（相对正东、模 180°）。

## 关键口径提醒

1. Overpass 返回的 24 个 `building=school` 面（23 个带名称，含“笃行楼”“学生活动中心×2”“学1–12栋”；1 个无名）全部落在 `way/1023100301` **南昌医学院（九龙湖校区）** 范围内，不在本 Demo 的南昌工学院/原南昌应用技术师范学院校园工作范围内。仓库 `ROUND6_OSM_SPATIAL_AUDIT.md` 与 `GIS_DATA.md` 已记录该空间归属；本次 OSM 原始几何再次独立确认。
2. 本校园工作范围内 OSM 只有 6 个 **无名** `building=yes` 候选（`way/1391414409–14`），与仓库现有 `round6-buildings.geojson` 完全一致（IoU=1）。它们是约 101×17.8 m 的矩形，仓库状态为“待影像逐栋核验”，不能视为测绘级真值。
3. OSM 水体只有 `way/1282006508`（望月湖）和 `way/317070822`（无名小水体）在本校园范围内；另有 4 个 OSM 运动场（3 足球 + 1 篮球）。
4. 本目录发现的任何局部偏移都**只写在报告里，没有改 demo 数据/配准文件**。
