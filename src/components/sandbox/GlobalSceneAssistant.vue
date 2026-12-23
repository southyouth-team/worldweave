<script setup>
import { computed, ref } from 'vue'

const props = defineProps({
  sceneObjects: { type: Array, default: () => [] },
  sceneSummary: { type: Object, default: () => ({ referenceFeatureCount: 0, referenceFeatureCounts: {} }) },
  sceneContext: { type: Object, default: () => ({}) },
  execution: { type: Object, default: () => ({ busy: false, status: '', results: [] }) },
  canUndo: { type: Boolean, default: false },
  minimized: { type: Boolean, default: false },
  queryResolver: { type: Function, default: null },
})
const emit = defineEmits(['close', 'minimize', 'execute', 'undo', 'retry', 'cancel'])
const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001/api/v1'
const draft = ref('')
const sending = ref(false)
const messages = ref([{
  id: 'welcome',
  role: 'assistant',
  text: '我是全局 AI 管理助手。你可以用一句自然语言让我创建/生成模型资产、铺设或修改道路（弯道、逐点变宽、闭合环路、接上已有道路并自动重建路口）、引用资产沿道路批量放置实例、变换/复制/删除任意场景对象，或继续修改程序化模型源码。提交后我会先给出可确认的执行计划，不会直接改动场景。',
}])
const plan = ref(null)
const error = ref('')

const ACTION_LABELS = {
  query_scene: '查询场景',
  create_asset: '生成模型资产',
  place_instances: '批量放置实例',
  duplicate_instances: '复制实例',
  transform_instances: '变换实例',
  delete_instances: '删除实例',
  modify_model: '修改模型源码',
  set_instance_override: '实例外观/状态覆盖',
  create_road: '新建道路',
  update_road: '修改道路',
}

const objectById = computed(() => new Map(props.sceneObjects.map(item => [String(item.id), item])))
const assetInstanceCount = computed(() => props.sceneObjects.filter(item => item.isAssetInstance || item.kind === 'asset-instance').length)
const proceduralCount = computed(() => props.sceneObjects.filter(item => item.procedural === true).length)
const roadCount = computed(() => props.sceneObjects.filter(item => item.category === 'road').length)
const treeCount = computed(() => Number(props.sceneContext?.treeSummary?.total ?? 0) || props.sceneObjects.filter(item => item.category === 'tree').length)
const gateCount = computed(() => Array.isArray(props.sceneContext?.gates) ? props.sceneContext.gates.length : props.sceneObjects.filter(item => item.isGate).length)
const totalModelCount = computed(() => Number(props.sceneContext?.counts?.totalModels || 0) || props.sceneObjects.length)

function actionLabel(operation) {
  const action = String(operation?.action || operation?.type || 'modify_model')
  return ACTION_LABELS[action] || action
}

function isUnsupported(operation) {
  return operation?.supported === false
}

function targetLabel(operation) {
  const sourceMeta = Array.isArray(operation?.sourceMeta) ? operation.sourceMeta : []
  if (sourceMeta.length) {
    const names = sourceMeta.slice(0, 3).map(item => item.name || item.id)
    return names.join('、') + (sourceMeta.length > 3 ? ' 等 ' + sourceMeta.length + ' 个' : '')
  }
  if (operation?.targetName) return operation.targetName
  const ids = Array.isArray(operation?.target?.ids) ? operation.target.ids : []
  if (ids.length) {
    const names = ids.slice(0, 3).map(id => objectById.value.get(String(id))?.name || String(id))
    return names.join('、') + (ids.length > 3 ? ' 等 ' + ids.length + ' 个' : '')
  }
  if (operation?.target?.fromAction) return '前序动作「' + operation.target.fromAction + '」创建的实例'
  if (operation?.action === 'create_asset' || operation?.type === 'create_asset') {
    return operation?.params?.name ? '「' + operation.params.name + '」' : '新模型资产'
  }
  if (operation?.action === 'create_road' || operation?.type === 'create_road') {
    return operation?.params?.name ? '「' + operation.params.name + '」' : '新道路'
  }
  if (operation?.params?.assetId) return '资产 ' + String(operation.params.assetId).slice(0, 32)
  return operation?.targetId || ''
}

function detailText(operation) {
  const action = String(operation?.action || operation?.type || 'modify_model')
  if (action === 'modify_model') {
    const instruction = operation?.instruction || operation?.params?.instruction
    if (instruction) return '源码修改指令：' + instruction
  }
  if (operation?.summary) return operation.summary
  if (operation?.instruction) return operation.instruction
  if (operation?.params?.instruction) return operation.params.instruction
  if (operation?.error) return operation.error
  return actionLabel(operation)
}

function reasonText(operation) {
  if (operation?.error) return operation.error
  if (isUnsupported(operation)) return '该动作未注册，保留展示但不会执行。'
  const parts = []
  if (operation?.params?.assetId && operation?.action === 'place_instances') parts.push('资产 ' + operation.params.assetId)
  if (operation?.reason) parts.push(operation.reason)
  return parts.join(' · ')
}

function resultStatusLabel(item) {
  if (item?.status === 'pending') return '待视觉验收'
  const succeeded = item?.status === 'success' || item?.success === true
  if (!succeeded) return '失败'
  const labels = {
    create_asset: '模型资产已就绪',
    place_instances: '实例已创建',
    duplicate_instances: '实例已复制',
    transform_instances: '变换已应用',
    delete_instances: '实例已删除',
    set_instance_override: '覆盖已应用',
    modify_model: '已应用并验证',
    create_road: '道路已创建',
    update_road: '道路已更新',
    undo_instances: '已移除新增实例/道路',
    undo_transform: '已恢复变换',
    undo_delete: '已恢复实例',
    undo_override: '已恢复实例',
    undo_road_update: '已恢复道路',
    undo_create_asset: '资产保留在资产库',
  }
  return labels[item?.action] || '已执行'
}

function append(role, text) {
  messages.value.push({ id: role + '-' + Date.now() + '-' + messages.value.length, role, text })
  if (messages.value.length > 80) messages.value = messages.value.slice(-80)
}

async function requestPlanPayload(payload) {
  const response = await fetch(API_BASE + '/admin/scene-assistant/plan', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.message || 'HTTP ' + response.status)
  return body
}

async function submit() {
  const message = draft.value.trim()
  if (!message || sending.value || props.execution.busy) return
  draft.value = ''
  error.value = ''
  plan.value = null
  const conversationHistory = messages.value
    .filter(item => item.role === 'user' || item.role === 'assistant')
    .slice(-12)
    .map(item => ({ role: item.role, content: item.text }))
  append('user', message)
  sending.value = true
  try {
    const queryResults = []
    let payload = null
    const maxQueryRounds = 2
    for (let round = 0; round <= maxQueryRounds; round += 1) {
      payload = await requestPlanPayload({
        message,
        sceneObjects: props.sceneObjects,
        sceneSummary: props.sceneSummary,
        sceneContext: props.sceneContext,
        queryResults,
        conversationHistory,
      })
      const queries = Array.isArray(payload.queries) ? payload.queries : []
      if (!queries.length || round === maxQueryRounds) break
      if (typeof props.queryResolver !== 'function') {
        payload.warnings = [...(Array.isArray(payload.warnings) ? payload.warnings : []), 'AI 请求进一步查询场景对象，但当前环境不支持按需查询；请补充范围说明后重试。']
        break
      }
      append('assistant', '正在按需查询场景中的 ' + queries.length + ' 组对象信息（第 ' + (round + 1) + ' 轮）…')
      let failed = false
      for (const item of queries) {
        const query = item?.query && typeof item.query === 'object' ? item.query : item
        try {
          const resolved = await props.queryResolver(query)
          queryResults.push({
            id: String(item?.id || ('query-' + (queryResults.length + 1))),
            query,
            objects: Array.isArray(resolved?.objects) ? resolved.objects : [],
          })
        } catch (cause) {
          failed = true
          payload.warnings = [...(Array.isArray(payload.warnings) ? payload.warnings : []), '场景查询失败：' + (cause?.message || '未知错误')]
          break
        }
      }
      if (failed || !queryResults.length) break
    }

    const operations = Array.isArray(payload?.actions)
      ? payload.actions
      : (Array.isArray(payload?.operations) ? payload.operations : [])
    const warnings = Array.isArray(payload?.warnings) ? [...payload.warnings] : []
    if (Array.isArray(payload?.rejected) && payload.rejected.length && !warnings.some(item => String(item).includes('未通过规范校验'))) {
      warnings.push('有 ' + payload.rejected.length + ' 条动作未通过规范校验并已剔除。')
    }
    const executableOps = operations.filter(operation => !isUnsupported(operation))
    if (!executableOps.length && operations.some(isUnsupported)) {
      warnings.push('当前计划只有未注册动作，无法执行；请根据说明改用已注册动作。')
    }
    const estimatedInstances = operations.reduce((sum, operation) => sum + (Number(operation?.estimatedInstances) || 0), 0)
    plan.value = {
      reply: typeof payload?.reply === 'string' ? payload.reply : '',
      scopeSummary: typeof payload?.scopeSummary === 'string' ? payload.scopeSummary : '',
      operations,
      warnings,
      requiresConfirmation: Boolean(payload?.requiresConfirmation) && executableOps.length > 0,
      complete: true,
      coverage: {
        targetCount: props.sceneObjects.length,
        analyzedCount: props.sceneObjects.length,
        failedCount: 0,
        totalBatches: 1,
        successfulBatches: 1,
        uneditableCount: props.sceneObjects.filter(item => item.editable === false).length,
        queryRounds: queryResults.length ? 1 : 0,
      },
      estimatedInstances,
    }
    append('assistant', plan.value.reply || '已生成执行计划，请查看摘要后确认执行。')
  } catch (cause) {
    error.value = cause?.message || '全局 AI 请求失败'
    append('assistant', '本次分析未完成：' + error.value)
  } finally {
    sending.value = false
  }
}

function execute() {
  if (!plan.value?.operations?.length || props.execution.busy) return
  if (!plan.value.operations.some(operation => !isUnsupported(operation))) return
  const confirmedPlan = plan.value
  plan.value = null
  emit('execute', confirmedPlan)
}
</script>

<template>
  <aside v-show="!minimized" class="global-scene-assistant" role="dialog" aria-label="全局 AI 管理助手">
    <header class="global-scene-assistant__head">
      <div>
        <strong>全局 AI 管理助手</strong>
        <span>管理员专属 · 开放动作规划 · 场景级批量编辑</span>
      </div>
      <div class="global-scene-assistant__head-actions"><button type="button" aria-label="最小化全局 AI 助手" title="收起为悬浮球" @click="emit('minimize')">−</button><button type="button" aria-label="关闭全局 AI 助手" title="关闭" @click="emit('close')">×</button></div>
    </header>

    <div class="global-scene-assistant__scope">
      <span>场景对象 {{ totalModelCount }}</span>
      <span>资产实例 {{ assetInstanceCount }}</span>
      <span>程序化模型 {{ proceduralCount }}</span>
      <span>道路 {{ roadCount }}</span>
      <span>树 {{ treeCount }}</span>
      <span v-if="gateCount">校门/出入口 {{ gateCount }}</span>
    </div>

    <div class="global-scene-assistant__messages" aria-live="polite">
      <article v-for="item in messages" :key="item.id" :class="['global-scene-assistant__message', 'is-' + item.role]">
        <b>{{ item.role === 'user' ? '你' : 'AI 助手' }}</b>
        <p>{{ item.text }}</p>
      </article>
      <div v-if="sending" class="global-scene-assistant__loading">正在理解场景清单与道路/校门/资产目录并制定计划…</div>
    </div>

    <section v-if="plan" class="global-scene-assistant__plan">
      <div class="global-scene-assistant__plan-title">
        <strong>执行计划预览</strong>
        <span>{{ plan.operations?.length || 0 }} 项动作<template v-if="plan.estimatedInstances"> · 预计 {{ plan.estimatedInstances }} 个实例</template></span>
      </div>
      <p v-if="plan.scopeSummary">{{ plan.scopeSummary }}</p>
      <p v-if="plan.coverage">场景清单：{{ plan.coverage.targetCount }} 个对象（已分析 {{ plan.coverage.analyzedCount }} 个<template v-if="plan.coverage.queryRounds">，含按需查询</template>）；不可操作 {{ plan.coverage.uneditableCount }} 个。</p>
      <ol v-if="plan.operations?.length">
        <li v-for="(operation, index) in plan.operations" :key="operation.id || index" :class="{ 'is-unsupported': isUnsupported(operation) }">
          <b>
            <span class="global-scene-assistant__action-badge">{{ actionLabel(operation) }}</span>
            {{ targetLabel(operation) }}
          </b>
          <span>{{ detailText(operation) }}</span>
          <small v-if="reasonText(operation)">{{ reasonText(operation) }}</small>
        </li>
      </ol>
      <p v-if="!plan.complete" class="global-scene-assistant__warnings">分析或计划不完整，已禁用批量执行。</p>
      <div v-if="plan.warnings?.length" class="global-scene-assistant__warnings">
        <p v-for="warning in plan.warnings" :key="warning">{{ warning }}</p>
      </div>
      <button
        v-if="plan.operations?.length && plan.requiresConfirmation"
        type="button"
        class="global-scene-assistant__execute"
        :disabled="execution.busy"
        @click="execute"
      >{{ execution.busy ? '批量执行中…' : '确认并执行计划' }}</button>
    </section>

    <section v-if="execution.status" class="global-scene-assistant__execution" role="status">
      <strong>{{ execution.status }}</strong>
      <ul v-if="execution.results?.length">
        <li
          v-for="(item, index) in execution.results"
          :key="(item.targetId || item.action || 'op') + '-' + index"
          :class="{ 'is-failed': !item.success && item.status !== 'pending', 'is-pending': item.status === 'pending' }"
        >
          <b>{{ item.targetName || item.targetId || actionLabel(item) }}：</b>{{ resultStatusLabel(item) }}<span v-if="item.error"> · {{ item.error }}</span><span v-if="item.status === 'pending' && item.pendingReason"> · {{ item.pendingReason }}</span><span v-if="(item.action === 'create_road' || item.action === 'update_road') && item.summary"> · {{ item.summary }}</span>
          <small v-if="item.warnings?.length" class="global-scene-assistant__result-warning"> · {{ item.warnings.slice(0, 2).join('；') }}</small>
        </li>
      </ul>
      <button v-if="execution.cancelable && execution.busy" type="button" @click="emit('cancel')">取消执行（保留已完成项，可撤销）</button>
      <button v-if="execution.canRetry && !execution.busy" type="button" @click="emit('retry')">重试失败项</button>
      <button v-if="canUndo && !execution.busy" type="button" @click="emit('undo')">撤销最近一次批量操作（本次会话）</button>
    </section>

    <p v-if="error" class="global-scene-assistant__error">{{ error }}</p>
    <div class="global-scene-assistant__composer">
      <textarea
        v-model="draft"
        rows="3"
        maxlength="4000"
        placeholder="例如：绕湖修一条闭合环路；从南门到图书馆加一条弯道并在路口加宽；在校园四面道路内侧加一圈围墙；或把教学楼向东平移 5 米…"
        @keydown.ctrl.enter.prevent="submit"
      ></textarea>
      <button type="button" :disabled="sending || execution.busy || !draft.trim()" @click="submit">{{ sending ? '分析中…' : '发送' }}</button>
    </div>
    <p class="global-scene-assistant__footnote">助手按统一动作规范规划（可扩展动作，未注册动作会明确标注不执行）；场景清单包含所有资产实例/树/参考要素及道路中心线、水体/建筑轮廓、范围与校门位置。新建/修改道路会生成可用道路端点/路缘手柄继续编辑的折线道路模型并自动重建路口。执行前需管理员确认，执行后仍需手动保存场景、可整批撤销；源码与资产生成在隔离 Worker 中校验执行。</p>
  </aside>
</template>

<style scoped>
.global-scene-assistant {
  position: absolute;
  z-index: 42;
  top: auto;
  right: calc(var(--ws-right-panel-width, 332px) + 16px);
  bottom: 46px;
  left: auto;
  width: min(390px, calc(100vw - var(--ws-left-panel-width, 300px) - var(--ws-right-panel-width, 332px) - 48px));
  height: min(720px, calc(100dvh - 112px));
  max-height: calc(100dvh - 112px);
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid rgba(15, 42, 34, 0.16);
  border-radius: 16px;
  color: #17372d;
  background: rgba(250, 250, 246, 0.98);
  box-shadow: 0 18px 48px rgba(4, 22, 15, 0.22);
  backdrop-filter: blur(18px);
  font-size: 12px;
}
.global-scene-assistant__head { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px 15px; border-bottom:1px solid #e1e8e1; }
.global-scene-assistant__head strong,.global-scene-assistant__head span { display:block; }
.global-scene-assistant__head strong { font-size:14px; }
.global-scene-assistant__head span { margin-top:3px; color:#6b8175; font-size:11px; }
.global-scene-assistant__head-actions { display:flex; align-items:center; gap:4px; flex:none; }
.global-scene-assistant__head-actions button { width:28px; height:28px; border:0; border-radius:8px; background:transparent; color:#5e7569; font-size:20px; cursor:pointer; }
.global-scene-assistant__scope { display:flex; flex-wrap:wrap; gap:6px; padding:9px 14px; border-bottom:1px solid #e7ece6; }
.global-scene-assistant__scope span { padding:4px 7px; border-radius:6px; background:#edf3ee; color:#536b5e; }
.global-scene-assistant__messages { flex:1; min-height:90px; overflow:auto; display:grid; align-content:start; gap:10px; padding:13px; }
.global-scene-assistant__message { max-width:94%; padding:9px 11px; border:1px solid #e4e9e3; border-radius:11px; background:#fff; }
.global-scene-assistant__message.is-user { justify-self:end; border-color:#cde5d8; background:#f0f8f3; }
.global-scene-assistant__message b { color:#416253; font-size:11px; }
.global-scene-assistant__message p { margin:4px 0 0; line-height:1.65; white-space:pre-wrap; }
.global-scene-assistant__loading { color:#6c8276; line-height:1.6; }
.global-scene-assistant__plan { flex:none; max-height:42%; overflow:auto; padding:12px 13px; border-top:1px solid #e1e8e1; background:#f6f8f4; }
.global-scene-assistant__plan-title { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.global-scene-assistant__plan-title strong { font-size:12px; }
.global-scene-assistant__plan-title span { color:#6b8175; text-align:right; }
.global-scene-assistant__plan > p { margin:6px 0; color:#64796d; line-height:1.5; }
.global-scene-assistant__plan ol { display:grid; gap:7px; margin:8px 0; padding-left:20px; }
.global-scene-assistant__plan li { padding-left:2px; line-height:1.5; }
.global-scene-assistant__plan li b,.global-scene-assistant__plan li span,.global-scene-assistant__plan li small { display:block; }
.global-scene-assistant__plan li small { color:#788b80; }
.global-scene-assistant__plan li.is-unsupported { opacity:.72; }
.global-scene-assistant__action-badge { display:inline-block; margin-right:5px; padding:1px 6px; border-radius:5px; background:#e2efe7; color:#25664f; font-size:10px; font-weight:700; vertical-align:middle; }
.global-scene-assistant__plan li.is-unsupported .global-scene-assistant__action-badge { background:#f3e3d8; color:#8a5b31; }
.global-scene-assistant__warnings { color:#8a5b31; line-height:1.5; }
.global-scene-assistant__warnings p { margin:5px 0; }
.global-scene-assistant__execute { width:100%; height:36px; border:0; border-radius:9px; background:#1d7659; color:white; font:inherit; font-weight:700; cursor:pointer; }
.global-scene-assistant__execute:disabled { opacity:.55; cursor:wait; }
.global-scene-assistant__execution { flex:none; max-height:24%; overflow:auto; padding:10px 13px; border-top:1px solid #e1e8e1; background:#fff; }
.global-scene-assistant__execution strong { display:block; }
.global-scene-assistant__execution ul { display:grid; gap:4px; margin:7px 0; padding-left:17px; line-height:1.5; }
.global-scene-assistant__execution li.is-failed { color:#a54835; }
.global-scene-assistant__execution li.is-pending { color:#8a5b31; }
.global-scene-assistant__result-warning { color:#8a5b31; }
.global-scene-assistant__execution button { border:1px solid #c8d8ce; border-radius:8px; padding:6px 9px; margin:3px 4px 0 0; color:#315c47; background:#f4f8f4; cursor:pointer; font:inherit; }
.global-scene-assistant__error { margin:7px 13px 0; color:#a54835; }
.global-scene-assistant__composer { flex:none; display:flex; align-items:flex-end; gap:8px; padding:10px 12px; border-top:1px solid #e1e8e1; background:#fff; }
.global-scene-assistant__composer textarea { flex:1; min-width:0; resize:vertical; min-height:64px; max-height:120px; padding:8px 9px; border:1px solid #d8e2da; border-radius:9px; outline:none; color:#17372d; font:inherit; line-height:1.5; }
.global-scene-assistant__composer button { height:34px; padding:0 13px; border:0; border-radius:8px; background:#cdebdc; color:#174e3a; font:inherit; font-weight:700; cursor:pointer; }
.global-scene-assistant__composer button:disabled { opacity:.45; cursor:not-allowed; }
.global-scene-assistant__footnote { flex:none; margin:0; padding:8px 12px 10px; border-top:1px solid #edf0eb; color:#718579; font-size:10px; line-height:1.5; }
@media (max-width: 600px) { .global-scene-assistant { right:calc(var(--ws-right-panel-width, 250px) + 8px); bottom:38px; width:min(390px,calc(100vw - var(--ws-left-panel-width, 220px) - var(--ws-right-panel-width, 250px) - 16px)); height:min(76vh,680px); max-height:calc(100vh - 90px); } }
@media (pointer: coarse), (max-width: 600px) {
  .global-scene-assistant__head-actions button { width: 40px; height: 40px; }
  .global-scene-assistant__composer button { min-height: 44px; }
  .global-scene-assistant__execute { min-height: 44px; height: auto; padding: 10px 12px; }
  .global-scene-assistant__execution button { min-height: 40px; }
}
</style>
