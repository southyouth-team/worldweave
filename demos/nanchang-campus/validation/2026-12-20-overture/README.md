# Overture Maps 校核数据与复算说明（2026-12-20）

本目录是 `demos/nanchang-campus/OVERTURE_VALIDATION_2026-12-20.md` 的支撑数据、脚本与图件。**只做校核，没有修改 `src/data/registered-campus-v1/`、`src/main.js`、`demos/nanchang-campus/public/data/gis/` 或任何 demo/配准/现有 GIS 文件。**

## 数据来源、版本与许可

- 数据：**Overture Maps Foundation**，release **`2026-12-16.0`**（STAC：`https://stac.overturemaps.org/2026-12-16.0/collections.parquet`）。
  - `buildings` theme：`building`、`building_part`；`base` theme：`water`。
  - 查询 bbox（WGS84）：`115.735, 28.598, 115.780, 28.625`（west,south,east,north；覆盖 Demo 校园及周边，与 2026-12-20 OSM 校核 bbox 相同）。
  - 获取日期：2026-12-20（北京时间；UTC 2026-12-19 16:51–16:53）。
- 逐要素 `sources` 字段记录的上游来源（bbox 内 1,398 个 `building`）：
  - **east_asian_buildings**：provider `zenodo`，dataset `doi:10.5281/zenodo.8174931`，license **CC-BY-4.0**，version `2024-11-01`（1,325 个要素；校园内 113 个中的 107 个）。
  - **OpenStreetMap**：provider `osm`，resource `planet`，dataset `OpenStreetMap`，license **ODbL-1.0**，version `2026-11-29T00:00:00.000Z`（bbox 内 73 个要素；校园内 6 个）。
  - `water` 在 bbox 内 10 个要素全部为 OpenStreetMap 来源（ODbL-1.0）。
- 许可与署名：**© Overture Maps Foundation contributors，ODbL 1.0**（https://opendatacommons.org/licenses/odbl/）；逐要素上游来源另见上述（east_asian_buildings CC-BY-4.0 / DOI `10.5281/zenodo.8174931`；OpenStreetMap © OpenStreetMap contributors，ODbL 1.0）。导出的本地 GeoJSON 每个 feature 的 `properties` 保留 `sources`、`overture_release`、`source`、`license`、`attribution`。
- 官方文档：https://docs.overturemaps.org/getting-data/ ，https://docs.overturemaps.org/guides/buildings/ ，https://docs.overturemaps.org/guides/water/ 。

## 获取方式（与官方 CLI 的差异，如实记录）

已安装 `overturemaps 2.1.2`、`shapely 2.2.0`、`pyarrow 26.0.1`。但本机网络到 Overture 的 AWS S3 很慢：

- 官方 `overturemaps download --bbox=... -f geojson --type=building` 运行 10 分钟以上没有产出（已终止）。
- `curl` 对 S3 parquet 文件的 1 MiB Range 测试：40 秒仅收到 330–417 KB（约 **8–10 KB/s**），直接下载 482–985 MB 的 parquet 不可行。
- STAC 索引里同时给出 **Azure 镜像**（`https://overturemapswestus2.blob.core.windows.net/...`），单连接约 45 KB/s，多连接并发可叠加到 200–590 KiB/s。
- 因此 `fetch_overture_extract.py` 直接读 STAC 索引定位与该 bbox 相交的 parquet 文件，用并行 HTTP Range GET 只取：
  1. parquet footer（元数据，含每个 row group 的 `xmin/ymin/xmax/ymax` 统计）；
  2. 与 bbox 相交的 row group 的字节区间；
  3. 在本地临时稀疏文件里拼回后，用 pyarrow 读出这些 row group，并按 bbox 过滤、转 GeoJSON。

这与官方 CLI 的语义一致（同样只读取 bbox 相交的 row group、同一 release 数据），只是换了下载端和并发方式。实际读取量：

| 类型 | 文件 | 文件总大小 | 总 row group | 读取 row group | 读取字节（含 footer） | bbox 内要素 |
|---|---|---:|---:|---|---:|---:|
| `building` | `theme=buildings/type=building/part-00480-…parquet` | 482,635,486 B | 128 | 40, 41 | 7,867,974 B | **1,398** |
| `building_part` | `theme=buildings/type=building_part/part-00000-…parquet` | 653,098,304 B | 256 | 164 | 2,560,561 B | **0** |
| `water` | `theme=base/type=water/part-00027-…parquet` | 984,781,319 B | 128 | 26,37 | 22,645,093 B | **10** |

合计读取约 31.5 MiB（另加 2.8 MiB footer），完整 URL、row group 区间、字节数与时间戳见 `raw/overture-extract-metadata.json`。`building_part` 的 0 结果另做了人工核对：其唯一相交 row group（164，15,292 行）中与 bbox 相交的部件为 0，距校园中心最近的部件质心约 14.5 km。

复现拉取（需要能访问 `stac.overturemaps.org` 与 Azure Blob；footer 与 STAC 索引会缓存到 `raw/footer-cache/`）：

```bash
cd demos/nanchang-campus/validation/2026-12-20-overture
python fetch_overture_extract.py --release 2026-12-16.0 \
  --bbox 115.735,28.598,115.780,28.625 \
  --types building,building_part,water --out-dir raw
```

依赖：`python -m pip install aiohttp pyarrow shapely numpy matplotlib overturemaps`（`overturemaps` 仅用于确认 release 号与官方 CLI 对照，本目录脚本不调用它）。

## 文件

| 文件 | 说明 |
|---|---|
| `fetch_overture_extract.py` | STAC 查询 + 并行 HTTP Range 读取 parquet footer / row group，输出 `raw/overture-*-raw-wgs84.geojson` 与 `raw/overture-extract-metadata.json` |
| `project_overture.mjs` | 复用 `demos/nanchang-campus/src/data/coordinates.js` 的 `wgs84ToLocal`（WGS84→UTM 50N→campus-local；原点 115.755E, 28.610N；x=东、y=南），把原始 WGS84 投影为本地米制；同时导出边界与手绘水体本地副本 |
| `validate_overture.py` | 全部对照计算：覆盖度、唯一指派规则、可靠匹配集合、质心偏移/IoU/朝向/面积比、平移/相似/仿射拟合、灵敏度、水体与 OSM 一致性；输出 JSON/CSV/run-log |
| `plot_overlays.py` | 生成 `01`–`05` 叠加图（matplotlib，读取本目录 JSON/CSV/GeoJSON） |
| `raw/overture-building-raw-wgs84.geojson` | bbox 内 1,398 个 `building` 原始 WGS84 GeoJSON（保留 Overture 全部属性） |
| `raw/overture-building_part-raw-wgs84.geojson` | bbox 内 0 个 `building_part`（空 FeatureCollection） |
| `raw/overture-water-raw-wgs84.geojson` | bbox 内 10 个 `water` 原始 WGS84 GeoJSON |
| `raw/overture-extract-metadata.json` | release、STAC 文件 ID/URL、大小、row group、读取字节数、时间戳、许可说明 |
| `raw/footer-cache/` | STAC 索引 parquet 与三个数据文件 footer 缓存（复算可跳过网络重复拉取） |
| `raw/osm-meta-check-2026-12-20.json`、`raw/osm-node-meta-check-2026-12-20.json` | 对 4 个南昌医学院 way 及其节点、1 个西侧 way 及其节点做的 Overpass `out meta` 核对（解释 Overture OSM 快照滞后；见报告 §1.3） |
| `overture-buildings-local-2026-12-20.geojson` | 1,398 个 `building` 的 campus-local 米制版本（每个 feature 带来源/许可/署名） |
| `overture-building-parts-local-2026-12-20.geojson` | 0 个 `building_part` 的本地副本 |
| `overture-water-local-2026-12-20.geojson` | 10 个 `water` 的本地副本 |
| `demo-campus-boundary-local-2026-12-20.geojson` | 仓库现有 `round6-campus-boundary.geojson` 的本地坐标副本（仅分析与绘图；未改原文件） |
| `handdrawn-context-water-local-2026-12-20.geojson` | `map-context-2026.json` 手绘水体的本地坐标副本（对照用） |
| `overture-validation-results.json` | 全部结构化结果（覆盖度、属性统计、44 个已指派组、19 个可靠匹配、拟合与灵敏度、水体、OSM 一致性） |
| `registered-comparison.csv` | 78 个注册 footprint 的逐行对照结果（重叠、指派组、质心偏移、IoU、IoU 上限比、朝向差、最近邻、可靠标记） |
| `overture-buildings-comparison.csv` | 1,398 个 Overture `building` 的逐行结果（来源、是否在边界内、面积/质心、指派/最近注册 footprint、重叠） |
| `water-comparison.csv` | 10 个 Overture 水体与手绘水体/OSM 的对照 |
| `01-overview-overture-vs-registered.png` | 全景：注册 78 个 footprint vs Overture 校园内外建筑及来源 |
| `02-reliable-matches.png` | 19 组可靠匹配：注册粗包络 vs Overture 组、质心偏移箭头 |
| `03-offsets-and-gaps.png` | 左：44 个已指派组偏移 + 18 个零重叠注册 footprint；右：偏移矢量散点与 2026 配准 RMSE 47.46 m 参照 |
| `04-water-validation.png` | 望月湖、西湖（北）：手绘粗描 vs Overture 水体（=OSM） |
| `05-osm-snapshot-lag.png` | Overture 的 OSM 来源几何 vs 2026-12-19 实时 OSM（南昌医学院 22 个被移动的建筑） |
| `run-log.txt` | 最近一次 `validate_overture.py` 控制台输出 |

## 复算

```bash
cd demos/nanchang-campus/validation/2026-12-20-overture
# 1) 重新拉取 Overture 原始数据（可选；raw/ 已保存本次结果）
python fetch_overture_extract.py --release 2026-12-16.0 --bbox 115.735,28.598,115.780,28.625 --types building,building_part,water --out-dir raw
# 2) 投影到 campus-local（复用 coordinates.js）
node project_overture.mjs
# 3) 计算
python validate_overture.py
# 4) 出图
python plot_overlays.py
```

（在仓库根目录跑也可以，脚本用自身路径定位输入输出；`validate_overture.py` 可选读取同级 `../2026-12-20-osm/` 的 OSM 校核结果做 OSM 对照，缺失时自动跳过 OSM 对照部分。）

## 关键口径提醒

1. **`building` 与 `building_part` 分开计数**：本 bbox 内 `building_part` 为 0，`building` 的 `has_parts` 全为 false，因此没有部件嵌套/重复计算问题。
2. **校园范围**：`round6-campus-boundary.geojson` 是 OSM 合并候选边界（`way/317074068`+`way/317074070`），不是正式测绘边界；本目录用其合并面作为“校园内”判据。校园内 113 个 Overture 建筑全部整栋在边界内（没有跨边界的）；校园外 1,285 个仅用于背景/来源统计。
3. **Overture 的属性**：`height` / `min_height` / `num_floors` 在 bbox 内 1,398 个要素全部为 null；`names` 仅存在于 66 个 OSM 来源要素（42 个门牌 `#39`…`#80`、22 个带名南昌医学院 `school`、1 个无名 school、2 个无 class 的地名要素山图村委会/璜溪），`class`/`subtype` 仅存在于 65 个 OSM 来源要素（42 `house/residential` + 23 `school/education`），**Demo 校园内 113 个建筑全部无名称/类别/高度**；`sources[].confidence` 全部为空。所以本轮只能校核平面几何，不能校核高度/层数。
4. **指派规则（唯一指派）**：每个校园内 Overture 建筑，在所有满足“交集 >1 m² 且（注册面包含该建筑质心 或 交集 ≥ 该 Overture 建筑面积的 50%）”的注册 footprint 中，指派给交集面积最大者；否则为未指派。该规则避免相邻注册包络互相重叠导致的重复计数。
5. **可靠匹配集合（19 组）**：建筑类注册 footprint（排除 `plaza`/`sports-field`/`gate`）+ 有指派组 + 组面积 ≥300 m² + 注册/组面积比 ≤5 + 组落在注册内的比例 ≥50%。这是用于拟合偏差的主集合；阈值灵敏度见报告 §4.1 与 `overture-validation-results.json` 的 `fits.sensitivity`。其余 25 个已指派组（多为大包络里的小 EAB 碎片/棚屋或非建筑类）只作提示、不用于拟合。
6. **Overture 的 OSM 子集不是独立数据源**：校园内 6 个 OSM 来源建筑与 2026-12-19 OSM 拉取完全一致（IoU≈0.99998）；南昌医学院的 OSM 来源建筑因 OSM 节点在 `2026-11-29T07:27:16Z` 被编辑（在 Overture 的 `2026-11-29T00:00:00Z` 快照之后）而与实时 OSM 相差 12.8–58.6 m。详见报告 §1.3 与图 `05`。
7. **水体**：Overture `water` 在本 bbox 全部是 OSM 来源，与 OSM 几何完全一致，因此水体对照数字与 `OSM_VALIDATION_2026-12-20.md` 相同，没有新增独立水体信息。
8. 本目录发现的任何偏移都**只写在报告里，没有改 demo 数据、配准文件或现有 GIS 候选文件**。
