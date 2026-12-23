# 全局 AI 管理助手：开放动作框架与规范治理

管理员专属的全局 AI 管理助手从「只能修改现有程序化模型源码」升级为 **开放、可扩展的动作/工具框架 + 规范治理**：
不限制 AI 的创作能力（可自由生成任意新模型资产、引用资产批量实例化、变换/复制/删除任意场景对象），
通过统一数据规范、统一动作 schema、严格校验与执行后验收来保证结果可确认、可撤销、可保存、可发布。

相关模块：

| 层 | 文件 |
| --- | --- |
| 服务端动作注册表/校验/提示词 | `server/src/modules/assets/scene-assistant.actions.ts` |
| 服务端内置参数化生成器 | `server/src/modules/assets/scene-assistant.generators.ts` |
| 服务端规划/执行/资产入库 | `server/src/modules/assets/scene-assistant.service.ts` |
| 前端统一场景清单/空间摘要/按需查询 | `src/components/sandbox/globalAssistantScene.js` |
| 前端批量布局展开 | `src/components/sandbox/assistantLayout.js` |
| 前端执行/撤销/重试 | `src/components/sandbox/globalAssistantExecution.js` |
| 面板 UI | `src/components/sandbox/GlobalSceneAssistant.vue`、`WorldSandboxMvp.vue` |

## 1. 统一场景对象清单（前端生成，服务端校验）

所有场景对象统一纳入清单并统一可操作，不再把参考要素/资产实例/树标为只读：

- 参考要素、树、资产实例、程序化模型、GLB、序列化模型 → `editable: true`；
- `procedural: true` 仅表示带 `proceduralModelSource`（可用 `modify_model` 改源码），其他对象可用变换/复制/删除/实例覆盖；
- 统一字段：`id / name / category / typeLabel / objectType / featureId / kind / assetId / assetType / assetKind /
  instanceOf / isAssetInstance / isReference / isGate / editable / procedural / hasSpatialCapabilities / sourceKind /
  position / rotation / rotY / rotationY / scale / bounds / size / path / polygon / tree / capabilities / instanceCount / sampleIds / overrides`。
- 空间信息：
  - `bounds`：世界坐标 XZ 包围盒（含 `minY/maxY`），由模型 Box3 计算；树按冠幅/树高计算。
  - `path`：道路中心线 `{ points, width, closed }`（由 `userData.proceduralRoad` / 配方控制点变换到世界坐标）。
  - `polygon`：区域/建筑简化轮廓（最多 24 点）。
  - `tree`：`species / variant / crownRadiusM / heightM / assetId`。
- 批次与上下文控制：
  - 非树对象全部详细列出；超过 `maxObjects` 时按资产/类别聚合为 `asset-group`（`instanceCount + sampleIds`）。
  - 树按资产/物种聚合到 `sceneContext.treeSummary`（数量 + 代表 ID），清单内只放少量代表实例；
    其余实例通过规划阶段的「按需查询」获取（避免 1695 对象逐棵盘点与 29 批超时）。
- `sceneContext`（空间摘要）：`mode / bounds / contentBounds / walkableBounds / counts / roads（含中心线、宽度、bounds）/
  gates（校门/出入口，依据 feature info kind=gate、类型标签「建筑（校门）」、名称/ID 关键字识别）/ treeSummary`。

## 2. 开放动作 schema

AI 输出（向后兼容旧 `operations:[{targetId,instruction,reason}]`）：

```jsonc
{
  "reply": "给用户的说明",
  "scopeSummary": "范围摘要",
  "actions": [
    {
      "id": "可选动作ID（供后续 target.fromAction / assetId 引用）",
      "action": "动作名（见下表）",
      "target": { "ids": ["对象ID"], "assetId": "资产ID", "fromAction": "前序动作ID" },
      "params": { /* 动作参数 */ },
      "reason": "纳入原因"
    }
  ],
  "queries": [{ "id": "q1", "query": { "category": "tree", "assetId": "sma_…", "limit": 40 } }],
  "warnings": ["风险/限制说明"]
}
```

响应同时返回 `actions` 与 `operations`（同一份规范化数组）；旧格式 `{targetId, instruction}` 自动归一为 `modify_model`。
未注册动作不会被静默丢弃：保留在计划中并标记 `supported:false`，带明确能力说明，执行时按失败明示。
当前动作注册表（可扩展，别名自动归一）：

| 动作（别名） | 执行侧 | 说明 | 关键参数 |
| --- | --- | --- | --- |
| `query_scene`（query/inspect_scene） | 规划阶段 | 按条件查询场景对象，结果回传后重新规划（最多 4 条/轮、最多 2 轮）；在 actions 中出现时服务端会转成 `queries` | `query: { ids?, category/categories?, kind/kinds?, assetId/assetIds?, featureId?, search?, within?, near?{x,z,radius}, limit? }` |
| `create_asset`（create/generate_asset/generate_model） | 服务端 | 生成并入库模型资产（共享本体、内容寻址去重、不可变）：`ai` 文本/参考图自由生成、`procedural` 直接提交自包含源码、`parametric` 内置快速生成器、`existing` 复用目录资产 | `mode, name, prompt, objectType, visualStyle, imageDataUrl, generator("wall"|"block"), parameters, sourceCode, assetId, fallbackParameters` |
| `place_instances`（place/instantiate/place_asset） | 编辑台引擎 | 引用资产批量创建实例；支持显式 `placements/positions` 或沿 `paths/path` 等距排布 | `assetId(资产ID或前序 create_asset 动作ID), placements?, positions?, paths?/path?, namePrefix?, y?, scale?, rotationY?` |
| `duplicate_instances`（duplicate/copy_instances） | 编辑台引擎 | 复制现有实例，共享同一 `assetRef`（不复制资产本体），副本拥有独立变换/覆盖 | `copies?, count?, offset?, rotYDelta?, scaleFactor?, paths?/path?, nameSuffix?`；`target.ids` 或 `target.fromAction` |
| `transform_instances`（transform/move_instances） | 编辑台引擎 | 修改原实例/模型变换（资产实例/参考要素/程序化模型/GLB/序列化模型均可），走 `setSandboxModelTransform` 同步空间/碰撞/可行走/树批渲染 | `position?, rotation?/rotY?, scale?, offset?, rotYDelta?, scaleFactor?, y?, paths?/path?`；批量绝对 `position` 仅允许单目标 |
| `delete_instances`（delete/remove_instances） | 编辑台引擎 | 删除实例（不删除共享资产本体），可撤销恢复 | `target.ids` 或 `target.fromAction` |
| `modify_model`（modify/edit_model） | 服务端 | 保留原有程序化源码修改（仅 `procedural=true` 对象；隔离 Worker 构建验收、失败回滚） | `instruction, selectedPartId?`（恰好一个目标） |
| `set_instance_override`（override_instance/update_instance） | 编辑台引擎 | 实例级轻量覆盖（不影响共享资产与其他实例） | `materialColor?, appearance?{color,crownColor,trunkColor}, parameters?, state?, environmentOverrides?` |

### 坐标与路径约定

- 单位米，+Y 向上，X/Z 地面；`rotY` 为绕 Y 轴弧度。
- `place_instances` 路径切线排布：`rotY = atan2(-dz, dx)`，使模型局部 +X 沿路径方向；
  AI 生成墙段/围栏时应让模型原点居中、长度沿局部 +X、底面落在 y=0（参数化 `wall` 生成器默认满足）。
- `offset` 沿法线 `n = (-dz, dx)`（模型局部 +Z）偏移，正值取该方向，负值反向。
- 路径参数：`spacing`（默认 6m）、`count`（精确数量，均分路径）、`startOffset/endOffset`（两端留空用于避让校门/路口）、
  `closed`（闭合环线）、`align: "tangent"|"fixed"` + `rotationY`、`y`、`scale`。

## 3. 规划与规范校验

- 单次规划请求发送：`message + sceneObjects(摘要清单) + sceneContext(空间摘要) + conversationHistory`，
  服务端附带全局资产目录 `assetCatalog`（最多 160 条：`assetId/name/assetType/category/typeLabel/description/dimensions/createdAt`）
  与上一轮 `queryResults`。不再按 60 个对象分批跑 29 次。
- 校验规则（服务端 `normalizeAssistantActions`）：
  - 数值必须有限；坐标在 `sceneBounds ± 250m` 内；高度/缩放/角度在安全范围；
  - 目标 ID 必须来自清单、聚合对象的 `sampleIds` 或 `queryResults`；`assetId` 必须来自资产目录、场景已有资产或本次前面 `create_asset` 的 id/alias；
  - `modify_model` 目标必须 `procedural=true` 且单动作单目标；不支持源码修改的对象会得到明确替代动作建议；
  - 数量上限：单计划 ≤ 40 条动作、单动作 ≤ 500 个实例、单计划 ≤ 1500 个新实例、单动作 ≤ 500 个目标、路径 ≤ 200 点/12 条；
  - 未知字段忽略；非法动作进入 `rejected` 并汇总到 `warnings`（含动作序号与原因），不产生不可执行计划；
  - `requiresConfirmation` 仅在存在可执行动作时为 true；计划阶段绝不改场景。
- 查询回环：AI 可返回 `queries`（或在 actions 中用 `query_scene`）；编辑台 `queryGlobalAssistantScene` 在完整引擎对象中过滤
  （类别/kind/assetId/search/within/near/ids/limit≤120），回传后服务端重新规划（最多 2 轮）。

## 4. 资产创建（`create_asset`）

- `mode: "ai"`：复用现有 P0 程序化生成链路 `ImageGenerationService.generateProceduralObjectFromPrompt`
  （蓝图优先、视觉回归；文本/参考图），凭证按当前管理员用户走 `AiCredentialsService`（个人优先 → 站点默认 → 管理员豁免），不暴露 key；
  可配置 `SCENE_ASSISTANT_ASSET_TIMEOUT_MS`（默认 240s）超时；蓝图/源码静态校验通过后入库。
- `mode: "parametric"`：内置参数化生成器（`wall` 墙段：长度/高度/厚度/颜色/基座/压顶/端柱/门洞；`block` 基础体块），
  零外部依赖，作为 AI 失败/超时时的可靠后备。
- **自动回退**：`mode: "ai"` 且名称/提示词/类型包含墙/围栏（`墙|wall|fence`）时，若 AI 调用失败、超时或静态校验失败，
  自动回退 `wall` 参数化生成器（可用 `fallbackParameters` 指定尺寸/颜色；显式 `fallback:false` 可关闭），响应带 `fallback:true` 与原因说明。
- `mode: "procedural"`：AI 直接提交自包含程序化源码（≤120 KB）；复用 `describeProceduralSourceProblems` 静态校验
  （无 import/网络/DOM/Node/eval/场景级全局光源；必须导出 `createModel(THREE, ...)` 并可解析）。
- `mode: "existing"`：复用资产库已有资产（不重复写入）。
- 入库前校验失败一律抛错、不写入 `sandbox_model_asset`（无半成品资产）；入库复用 PR #16 资产表（`procedural` 类型，内容哈希去重、公开只读接口），返回完整资产记录（`assetId/hash/version/payload/metadata`）。
- 前端收到资产后先在隔离 Worker 中构建验证（`buildModelFromAssetAsync` → `executeProceduralModel`）：
  构建失败则 `create_asset` 失败、依赖它的 `place_instances` 明确报告依赖失败，不向场景添加任何实例。

## 5. 执行、验收与撤销（编辑台引擎）

- `place_instances`：一次构建模板（Worker 一次）→ 克隆每个实例（独立资源、共享 `assetRef`）→ `engine.addSandboxModel`（`select:false, deferCallback:true`）；
  大批量每 25 个 `yield` 并上报进度；`>300` 个给出性能警告；失败原子回滚已创建实例。
- `duplicate_instances`：克隆源实例（树代理保留共享树批渲染），副本保留同一 `assetRef` 与独立 `assetInstanceOverrides`；
  新实例走 `addSandboxModel`；树代理触发 `rebuildReferenceTreeBatch`。
- `transform_instances`：`engine.setSandboxModelTransform`（同步空间/碰撞/可行走/道路连接/树批渲染/阴影）；支持 `fromAction` 与按路径对齐。
- `delete_instances`：`engine.removeSandboxModel`，只删实例；删除前采集实例快照（资产实例保存 `assetRef + transform + overrides/info`，普通模型保存完整 Object3D JSON + 缓存 GPU 资源分离）。
- `set_instance_override`：外观颜色（材质颜色/树冠树干颜色 + `assetInstanceOverrides.appearance`，非树资产实例标记 `assetInstanceOverride` 以完整覆盖持久化）、
  状态（`setSandboxModelState`）、环境覆盖；目标实例单独生效，不影响共享资产与其他实例。
- 执行后校验：
  - 中心超出 `sceneBounds + 300m` 整动作拒绝（不创建任何实例）；超出内容边界给出警告；
  - 中心落在建筑/校门/道路路面范围给出聚合警告（提示穿模/留缺口）；
  - 每个实例仍由引擎注册空间/碰撞/可行走；提交快照使用实例 `assetRef`，保存/刷新/协作/发布沿用 PR #16 资产冻结校验。
- 撤销栈：`snapshots` 支持 `modify_model`（旧格式）、`instances-created`（放置/复制）、`transforms`、`deletes`、`overrides`；
  `undoGlobalAssistantSnapshots` 逆序恢复（恢复删除资产实例时按 `assetRef` 重建）；失败的快照保留可重试。
- 进度/取消/重试：面板显示逐项结果与警告；`运行中可取消`（当前动作结束后停止，保留已完成项并可撤销）；失败项可重试
  （`failedOperations` 保留 `resolvedAssetId` / `resolvedTargetIds` 以支持依赖前序动作的重试）。
- 权限：两个接口继续由 `SessionAuthGuard + RolesGuard + @Roles('admin')` 保护（未登录 401、非管理员 403）；
  所有执行前必须管理员在面板确认；执行后仍需手动保存场景。

## 6. 验收场景：「在校园四面加上围墙」

1. 管理员在编辑台打开全局 AI，输入「在校园四面加上围墙」或「外围有四条主干道包围校区，围墙就在道路内侧」。
2. 前端发送完整统一清单（外围道路含中心线/宽度/范围、建筑/校门 bounds、树聚合摘要、校园 bounds、资产目录由服务端注入）。
3. AI 规划示例：
   - `create_asset`（`mode:"parametric", generator:"wall"` 或 `mode:"ai"` 生成自定义样式墙段；AI 不可用时自动回退参数化墙段）；
   - 4 条 `place_instances`（或 1 条 `place_instances` 带 4 条 `paths`），路径沿外围道路内侧 `offset`，在校门/路口用 `startOffset/endOffset` 或分段留缺口，避开建筑；
   - 若需要更多对象 ID，先返回 `queries` 查询后重新规划。
4. 面板展示动作类型、预计实例数、资产与目标摘要；管理员确认后：
   生成资产并入库 → Worker 构建验证 → 沿路径批量创建墙段实例（每项进度/警告）→ 可选中/调整/删除/保存。
5. 刷新/协作/发布：实例保存为 `assetRef + transform` 轻量条目，资产清单随快照冻结；发布校验资产存在且哈希一致。
6. 撤销：一次点击逆序移除整批新建实例（资产本体保留在不可变资产库）。
7. 任何一步失败都会明确显示原因（例如 AI 生成超时/源码校验失败/资产缺失/越界），不产生半成品场景或静默成功。

## 7. 兼容性、测试与已知限制

- 旧计划格式（`operations` + `{targetId, instruction, reason}`）与旧 `execute` 请求体（`{targetId, source, instruction, ...}`）继续工作；
  旧 `modify` 的源码验收、失败回滚与撤销逻辑保持不变；旧用户/站点 AI 凭证解析逻辑不变。
- 测试：`server/src/modules/assets/scene-assistant.{service,generators,controller}.spec.ts`、
  `src/components/sandbox/{globalAssistantScene,assistantLayout,globalAssistantExecution}.test.js`、
  `src/three/engine/createCampusEngine.test.js`（真实引擎 campus-assets 放置/变换/复制/删除/撤销与快照资产引用）、
  `src/sandbox/modelAssets.test.js`、既有 `editorUx`/`ai-credentials` 测试。
- 已知限制：
  - 服务端静态校验不执行浏览器 Worker；若 AI 生成源码通过静态校验但运行时抛错，`create_asset` 会在编辑台 Worker 验证阶段失败并阻止实例创建，但该内容寻址资产记录仍保留在资产库（未被场景引用，不影响场景/发布）；
  - `set_instance_override` 的 `parameters` 只保存为实例覆盖数据，几何参数即时重算请使用模型编辑器或程序化源码修改；
  - GLB 模型的 AI 深度编辑仍走既有 GLB 编辑工作流，`modify_model` 仅支持含程序化源码的对象；
  - 大数量纯实例渲染未引入新的跨实例 InstancedMesh；通过单动作/单计划上限、合理墙段长度、批量构建与进度分片控制负载；
  - 旧格式（非资产）场景快照中新建资产实例不会自动升级为资产格式快照；当前生产共享世界为 PR #16 资产格式。
