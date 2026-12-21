# 校园参考数据 v2（reference-campus-v2）

本目录把校园 Demo 分支（`demo/nanchang-campus-showcase`）的 `registered-campus-v2` v2 数据
（`named-building-footprints-2026-v2.geojson` + `map-context-2026-v2.json`）转换为 WorldWeave
主项目首页可渲染的「参考数据」FeatureCollection。

> **参考数据，非测绘成果**：数据源自第三方卫星影像（Esri World Imagery z19）、Overture Maps、
> OpenStreetMap（ODbL-1.0，© OpenStreetMap contributors）、高德 POI 与 2026 手绘参考图的逐栋目视对账，
> 高度/层数为 `estimated_placeholder` 展示占位，不得用于权属、导航、消防或工程安全用途。
> 28 个源要素的 `pending_confirmation` 标记与原始 `confidence` / `review_status` / `source` 等字段均保留。

## 文件

- `source/named-building-footprints-2026-v2.json`：demo `named-building-footprints-2026-v2.geojson` 的只读快照（内容相同，仅扩展名改为 `.json` 便于 Vite 导入）。
- `source/map-context-2026-v2.json`：demo `map-context-2026-v2.json` 的只读快照。
- `convertReferenceCampusV2.js`：纯函数转换器（无 DOM 依赖，可在 Node/Vitest 中直接运行）。
- `referenceCampusV2.js`：运行时入口，导入快照并缓存转换结果；首页通过它取 FeatureCollection。
- `referenceCampusV2.test.js`：转换结果与主项目契约/校验器/渲染装配/LOD 的单元测试。
- `scripts/convert-reference-campus-v2.mjs`：可复现的 CLI 转换脚本（可指向 demo 源目录核对或写出快照）。

## 坐标与比例（1 世界单位 = 1 m）

demo 使用 campus-local 米制（x=东、y=南，原点 WGS84 115.755, 28.610）。转换器把全部要素用同一个
等比线性变换放进主项目的参考图像素系（`CAMPUS_PLAN_REFERENCE.mapBounds = { left: 153, top: 49,
right: 844, bottom: 466 }`，691×417 px），并在 `metadata.coordinateTransform` 中声明参考数据集自己的
像素→世界换算：

1. 取所有待转换几何的联合 campus-local 米制包络（当前快照：x ∈ [-1040, 560]，y ∈ [-900, 110]，
   即 1600 m × 1010 m）；
2. 等比缩放 `pxPerMeter = min(691/1600, 417/1010) ≈ 0.41287129` px/m，居中放入 mapBounds：
   `pixelX = offsetX + (x - minX) * pxPerMeter`，`pixelY = offsetY + (y - minY) * pxPerMeter`；
3. 像素→世界换算 `worldUnitsPerPixel = 1 / pxPerMeter ≈ 2.42206235`，即
   `worldUnitsPerMeter = pxPerMeter × worldUnitsPerPixel = 1`：**1 世界单位 = 1 m**，与主项目角色
   `scale = 1`（约 2.1 世界单位高）一致。mapBounds 对应世界尺寸 **1673.645 × 1010**，实际内容包络
   （`contentBounds`）约 **1600 × 1010** 世界单位（旧校园为 150 × 90.5）。
4. 建筑平面尺寸 = 真实米数（40 m 宽 → 40 世界单位）；建筑高度 `heightWorld = height_m`（
   `verticalDisplayScale = 1.0`，不做垂直夸张；`height_m` 原值保留）；道路世界宽度 = `width_m`
   （3–32 m，转换器 `width` 仍保存像素值供像素系契约使用）；树冠直径 = `2 × crownRadiusM`、
   树高 = `heightM`；水体/绿地/运动场/广场/桥均按同一米制几何渲染。
5. `createCampusScene`、`createCampusEngine`（碰撞、出生点、资产审计、相机、雾、阴影、步速）统一
   通过 `campusLayout.resolveCampusWorldTransform(featureCollection)` 读取这份 dataset 换算；旧校园
   与 blank-sandbox 没有该 metadata 时自动回落原有 150 宽世界参数。

另外 `metadata.spawnPixel` / `spawnMetricM` / `spawnWorld` 指向世纪广场中心（参考场景的角色初始点）；
`spawnWorld` 为按 1 世界单位 = 1 m 换算后的 Three.js 世界坐标。

## kind → featureType 映射

| demo 来源 | 转换后 | 说明 |
| --- | --- | --- |
| `bld-*` kind=admin/service/academic/dorm/building/dining/culture/sports/library（85） | `featureType: building` | 挤出体块；`height = height_m`（米制直接使用，`height_m × worldUnitsPerMeter(1) × verticalDisplayScale(1.0)`）；`height_m` / `height_status` / `floors` / `color` 原值保留；按 kind 选主项目模板与墙面色板 |
| `bld-*` kind=gate（4） | `featureType: building`，`category: campus-gate`，`isGateStructure: true`，`originalKind: gate` | demo 校门是门楼 footprint 多边形；主项目 `gate` 契约是 Point 且渲染器不绘制 Point 校门，因此以低矮建筑体块渲染，原始 kind 保留 |
| `bld-*` kind=sports-field（4） | `featureType: sports` | 平面运动场（主项目渲染运动场底垫 + 标线，内缩约 3 m） |
| `bld-*` kind=plaza（3） | `featureType: plaza` | 平面广场 |
| `mapContext.ground`（1） | `featureType: boundary` | 校园用地边界 |
| `mapContext.water`（3） | `featureType: water` | 望月湖、西湖（北）、西湖（南）；`shore` 浅滩环与 `bays` 子湾未单独输出几何（保留计数/标记与原始快照） |
| `mapContext.greens`（11） | `featureType: green` | 林地/湖心岛/公园/绿带/球场草坪 |
| `mapContext.roads`（27） | `featureType: road` | `width = width_m × scalePxPerMeter`（像素系），渲染世界宽度 = `width_m`；`category = arterial/main/road/path`；OSM 步道保留 `license`/`attribution` |
| `mapContext.bridges`（3） | `featureType: road`，`category: bridge`，`isBridge: true` | 以桥面线接入道路图层（渲染为浅色石桥面） |
| `mapContext.trees.items`（1527） | `featureType: object`，`objectType: tree` | 保留 `crownRadiusM` / `heightM` / `treeType` / `treeGroup`；`scale = 2×crownRadiusM / 1.8`；渲染端按真实米制尺寸生成树冠/树干并用 InstancedMesh 合批 |
| `mapContext.landmarkOverlays`（5） | `featureType: poi` | 保留为参考点位/目录，不参与三维渲染 |

confidence 归一化：主项目只接受 `low/medium/high`；`medium-high → medium`、`low-medium → low`，原始值保存在
`sourceConfidence`。所有要素 `verificationStatus: unverified`，并带 `referenceData: true`、`surveyed: false`、
`datasetId: reference-campus-v2`。

## 渲染与性能（仅参考场景）

- **色板**：保持主项目原有像素色板不变（草地/屋顶/墙面/水体/树木颜色未做参考场景专用换色）。
- **建筑细部比例**：`metricScale: true` 时按楼层高度/建筑高度重定窗、门、屋顶坡度等细部尺寸，并把
  窗/墙/檐口/层间线按材质合并为每栋少量 Mesh；总网格从约 4.08 万降至约 1050 个普通 Mesh + 3 个
  InstancedMesh（1527 棵树：2 个树冠/树干变体网格 + 1 个接触阴影网格）。
- **距离 LOD**（`src/three/world/campus/campusReferenceLod.js`）：按相机到建筑包围球距离分三档，
  `≤ 320 m` 完整细节；`320–780 m` 隐藏窗框/檐口/层间线/门/雨棚/屋脊/玻璃顶框架，仅留玻璃窗；
  `> 780 m` 隐藏窗与全部装饰，仅保留墙体+屋顶+基座体量。总览相机约 900–1700 m 外，全部建筑落入远档。
- **按需渲染**：总览静止时 `requestAnimationFrame` 停止（仅相机移动/交互/环境变化/阴影或 LOD 变化时重绘）；
  跟随/第一人称下角色动画连续渲染。
- **阴影**：`renderer.shadowMap.autoUpdate = false`；总览阴影相机覆盖整座校园外接圆（半边长约 977 m，
  2048 贴图 ≈ 0.95 m/texel）；跟随/第一人称阴影相机贴合玩家并按 texel 对齐（±160 m，≈ 0.16 m/texel），
  只在模式切换、光照/场景变化或玩家/动态物体移动时刷新。

## 重新生成/核对

```bash
# 读取仓库内快照并打印统计
node scripts/convert-reference-campus-v2.mjs

# 直接读取 demo 分支检出目录核对上游
node scripts/convert-reference-campus-v2.mjs --source E:/workspace/worldweave/src/data/registered-campus-v2

# 写出转换后 FeatureCollection 快照
node scripts/convert-reference-campus-v2.mjs --out docs/validation/reference-campus-v2/converted-feature-collection.json
```
