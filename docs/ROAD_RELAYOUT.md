# 校园道路重铺规整（Road Relayout）

对线上（生产 114）现有 29 条校园 recipe 道路做「重铺规整」：统一为可编辑的 v4 折线道路资产（逐控制点宽度分布 `widthProfile`）、端点吸附连通、补合理断点、闭合湖心岛环岛步道，并在路口做平滑加宽过渡；保留原 29 条道路实例的 `id`、名称、`info`（`featureId`、`kind`、`objectType`、`typeLabel` 等）、基本走向与 `widthM` 基础宽度。

- 纯逻辑库：`server/scripts/road-relayout-lib.cjs`
- 迁移脚本：`server/scripts/migrate-road-relayout.cjs`（`npm --prefix server run migrate:road-relayout`，或 `cd server && npm run migrate:road-relayout -- --dry-run`）
- 参考 recipe 变宽构建：`src/three/world/campus/referenceSceneFeatureModelCore.js`、`referenceSceneFeatureProceduralSource.js`、`referenceSceneFeatureRecipes.js`
- 测试：`src/three/sandbox/roadRelayout.test.js`、`src/three/world/campus/referenceSceneRoadWidthProfile.test.js`、`server/src/modules/assets/road-relayout.spec.ts`、`server/src/modules/assets/road-relayout-migration.spec.ts`

## 1. 数据格式扩展（兼容旧 recipe）

道路 recipe 新增两个可选字段（旧 recipe 没有时保持 `widthM` 均匀宽）：

- `widthProfile: number[]`：与 `controlPoints` 等长、顺序一致的**整幅宽度**（米，局部坐标）；桥面保持与 `widthM` 相同；非法/长度不匹配时模型构建回退均匀宽。
- `relayoutVersion: 1`：重铺标记（幂等识别；混合状态会中止迁移）。

模型构建（`createReferenceSceneFeatureModel`）：

- 控制点路缘由 `widthProfile` 逐点半宽生成 v4 左右边缘点（`root.userData.proceduralRoad = { version: 4, width: max(widthProfile), points: [...] }`），`isPolylineRoadModel` 为真，端点/路缘手柄与端点数学继续可用；
- 渲染采样点 `samples` 的宽度由「采样点投影到控制折线 + 线性插值 `widthProfile`」得到，路面/路缘/中央绿化带同步变宽；
- `createRoadModel` 对闭合环路（首尾控制点重合）在接缝处复用首站边缘点，左右路缘完全闭合；
- 自包含程序化源码 `buildReferenceSceneFeatureProceduralSource` 保留 `widthProfile` / `relayoutVersion`；
- 编辑后从模型重建 recipe（`buildReferenceRoadRecipeFromModel`）会从 v4 边缘点反推 `widthProfile`，编辑不丢逐点宽度。

## 2. 重铺规则

### 2.1 中心线清理与折线化

- 以原 recipe 的 `samples`（世界坐标 = 局部坐标 + 实例 `object.position`）为权威中心线；清理相邻间距 `< 0.08m` 的重复/极近采样点；
- 保留原走向与弯道细节，仅把过长线段加密到 `≤ 2.0m` 间距；
- 原 `controlPoints` 作为锚点投影到最终中心线，再加上延伸/闭合/路口过渡断点，按 1.1m 合并阈值（留余量）去重，保证输出相邻控制点间距 `≥ 1m`（`areRoadPointsValid` 阈值）；
- 输出局部坐标四舍五入到 3 位小数，保留实例平移不变。

### 2.2 端点吸附 / 补断点

对每条非闭合道路的两个端点，计算到其它道路「基础宽度路缘轮廓」最近点的距离（世界坐标）：

| 端点类型 | 允许补断的最大路缘间隙 |
| --- | --- |
| 普通道路（默认） | 20m |
| 步道/窄路（`kind=path` 或 `brick-walkway`/`stone-path` 或 `widthM ≤ 4`） | 22m |
| 桥（`isBridge` / `kind` 含 `bridge`） | 40m（西桥接综合楼东侧路 37.5m 属于此类） |

规则：

- 端点已在目标路面内、目标道路端点已落在本路路面内、或本路路身在端点附近（普通 ≤30m / 桥 ≤45m）已与最近候选目标道路重叠/横穿 → 判定 `already-connected`（不重复造小尾巴）；
- 间隙 `≤ 1.2m` → 直接把端点微调到目标路缘（`nudged`，避免产生 <1m 碎控制点）；
- 其余在阈值内 → 用三次 Hermite 曲线平滑延伸：起点切向 = 原末端方向，终点切向 = 进入目标路面方向，终点落在目标路缘上（`extended`）；
- 互相把对方端点当作最近目标的端点对（如剧院东步道起点 ↔ 南门大道西幅北端、湖畔西路 ↔ 景明桥）：只延伸间隙较小的一侧，另一侧记录 `connected-by-peer`；
- 语义排除（记录 `skipped` 与原因，不强行连接）：
  - `parallel-alongside`：平行并排（如南门大道东西幅两条车行道、并行步道）；
  - `target-behind`：目标方向明显在端点末端方向后方（`aheadDot < -0.2`，避免把端点 hook 回已走过的路段）；
  - 延伸曲线穿越水体或建筑轮廓（先试 Hermite，再退化直线，仍冲突则放弃并记警告）。
- 实测只拉近/补合理断点，不穿越水体/建筑；保留合法尽端（见第 5 节清单）。

### 2.3 湖心岛环岛步道闭合

触发条件：非桥步道，名称含「环岛/环湖」或 `featureId = path-island-loop`，首尾间距 `> 50m` 且长度 `> 1.1 × 首尾间距`。

- 取离首尾最近的水体（望月湖）多边形，沿**外侧**偏移 `9m` 生成岸线候选路径；每个顶点用相邻边切线法线 + 0.5m 探针判断外侧，避免依赖环方向；
- 沿外偏移轮廓的两个方向各生成一条候选路径，两端各最多裁掉 8 个偏移点，选择与步道首尾原切向最顺的衔接点；
- 原终点 → 岸线起点、岸线终点 → 原起点分别用三次 Hermite 曲线连接（张力 0.6；末端切向 = 原步道起点切向，使闭合接缝 C1 平滑）；
- 连接段 + 岸线整体做 2 遍轻量平滑（端点固定回原首尾点）；
- 校验：不穿水体/绿地/建筑、不与原步道相交（除首尾端点）、自身无自交、闭合路径距水体边界 ≥ 3m（实测最小 7.4m）；在合法候选中取最短者；
- 首尾点严格重合（`samples` / `controlPoints` 首尾相同、`widthProfile` 首尾相同），闭合段按约 4.5m 间隔补控制点锚点。

生产数据结果：原长 930.8m → 闭合后 1690.3m（新增闭合段 759.5m），0 水体/绿地/建筑穿越，0 自交，距水体最小 7.4m。

### 2.4 路口识别与平滑加宽

路口来源：

- 中心线交叉（含加密采样顶点上的十字/T 型相交；排除道路端点处，端点由接触规则处理）；
- 端点接触：任一道路端点距另一条中心线 `≤ 目标半宽 + 0.75m`（含已吸附端点、桥头、T 型接入口）；
- 同一道路 2m 内的路口聚类合并（闭合环路首尾附近合并）。

逐道路宽度规则（整幅宽度 = `widthM × factor`）：

| 道路类型 `kind` | 路口峰值加宽 | 说明 |
| --- | --- | --- |
| `arterial`（主干道） | +15% | 大宽度主干道幅度温和 |
| `main` | +20% | |
| `road` | +25% | |
| `path`（步道） | +15% | 步道/小路温和加宽 |
| 桥（`isBridge=true`，含 `stone-bridge`/`boardwalk-bridge`） | 0% | 桥面保持原宽 |

- 上限：`≤ 1.35 × widthM`；未分类 `kind` 按宽度回退：`≥8m +15%`，`3.5–8m +20%`，`<3.5m +15%`；
- 过渡长度 `L = clamp(widthM × 0.5, 8m, 15m)`；
- 过渡曲线：`factor(d) = 1 + boost × (1 - smoothstep(d/L))`，`d` 为沿道路弧长到最近路口中心距离（闭合环路按环长取最短圆周距离）；多个路口重叠时取最大值；
- 控制点放在路口中心、`±L/2`、`±L` 与锚点/端点处（1.1m 合并，路口中心优先）；若路口中心因距端点/已有控制点过近被并入邻近控制点，该控制点宽度取路口峰值，保证峰值比例准确；
- `widthProfile` 与 `controlPoints` 等长；`widthM` 保持原基础宽度不变；中央绿化带按路面宽度比例同步缩放。

### 2.5 资产与快照更新

- 每条道路生成新的 `recipe` 资产：`payload = { recipeKind: 'road', recipe }`（含 `samples`、`controlPoints`、`widthProfile`、`footprint`、`relayoutVersion: 1`，保留原 `widthM`/`objectType`/`isBridge`/配色/中央绿化带字段）；
- 资产 ID = `sma_` + 规范化 payload 的 SHA-256（与 `sandbox-model-asset.util.ts` / `model-assets-migration-lib.cjs` 完全一致，服务端单测校验哈希一致），不可变、按内容哈希去重；
- 元数据更新 `featureGeometry`（新 footprint 的包围盒/局部轮廓、实例 world 位置）并加 `roadRelayout` 摘要；旧道路资产保留在资产库，不被新快照引用；
- 快照实例：保留 `id`、`name`、`object`、`info`（`featureId`/`kind`/`objectType`/`typeLabel`/`metrics.widthM` 等），仅替换 `assetRef` 并更新 `info.metrics.lengthM`；非道路实例逐字节不变；
- 快照仍为 `version: 5`、`assetFormatVersion: 1`、`sceneType: 'campus-reference'`；`assets` 冻结清单按新模型实际引用重建（按 `assetId` 排序、去重），旧道路资产条目移除；
- 生产快照文件 `homepage-snapshots/__published__.json` 追加新的 `publishedAt`。

## 3. 迁移脚本

`server/scripts/migrate-road-relayout.cjs`（与 PR #16 的 `migrate-model-assets.cjs` 同风格）：

- **数据库模式**（默认）：读取 `homepage-snapshots/__published__.json`（或 `--snapshot`）、`collab_workspace.snapshot`，并从 `sandbox_model_asset` 读取相关资产完整 payload；
- **离线模式**：`--published-file <published-homepage 接口返回或快照 JSON>` + `--assets-file <batch 接口返回 {assets:[...]} 或数组>`，不连数据库、不写生产；`--dry-run` 输出计划/报告，`--write-output-dir <dir>` 写出本地验证用 `snapshot.json` / `assets.json` / `report.json`；
- **`--dry-run`**：只计算并输出统计/逐路计划/警告/校验结果，不写数据库与文件；
- **执行**：事务内写入新资产（`ON CONFLICT (content_hash) DO NOTHING`）、插入 `publish_request`（pending → 旧 pending 置 stale → 本申请置 approved 并写 `reviewed_by`/`published_at`，与管理员审核通过同等语义）、更新 `collab_workspace`（快照 + revision+1）与 `collab_chunk_state`（chunk 版本 +1）、`audit_log`（`migration.road_relayout`），提交后写 `homepage-snapshots/__published__.json`；共享工作区快照单独重铺并保留工作区未发布编辑；
- **备份**：执行前默认备份到 `<ASSET_STORAGE_DIR>/migration-backups/road-relayout-<时间戳>/`：`published-snapshot.json`（原始发布快照文件副本）、`collab-workspace.json`、`collab-chunk-state.json`、`pending-publish-requests.json`、`backup.json`（候选资产/预存资产 ID、发布申请 ID 等）；
- **回滚**：`--rollback <备份目录>` 恢复发布快照文件、共享工作区快照/revision、chunk 状态、待审申请状态，删除本次新增的发布申请、发布申请快照文件与本次新增资产（预存资产保留）；
- **幂等**：重铺后所有道路 recipe 带 `relayoutVersion=1`，再次运行返回 `alreadyRelayout: true` 且不写库/不写文件/不新建备份；部分已重铺的混合状态直接报错中止。

### 生产执行命令（合并部署后由 bot 或按指令执行；本次 PR 未动生产）

```bash
# 0) 拉取/重启包含本 PR 的新镜像（按常规发布流程）
# 1) 只读 dry-run：先核对计划、统计与校验
docker compose --env-file .env.production -f docker-compose.prod.yml exec server \
  node scripts/migrate-road-relayout.cjs --dry-run
# 2) 执行迁移（自动备份，产物输出 JSON）
docker compose --env-file .env.production -f docker-compose.prod.yml exec server \
  node scripts/migrate-road-relayout.cjs
# 3) 验证：再次 dry-run 应返回 alreadyRelayout=true；并检查线上首页接口/页面
docker compose --env-file .env.production -f docker-compose.prod.yml exec server \
  node scripts/migrate-road-relayout.cjs --dry-run
curl -sS https://ncgxy.personalblog.cn/api/v1/published-homepage | head -c 400
# 4) 如需回滚（备份目录在输出 JSON 的 backupDir 字段 / 容器 /data/uploads/migration-backups/road-relayout-<时间戳>）
docker compose --env-file .env.production -f docker-compose.prod.yml exec server \
  node scripts/migrate-road-relayout.cjs --rollback /data/uploads/migration-backups/road-relayout-<时间戳>
```

也可在 `server/` 下用 npm 脚本：`npm run migrate:road-relayout -- --dry-run` 等。

## 4. 生产数据本地验证结果（离线读取公开接口，未提交数据文件）

- 快照：1666 个实例、145 个资产（29 条道路均为 recipe 道路）；重铺后实例数不变 1666、道路数不变 29、`assets` 清单仍 145 条（29 个旧道路资产引用替换为 29 个新资产，非道路资产引用不变）；
- 新资产：29 个，内容哈希去重，payload 最大约 124KB、metadata 最大约 75KB（均远小于 24MB / 256KB 限制）；
- 快照体积：959,719 → 959,755 bytes（< 25MB 上限）；
- 总长度：13,170.9m → 14,036.2m（+865.4m：环岛闭合 +759.5m，西桥补断点 +38.1m，风雨长廊 +21.5m，香樟路 +12.5m，景明桥 +10.3m，北区纵路 +10.1m，剧院东步道 +8.3m，春和桥 +4.5m，生活区纵路 +0.5m）；
- 路口：86 处；加宽道路 25 条（3 座桥不加宽、南门大道东幅无路口）；最大宽度倍率 1.25（≤1.35），宽度范围 3m（步道）– 36.8m（创业南路路口 32×1.15）；
- 端点：26 个端点已连通，9 个端点补/微调（8 延伸 + 1 微调），8 条目标侧 `connected-by-peer` 记录；端点连通数 24/56 → 33/56；保留合法尽端 18 个；
- 校验：`validation.ok=true`，0 错误 0 警告；29 条新 recipe 用真实 Three.js 构建验证全部为 `proceduralRoad.version=4`、`isPolylineRoadModel=true`、逐站边缘宽度与 `widthProfile` 一致（误差 <0.01m）、逐点 `hw>0`、手柄数量 `2×控制点数`，1 条闭合、25 条加宽。

### 逐路摘要（线上 29 条）

| 道路 | kind | 宽度 m（基础→路口峰值） | 长度 m（旧→新） | 路口 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 学院北路（上饶大街） | arterial | 29 → 33.35 | 1600 → 1600 | 7 | 四处外环十字交叉与 5 处 T 接入口加宽 |
| 创业南路（明月山大道） | arterial | 32 → 36.80 | 1010 → 1010 | 3 | |
| 东城大道（狮子山大道） | arterial | 29 → 33.35 | 1010 → 1010 | 3 | 香樟路东端接入 |
| 德兴街 | arterial | 19 → 21.85 | 1600 → 1600 | 2 | |
| 香樟路 | main | 11 → 13.20 | 1410.4 → 1422.9 | 4 | 东端延伸 12.5m 接东城大道 |
| 南门大道（西幅） | main | 14 → 16.80 | 104 → 104 | 1 | 北端与剧院东步道连通（peer） |
| 南门大道（东幅） | main | 14 → 14.00 | 104 → 104 | 0 | 与西幅平行并排，不横跨连接 |
| 西区东路 | main | 9 → 10.80 | 797.3 → 797.3 | 4 | |
| 南应师大门路（世纪广场西路） | main | 10 → 12.00 | 294 → 294 | 3 | |
| 教学楼西侧路 | road | 7 → 8.75 | 503.1 → 503.1 | 2 | |
| 世纪广场北路 | road | 8 → 10.00 | 141 → 141 | 2 | |
| 世纪广场南路 | main | 11 → 13.20 | 410 → 410 | 4 | 东端 37.5m 为合法尽端 |
| 湖畔西路 | road | 6 → 7.50 | 198.2 → 198.2 | 2 | 南端与景明桥连通（peer） |
| 综合楼东侧路 | road | 7 → 8.75 | 328.1 → 328.1 | 2 | 北端接西桥延伸 |
| 北区纵路 | road | 4.5 → 5.63 | 160 → 170.1 | 3 | 终点延伸 10.1m 接环岛步道（原在 147.3m 处已与望月湖北岸步道相交） |
| 生活区纵路 | road | 7 → 8.75 | 213.1 → 213.6 | 3 | 起点微调 0.5m 贴学院北路路缘 |
| 东区纵路（1—4栋东侧） | road | 8 → 10.00 | 220 → 220 | 3 | |
| 商业街 | path | 6 → 6.90 | 180 → 180 | 3 | |
| 篮球场南路 | path | 6 → 6.90 | 182 → 182 | 5 | |
| 笃行路（博物馆西侧） | road | 4 → 5.00 | 237.3 → 237.3 | 1 | |
| 东区纵路（博雅广场东侧） | road | 8 → 10.00 | 250.6 → 250.6 | 1 | 起点与东区公园北路已连通 |
| 剧院东步道 | path | 4 → 4.60 | 79 → 87.3 | 1 | 起点延伸 7.98m 接南门大道西幅 |
| 风雨长廊 | path | 4 → 4.60 | 176.6 → 198.1 | 2 | 终点延伸 21.13m 接环岛步道；起点前方 16.3m 已与东区公园北路相交（已连通） |
| 望月湖北岸步道 | path | 3.2 → 3.68 | 441.8 → 441.8 | 5 | 桥头/路口加宽，桥面不加宽 |
| 东区公园北路 | path | 3.2 → 3.68 | 332.5 → 332.5 | 5 | |
| 湖心岛环岛步道 | path | 3 → 3.45 | 930.8 → 1690.3 | 8 | 沿望月湖外偏移 9m 闭合（+759.5m），0 自交/0 穿水 |
| 景明桥 | stone-bridge | 14 → 14.00 | 102 → 112.3 | 3 | 两端分别延伸 6.07m / 4.21m 接湖畔西路 / 环岛步道 |
| 春和桥 | stone-bridge | 12 → 12.00 | 99.4 → 103.9 | 3 | 终点延伸 4.48m 接望月湖北岸步道；起点已在 3.5m 处与环岛步道相交 |
| 西桥 | boardwalk-bridge | 5 → 5.00 | 55.8 → 93.8 | 1 | 西端延伸 37.54m 接综合楼东侧路；东端 87.7m 为合法尽端 |

## 5. 保留的合法尽端（18 个）

| 道路 | 端点 | 最近道路 | 路缘间隙 | 原因 |
| --- | --- | --- | --- | --- |
| 学院北路（上饶大街） | 起/止 | 创业南路 / 东城大道 | 61m / 56.5m | 外环道路边界端头 |
| 创业南路（明月山大道） | 起/止 | 学院北路 / 德兴街 | 65.5m / 80.5m | 外环道路边界端头 |
| 东城大道（狮子山大道） | 起/止 | 学院北路 / 德兴街 | 65.5m / 80.5m | 外环道路边界端头 |
| 德兴街 | 起/止 | 创业南路 / 东城大道 | 61m / 56.5m | 外环道路边界端头 |
| 南门大道（西幅） | 起 | 南门大道（东幅） | 21m | 平行并排车行道（中央绿带分隔），不横跨连接 |
| 南门大道（东幅） | 起/止 | 南门大道（西幅） | 21m / 27m | 同上 |
| 世纪广场南路 | 止 | 西区东路 | 37.5m | 广场前合法尽端 |
| 湖畔西路 | 起 | 望月湖北岸步道 | 48.4m | 北端合法尽端 |
| 综合楼东侧路 | 止 | 创业南路（明月山大道） | 127m | 合法尽端 |
| 笃行路（博物馆西侧） | 止 | 东区纵路（博雅广场东侧） | 151.9m | 博物馆侧合法尽端 |
| 东区纵路（博雅广场东侧） | 止 | 东城大道（狮子山大道） | 83.5m | 合法尽端 |
| 剧院东步道 | 止 | 南门大道（西幅） | 80m | 剧院北侧合法尽端 |
| 西桥 | 止 | 综合楼东侧路 | 87.7m | 桥东端 >40m 桥头阈值，保留尽端并记入报告 |

> 说明：剧院东步道起点（南门大道西幅）、风雨长廊起点（东区公园北路）、北区纵路终点（望月湖北岸步道）、春和桥起点（湖心岛环岛步道）经核对是「道路在端点后方/前方已与目标道路相交」或「路身横穿」的场景，按 `already-connected` 记录（不重复延伸出回头小尾巴）；对应交叉路口均在路口加宽/连通统计中。

## 6. 已知限制

1. **湖岸线为近似偏移**：闭合路径基于线上水体多边形外侧 9m 偏移 + 平滑，不是测绘岸线；在望月湖狭窄转折处会贴近（实测距水最小 7.4m），若后续水体轮廓调整需重新运行或手工微调。
2. **宽度为规则估算**：逐点宽度由「基础 `widthM` + 路口等级加宽比例 + 8–15m 过渡」规则生成，非实测横断面；`info.metrics.widthM` 仍记基础宽度。
3. **闭合路径与其它路径的平面交叉**：环岛步道闭合段沿望月湖外岸走，会在平面与景明桥西引道、春和桥北引道、望月湖北岸步道及北区纵路延伸段相交，按普通路口处理（桥面不加宽、步道 +15%）；未做立体交叉建模。
4. **启发式联通判定**：端点吸附阈值（20/22/40m）、平行并排排除（30°）、目标在端点后方排除（`aheadDot < -0.2`）、路身相交判定（普通 30m / 桥 45m 扫描）为规则近似；如参考数据出现新的道路/水体/建筑，需要重新 dry-run 核对报告中的 snapped / skipped / keptDeadEnds。
5. **旧资产保留**：旧道路资产不删除但不再被快照引用；回滚脚本会删除本次新增资产并恢复快照/工作区，但不会删除旧资产（旧资产本来就在库中）。
6. **不支持道路实例旋转/缩放**：线上 29 条道路实例均只有平移；如未来实例带旋转/缩放，库只记录警告并按平移处理。
7. **未动生产**：本 PR 只提交代码/迁移脚本/测试/文档；生产 114 的迁移需等合并部署后按第 3 节命令执行，先 `--dry-run` 核对。

## 7. 本地验证与测试证据

- `npm test`（根目录 Vitest）：全部通过（含新增 `roadRelayout.test.js`、`referenceSceneRoadWidthProfile.test.js`，原有道路/参考要素/模型资产测试无回归）；
- `npm run build`（根目录 Vite）：通过；
- `cd server && npm test -- --runInBand`（Jest）：全部通过（含新增 `road-relayout.spec.ts`、`road-relayout-migration.spec.ts`：哈希一致、dry-run 不写库/文件、执行/备份/幂等/回滚、独立工作区快照、离线模式）；
- `cd server && npm run build`（Nest）：通过；
- 真实生产数据离线验证（公开接口快照 + 资产 payload 写到临时目录，不提交）：29 条道路实例/名称/id 保持，`validation.ok=true`；29 条新 recipe 在 Vitest 中用 Three.js 逐个构建并通过 `isPolylineRoadModel` / v4 / 逐站宽度 / 端点手柄检查。
