# 模型资产库 + 场景实例（Model Assets & Scene Instances）

线上参考校园数据从「参考校园 v2 底景 + 轻量 `referenceModel` 条目」升级为正常的内容生产形态：

- **模型资产库（服务端全局共享）**：一份资产 = 一个不可变、按内容哈希寻址的完整模型定义；
  相同内容（如 1527 棵树中同品种/同树形/同基准形态的树）只存一份。
- **场景实例（快照中的模型条目）**：只保存 `assetRef` + 实例自己的 `id/name/transform` + 可选轻量覆盖或完整
  override；编辑单个实例不会改动共享资产和其他实例。
- **发布冻结**：发布快照带 `assets: [{ assetId, hash, version, assetType }]` 清单，提交/审核时校验资产存在且哈希一致；
  资产不可变保证已发布版本可复现。
- **首页/编辑台不再依赖参考校园 v2 底景模型**：新格式场景只构建地面/环境/地块网格/玩家，所有校园模型从资产库 + 实例还原；
  旧格式快照（`referenceModel` / 空白沙盒 / GLB / 程序化模型）保持原流程兼容。

## 1. 资产库存储与接口

迁移：`server/src/database/migrations/1764100000000-CreateSandboxModelAssets.ts`
（生产 `DB_MIGRATIONS_RUN=true` 时 server 启动自动执行；也可 `npm run db:migrate`）。

表 `sandbox_model_asset` 关键字段：

| 字段 | 说明 |
| --- | --- |
| `asset_id` | `sma_` + `sha256(canonical JSON payload)`，内容寻址稳定 ID |
| `asset_type` | `recipe` / `procedural` / `serialized` / `glb` |
| `schema_version` / `version` | 资产模式版本（当前 1）/ 资产版本（当前 1；资产不可变） |
| `content_hash` | 规范化 payload 的 SHA-256（唯一索引，用于去重） |
| `payload` | JSONB：模型构建描述（见下） |
| `metadata` | JSONB：展示索引（名称/类型/要素几何/室内入口等；写入前剔除敏感字段） |
| `created_at` | 创建时间 |

资产内容归一化（`server/src/modules/assets/sandbox-model-asset.util.ts`）：

- `recipe`：`{ schemaVersion:1, recipeKind:'building'|'road'|'area'|'tree', recipe }`；
  去掉 `featureId/name/position/createdAt` 等实例字段，保留完整几何/材质/尺寸/碰撞/道路端点/水体多边形/树品种形态等配方数据；
  树资产使用规范化 1×1 基准几何（`crownRadiusM:1, heightM:1`）+ 树形变体/品种，实例以 `scale=[冠幅,树高,冠幅]` 与颜色覆盖还原。
- `serialized`：`{ schemaVersion:1, object: <Three.js Object3D.toJSON()> }`；几何/材质/贴图/图片 UUID 按数组顺序确定性重映射并同步引用，
  场景节点 UUID 移除，根节点变换归零（位置/旋转/缩放存实例 transform），`userData.sandboxModelId` / `staticBatched` 等运行时字段移除。
- `procedural`：`{ schemaVersion:1, sourceCode, parameters?, ... }`（预留/兼容现有程序化源码模型）。
- `glb`：`{ schemaVersion:1, sandboxGlb: { assetId, ... } }`（引用已上传的 `assets/sandbox-glb` 资源）。

读取/写入接口（`SandboxModelAssetsController`）：

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| `POST` | `/api/v1/assets/sandbox-model-assets` | 登录（`DevIdentityGuard`） | 写入资产；内容相同返回已有资产（`deduplicated:true`），不更新已有资产（不可变） |
| `GET` | `/api/v1/assets/sandbox-model-assets?type=&limit=` | 公开 | 资产元数据列表（不含 payload） |
| `POST` | `/api/v1/assets/sandbox-model-assets/batch` | 公开 | `{ ids: [] }` 批量读取完整资产；`Cache-Control: public, max-age=300` |
| `GET` | `/api/v1/assets/sandbox-model-assets/:assetId` | 公开 | 单个资产；内容寻址不可变，`Cache-Control: public, max-age=31536000, immutable` + `ETag` |

发布校验（`SandboxModelAssetsService.prepareSnapshotForPublish`）：
新格式快照（`assetFormatVersion=1` 或模型含 `assetRef`）在 `publish-requests` 创建、审核通过以及 `homepage-snapshot` 保存时，
自动合并/冻结 `assets` 清单并校验每个引用资产存在且哈希/类型一致；旧格式快照原样通过。快照上限仍为 25 MB。

## 2. 新格式快照（version 5，assetFormatVersion 1）

```jsonc
{
  "version": 5,
  "sceneType": "campus-reference",
  "assetFormatVersion": 1,
  "world": { "version": 1, "sceneType": "campus-reference", "chunkSize": { "width": 320, "depth": 337 }, "chunks": [/* 15 块 */], "bounds": { /* 与原校园一致 */ } },
  "campusScene": {
    "contentBounds": { "minX": -799.99, "maxX": 799.99, "minZ": -504.99, "maxZ": 504.99 },
    "walkableBounds": { /* 原 campus contentBounds ± margin */ },
    "spawn": { "x": -305, "z": -193 },
    "worldUnitsPerPixel": 2.4220623501,
    "worldUnitsPerMeter": 1,
    "worldScale": 10.6667,
    "environment": { /* 参考环境色/光/雾 */ },
    "ground": { "campus": "#93ab7d", "horizon": "#c6d5d1" }
  },
  "assets": [ { "assetId": "sma_…", "hash": "…", "version": 1, "assetType": "recipe" } ],
  "models": [
    {
      "id": "ref_tree-0001",
      "name": "阔叶树",
      "assetRef": { "assetId": "sma_…", "hash": "…", "version": 1 },
      "object": { "position": [-66.3001, 0, -456], "scale": [3.4, 8.6, 3.4] },
      "info": { "featureId": "tree-0001", "name": "阔叶树", "featureType": "object", "objectType": "tree", "typeLabel": "树木 · 阔叶树", "metrics": { "crownRadiusM": 3.4, "treeHeightM": 8.6 } },
      "overrides": { "appearance": { "crownColor": "#719c61" } }
    }
  ],
  "environment": { /* 时间/天气/风/灯光开关 */ },
  "selectedModelId": null,
  "savedAt": "…"
}
```

实例条目说明：

- `object`：实例变换 `position` / 可选 `rotation` / 可选 `scale`（默认 `[0,0,0]` / `[0,0,0]` / `[1,1,1]`），协作按 `position` 分块；
- `assetRef`：`{ assetId, hash, version }`（与 `assets` 清单一致）；
- `overrides`（可选，实例级覆盖，不影响共享资产）：
  - 轻量覆盖：`appearance`（树冠/树干颜色）、`parameters`（配方参数）、`state`（模型交互状态）、`environmentOverrides`；
  - 完整覆盖：`object`（Three.js Object3D JSON），用于材质/参数/AI 优化/道路端点等模型级编辑；该实例重置时删除即可回到共享资产；
- `info`（可选）：只读要素信息（`featureId/name/typeLabel/kind/confidence/metrics` 等），编辑台/检查器与资源归类复用，不再依赖参考数据集；
- GLB 条目保持既有 `sandboxGlb` 轻量引用结构；
- 普通新增模型（AI 生成/内置素材）仍可保存为完整 `object` 条目，与资产实例共存。

引擎模式（`sceneType: 'campus-assets'`，见 `src/three/world/campus/createCampusAssetScene.js`）：
仅构建地面（`campus-ground-plain` / `campus-ground-soil` / `campus-horizon-ground` / 边框）、玩家与场景 bounds，
地块世界继续复用参考校园 15 块粗粒度网格与可行走/碰撞范围逻辑；模型由 `restoreAssetSnapshotIntoEngine`
（`src/sandbox/modelAssetRuntime.js`）按实例从资产构建并注册到 `sandboxModels`。
树实例仍以逻辑代理 + 共享 `InstancedMesh` 批渲染（2 个树冠变体 + 树干 + 接触阴影），
树资产使用规范化基准几何，实例 `scale` 与颜色覆盖还原真实冠幅/树高/颜色，碰撞体按实例实际尺寸换算到局部坐标。

## 3. 编辑 / 协作 / 发布

- **编辑**：选中/移动/旋转/缩放（仅改实例 transform，条目保持轻量 `assetRef`）；复制（共享同一 `assetRef`，
  新实例独立 transform/覆盖）；删除；AI 优化/模型编辑器/参数修改/GLB 编辑等通过 `replaceSandboxModel` 写入实例级
  `overrides.object`（保留 `assetRef`，不影响共享资产与其他实例）；树代理打开编辑器前自动物化为真实网格并保持轻量 assetRef。
  原有碰撞/可行走/室内入口/道路端点/水体多边形/树碰撞行为通过资产配方与 manifest 保留。
- **协作**：`src/collab/sharedWorkspace.js` 按实例位置分块并比较完整条目（`assetRef`、transform、`overrides` 变化都会触发对应地块同步）；
  服务端 `collab.policy.ts` 合并地块时**并集合并 `assets` 清单**（无需 `__world__` 锁；同 assetId 哈希冲突返回 `ASSET_HASH_CONFLICT`），
  并保留 `assetFormatVersion` 等全局字段。
- **发布**：`publish-requests` 创建/审核通过时校验并冻结资产清单；`homepage-snapshot` 保存同样校验；
  首页/编辑台从发布快照与资产库加载，不再请求 `campus-reference/v2`。
- **审核预览**：`SnapshotPreview3D` 支持新格式：非树实例逐个渲染并支持选中/查看详情，树实例以 `InstancedMesh` 批量渲染。

## 4. 迁移工具

脚本：`server/scripts/migrate-model-assets.cjs`（纯逻辑在 `server/scripts/model-assets-migration-lib.cjs`，
生产 server 镜像已随 `COPY scripts` 包含）。

功能：

1. 读取 `campus_reference_dataset`（默认 `reference-campus-v2`）与发布快照文件（默认
   `<ASSET_STORAGE_DIR>/homepage-snapshots/__published__.json`）；
2. 对轻量 `referenceModel` 条目按参考要素数据推导 recipe 资产（建筑/道路/水体/绿地/运动场/广场/树）；
   对完整 Object3D 条目归一化为 `serialized` 资产（保留「东门」等编辑模型）；GLB 条目保持不变；
3. 共享工作区 `collab_workspace.snapshot` 若与发布快照不同（含未发布编辑），单独迁移并保留，
   避免迁移把编辑台当前共享世界回退为已发布版本；资产表写入两份快照的资产并集；
4. 执行前备份：旧发布快照文件、`collab_workspace` / `collab_chunk_state`、待审 `publish_request` 行、已有资产记录，
   默认目录 `<ASSET_STORAGE_DIR>/migration-backups/model-assets-<时间戳>/`；
5. 通过正常发布路径语义写入正式发布版本：新增一条 `publish_request`（状态 `approved`，带快照哈希/文件/审核信息），
   旧 pending 申请标记 `stale`，写 `homepage-snapshots/__published__.json`，并更新共享工作区快照与地块版本。
6. 幂等：发布快照与共享工作区均为新格式时直接返回 `alreadyMigrated:true`，不重复写入；
7. `--dry-run` 只统计不写入；`--rollback <backupDir>` 恢复旧快照/工作区/发布申请并删除本次新增资产。

常用命令：

```bash
# 1) 演练（不写库/不写文件）
node server/scripts/migrate-model-assets.cjs --dry-run

# 2) 正式迁移（默认读取 server/.env / 环境变量）
node server/scripts/migrate-model-assets.cjs

# 3) 指定数据库/存储目录/快照文件
node server/scripts/migrate-model-assets.cjs \
  --database-url postgres://user:pass@host:5432/db \
  --storage-dir /data/uploads \
  --snapshot /data/uploads/homepage-snapshots/__published__.json \
  --output /tmp/model-assets-migration-result.json

# 4) 回滚到迁移前
node server/scripts/migrate-model-assets.cjs --rollback <备份目录>
```

### 4.1 本地验证结果（2026-12-22，本地真实数据集 + 本地发布快照）

| 指标 | 迁移前 | 迁移后 |
| --- | --- | --- |
| 场景实例（模型条目） | 1668（1661 轻量 `referenceModel` + 7 完整模型） | 1668（全部 `assetRef` 实例；无 `referenceModel`/底景覆盖） |
| 资产总数（发布快照） | — | 148（141 recipe + 7 serialized） |
| 资产分布 | — | 建筑 89、道路 26、区域 20、树 6、serialized 7 |
| 树去重 | 1527 棵树（1526 recipe 树 + 1 棵 AI 优化完整模型） | 1526 棵树共享 **6** 份树资产（3 品种 × 2 树形变体，约 254× 实例/资产比）；AI 树为 1 份 serialized 资产 |
| 发布快照体积 | 2,432,148 bytes（2.32 MiB） | 961,039 bytes（0.92 MiB，约 -60%，远低于 25 MB） |
| 共享工作区快照体积 | 2,581,298 bytes（约 2.46 MiB） | 960,998 bytes（约 0.92 MiB） |
| 资产库总资产（含工作区未发布材质编辑的 4 个 serialized 变体） | — | 152（141 recipe + 11 serialized） |

本地验证还包括：

- 首页与编辑台在资产模式下只请求 `published-homepage` / `assets/sandbox-model-assets/batch`，**不再请求 `campus-reference/v2`**；
  实例数 1668 与原编辑台一致，`contentBounds`/15 地块/玩家出生点/环境与旧模式一致；
- 旧格式快照仍走原参考校园流程正常渲染（兼容不回归）；
- 截图对比：编辑台新/旧场景像素差异仅剩 UI 文案（场景区域一致）；首页平均像素差 0.59/255（约 2.3% 像素 > 8，主要为抗锯齿/网格描边与状态栏差异）；
- 编辑台 UI 验证：选中资源显示「模型资产 · 类型」、复制实例 1668→1669、删除实例 1669→1668、无控制台错误；
- 发布 API 验证：新格式发布申请创建成功（1668 模型、961,039 bytes）、篡改资产哈希被 400 拒绝、
  管理员审核通过后首页快照为新格式并带冻结资产清单；协作按地块保存成功并保留资产清单；
- 管理后台审核预览：新格式快照可加载 3D 预览（树批量渲染）且无错误；
- 真实数据集配方一致性测试（本地私有数据，条件跳过）：迁移脚本推导的 89 栋建筑 / 30 条道路 / 21 个区域 / 1527 棵树
  配方与前端引擎原配方（含颜色、尺寸、轮廓、入口、树形变体/颜色/缩放）逐项一致（0 差异）。

### 4.2 生产执行步骤（114 容器，需在合并部署后由主人确认执行）

> 不在本 PR 中操作生产。以下命令按 `docker-compose.prod.yml`（`/opt/worldweave`）编写；
> 迁移前会先做备份，建议在低峰执行；执行后成员刷新编辑台即可载入新格式共享世界。

```bash
cd /opt/worldweave
COMPOSE="docker compose --env-file .env.production -f docker-compose.prod.yml"

# 0) 备份数据库与上传目录（脚本会生成 backups/db-*.sql.gz + uploads-*.tar.gz）
./scripts/backup-prod.sh

# 1) 确认新版本 server 已启动且数据库迁移已执行（DB_MIGRATIONS_RUN=true 默认自动执行）
$COMPOSE ps
$COMPOSE exec server node -e "const {Client}=require('pg');(async()=>{const c=new Client({host:process.env.DB_HOST,user:process.env.DB_USER,password:process.env.DB_PASSWORD,database:process.env.DB_NAME});await c.connect();const r=await c.query(\"SELECT to_regclass('public.sandbox_model_asset') t\");console.log(r.rows[0]);await c.end()})()"

# 2) 演练：读取 dataset/发布快照/共享工作区，打印统计，不写库不写文件
$COMPOSE exec server node scripts/migrate-model-assets.cjs --dry-run

# 3) 正式迁移（自动备份到 /data/uploads/migration-backups/model-assets-<时间戳>/）
$COMPOSE exec server node scripts/migrate-model-assets.cjs \
  --output /tmp/model-assets-migration-result.json
# 容器内查看结果：$COMPOSE exec server cat /tmp/model-assets-migration-result.json

# 4) 验证
# - 发布快照为 version 5 / assetFormatVersion 1 / 带 assets 清单，体积显著下降
$COMPOSE exec server node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('/data/uploads/homepage-snapshots/__published__.json','utf8'));console.log({version:p.version,afv:p.assetFormatVersion,models:p.models.length,assets:p.assets?.length,bytes:fs.statSync('/data/uploads/homepage-snapshots/__published__.json').size});console.log(p.models.slice(0,3))"
# - 资产表有数据、按类型/配方分布
$COMPOSE exec db sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT asset_type, count(*), sum(byte_size) FROM sandbox_model_asset GROUP BY 1;"'
# - 新发布申请已 approved、旧 pending 已 stale
$COMPOSE exec db sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT id,status,model_count,snapshot_bytes,note FROM publish_request ORDER BY created_at DESC LIMIT 5;"'
# - 首页接口/资源接口
curl -fsS https://<域名>/api/v1/published-homepage | head -c 200; echo
curl -fsS https://<域名>/api/v1/assets/sandbox-model-assets | head -c 200; echo
# - 浏览器打开首页与 /world-sandbox-mvp：模型数、地块（15）、环境、位置外观与迁移前一致；编辑台资源列表出现「模型资产 · 类型」

# 5) 如需回滚（备份目录名取自步骤 3 输出 backupDir）
$COMPOSE exec server node scripts/migrate-model-assets.cjs \
  --rollback /data/uploads/migration-backups/model-assets-<时间戳>
# 回滚脚本会：恢复旧发布快照文件、collab_workspace/collab_chunk_state、pending 发布申请状态，
# 删除本次迁移插入的 publish_request 与新增资产，并删除本次发布申请快照文件。
# 如还需回滚代码：在 .env.production 将 IMAGE_TAG 改为旧 commit SHA 后 pull/up -d（见 PRODUCTION_DEPLOYMENT.md）。
# 若已发生新的发布/协作写入，优先从步骤 0 的 db-*.sql.gz / uploads-*.tar.gz 恢复数据库与上传目录。
```

## 5. 兼容性与已知限制

- 旧格式快照（version 1–4，含 `referenceModel` 轻量条目、完整模型、GLB、程序化模型、空白沙盒）继续走原流程（参考校园 v2 底景 / 空白世界），
  新格式快照（`version:5` + `assetFormatVersion:1`）走 `campus-assets` 流程；`applySandboxSnapshot` / `homepageSnapshot` / 协作 / 发布均兼容两种格式。
- 编辑台中新生成的 AI/内置模型目前仍以完整 Object3D 条目保存在快照（与资产实例共存）；尚未自动注册为全局模型资产
  （可调用 `POST /api/v1/assets/sandbox-model-assets` 显式入库）；`procedural` 资产类型已支持读取/异步执行，
  本次迁移对已有完整编辑模型采用 `serialized` 资产以保证外观逐像素一致。
- 管理后台审核预览中，树实例以 `InstancedMesh` 批量渲染，不提供逐树选中/详情条目（非树模型支持选中与详情）。
- 迁移写入的发布申请以当前 admin 用户作为提交/审核人（normal approve 语义），并把当时已存在的 pending 申请标记为 `stale`。
- 共享工作区与发布快照内容不同（存在未发布编辑）时，迁移会分别生成新格式快照：发布版本来自发布快照，编辑台/共享世界保留工作区编辑；
  资产表存两份快照引用的资产并集。

## 6. 自动化测试

- 后端：`server/src/modules/assets/sandbox-model-asset.util.spec.ts`（归一化/哈希去重/清单校验）、
  `sandbox-model-assets.service.spec.ts`（去重、不可变、读取接口、发布校验）、
  `model-assets-migration.spec.ts`（迁移脚本逻辑、去重、哈希与服务端一致）、
  `collab.policy.spec.ts`（资产清单并集合并/哈希冲突/新格式分块）。
- 前端：`src/sandbox/modelAssets.test.js`（资产客户端缓存/回退、配方/序列化/实例覆盖构建、树碰撞）、
  `src/sandbox/modelAssetRuntime.test.js`（场景上下文、快照生成/收集/恢复编排、旧格式兼容）、
  `src/collab/sharedWorkspace.test.js`（新格式实例分块与差异）、
  `src/three/engine/createCampusEngine.test.js`（campus-assets 模式端到端：迁移→资产重建→选择/移动/复制/物化/AI 替换/覆盖/序列化→二次恢复；
  以及本地私有真实数据的配方一致性校验，缺私有数据时自动跳过）。
