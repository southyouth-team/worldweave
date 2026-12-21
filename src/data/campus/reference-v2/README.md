# 校园参考数据 v2（reference-campus-v2）

真实参考校园数据（原始 footprint / 景观上下文 / 旧版校园底图与台账）**不再保存在公开仓库**，
统一存到后端数据库表 `campus_reference_dataset`，由公开只读接口下发：

```
GET /api/v1/campus-reference/v2
→ { id, dataset, version, checksum, updatedAt }
```

- 有数据时 `dataset` 是转换后的完整 FeatureCollection（含 `metadata` / `metadata.counts` / `features`）；
- 表里没有数据时返回 `200 { dataset: null, ... }`，前端自动回退到仓库内置最小示例数据；
- 响应设置 `Cache-Control: public, max-age=300, stale-while-revalidate=600`（空结果 `no-store`），
  生产由 Caddy `encode gzip` 压缩。

## 仓库内保留的文件

- `convertReferenceCampusV2.js`：纯函数转换器（无 DOM 依赖，可在 Node/Vitest 中直接运行）。
- `referenceCampusV2.js`：运行时数据入口（激活数据 + 统计摘要 + 状态栏文案）。
- `loadReferenceCampusV2.js`：异步加载模块（请求 `${API_BASE}/campus-reference/v2`，内存缓存；
  失败/空数据/结构非法时回退到内置示例数据并在 console 明确提示）。
- `exampleReferenceCampusV2.js`：极小的合成示例/降级 FeatureCollection（少量占位要素，非真实数据）。
- `referenceCampusV2.fixture.js`：测试专用合成 fixture（不依赖真实数据文件）。
- 单元测试：`referenceCampusV2.test.js`、`loadReferenceCampusV2.test.js`。

真实源数据如需在本地重新生成/灌库，放在被 `.gitignore` 忽略的私有目录中，例如
`src/data/campus/reference-v2/source/`（`named-building-footprints-2026-v2.json` +
`map-context-2026-v2.json`）以及 `server/.private-data/`（旧版底图台账备份与生成的 payload）：

```bash
# 1) 生成 FeatureCollection payload（可附加旧版私有数据 metadata.legacyCampusData）
node scripts/convert-reference-campus-v2.mjs \
  --source src/data/campus/reference-v2/source \
  --legacy server/.private-data/legacy-campus-data.json \
  --out server/.private-data/reference-campus-v2.json

# 2) upsert 到指定数据库（默认读取 server/.env；也可 --database-url 或管道 stdin）
node server/scripts/seed-campus-reference.cjs --file server/.private-data/reference-campus-v2.json
cat payload.json | node server/scripts/seed-campus-reference.cjs --stdin
```

## 坐标与比例（1 世界单位 = 1 m）

转换器把全部源要素用同一个等比线性变换放进参考图像素系
（`CAMPUS_PLAN_REFERENCE.mapBounds = { left: 153, top: 49, right: 844, bottom: 466 }`），
并在 `metadata.coordinateTransform` 中声明像素→世界换算。`createCampusScene`、`createCampusEngine`
统一通过 `resolveCampusWorldTransform(featureCollection)` 读取这份换算；旧/示例校园没有该 metadata 时
自动回落原有 150 宽世界参数。

`metadata.spawnPixel` / `spawnMetricM` / `spawnWorld` 为参考场景角色初始位置（广场中心，非测绘定位）。

## kind → featureType 映射

| 源类型 | 转换后 | 说明 |
| --- | --- | --- |
| `bld-*` 普通建筑 | `featureType: building` | 挤出体块；高度直接等于 `height_m`（1 世界单位 = 1 m） |
| `bld-*` kind=gate | `featureType: building`，`isGateStructure: true` | 校门门楼 footprint 以建筑层低矮体块接入 |
| `bld-*` kind=sports-field / plaza | `featureType: sports` / `plaza` | 平面场地，不挤出高度 |
| `mapContext.ground` | `featureType: boundary` | 校园用地边界 |
| `mapContext.water` / `greens` | `water` / `green` | 水体 / 绿地 |
| `mapContext.roads` / `bridges` | `road`（桥 `isBridge: true`） | 道路宽度按米制换算，桥接入道路图层 |
| `mapContext.trees.items` | `object` / `objectType: tree` | 保留冠幅/树高/树组，渲染用 InstancedMesh 合批 |
| `mapContext.landmarkOverlays` | `poi` | 仅目录/点位参考，不参与三维渲染 |

置信度归一化：主项目只接受 `low/medium/high`；`medium-high → medium`、`low-medium → low`，
原始值保存在 `sourceConfidence`。所有要素带 `referenceData: true`、`surveyed: false`、`verificationStatus: unverified`。

> 参考数据，非测绘成果，不得用于权属、导航、消防或工程安全用途。
