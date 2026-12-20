# 南昌工学院 3D 校园 Demo：建筑清单对账与 footprint 修正报告（2026-12-20）

- **目标**：以「建筑物不多不少、位置对」为目标，用公开卫星影像 + Overture/OSM/高德 POI + 2026 手绘图，对 3D 校园 Demo 的建筑清单与 footprint 逐栋校核，并在本地生成修正后的 v2 建筑数据（**不提交、不推送、不改 GitHub**）。
- **工作分支/目录**：`E:/workspace/worldweave`，`demo/nanchang-campus-showcase`（PR #6 草稿，未 commit/push）。
- **坐标系**：沿用既有配准链，**未引入任何全局平移**——WGS84 → UTM 50N（EPSG:32650）→ campus-local 米制（原点 `WGS84(115.755°E, 28.610°N)`，x=东、y=南）；复用 `demos/nanchang-campus/src/data/coordinates.js`、`src/poi/registeredCampus.js`、`validation/2026-12-20-overture/project_overture.mjs` 的同一套换算。场景变换 `scene-base-map-transform.json` 未改。
- **本轮产出**：
  - 建筑清单/对账数据：`demos/nanchang-campus/validation/2026-12-20-buildings/`（清单 CSV/JSON、Overture 逐栋结论、v1→v2 变化表、待确认清单、crosswalk、v2 footprint、脚本、证据图）；
  - 新 footprint 数据：`src/data/registered-campus-v2/named-building-footprints-2026-v2.geojson`（+ 同目录 `README.md`）；
  - Demo 接入：`src/poi/registeredCampus.js`（改读 v2）、`src/main.js`（来源说明与信息卡 v2 标记）；
  - 旧 v1 数据与既有三份报告/validation 目录**全部保留未改**。
- **许可与署名**：Esri World Imagery（仅本地核对参照，瓦片与拼接原图**未放进仓库**）；Overture Maps release `2026-12-16.0`（© Overture Maps Foundation contributors，ODbL 1.0；校园 107 栋来自 `east_asian_buildings`，CC-BY-4.0，DOI `10.5281/zenodo.8174931`；6 栋来自 OpenStreetMap，© OpenStreetMap contributors，ODbL 1.0）；高德 POI（经浏览器端现有 AMap 代码检索，仅作名称/位置参考，未落盘完整 POI 列表）。

---

## 0. 结论摘要（先看这里）

1. **数量**：旧 v1 共 **78** 个 footprint = 67 建筑类 + 4 校门 + 7 平面场地（3 广场 + 4 运动场）；新 v2 共 **96** 个要素 = **85 栋建筑** + 4 校门 + 7 平面场地。建筑类净增 **+18**：
   - **新增 9 栋**（影像可见、旧手绘/Overture 未单独成栋）：西区板楼（北端，原未指派 O030/OSM 1797.5 m² 真实建筑）、湖畔小楼（北，O031）、学生公寓6栋（待确认，O024）、体育场附属长楼（O029）、未命名建筑（博物馆西南、天工书院北侧，约 6,084 m²）、天工体育场看台、未命名建筑（天工剧院北侧，约 3,072 m²）、室内篮球馆（敏泽体育，O105）、南门产教园商业楼（O110）；
   - **拆分 7 个旧包络 → 20 个新 footprint**（净 +13）：综合实验中心→4 栋板楼、国际交流中心→3 栋、文管实训中心→2 栋、第一/第二/田园餐厅组团→4 栋（含附属楼）、利亚健身房→2 栋、教学楼→3 栋、东南实训组团→2 栋；
   - **删除/合并**：旧「西6栋」与「第四食堂」两个包络重叠于同一栋 O064 建筑，合并为 **第四食堂** 1 栋（-1）；「开物楼」「西3栋」「西4栋」因影像无法确认独立建筑，**移出渲染并列入待确认**（-3）；
   - 其余 59 个旧 footprint 逐栋移动/重描（质心移动中位约 25 m、>50 m 10 个、最大 113.8 m 为低置信卓越楼），8 个保留原样（含 4 个西南施工期影像无建筑的待确认包络）。
2. **11 个零重叠建筑类全部有了影像结论**：7 个「注册偏了」按影像逐栋移正（笃行楼、图书馆、天工剧院、第三食堂、第五食堂、1 栋、18 栋）；3 个「影像未见独立建筑」移出（开物楼、西3栋、西4栋）；1 个（学生服务与素质发展中心）因影像条带较早为施工/裸土、但高德 POI 落在旧包络内，**保留原包络待确认**。
3. **17 栋 ≥300 m² 未指派 Overture 建筑逐栋定性**：4 栋为缺失真实建筑→新增（O030 西区板楼北端、O110 南门产教园商业楼、O105 室内篮球馆、O024 学生公寓6栋）；2 栋并入建筑几何（O064→第四食堂、O011→文管实训中心主楼）；10 栋为已注册/拆分建筑的屋顶片段→并入（O027、O005、O006、O071、O056、O087、O065、O012、O008、O014）；1 栋为非建筑误检（O019 = 室外篮球/硬化球场群，2,054 m²）→忽略。20 栋 <300 m² 未指派面中仅 O031（179 m² 湖畔小楼）新增为真实独立建筑，其余为附属/亭/碎片/施工期小构筑物（详见 `overture-decisions.csv`）。
4. **大包络合并多栋已拆开**：食堂综合体（17,480 m²）拆为 第一食堂/第二食堂/田园餐厅/第一食堂附属楼，第五食堂另按影像移到实际大平屋顶餐厅（旧包络偏北 50–80 m）；综合实验中心（15,241 m²）拆为 4 栋板楼；文管实训中心拆为合院主楼+东楼；教学楼拆为北/中/南三排；国际交流中心拆为三栋；利亚健身房拆为东西两栋；东南实训组团拆为西侧窄楼+蓝色大厅主楼；致远楼、创新楼、体育馆、天工蓝学习中心等特大包络在原位收缩/重描（覆盖广场/台阶/球场部分剔除）。
5. **33 对互相重叠的注册 footprint 已去重**：v2 中实体建筑两两重叠 **>5 m² 的为 0 对**；实体建筑与平面场地重叠 >100 m² 的也为 0 对（`build_v2_footprints.py` 输出校验）。三组旧重叠来自：大包络覆盖邻楼（拆/移）、同一楼被两名字重复标注（图书馆×开物楼、西6×第四食堂）、施工期粗包络相叠（兰蕙/和顺/松竹/学生服务，已在待确认前提下裁边不交叠）。
6. **影像来源与局限**：使用 **Esri World Imagery（ArcGIS REST `World_Imagery/MapServer`）z19 瓦片**（2026-12-20 01:17 +0800 拉取，442 张，约 0.26 m/px，重采样到 0.4 m/px 本地网格，仿射配准残差 0.03 m）。**官方影像拍摄日期未知**，且拼接图中明显存在不同时期/色调的条带与接缝：西南侧条带较早（兰蕙楼/和顺楼/松竹楼/学生服务与素质发展中心一带为施工裸土，天工体育场西侧为裸土），部分东侧条带较暗。因此所有涉及这些条带的判断都标了「待确认」。瓦片缓存与拼接原图只留在 `/tmp` 等本地 scratch，**未进仓库**，仓库只保留少量叠加示意图。
7. **Demo 接入与验证**：已把 `src/poi/registeredCampus.js` 指到 v2；`npm run build` 通过；浏览器验证 96 个 footprint 正常渲染、地标列表 78 项、高德 POI 449 条正常加载、点选建筑/POI 信息卡正常（含新增的「V2 RECONCILED FOOTPRINT」「待确认 · PENDING」标记）；截图见 `figures/29–31`。
8. **未决问题**：34 行待确认清单（28 个 v2 footprint + 3 个移出 + 2 个未定位地标 + 1 个广场小构筑物 O057），主要是：西南施工期影像时效、西1/西2 湖畔小楼与“西1–6栋”名称归属、第四食堂/西6 名称、开物楼/西3/西4 是否存在及位置、3 栋影像新增未命名建筑的名字与用途、部分轮廓为近似描迹（博物馆、天工书院、致远楼、卓越楼等）——详见 §8。

---

## 1. 口径与数据源

- **「建筑」口径**：一个真实独立屋顶/楼体 = 一个 footprint；广场、运动场为 `is_flat` 平面场地；4 个校门保留 `gate` 造型（不拉伸为普通楼体）。相连的合院/连廊建筑按一栋处理；同排两段并排屋顶（如 9–14 栋、28–25 栋）在影像上呈同一栋长板楼（中缝约 2–6 m），v2 合并为一栋 footprint 并在 `v2_notes` 说明。
- **对账参照**：
  1. **Esri World Imagery z19 卫星影像**（主参照，见 §2）；
  2. **Overture Maps `2026-12-16.0`**（`overture-buildings-local-2026-12-20.geojson`，校园边界内 113 栋，107 EAB + 6 OSM；沿用 `O###` 编号与 `crosswalk.json`）；
  3. **OSM 2026-12-19**（校园内仅西侧 6 栋无名板楼，其余 24 个 `building=school` 属南昌医学院，已在校核报告中排除）；
  4. **高德 POI**（通过浏览器端现有 `src/poi/amap.js` 的 AMap JS API 检索 449 条校园 POI，仅用于名称/位置佐证，完整列表未写入仓库）；
  5. **2026 手绘图配准 v1 footprint**（78 个，作为名称来源与对照；未改动）。
- **编号**：`R01–R78` = 旧 v1 footprint（顺序同 v1 文件）；`O001–O113` = 校园边界内 Overture 建筑（按纬度/经度排序）；`v2_id` 尽量沿用旧 id，拆分件加后缀（如 `bld-zonghe-lab-1..4`），新增件取语义 id。对照表见 `registered-footprints-crosswalk.csv`、`overture-decisions.csv`、`v1-to-v2-changes.csv`。
- **重叠判定**：shapely 平面多边形交集；实体建筑两两 >5 m² 视为重叠，实体建筑×平面场地 >100 m² 视为冲突；v2 构建脚本自动断言两者均为 0。
- **面积**：平面多边形面积（m²）；旧 v1 建筑类总面积约 376,189 m²（粗包络含广场/前坪），v2 建筑类约 225,540 m²（实际屋顶轮廓；缩小的主因是旧包络本就是放大 2–5 倍的粗框，而非把真实建筑做小）。高度/层数仍是 `estimated_placeholder`，本轮不解决高度。

---

## 2. 卫星影像底图：来源、方法与局限

| 项 | 内容 |
|---|---|
| 数据源 | **Esri World Imagery**，`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}`（WGS84/WebMercator，匿名可访问） |
| 获取时间 | 2026-12-20 01:17 +0800（UTC 2026-12-19T17:17:12Z），442 张 z19 瓦片，0 失败 |
| 覆盖/分辨率 | 本地 bbox x −1040…560 m、y −900…110 m（校园合并边界外扩一圈）；z19 原生约 **0.262 m/px**；重采样到 **0.4 m/px** 的 campus-local 网格（4000×2525 px） |
| 配准 | 瓦片 WebMercator 像素 ↔ campus-local 米制用 7×7 网格点最小二乘仿射拟合，最大残差 0.03 m；与 WGS84/UTM50 坐标链一致（用同一 `wgs84ToLocal` 公式） |
| 拼接检查 | 人工叠加 OSM 西侧 6 栋板楼、Overture 至善楼等核对，局部偏差约 2–4 m（在影像/数据自身精度内）；同时发现 **Overture EAB 在 9–14 栋、1–4 栋、28–25 栋等处整体偏南 15–28 m 且只覆盖屋顶南半坡**（逐栋以影像屋面为准纠正） |
| 存放 | 瓦片缓存、拼接原图（`raw-mosaic-mercator-z19.jpg`、`mosaic-local-z19.png`）只在本地 scratch 目录，**未进仓库**；仓库只保留叠加示意图 |
| **影像日期局限** | **官方拍摄日期未知**（离线环境拿不到 Esri 影像元数据）；拼接图存在明显条带接缝与时期差异：西南条带（x≲−540 一带）较早，显示兰蕙楼/和顺楼/松竹楼/学生服务与素质发展中心区域为施工裸土；东北/中部条带较新；个别区域（如 9–14 栋东半与西半）屋顶色调/清晰度不同。影像只作**本地目视核对参照**，不能当测绘真值；新建筑/拆除/施工状态无法从影像确定 |

核对方式：把校园分成 4×3 片区各出「卫星底图 + 注册 footprint 轮廓/名称 + Overture 轮廓/编号」叠加大图，先整体目视，再对每个建筑集群出 0.03–0.18 m/px 的局部放大图（带 5–10 m 网格）逐栋确认与描迹；对清晰矩形屋顶用亮度剖面辅助量取进深/边界。全部放大图仅在 scratch，仓库保留 28 张汇总/证据图（见 §7）。

---

## 3. 数量与变化总览

### 3.1 要素数量

| 类别 | v1（旧） | v2（新） | 变化 |
|---|---:|---:|---:|
| academic | 26 | 32 | +6 |
| dorm | 25 | 25 | 0（-西3/西4 -西6，+西区板楼/6栋，西1/西2/西5/西6 重定义） |
| service | 5 | 11 | +6 |
| dining | 4 | 6 | +2 |
| culture | 3 | 4 | +1 |
| sports | 1 | 3 | +2 |
| building | 1 | 2 | +1 |
| admin / library | 1 / 1 | 1 / 1 | 0 |
| **建筑类合计** | **67** | **85** | **+18** |
| gate（校门） | 4 | 4 | 0 |
| plaza（广场，is_flat） | 3 | 3 | 0 |
| sports-field（运动场，is_flat） | 4 | 4 | 0 |
| **总要素** | **78** | **96** | **+18** |

### 3.2 旧 78 个 footprint 的去向

| 动作 | 数量 | 说明 |
|---|---:|---|
| 保留原样 | 8 | 博文广场、博雅广场、北门、东门（4，几何不变）+ 学生服务/兰蕙楼/和顺楼/松竹楼（4，西南施工期影像无建筑，保留包络待确认） |
| 移动 / 重描 | 59 | 按影像/Overture 逐栋校正位置与轮廓（含 11 个仍标待确认） |
| 合并 | 1 | 西6栋并入第四食堂（同栋 O064） |
| 拆分 | 7 | 综合实验中心、国际交流中心、文管实训中心、第一/第二/田园餐厅组团、利亚健身房、教学楼、东南实训组团 → 20 个 v2 footprint（净 +13） |
| 删除（待确认） | 3 | 开物楼、西3栋、西4栋（影像无法确认独立建筑，移出渲染） |
| **合计** | **78** | — |

### 3.3 新 96 个 footprint 的来源

| 来源 | 数量 | 说明 |
|---|---:|---|
| 沿用/移动/合并自 v1 | 67 | 8 保留 + 59 移动/重描（其中西6并入第四食堂，v2 数量与 canteen4 合计 59） |
| 拆自分包络的 v1 | 20 | 7 个旧包络拆分而来 |
| 全新新增 | 9 | 影像可见但旧手绘/Overture 未单独成栋（见 §0/§4） |
| **合计** | **96** | 85 建筑 + 4 门 + 7 平面 |

### 3.4 位置/面积变化统计（59 个单目标移动/重描）

- 质心移动：中位约 **25 m**，P90 约 61 m，>50 m 10 个，最大 **113.8 m**（卓越楼，低置信重定位）。
- 移动 >40 m 的典型：卓越楼 113.8、1栋 76.8、世纪广场 70.3、2栋 67.6、忠信楼 63.2、第五食堂 61.3、天工体育场 61.3、体育馆（学生活动中心）59.6、笃行楼 52.2、3栋 50.2、校医院 49.5、致远楼 48.8、民族活动中心 47.6、体育场 47.6、东北体育场 43.0、图书馆约 40、天工蓝约 35。
- 面积：旧建筑类合计约 376,189 m² → v2 约 225,540 m²（旧粗包络普遍是实际屋面的 2–5 倍；v2 按屋面轮廓收缩，且博物馆/天工书院/笃行楼等旧包络里的空地/红土被剔除）。
- 无全局平移：所有调整为逐栋依据影像/Overture 的证据，方向与幅度因区域而异（如西南偏西、西北偏北、东区偏东/北、宿舍排整体南移），不存在统一修正量。

---

## 4. 四类重点对账结论

### 4.1 11 个零重叠建筑类（v1 与 Overture 零重叠）

| 旧 footprint | 影像发现（真实位置/体量） | 结论/动作 | 证据图 |
|---|---|---|---|
| 笃行楼 `bld-duxing` | 实际为大型深色坡屋顶楼约 x 300–352、y −560…−505（≈2,900 m²）；旧包络（8,311 m²）在其东侧停车场/跑道角，偏东约 45 m | **移动+重描**；O052/O056 碎片并入 | `28-evidence-duxing`, `04-quad-NE` |
| 图书馆 `bld-library` | 带中庭方形馆体 + 北侧深色坡屋顶书库，x −192…−146、y −204…−112（≈4,000 m²）；高德图书馆 POI(−152.6,−167.6) 在馆内 | **移动+收缩**；旧包络偏西南且与开物楼/卓越楼重叠 | `16-evidence-library-theatre` |
| 开物楼 `bld-kaiwu` | 与图书馆包络重叠 1,611.5 m²（占开物楼 71%）；影像未见可独立确认的“开物楼”楼体 | **移出渲染（待确认）**，不臆造位置 | `16-evidence-library-theatre` |
| 天工剧院 `bld-theatre` | 图书馆东侧中部大屋顶剧场，x −132…−68、y −160…−95（≈4,000 m²）；高德剧院 POI(−97.5,−111.9) 在楼内；旧包络偏西偏小 | **移动+重描（待确认）**；O106 门廊条带并入说明 | `16-evidence-library-theatre`, `06-quad-SE` |
| 第三食堂 `bld-canteen3` | 白屋顶多翼楼组 x −465…−402、y −800…−725（≈4,700 m²）；高德“工学院第3食堂/教职工餐厅/宏越达超市”POI 均在其中 | **移动+重描（低置信）**；旧包络与文管东楼/南应师门重叠 | `25-evidence-wenguan-canteen3` |
| 第五食堂 `bld-canteen5` | 大平屋顶餐厅（含美食广场/肯德基）x 52…148、y −780…−723（≈5,470 m²）；旧包络偏北约 60 m 盖到北侧道路与树带 | **移动+重描**；按影像定位并以高德 POI 佐证 | `11-evidence-canteen5-hall`, `04-quad-NE` |
| 1栋 `bld-b1` | 1–4 栋四排宿舍最北排 x 179…317、y −773.8…−750.2（≈3,260 m²）；旧包络偏北约 30 m 盖到北侧道路；O017 实际对应 1栋而非 2栋 | **移动+重描**（并纠正 1–4 栋与 Overture 的错位指派） | `15-evidence-dorm-1-4` |
| 18栋 `bld-b18-mech` | 北区第三列宿舍排最南排 x −235…−180、y −672…−638（≈2,000 m²）；旧包络偏东南；Overture 无覆盖 | **移动+重描** | `14-evidence-dorm-cluster-nw` |
| 西3栋 `bld-west3` | 影像该处（−810,−548）为绿地/树木与小路，无建筑 | **移出渲染（待确认）** | `10-evidence-west-slabs-pavilions` |
| 西4栋 `bld-west4` | 影像该处（−814,−508）为树林/小路，无建筑 | **移出渲染（待确认）** | `10-evidence-west-slabs-pavilions` |
| 学生服务与素质发展中心 `bld-student-service` | 影像条带较早，该处为施工/裸土；高德 POI(−374.9,−233.8) 落在旧包络内 | **保留旧包络（待确认）**，仅裁边避免与 14 栋/兰蕙楼重叠（96.7/… 见 §4.4） | `05-quad-SW` |

### 4.2 未指派 Overture 建筑（17 栋 ≥300 m² + 20 栋 <300 m²）

完整 113 栋逐栋结论见 `overture-decisions.csv`（列：O编号、Overture id、面积、质心、v1 指派、decision、v2 对应、理由）。下列为 17 栋 ≥300 m² 的逐栋结论（全部在影像上确认）：

| O编号 | Overture id | 面积 m² | 质心 (x,y) | 结论 | v2 对应 | 依据/理由 |
|---|---|---:|---|---|---|---|
| O064 | 0803b7af | 3511 | (-894.1,-377.5) | adopted_or_merged_into_traced | bld-canteen4 | 影像确认真实建筑；v2 以卫星描迹为主并吸收该 Overture 面（EAB 仅覆盖局部/主体）。 |
| O011 | b846dadd | 3446 | (-536.8,-759.4) | adopted_or_merged | bld-wenguan | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |
| O019 | 9ef2c8d2 | 2054 | (-534.3,-681.3) | ignored_non_building | — | 室外篮球场/硬化球场群（2,054.2 m²），EAB 误检为非建筑；对应注册 排球场（is_flat）。 |
| O030 | c75f12bb | 1798 | (-887.8,-652.6) | new_building_from_overture | bld-west-slab-north | 未指派 Overture 真实独立建筑，列入新增（名称/性质按影像与 POI 判定）。 |
| O027 | 3233f2b0 | 1580 | (245.6,-718.3) | adopted_or_merged | bld-b2 | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |
| O110 | 8573a761 | 1198 | (317.4,-8.9) | new_building_from_overture | bld-south-strip | 未指派 Overture 真实独立建筑，列入新增（名称/性质按影像与 POI 判定）。 |
| O014 | 06a81279 | 992 | (-128.0,-767.5) | adopted_or_merged | bld-liya-gym-west | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |
| O105 | 59aeb538 | 788 | (-208.6,-53.8) | new_building_from_overture | bld-gym-indoor-sw | 未指派 Overture 真实独立建筑，列入新增（名称/性质按影像与 POI 判定）。 |
| O005 | e7cc6988 | 752 | (-373.3,-782.9) | adopted_or_merged | bld-b28 | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |
| O006 | 64347b78 | 752 | (-319.0,-782.7) | adopted_or_merged | bld-b28 | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |
| O071 | 68d7bed0 | 687 | (-485.5,-366.5) | adopted_or_merged | bld-teach-3 | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |
| O024 | 2b4e2190 | 620 | (-35.1,-719.6) | new_building_from_overture | bld-b6-pending | 未指派 Overture 真实独立建筑，列入新增（名称/性质按影像与 POI 判定）。 |
| O056 | 4e78be08 | 470 | (309.7,-500.7) | adopted_or_merged_into_traced | bld-duxing | 影像确认真实建筑；v2 以卫星描迹为主并吸收该 Overture 面（EAB 仅覆盖局部/主体）。 |
| O087 | cc4ced5b | 408 | (-85.3,-250.0) | adopted_or_merged | bld-zhiyuan | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |
| O065 | 04b6c019 | 375 | (-518.5,-375.8) | adopted_or_merged | bld-teach-3 | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |
| O012 | a019e59f | 332 | (-314.8,-746.3) | adopted_or_merged | bld-b27-art | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |
| O008 | 7ffb1546 | 324 | (-902.0,-767.2) | adopted_or_merged | bld-admin | 与注册/V2 建筑对应，并入该建筑轮廓（屋面部段/拆分或整体采用）。 |

说明与统计：
- **新增真实建筑 4 栋**（≥300 m²）：O030 西区板楼北端（1,797.5 m²，OSM 来源，与综合实验中心 4 栋同型最北端板楼）、O110 南门产教园商业楼（1,198 m²，南缘沿街长楼，是否计入校园待确认）、O105 室内篮球馆（788 m²，邻近高德“敏泽体育室内篮球馆”POI）、O024 学生公寓6栋（620 m²，地址线索“6栋”）。
- **并入真实建筑 12 栋**：O064→第四食堂（主屋顶 Overture 只覆盖 3,510.6 m²，影像含北翼约 5,400 m²）；O011→文管实训中心主楼；O014→利亚健身房（西区）；O027→2栋；O005/O006→28栋；O071/O065→教学楼（南楼）；O056→笃行楼；O087→致远楼；O012→27栋；O008→行政楼。
- **非建筑误检 1 栋**：O019（2,054.2 m²）为室外篮球场+硬化场地（Overture 把球场当地块），对应旧“排球场”平面场地；O033（1,164 m²，原指派排球场）同理非建筑（保留排球场 is_flat）。
- **20 栋 <300 m²**：仅 O031（179.1 m² 湖畔红瓦小楼）新增为真实独立建筑；其余为屋顶碎片（多数已并入对应建筑）、附属小房、亭/构筑物、临时结构或施工期小面 → 忽略（O057 206 m² 博雅广场小亭单列待确认）。逐栋见 `overture-decisions.csv`。

### 4.3 大包络合并多栋：逐栋判断与拆分

| 旧包络（面积 m²） | 影像真实情况 | v2 处理 |
|---|---|---|
| 第一食堂·第二食堂·田园餐厅 `bld-canteen-complex`（17,480） | 实际至少 4 个建筑体：① 第一食堂 O047（1,348 m²，灰屋顶，POI 在楼内）；② 第二食堂（浅蓝灰大屋顶大厅 ≈1,300 m²，POI 在楼内）；③ 田园餐厅（深色坡屋顶长厅 + 南侧附楼 ≈2,740 m²，POI 在楼内）；④ 第一食堂北侧蓝顶小附属楼 O037+O038 | **拆为 4 个 footprint**：第一食堂、第二食堂、田园餐厅、第一食堂附属楼（待确认） |
| 第五食堂 `bld-canteen5`（12,246） | 实际为大平屋顶餐厅（≈96×57 m，含美食广场/肯德基/塔斯汀 POI）；旧包络整体偏北 50–80 m 盖到北侧道路与树带 | **移动+重描**（不是合并体，但位置大幅纠偏） |
| 综合实验中心 `bld-zonghe-lab`（15,241，low） | 西侧一排 6 栋 100×27 m 同型板楼中的中间 4 栋（OSM 已给出 4 栋矩形；影像屋面进深约 27–31 m，比 OSM 矩形深） | **拆为 4 栋**（综合实验中心1–4号楼）；最南第 6 栋→西5栋（重描）；最北第 1 栋→新增西区板楼（北端） |
| 致远楼 `bld-zhiyuan`（24,198） | 东西向折线长楼（主翼约 220×34 m，斜向）+ 东南翼 O095（2,377 m²）；旧包络 2.4 万 m² 含南侧大广场、台阶、太阳能棚 | **收缩为 1 栋近似轮廓**（≈8,600 m²，low，待确认）；O088/O089/O094/O095/O087 并入 |
| 创新楼 `bld-innovation`（13,544） | 米色大平屋顶方形主楼（约 71×56 m，带中央采光中庭，旋转约 25°）；旧包络含周边水景广场 | **收缩+纠正朝向**（≈3,970 m²）；O079/O080/O081 碎片并入 |
| 体育馆（学生活动中心）`bld-gym-student`（13,521） | 蓝灰大跨度体育馆（约 76×68 m）；旧包络偏西偏南并盖到足球场 | **移动+收缩**（≈5,170 m²）；O092 仅西半屋盖并入 |
| 天工蓝学习中心 `bld-tiangonglan`（15,311） | 回字形大型教学综合体（约 146×95 m，西侧带内院）；Overture 仅 O045（143 m²）一小片 | **移动+重描**（≈13,870 m²） |
| 教学楼 `bld-teach`（14,621） | 三排平行教学楼（北/中/南，各约 74–77 m 长）+ 东侧连廊；旧包络含连廊与间院 | **拆为 3 个 footprint**（北/中/南楼）；O059/O066/O065/O071 并入 |
| 2栋/3栋/4栋/1栋 `bld-b2..b4,b1`（5,130–7,744） | 1–4 栋实为四排东西向长宿舍（每排约 138×24 m）；旧包络偏北 14–40 m 且行位错 | 4 栋分别**移动+重描**；O017/O027/O026+O028/O040+O041 并入对应排 |
| 9–14 栋 `bld-b9..b14`（3,872–5,726） | 六排东西向长宿舍（每排约 132×25 m，两段屋顶并排）；Overture 每排整体偏南 15–28 m 且只覆盖南半坡 | 6 栋分别**移动+重描**（行位按卫星屋面校正） |
| 28/27/26/25 栋（左列 4 排，每排两段）与 24/23/22/21 栋（右列 4 排） | 左列 4 排（约 108×25 m，两段并排屋顶）+ 右列 4 排（约 52×28 m） | 8 栋分别**移动+重描**（左列各排按一个 footprint，右列各一排） |
| 20/19/17/18 栋（第三列 4 排） | 约 55×30 m 一排一栋 | 4 栋**移动+重描** |
| 文管实训中心 `bld-wenguan`（5,017） | ① 白屋顶回字形合院主楼（O011，3,446 m²）；② 东侧橙瓦高层楼（约 32×60 m，Overture 无面） | **拆为 2 栋**：主楼（O011+北翼）、东楼（影像描迹，待确认） |
| 国际交流中心 `bld-intl`（5,927） | ① 西侧灰瓦合院楼 O010（698.5 m²）；② 橙瓦主楼 O002（967.2 m²）；③ 北侧沿路蓝色长楼 O003（571.2 m²，性质待确认） | **拆为 3 栋** |
| 利亚健身房 `bld-liya-gym`（5,743） | ① 带内院方形楼 O014（991.5 m²）；② 东侧白屋顶长楼 O016（799.3 m²） | **拆为 2 栋** |
| 东南实训组团 `bld-se-complex`（10,221，low） | ① 西侧南北向窄长实训楼 O102（894.2 m²）；② 蓝屋顶大跨度实训大厅+灰屋顶翼楼 O103（3,413.8 m²） | **拆为 2 栋** |
| 第四食堂 `bld-canteen4`（5,048）+ 西6栋 `bld-west6`（5,011） | 同一栋大型方形建筑 O064（主屋顶约 70×58 m + 北翼约 72×21 m，含白色条纹檐口；影像仅此一栋，南侧旧包络为空地） | **合并为 1 栋**「第四食堂」（≈5,360 m²，名称归属待确认） |

### 4.4 33 对互相重叠的注册 footprint：去重/澄清结果

v1 共 33 对重叠（>1 m²，最大 2,462.6 m²）。v2 按「同一真实建筑只留一个拉伸体」处理，实体建筑两两重叠 >5 m² = **0 对**。主要处理如下（完整 33 对见 `v1-to-v2-changes.csv` 与旧 `registered-comparison.csv`）：

| 旧重叠对 | 重叠 m²（占较小者） | v2 处理 |
|---|---:|---|
| 博文广场 × 天工蓝学习中心 | 2,462.6（79%） | 天工蓝按影像移到实际大屋面（东移约 30 m），不再压广场 |
| 图书馆 × 开物楼 | 1,611.5（71%） | 开物楼移出（待确认）；图书馆收缩到馆体 |
| 图书馆 × 卓越楼 | 1,041.2（23%） | 图书馆收缩；卓越楼按高德 T2 卓越楼 POI 低置信重定位（两者不再重叠） |
| 学生服务与素质发展中心 × 14栋 | 896.9（29%） | 14栋按影像上移到 14 栋排；学生服务包络裁边 |
| 文管实训中心 × 第三食堂 | 851.0（17%） | 文管拆主楼/东楼；第三食堂移正到 POI 簇，二者分离 |
| 第一/第二/田园餐厅 × 4栋 | 802.3（14%） | 餐饮组团拆 4 栋；4栋移到实际第4排，不再与餐饮重叠 |
| 明德楼 × 民族活动中心 | 737.2（12%） | 明德楼重描到长楼；民族活动中心收为圆形穹顶，分离 |
| 兰蕙楼 × 和顺楼 | 636.9（26%） | 施工期影像无建筑，保留近似包络但裁边相邻不交叠（待确认） |
| 3栋 × 4栋 | 572.8（10%） | 1–4 栋按四排重新定位，分离 |
| 思齐楼 × 东南实训组团 | 523.7（15%） | 思齐楼用 O098；东南拆 2 栋且均在旧包络内，分离 |
| 卓越楼 × 财务中心 | 496.5（30%） | 卓越楼重定位；财务中心移到图书馆南侧实际楼体，分离 |
| 第一/第二/田园餐厅 × 3栋 | 377.1（6%） | 同上，分离 |
| 25栋 × 21栋（马克思） | 375.2（17%） | 25栋=左列第4排、21栋=右列第4排，分离 |
| 创新楼 × 致远楼 | 351.3（3%） | 创新楼按实际屋面收缩；致远楼按实际长楼收缩，分离 |
| 图书馆 × 创新楼 | 343.1（4%） | 两者均按影像收缩，分离 |
| 博物馆 × 博雅广场 | 301.5（7%） | 博物馆收缩到 x 250–285；博雅广场保留，实体×平面重叠 <100 m² |
| 利亚健身房 × 北门 | 273.7（12%） | 利亚拆 2 栋（均离开北门包络）；北门保留 |
| 其余 16 对（≤181 m²，含 24栋×20栋、1栋×2栋、30栋×31栋、排球场×天工蓝/第三食堂、开物楼×剧院、学生服务×兰蕙楼、2栋×3栋、28栋×27栋、明志楼×致远楼、明德楼×明志楼、综合×西3/西4、民族×敏行等） | 4.9–180.7 | 随对应建筑拆/移/收缩后全部归零；施工期 4 栋之间另做裁边不交叠 |

---

## 5. v2 数据与 Demo 接入

- **新数据**：`src/data/registered-campus-v2/named-building-footprints-2026-v2.geojson`（96 要素；Polygon，campus-local 米制；含 `centroid_local_m`、`area_m2_approx`、`height_m`（占位）、`floors`（占位）、`is_flat`、`surface`、`confidence`、`pending_confirmation`、`source`、`v1_registered_ids`、`overture_codes`、`evidence_images`、`poi_aliases`、`description`、`v2_notes`）。同目录 `README.md` 记录字段、来源与限制。v1 文件保留未动。
- **接入改动**：
  - `src/poi/registeredCampus.js`：导入改为 `../data/registered-campus-v2/named-building-footprints-2026-v2.geojson?raw`；文件头注释更新为 v2 来源链。其余坐标变换/索引/名称匹配逻辑不变（`enrichFeature` 对缺失的 `source_pixel_geometry` 自动回退为空数组）。
  - `src/main.js`：右侧来源说明更新为 v2 对账口径；地标信息卡 kicker 改为 `CAMPUS LANDMARK · V2 RECONCILED FOOTPRINT`，meta 增加 `待确认 · PENDING` 标记；其余 POI 图层/信息卡/视角/昼夜逻辑未改。
- **验证**：
  - `npm run build` 通过（vite build，18 modules，3.6 s；仅有既有 chunk>500 kB 提示）；
  - 本地 dev server（`http://localhost:5180/`）浏览器实测：页面加载 v2，地标列表 78 项（按名称去重并排除纯楼号宿舍后的数量），高德 POI 状态 `已加载 449 个 POI · 已过滤 26 条南昌医学院相关`，无 console 报错；点选「综合实验中心2号楼」「第五食堂」信息卡正常（截图 `29–31`）；POI 页签 449 条、点击 POI 显示详情卡正常；第五食堂屋顶可见高德「第五食堂(上饶大街店)」「美食广场」POI 标记落位。
  - 新增数据校验：`build_v2_footprints.py` 输出 `solid building overlaps >5m2: 0`、`solid x flat overlaps >100m2: []`；v1 78 个 id 全部有去向（75 个被 v2 引用，其中旧“西6栋”合并进第四食堂；3 个移除）。

---

## 6. 逐栋变化表（旧 78 footprint → v2）

完整表同时提供于 `validation/2026-12-20-buildings/v1-to-v2-changes.csv`（含旧面积/质心、动作、v2 id、移动量/面积比与原因）。下表为报告内嵌版：

| v1 id | 旧名称 | kind | 旧面积 m² | 动作 | v2 目标 | 原因 |
|---|---|---|---:|---|---|---|
| bld-admin | 行政楼 | admin | 1318.0 | moved_reshaped | bld-admin | 质心移动 14.6 m，面积 1318→1320 m²（1.00×）；按影像/Overture 逐栋校正。 |
| bld-intl | 国际交流中心 | service | 5926.9 | split | bld-intl-1;bld-intl-2;bld-intl-3 | 大包络/合并体拆为 3 栋真实单体建筑。 |
| bld-hospital | 校医院 | service | 5293.0 | moved_reshaped | bld-hospital | 质心移动 49.5 m，面积 5293→1392 m²（0.26×）；按影像/Overture 逐栋校正。 |
| bld-wenguan | 文管实训中心 | academic | 5016.7 | split | bld-wenguan;bld-wenguan-east | 大包络/合并体拆为 2 栋真实单体建筑。 |
| bld-nanshi-gate | 南应师大门 | gate | 813.2 | moved_reshaped | bld-nanshi-gate | 质心移动 36.1 m，面积 813→672 m²（0.83×）；按影像/Overture 逐栋校正。 |
| bld-zonghe-lab | 综合实验中心 | academic | 15241.4 | split | bld-zonghe-lab-1;bld-zonghe-lab-2;bld-zonghe-lab-3;bld-zonghe-lab-4 | 大包络/合并体拆为 4 栋真实单体建筑。 |
| bld-west1 | 西1栋 | dorm | 905.5 | moved_reshaped | bld-west1 | 质心移动 17.2 m，面积 906→143 m²（0.16×）；按影像/Overture 逐栋校正。 |
| bld-west2 | 西2栋 | dorm | 816.9 | moved_reshaped | bld-west2 | 质心移动 12.8 m，面积 817→141 m²（0.17×）；按影像/Overture 逐栋校正。 |
| bld-west3 | 西3栋 | dorm | 905.6 | removed_pending | — | 卫星影像该处为绿地/树林与小路，未见建筑；手绘包络与影像不符，移出渲染并列入待确认。 |
| bld-west4 | 西4栋 | dorm | 958.7 | removed_pending | — | 卫星影像该处为绿地/树林与小路，未见建筑；手绘包络与影像不符，移出渲染并列入待确认。 |
| bld-west5 | 西5栋 | dorm | 5178.2 | moved_reshaped | bld-west5 | 质心移动 18.7 m，面积 5178→3386 m²（0.65×）；按影像/Overture 逐栋校正。 |
| bld-west6 | 西6栋 | dorm | 5011.1 | moved_reshaped | bld-canteen4 | 质心移动 25.2 m，面积 5011→5356 m²（1.07×）；按影像/Overture 逐栋校正。 |
| bld-canteen4 | 第四食堂 | dining | 5047.6 | moved_reshaped | bld-canteen4 | 质心移动 42.7 m，面积 5048→5356 m²（1.06×）；按影像/Overture 逐栋校正。 |
| bld-teach | 教学楼 | academic | 14620.9 | split | bld-teach-1;bld-teach-2;bld-teach-3 | 大包络/合并体拆为 3 栋真实单体建筑。 |
| bld-gym-student | 体育馆（学生活动中心） | sports | 13520.7 | moved_reshaped | bld-gym-student | 质心移动 59.6 m，面积 13521→5168 m²（0.38×）；按影像/Overture 逐栋校正。 |
| bld-shiji-plaza | 世纪广场 | plaza | 5640.6 | moved_reshaped | bld-shiji-plaza | 质心移动 70.3 m，面积 5641→5479 m²（0.97×）；按影像/Overture 逐栋校正。 |
| bld-volleyball | 排球场 | sports-field | 4066.2 | moved_reshaped | bld-volleyball | 质心移动 16.2 m，面积 4066→3332 m²（0.82×）；按影像/Overture 逐栋校正。 |
| bld-bowen-plaza | 博文广场 | plaza | 3110.8 | kept | bld-bowen-plaza | 保留旧包络（低置信/非建筑要素维持原样）。 |
| bld-canteen3 | 第三食堂 | dining | 5978.6 | moved_reshaped | bld-canteen3 | 质心移动 8.1 m，面积 5979→4725 m²（0.79×）；按影像/Overture 逐栋校正。 |
| bld-b28 | 28栋 | dorm | 1289.4 | moved_reshaped | bld-b28 | 质心移动 0.4 m，面积 1289→2722 m²（2.11×）；按影像/Overture 逐栋校正。 |
| bld-b26 | 26栋 | dorm | 2189.3 | moved_reshaped | bld-b26 | 质心移动 6.5 m，面积 2189→2808 m²（1.28×）；按影像/Overture 逐栋校正。 |
| bld-b25 | 25栋 | dorm | 2255.5 | moved_reshaped | bld-b25 | 质心移动 9.8 m，面积 2255→3110 m²（1.38×）；按影像/Overture 逐栋校正。 |
| bld-b24 | 24栋 | dorm | 1735.2 | moved_reshaped | bld-b24 | 质心移动 19.8 m，面积 1735→1404 m²（0.81×）；按影像/Overture 逐栋校正。 |
| bld-b22 | 22栋 | dorm | 2215.7 | moved_reshaped | bld-b22 | 质心移动 22.6 m，面积 2216→1664 m²（0.75×）；按影像/Overture 逐栋校正。 |
| bld-b19 | 19栋 | dorm | 2335.1 | moved_reshaped | bld-b19 | 质心移动 19.4 m，面积 2335→1485 m²（0.64×）；按影像/Overture 逐栋校正。 |
| bld-b17 | 17栋 | dorm | 2474.0 | moved_reshaped | bld-b17 | 质心移动 19.6 m，面积 2474→1760 m²（0.71×）；按影像/Overture 逐栋校正。 |
| bld-b15 | 15栋 | dorm | 2924.9 | moved_reshaped | bld-b15 | 质心移动 42.5 m，面积 2925→2575 m²（0.88×）；按影像/Overture 逐栋校正。 |
| bld-b8 | 8栋 | building | 3155.4 | moved_reshaped | bld-b8 | 质心移动 11.0 m，面积 3155→2755 m²（0.87×）；按影像/Overture 逐栋校正。 |
| bld-b27-art | 27栋 艺术与传媒设计学院 | academic | 2740.9 | moved_reshaped | bld-b27-art | 质心移动 4.2 m，面积 2741→2765 m²（1.01×）；按影像/Overture 逐栋校正。 |
| bld-b23 | 23栋 南昌工学院创业之家 | academic | 2311.2 | moved_reshaped | bld-b23 | 质心移动 18.5 m，面积 2311→1560 m²（0.67×）；按影像/Overture 逐栋校正。 |
| bld-b21-marx | 21栋 马克思主义学院 | academic | 4003.1 | moved_reshaped | bld-b21-marx | 质心移动 31.3 m，面积 4003→1612 m²（0.40×）；按影像/Overture 逐栋校正。 |
| bld-b20-ai | 20栋 信息与人工智能学院 | academic | 3625.0 | moved_reshaped | bld-b20-ai | 质心移动 10.9 m，面积 3625→2035 m²（0.56×）；按影像/Overture 逐栋校正。 |
| bld-b18-mech | 18栋 机械与车辆工程学院 | academic | 3245.0 | moved_reshaped | bld-b18-mech | 质心移动 7.4 m，面积 3245→1870 m²（0.58×）；按影像/Overture 逐栋校正。 |
| bld-b16-edu | 16栋 教育学院 | academic | 3103.1 | moved_reshaped | bld-b16-edu | 质心移动 38.1 m，面积 3103→2575 m²（0.83×）；按影像/Overture 逐栋校正。 |
| bld-b7-env | 7栋 建筑与环境工程学院 | academic | 3326.3 | moved_reshaped | bld-b7-env | 质心移动 23.2 m，面积 3326→2697 m²（0.81×）；按影像/Overture 逐栋校正。 |
| bld-liya-gym | 利亚健身房 | service | 5743.1 | split | bld-liya-gym-west;bld-liya-gym-east | 大包络/合并体拆为 2 栋真实单体建筑。 |
| bld-tiangonglan | 天工蓝学习中心 | academic | 15310.5 | moved_reshaped | bld-tiangonglan | 质心移动 31.9 m，面积 15310→13870 m²（0.91×）；按影像/Overture 逐栋校正。 |
| bld-north-gate | 北门 | gate | 2369.0 | kept | bld-north-gate | 保留旧包络（低置信/非建筑要素维持原样）。 |
| bld-canteen5 | 第五食堂 | dining | 12245.9 | moved_reshaped | bld-canteen5 | 质心移动 61.3 m，面积 12246→5472 m²（0.45×）；按影像/Overture 逐栋校正。 |
| bld-canteen-complex | 第一食堂·第二食堂·田园餐厅 | dining | 17479.7 | split | bld-tianyuan;bld-canteen1;bld-canteen2;bld-canteen1-annex | 大包络/合并体拆为 4 栋真实单体建筑。 |
| bld-b1 | 1栋 | dorm | 5130.0 | moved_reshaped | bld-b1 | 质心移动 76.8 m，面积 5130→3257 m²（0.63×）；按影像/Overture 逐栋校正。 |
| bld-b2 | 2栋 | dorm | 7744.2 | moved_reshaped | bld-b2 | 质心移动 67.6 m，面积 7744→3809 m²（0.49×）；按影像/Overture 逐栋校正。 |
| bld-b3 | 3栋 | dorm | 6683.4 | moved_reshaped | bld-b3 | 质心移动 50.2 m，面积 6683→3754 m²（0.56×）；按影像/Overture 逐栋校正。 |
| bld-b4 | 4栋 | dorm | 5963.2 | moved_reshaped | bld-b4 | 质心移动 40.4 m，面积 5963→3864 m²（0.65×）；按影像/Overture 逐栋校正。 |
| bld-duxing | 笃行楼 | academic | 8311.2 | moved_reshaped | bld-duxing | 质心移动 52.2 m，面积 8311→2907 m²（0.35×）；按影像/Overture 逐栋校正。 |
| bld-ne-stadium | 东北体育场 | sports-field | 10678.5 | moved_reshaped | bld-ne-stadium | 质心移动 43.0 m，面积 10679→18700 m²（1.75×）；按影像/Overture 逐栋校正。 |
| bld-east-gate | 东门 | gate | 2064.7 | kept | bld-east-gate | 保留旧包络（低置信/非建筑要素维持原样）。 |
| bld-museum | 中国工艺美术大师博物馆 | culture | 7747.6 | moved_reshaped | bld-museum | 质心移动 20.6 m，面积 7748→2100 m²（0.27×）；按影像/Overture 逐栋校正。 |
| bld-tiangong-academy | 天工书院 | academic | 4534.7 | moved_reshaped | bld-tiangong-academy | 质心移动 6.0 m，面积 4535→4891 m²（1.08×）；按影像/Overture 逐栋校正。 |
| bld-boya-plaza | 博雅广场 | plaza | 4329.9 | kept | bld-boya-plaza | 保留旧包络（低置信/非建筑要素维持原样）。 |
| bld-zhongxin | 忠信楼 | academic | 7745.6 | moved_reshaped | bld-zhongxin | 质心移动 63.2 m，面积 7746→615 m²（0.08×）；按影像/Overture 逐栋校正。 |
| bld-zhishan | 至善楼 | academic | 6930.4 | moved_reshaped | bld-zhishan | 质心移动 20.5 m，面积 6930→1595 m²（0.23×）；按影像/Overture 逐栋校正。 |
| bld-mingde | 明德楼 | academic | 6216.2 | moved_reshaped | bld-mingde | 质心移动 7.9 m，面积 6216→3068 m²（0.49×）；按影像/Overture 逐栋校正。 |
| bld-mingzhi | 明志楼 | academic | 6672.5 | moved_reshaped | bld-mingzhi | 质心移动 11.9 m，面积 6673→2508 m²（0.38×）；按影像/Overture 逐栋校正。 |
| bld-minzu | 民族活动中心 | culture | 9140.4 | moved_reshaped | bld-minzu | 质心移动 47.6 m，面积 9140→1715 m²（0.19×）；按影像/Overture 逐栋校正。 |
| bld-minxing | 敏行楼 | academic | 2629.3 | moved_reshaped | bld-minxing | 质心移动 27.8 m，面积 2629→875 m²（0.33×）；按影像/Overture 逐栋校正。 |
| bld-siqi | 思齐楼 | academic | 3434.9 | moved_reshaped | bld-siqi | 质心移动 26.7 m，面积 3435→980 m²（0.29×）；按影像/Overture 逐栋校正。 |
| bld-se-complex | 机械加工中心／机械与车辆工程学院（东南实训组团） | academic | 10221.1 | split | bld-se-complex-1;bld-se-complex-2 | 大包络/合并体拆为 2 栋真实单体建筑。 |
| bld-se-stadium | 体育场 | sports-field | 5546.6 | moved_reshaped | bld-se-stadium | 质心移动 47.6 m，面积 5547→19700 m²（3.55×）；按影像/Overture 逐栋校正。 |
| bld-south-gate | 南门 | gate | 4406.9 | moved_reshaped | bld-south-gate | 质心移动 35.8 m，面积 4407→1232 m²（0.28×）；按影像/Overture 逐栋校正。 |
| bld-library | 图书馆 | library | 8520.0 | moved_reshaped | bld-library | 质心移动 23.8 m，面积 8520→4232 m²（0.50×）；按影像/Overture 逐栋校正。 |
| bld-innovation | 创新楼 | academic | 13543.6 | moved_reshaped | bld-innovation | 质心移动 17.1 m，面积 13544→3921 m²（0.29×）；按影像/Overture 逐栋校正。 |
| bld-zhiyuan | 致远楼 | academic | 24198.2 | moved_reshaped | bld-zhiyuan | 质心移动 48.8 m，面积 24198→8627 m²（0.36×）；按影像/Overture 逐栋校正。 |
| bld-kaiwu | 开物楼 | academic | 2264.7 | removed_pending | — | 低置信包络与图书馆重叠 71%（1,611.5 m²），影像无法确认独立“开物楼”楼体；移出渲染并列入待确认，不臆造。 |
| bld-zhuoyue | 卓越楼 | academic | 4513.3 | moved_reshaped | bld-zhuoyue | 质心移动 113.8 m，面积 4513→1140 m²（0.25×）；按影像/Overture 逐栋校正。 |
| bld-theatre | 天工剧院 | culture | 1931.7 | moved_reshaped | bld-theatre | 质心移动 25.7 m，面积 1932→4160 m²（2.15×）；按影像/Overture 逐栋校正。 |
| bld-finance | 财务中心 | service | 1666.2 | moved_reshaped | bld-finance | 质心移动 26.0 m，面积 1666→1610 m²（0.97×）；按影像/Overture 逐栋校正。 |
| bld-student-service | 学生服务与素质发展中心 | service | 3064.1 | kept | bld-student-service | 保留旧包络（西南施工期影像无建筑，AMap POI 支持位置，待确认）。 |
| bld-lanhui | 兰蕙楼 29栋 | dorm | 4516.4 | kept | bld-lanhui | 保留旧包络（西南施工期影像无建筑，AMap POI 支持位置，待确认）。 |
| bld-heshun | 和顺楼 30栋 | dorm | 2408.3 | kept | bld-heshun | 保留旧包络（西南施工期影像无建筑，AMap POI 支持位置，待确认）。 |
| bld-songzhu | 松竹楼 31栋 | dorm | 2419.5 | kept | bld-songzhu | 保留旧包络（西南施工期影像无建筑，AMap POI 支持位置，待确认）。 |
| bld-stadium | 天工体育馆（天工体育场） | sports-field | 9538.7 | moved_reshaped | bld-stadium | 质心移动 61.3 m，面积 9539→14820 m²（1.55×）；按影像/Overture 逐栋校正。 |
| bld-b9 | 9栋 | dorm | 3872.4 | moved_reshaped | bld-b9 | 质心移动 23.0 m，面积 3872→3432 m²（0.89×）；按影像/Overture 逐栋校正。 |
| bld-b10 | 10栋 | dorm | 4447.8 | moved_reshaped | bld-b10 | 质心移动 18.6 m，面积 4448→3432 m²（0.77×）；按影像/Overture 逐栋校正。 |
| bld-b11 | 11栋 | dorm | 5024.3 | moved_reshaped | bld-b11 | 质心移动 21.0 m，面积 5024→3432 m²（0.68×）；按影像/Overture 逐栋校正。 |
| bld-b12 | 12栋 | dorm | 5001.7 | moved_reshaped | bld-b12 | 质心移动 24.3 m，面积 5002→3498 m²（0.70×）；按影像/Overture 逐栋校正。 |
| bld-b13-pe | 13栋 体育与健康学院 | academic | 4517.8 | moved_reshaped | bld-b13-pe | 质心移动 26.0 m，面积 4518→3432 m²（0.76×）；按影像/Overture 逐栋校正。 |
| bld-b14-em | 14栋 经济与管理学院 | academic | 5726.2 | moved_reshaped | bld-b14-em | 质心移动 33.2 m，面积 5726→3630 m²（0.63×）；按影像/Overture 逐栋校正。 |

---

## 7. 证据图清单

全部在 `validation/2026-12-20-buildings/figures/`（详细说明见 `evidence-figures.csv`）。瓦片缓存与拼接原图不在仓库。

- 总览/对比：`01-v2-overview-satellite.jpg`（v2 全覆盖叠加）、`02-v1-vs-v2-overview.jpg`（旧红虚线 vs 新绿实线）、`03-quad-NW.jpg`、`04-quad-NE.jpg`、`05-quad-SW.jpg`、`06-quad-SE.jpg`（四象限 v2 带名称叠加）。
- 关键证据放大：`10-evidence-west-slabs-pavilions.jpg`（西侧板楼+湖畔小楼）、`11-evidence-canteen5-hall.jpg`、`12-evidence-canteen123.jpg`、`13-evidence-dorm-rows-9-14.jpg`、`14-evidence-dorm-cluster-nw.jpg`、`15-evidence-dorm-1-4.jpg`、`16-evidence-library-theatre.jpg`、`17-evidence-teaching.jpg`、`18-evidence-mingde-minzu.jpg`、`19-evidence-se-complex.jpg`、`20-evidence-stadium-track.jpg`、`21-evidence-tiangonglan.jpg`、`22-evidence-innovation.jpg`、`23-evidence-zhiyuan.jpg`、`24-evidence-museum-academy.jpg`、`25-evidence-wenguan-canteen3.jpg`、`26-evidence-canteen4-O064.jpg`、`27-evidence-admin-intl.jpg`、`28-evidence-duxing.jpg`。
- Demo 截图：`29-demo-v2-overview.png`、`30-demo-v2-landmark-zonghe.png`、`31-demo-v2-landmark-canteen5.png`。

---

## 8. 待确认清单（给主人/校方，共 34 行）

完整字段见 `validation/2026-12-20-buildings/pending-confirmation-2026-12-20.csv`。按性质归纳：
1. **西南施工期影像时效（4 个 v2 footprint 保留旧包络）**：学生服务与素质发展中心、兰蕙楼 29栋、和顺楼 30栋、松竹楼 31栋。影像条带较早显示施工裸土；高德 POI 支持学生服务与兰蕙楼大致位置（落在包络内），和顺楼/松竹楼仅依手绘。需校方提供现状或新影像。
2. **西侧板楼/湖畔小楼命名（6 个）**：西1栋、西2栋（实际是两栋 141–143 m² 湖畔红瓦小楼，与旧包络 34×30 m 差异大）；西5栋（对应最南板楼）；西区板楼（北端，OSM 有面但无注册名字）；湖畔小楼（北，O031）；第四食堂（原“西6栋+第四食堂”合并为一栋，名称归属待确认）。
3. **移出/未定位（6 个）**：开物楼、西3栋、西4栋（保留在清单“待确认/未渲染”）；知行楼、电子信息楼（沿用 v1 未定位）；博雅广场内小亭 O057（206 m²，未渲染）。
4. **影像新增建筑的名字/用途（3 个未命名 + 附属）**：未命名建筑（博物馆西南、天工书院北侧，约 6,084 m²）；未命名建筑（天工剧院北侧，约 3,072 m²）；体育场附属长楼（O029）；室内篮球馆（敏泽体育，POI 邻近推断）；学生公寓6栋（地址线索推断）；天工体育场看台；南门产教园商业楼（是否属校园）；国际交流中心3号楼（北侧长楼性质）；文管实训中心东楼（与主楼归属）；21栋（马克思）与高德 POI 偏 40 m；第三食堂轮廓;天工书院（院落群外包矩形，是否按一栋计）;博物馆轮廓;卓越楼（高德 T2 卓越楼 POI 低置信定位）;财务中心/天工剧院/致远楼/明德楼/明志楼（描迹近似）;北门（旧包络为道路/树带，门体不清）。

| 类型 | id/编号 | 名称 | 面积 m² | 待确认原因 | 证据图 |
|---|---|---|---:|---|---|
| v2_footprint | bld-intl-3 | 国际交流中心3号楼（北侧长楼） | 571.2 | 国际交流中心北侧沿路蓝色长屋顶附属楼（Overture O003，571.2 m²），性质待确认。 | T1_admin_intl / S_intl_sat |
| v2_footprint | bld-west-slab-north | 西区板楼（北端，名称待确认） | 3090.0 | 新增（原 O030 / OSM way/1391414409，先前 OSM 校核报告已指出其无对应注册 footprint）。 | B1_slabs_pavilions / T20_O064 |
| v2_footprint | bld-west1 | 西1栋 | 143.3 | 旧“西1栋”为 34×30 m 包络，卫星影像该处仅有一栋 143 m² 红瓦小楼。 | S_westend_sat / M_lakeside_sat / B1_slabs_pavilions |
| v2_footprint | bld-west2 | 西2栋 | 141.2 | 旧“西2栋”为 34×27 m 包络，卫星影像该处仅有一栋 141 m² 红瓦小楼。 | S_westend_sat / M_lakeside_sat / B1_slabs_pavilions |
| v2_footprint | bld-lakeside-north | 湖畔小楼（北，名称待确认） | 179.1 | 新增（原未指派 O031，179.1 m²，真实独立小楼）。 | S_westend_sat / M_lakeside_sat / B1_slabs_pavilions |
| v2_footprint | bld-canteen4 | 第四食堂 | 5356.0 | 合并旧 bld-west6（西6栋）与 bld-canteen4（第四食堂）；影像上为同一栋建筑（北翼+主厅），南侧旧包络覆盖空地为误画。 | T20_O064 / N_O064_sat / B2_canteen4_O064 |
| v2_footprint | bld-wenguan-east | 文管实训中心（东楼） | 1920.0 | 主楼东侧橙瓦高层楼（约 32×60 m），Overture 无对应面；按卫星影像描迹，与主楼的归属关系待确认。 | T5_wenguan_canteen3 / C1_wenguan_canteen3 |
| v2_footprint | bld-canteen3 | 第三食堂 | 4725.0 | Overture 未覆盖；旧 R19 包络偏东且与 R04 重叠 851 m²，现按影像收缩/定位于 POI 簇。 | T5_wenguan_canteen3 / C1_wenguan_canteen3 |
| v2_footprint | bld-b6-pending | 学生公寓6栋（待确认名称） | 799.0 | 新增（原未指派 O024，620 m²，真实独立建筑）。 | T8_dorm_cluster_east / E2_dorm_east |
| v2_footprint | bld-north-gate | 北门 | 2369.0 | 北侧校门（手绘图低置信包络，卫星影像为道路/人行横道，门体细节不清；保留原包络待确认）。 | T8_dorm_cluster_east / region-r1c3 |
| v2_footprint | bld-tianyuan | 田园餐厅 | 2740.0 | 拆自旧 bld-canteen-complex 北端；O039(89.5 m²) 为其屋顶碎片。 | S_canteen5_sat2 / S_canteen123_sat / T3a_canteen5 |
| v2_footprint | bld-se-annex-long | 体育场附属长楼（待确认名称） | 514.9 | 新增（原 O029，先前被指派对旧 bld-b3，但影像上是一栋独立长条附属楼）。 | S_dorm14_sat / T3c_dorm1to4 |
| v2_footprint | bld-museum | 中国工艺美术大师博物馆 | 2100.0 | 旧 R48 包络（7,748 m²）覆盖大片空地与红土；按影像收缩至实际建筑群。 | J1_museum_academy / S_museum_sat / T13_museum_academy |
| v2_footprint | bld-tiangong-academy | 天工书院 | 4891.0 | 旧包络（4,535 m²）与影像位置大致一致，但形状为多栋坡屋顶院落，待校方确认是否按建筑群计一栋。 | J1_museum_academy / S_museum_sat |
| v2_footprint | bld-unnamed-north-academy | 未命名建筑（博物馆西南、天工书院北侧，待确认） | 6084.0 | 新增（影像可见真实建筑，约 6,000 m²；证据 J1/S_museum_sat）。 | J1_museum_academy / S_museum_sat |
| v2_footprint | bld-mingzhi | 明志楼 | 2508.0 | 旧 R54 包络偏南并覆盖红土空地；按影像上移。 | K1_mingzhi_minzu / T15_mingde_minzu_mingzhi |
| v2_footprint | bld-student-service | 学生服务与素质发展中心 | 3139.0 | 该西南片区 Esri 影像条带较早（施工期），兰蕙楼/学生服务 POI 落在包络内，暂保留原位置，列入待确认。 | L_sw_gym_stadium / region-r3c2 / AMap POI |
| v2_footprint | bld-lanhui | 兰蕙楼 29栋 | 5254.0 | 该西南片区 Esri 影像条带较早（施工期），兰蕙楼/学生服务 POI 落在包络内，暂保留原位置，列入待确认。 | L_sw_gym_stadium / region-r3c2 / AMap POI |
| v2_footprint | bld-heshun | 和顺楼 30栋 | 1961.0 | 该西南片区 Esri 影像条带较早（施工期），兰蕙楼/学生服务 POI 落在包络内，暂保留原位置，列入待确认。 | L_sw_gym_stadium / region-r3c2 / AMap POI |
| v2_footprint | bld-songzhu | 松竹楼 31栋 | 2544.0 | 该西南片区 Esri 影像条带较早（施工期），兰蕙楼/学生服务 POI 落在包络内，暂保留原位置，列入待确认。 | L_sw_gym_stadium / region-r3c2 / AMap POI |
| v2_footprint | bld-stadium-stand | 天工体育场看台 | 1230.0 | 新增（影像可见长条看台顶棚；O101 等碎片不计）。 | S_stadium_sat / T18_stadium / S_library_sat |
| v2_footprint | bld-finance | 财务中心 | 1610.0 | 旧 R67 包络偏西覆盖看台雨棚；按影像移至馆南楼体。 | S_library_sat / T11_library_theatre |
| v2_footprint | bld-theatre | 天工剧院 | 4160.0 | 旧 R66 包络（1,932 m²）偏西且过小；影像建筑体量更大，待校方确认。 | S_library_sat / T11_library_theatre |
| v2_footprint | bld-unnamed-east-theatre-north | 未命名建筑（天工剧院北侧，待确认） | 3072.0 | 新增（影像可见真实建筑；证据 S_library_sat）。 | S_library_sat / T11_library_theatre |
| v2_footprint | bld-zhuoyue | 卓越楼 | 1140.0 | 旧 R65 包络（x −270..−200）盖在体育场东侧看台/跑道上，明显错误；影像无对应标注，按高德 POI 暂定位于图书馆东南侧。 | S_library_sat / AMap POI T2卓越楼 |
| v2_footprint | bld-zhiyuan | 致远楼 | 8626.9 | 旧 R63 包络（24,198 m²）含南侧大广场/台阶；Overture 仅四段屋顶碎片。轮廓为近似描迹（low confidence），待校方确认。 | S_zhiyuan_sat / I2a_zhiyuan_west / I2b_zhiyuan_east |
| v2_footprint | bld-gym-indoor-sw | 室内篮球馆（敏泽体育，待确认） | 788.1 | 新增（原未指派 O105，788 m²，真实独立建筑）。 | T11_library_theatre / I3_south_gate |
| v2_footprint | bld-south-strip | 南门产教园商业楼（待确认） | 1198.0 | 新增（原未指派 O110，1,198 m²，位于校园南缘；是否纳入校园建筑待校方确认）。 | T19_south_edge / K2_minxing_se_south |
| removed_v1 | bld-kaiwu | 开物楼 | — | 低置信包络与图书馆重叠 71%，影像无法确认独立楼体；移出渲染，待校方指认位置。 | S_library_sat / T11_library_theatre |
| removed_v1 | bld-west3 | 西3栋 | — | 影像该处为绿地/小路，无建筑；移出渲染，待确认。 | S_westend_sat / M_lakeside_sat |
| removed_v1 | bld-west4 | 西4栋 | — | 影像该处为树林/小路，无建筑；移出渲染，待确认。 | S_westend_sat / M_lakeside_sat |
| unlocated | — | 知行楼 | — | 两张参考图均读不到名称、高德无同名 POI；不臆造 footprint（沿用 v1 记录）。 | — |
| unlocated | — | 电子信息楼 | — | 两张参考图均读不到名称；不臆造 footprint（沿用 v1 记录）。 | — |
| overture_small | O057 | 博雅广场内小亭/构筑物 | 206.0 | 影像可见小体量屋顶（206 m²），性质不明；未纳入渲染。 | J2_zhongxin_zhishan / T15_mingde_minzu_mingzhi |

---

## 9. 剩余不确定项与局限

1. **影像日期未知与条带差异**：Esri 官方影像日期拿不到；拼接图含不同时期条带。西南条带（x≲−540 一带）为施工期裸土（影响 4 栋保留包络）；东侧部分条带较暗且 9–14 栋、1–4 栋、28–25 栋等宿舍屋面在影像中的位置与 Overture/旧手绘整体相差 15–40 m——我们以影像屋面为准纠正，但仍无法排除 Esri 影像在局部存在系统配准偏差（用了西南/东侧已知 OSM 建筑和边界线核对，未见全局偏移；局部可能仍有数米误差）。
2. **Overture/EAB 精度**：EAB 校园内无高度/层数/名称/置信度，多边形多为简化矩形且在本校园多处只覆盖屋顶南半坡/碎片（如综合实验中心进深、9–14 栋偏南 15–28 m、笃行楼/图书馆/天工蓝仅小碎片），不能当绝对真值；v2 只在影像确认后采用或合并。
3. **名称归属不确定性**：西侧板楼命名（综合实验中心 4 栋 / 西1–2 / 西5 / 西区板楼 / 第四食堂）、第一/第二/田园餐厅与 5 食堂南厅的归属、博物馆/天工书院院落群、卓越楼/财务中心/剧院北楼等，均已在 `confidence`/`pending_confirmation`/`v2_notes` 中如实标注，**未臆造**。
4. **轮廓精度**：Overture 采用件较准；影像描迹件为人工读图近似（约 ±2–5 m），大体量/院落建筑（致远楼、博物馆、天工书院、剧院）只描了外轮廓近似，未逐翼精确；旧手绘保留件（施工期 4 栋 + 北门）为粗包络。
5. **高度/层数**：仍为 `estimated_placeholder`，本轮未解决；v2 未改高度/层数（拆分子件沿用旧标题占位；新增件给展示占位）。
6. **高德 POI**：落点为近似（常为入口/周边），本轮仅作佐证；个别 POI 与影像/手绘图矛盾（如创新楼 POI 在图书馆旁、天工体育场 POI 在跑道西侧 85 m、东北/东南体育场 POI 错位等），未据此硬配。
7. **非建筑**：广场/运动场只做了明显纠偏（世纪广场移回圆形、排球场/体育场/东北体育场/天工体育场按影像校正范围；体育场去掉误设的 track 造型），未逐块精细测绘；校园外/边界沿街小商铺、临时结构未纳入。

---

## 10. 改动文件与复算

### 10.1 改动的仓库文件（均未 commit/push；未动 `.env.local`；未动 GitHub）

新增：
- `src/data/registered-campus-v2/named-building-footprints-2026-v2.geojson`（96 要素，v2 渲染数据）
- `src/data/registered-campus-v2/README.md`
- `demos/nanchang-campus/BUILDING_INVENTORY_2026-12-20.md`（本报告）
- `demos/nanchang-campus/validation/2026-12-20-buildings/`：
  - `building-inventory-2026-12-20.csv` / `.json`（完整建筑清单 102 行 = 96 渲染要素 + 6 未渲染/未定位台账；含 action、偏移、面积比、来源、证据）
  - `overture-decisions.csv`（113 栋 Overture 逐栋结论）
  - `v1-to-v2-changes.csv`（78 个旧 footprint 逐栋去向）
  - `pending-confirmation-2026-12-20.csv`（34 行待确认清单）
  - `registered-footprints-crosswalk.csv`、`crosswalk.json`、`evidence-figures.csv`、`imagery-metadata.json`
  - `named-building-footprints-2026-v2.geojson`（与 `src/data/...` 同内容副本）
  - `figures/`（31 张：叠加图/证据放大/Demo 截图）
  - `scripts/`：`fetch_esri_tiles.py`、`geo.py`、`zoom_satellite.py`、`build_v2_footprints.py`、`export_inventory_tables.py`、`export_inventory_ledger.py`、`plot_v2_overlays.py`、`crosswalk.json`

修改：
- `src/poi/registeredCampus.js`（改读 v2，更新注释）
- `src/main.js`（右侧来源说明、地标信息卡 v2/待确认标记）

未改动：`src/data/registered-campus-v1/*`、既有 `OVERTURE_VALIDATION_2026-12-20.md` / `OSM_VALIDATION_2026-12-20.md` / `REGISTRATION_2026-12-19.md` 及旧 validation 目录、`demos/nanchang-campus/src/data/coordinates.js`、`scene-base-map-transform.json`、`.env.local`；`README.md`/`src/style.css` 等工作区已有未提交改动保持原样（未触碰）。

### 10.2 复算

```bash
cd demos/nanchang-campus/validation/2026-12-20-buildings/scripts
# 1) 拉取 Esri z19 瓦片并生成 campus-local 0.4 m 网格拼接图（写到 $CAMPUS_IMAGERY_SCRATCH 或系统 temp，不进仓库）
python fetch_esri_tiles.py
# 2) （依赖 crosswalk.json）生成 v2 footprint 与清单
python build_v2_footprints.py
python export_inventory_tables.py
python export_inventory_ledger.py
# 3) 叠加图
python plot_v2_overlays.py
```

依赖：Python 3.13 + `requests`、`Pillow`、`numpy`、`matplotlib`、`shapely`。说明：`crosswalk.json` 由 `crosswalk` 名称与旧校验数据（Overture/OSM local GeoJSON、v1 GeoJSON）生成；`fetch_esri_tiles.py` 使用公开 Esri World Imagery 瓦片，受其服务条款约束，仅作本地核对。

---

## 附录：本轮对 v1 的三份既有校核报告的承接

- `REGISTRATION_2026-12-19.md`（2026 手绘配准）：本轮沿用其 78 个 v1 footprint 与 6 参数配准，不修改配准参数；把「手绘粗包络 + 局部几十米非仿射偏差」用逐栋影像核对落地为 v2 轮廓。
- `OSM_VALIDATION_2026-12-20.md`：其「西侧 6 栋匿名板楼 ↔ 综合实验中心/西5」的判断在本轮得到影像确认并细化为 6 栋独立板楼（4 栋综合实验中心 + 西5 + 新增西区板楼北端），并解释了第 6 栋（原 1409）为何无注册对应（最北端板楼）。
- `OVERTURE_VALIDATION_2026-12-20.md`：其「无全局修正量」「EAB 不可当测绘真值」「17 栋 ≥300 m² 未指派」等结论在本轮逐栋给出影像定性；同时发现并纠正了 EAB 在若干宿舍排的 15–28 m 系统偏移与半坡覆盖问题。
