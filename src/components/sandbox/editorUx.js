// 编辑台 UI 纯逻辑：场景资源归类、AI 后台任务步骤/耗时/冲突描述。
// 这里不访问 DOM、Vue 或 Three.js 实例，便于单测与在组件之间复用。

export const AI_TASK_DEFAULT_REFINE_INSTRUCTION = '按参考建筑资料优化细节，保持占地与主体形体'

export const REFERENCE_CATEGORY_DEFS = Object.freeze([
  { id: 'all', label: '全部', groupLabel: '全部' },
  { id: 'building', label: '建筑', groupLabel: '建筑' },
  { id: 'road', label: '道路·桥', groupLabel: '道路 · 桥' },
  { id: 'water', label: '水体', groupLabel: '水体' },
  { id: 'green', label: '绿地', groupLabel: '绿地' },
  { id: 'sports', label: '运动场', groupLabel: '运动场' },
  { id: 'plaza', label: '广场', groupLabel: '广场' },
  { id: 'tree', label: '树木', groupLabel: '树木' },
  { id: 'custom', label: '自定义', groupLabel: '自定义模型' },
])

const CATEGORY_BY_ID = Object.fromEntries(REFERENCE_CATEGORY_DEFS.map(item => [item.id, item]))

export function resourceCategoryLabel(category) {
  return CATEGORY_BY_ID[category]?.groupLabel || '自定义模型'
}

/** 把参考要素信息映射到左侧资源筛选类别（建筑/道路/水体/绿地/运动场/广场/树木）。 */
export function resolveResourceCategory(info) {
  if (!info || typeof info !== 'object') return ''
  const featureType = String(info.featureType || '').toLowerCase()
  const objectType = String(info.objectType || '').toLowerCase()
  const typeLabel = String(info.typeLabel || '')
  if (featureType === 'building' || objectType === 'building' || typeLabel.startsWith('建筑')) return 'building'
  if (featureType === 'road' || objectType === 'road' || typeLabel.startsWith('道路')) return 'road'
  if (featureType === 'water' || objectType === 'water' || typeLabel.startsWith('水体')) return 'water'
  if (featureType === 'green' || objectType === 'green' || typeLabel.startsWith('绿地')) return 'green'
  if (featureType === 'sports' || objectType === 'sports' || typeLabel.startsWith('运动场')) return 'sports'
  if (featureType === 'plaza' || objectType === 'plaza' || typeLabel.startsWith('广场')) return 'plaza'
  if (objectType === 'tree' || typeLabel.startsWith('树木') || info.category === 'tree') return 'tree'
  return ''
}

/**
 * 把引擎里的全部沙盒模型整理成左侧「场景资源」条目。
 * 参考底景要素全部是预转换的原生可编辑模型；用户新增/改造过的模型同时进入「我的模型」。
 */
export function buildSceneResourceItems(objects = [], getModel = () => null, infoIndex = new Map()) {
  const items = []
  for (const entry of Array.isArray(objects) ? objects : []) {
    if (!entry || entry.id === undefined || entry.id === null) continue
    const id = String(entry.id)
    const model = typeof getModel === 'function' ? getModel(id) : null
    const userData = model?.userData || {}
    const featureId = userData.referenceFeatureId ? String(userData.referenceFeatureId) : ''
    const info = featureId && infoIndex?.get ? infoIndex.get(featureId) || null : null
    let category = resolveResourceCategory(info)
    if (!category && (userData.proceduralRoad || userData.builtinAssetRef?.category === 'road')) category = 'road'
    if (!category) category = 'custom'
    const isReference = Boolean(featureId)
    const isAutoReference = userData.referenceFeatureAuto === true
    const name = String(entry.name || model?.name || info?.name || featureId || id)
    const referenceName = String(info?.name || '')
    const categoryLabel = resourceCategoryLabel(category)
    const typeLabel = String(info?.typeLabel || (isReference ? categoryLabel : '自定义模型'))
    items.push({
      id,
      key: id,
      name,
      referenceName,
      featureId,
      category,
      categoryLabel,
      typeLabel,
      isReference,
      isMine: !isAutoReference,
      searchText: `${name} ${referenceName} ${featureId} ${typeLabel} ${id}`.toLowerCase(),
    })
  }
  return items
}

export function countResourceItems(items = [], scope = 'all') {
  const counts = {}
  for (const item of items) {
    if (scope === 'reference' && !item.isReference) continue
    if (scope === 'mine' && !item.isMine) continue
    counts[item.category] = (counts[item.category] || 0) + 1
    counts.all = (counts.all || 0) + 1
  }
  return counts
}

export function filterResourceItems(items = [], { scope = 'reference', category = 'all', query = '' } = {}) {
  const keyword = String(query || '').trim().toLowerCase()
  return items.filter(item => {
    if (scope === 'reference' && !item.isReference) return false
    if (scope === 'mine' && !item.isMine) return false
    if (category !== 'all' && item.category !== category) return false
    if (keyword && !item.searchText.includes(keyword)) return false
    return true
  })
}

/** 按类别把条目分组，保持类别定义顺序（未知类别归到自定义之后）。 */
export function groupResourceItems(items = []) {
  const order = REFERENCE_CATEGORY_DEFS.filter(def => def.id !== 'all').map(def => def.id)
  const byCategory = new Map()
  for (const item of items) {
    if (!byCategory.has(item.category)) byCategory.set(item.category, [])
    byCategory.get(item.category).push(item)
  }
  const ordered = order.filter(id => byCategory.has(id))
  for (const id of byCategory.keys()) if (!ordered.includes(id)) ordered.push(id)
  return ordered.map(category => ({
    category,
    label: resourceCategoryLabel(category),
    items: byCategory.get(category),
  }))
}

export function formatClockParts(value = 0) {
  const totalMinutes = Math.max(0, Math.round(Number(value) * 60))
  const hours = Math.floor(totalMinutes / 60) % 24
  const minutes = totalMinutes % 60
  return {
    hours,
    minutes,
    text: `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`,
  }
}

export function timePeriodLabel(value = 0) {
  const hours = formatClockParts(value).hours
  if (hours >= 5 && hours < 8) return '清晨'
  if (hours >= 8 && hours < 17) return '白天'
  if (hours >= 17 && hours < 19) return '傍晚'
  return '夜晚'
}

export function formatEnvironmentPillLabel(timeValue = 14, timeEnabled = true) {
  const clock = formatClockParts(timeValue)
  return `环境 · ${timePeriodLabel(timeValue)} ${clock.text}${timeEnabled ? '' : '（时间已关闭）'}`
}

export function formatElapsed(startedAt, finishedAt = 0, now = Date.now()) {
  const start = Number(startedAt) || 0
  if (!start) return '0:00'
  const end = Number(finishedAt) || Number(now) || Date.now()
  const totalSeconds = Math.max(0, Math.floor((end - start) / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function aiTaskStatusLabel(status) {
  return {
    queued: '排队中',
    running: '进行中',
    pending: '待确认',
    failed: '失败',
  }[status] || status || ''
}

export function aiTaskModeLabel(mode) {
  return mode === 'refine' ? '优化当前模型' : '重做整个模型'
}

export function resolveRefineInstruction(instruction) {
  const text = typeof instruction === 'string' ? instruction.trim() : ''
  return text || AI_TASK_DEFAULT_REFINE_INSTRUCTION
}

const STAGED_STEP_DEFS = Object.freeze([
  { key: 'blockout', label: '体块' },
  { key: 'structure', label: '结构' },
  { key: 'material', label: '材质' },
  { key: 'quality', label: '质检' },
])

const SINGLE_STEP_DEFS = Object.freeze([
  { key: 'generate', label: '生成' },
  { key: 'quality', label: '质检' },
])

const QUALITY_STAGE_KEYS = ['collision-inspection', 'collision-reinspection', 'visual-inspection', 'visual-repair', 'quality-check']
const GENERATE_STAGE_KEYS = ['reference-feature-ai', 'refine', 'request', 'generate', 'single', 'worker-start', 'build', 'stream', 'prepared', 'fetch']

function progressEntryStage(entry, stepKey) {
  const stage = String(entry?.stage || '')
  const label = String(entry?.label || '')
  if (QUALITY_STAGE_KEYS.includes(stage)) return stepKey === 'quality'
  if (stage === 'stage-review' || stage === 'stage-inspect') {
    if (stepKey === 'quality') return /材质|最终/.test(label)
    if (stepKey === 'blockout') return /体块/.test(label)
    if (stepKey === 'structure') return /结构/.test(label)
    return false
  }
  if (stepKey === 'quality') return false
  if (stepKey === 'generate') return GENERATE_STAGE_KEYS.includes(stage) || !stage.includes('-')
  return stage === stepKey
}

function combineStatus(entries) {
  if (!entries.length) return 'pending'
  if (entries.some(entry => entry.status === 'failed')) return 'failed'
  if (entries.some(entry => entry.status === 'active')) return 'active'
  if (entries.some(entry => entry.status === 'done')) return 'done'
  return 'pending'
}

/**
 * 任务卡片中的阶段步骤：分阶段任务显示「体块 → 结构 → 材质 → 质检」，
 * 单次生成/局部优化显示「生成 → 质检」；失败时保留失败步骤。
 */
export function getAiTaskStageSteps(task = {}) {
  const progress = Array.isArray(task.progress) ? task.progress : []
  const stagedTask = task.staged === true && task.mode !== 'refine'
  const defs = stagedTask ? STAGED_STEP_DEFS : SINGLE_STEP_DEFS
  if (task.status === 'queued') return defs.map(def => ({ ...def, status: 'pending' }))
  if (task.status === 'pending') return defs.map(def => ({ ...def, status: 'done' }))
  const steps = defs.map(def => {
    let status = combineStatus(progress.filter(entry => progressEntryStage(entry, def.key)))
    if (task.status === 'running' && status === 'pending') {
      // 还没有收到任何事件时，默认第一步进行中，避免整张卡看起来停住。
      if (task.staged && def.key === 'blockout' && !progress.length) status = 'active'
      if (!task.staged && def.key === 'generate' && !progress.length) status = 'active'
    }
    return { ...def, status }
  })
  if (task.status === 'failed') {
    const failedIndex = steps.findIndex(step => step.status === 'failed')
    if (failedIndex < 0) {
      const activeIndex = steps.findIndex(step => step.status === 'active')
      const target = activeIndex >= 0 ? activeIndex : steps.map(step => step.status).lastIndexOf('done')
      if (target >= 0) steps[target] = { ...steps[target], status: 'failed' }
    }
  }
  return steps
}

/** 当前进行中步骤的说明（用于任务卡片副标题）。 */
export function getAiTaskActiveDetail(task = {}) {
  const progress = Array.isArray(task.progress) ? task.progress : []
  const active = [...progress].reverse().find(entry => entry?.status === 'active')
  if (active) return active.detail || active.label || ''
  const failed = [...progress].reverse().find(entry => entry?.status === 'failed')
  if (failed) return failed.detail || failed.label || ''
  return ''
}

/**
 * 比较任务开始时的模型基线与应用前的当前模型，返回冲突说明；无冲突返回空字符串。
 * baseline: { uuid, source, position:{x,y,z}, rotation:{x,y,z} }
 */
export function describeModelTaskConflict(baseline, currentModel) {
  if (!baseline) return ''
  if (!currentModel) return '原模型在任务运行期间已被删除或替换'
  const userData = currentModel.userData || {}
  if (baseline.featureId && userData.referenceFeatureId && String(userData.referenceFeatureId) !== String(baseline.featureId)) {
    return '该建筑已被其他模型覆盖'
  }
  if (baseline.uuid && currentModel.uuid && baseline.uuid !== currentModel.uuid) {
    return '该建筑模型在任务运行期间已被替换或重新生成'
  }
  if (baseline.source && String(userData.proceduralModelSource || '') !== baseline.source) {
    return '该建筑模型在任务运行期间被修改过'
  }
  const position = baseline.position || {}
  const currentPosition = currentModel.position || {}
  const moved = ['x', 'y', 'z'].some(axis => (
    Math.abs((Number(currentPosition[axis]) || 0) - (Number(position[axis]) || 0)) > 1e-4
  ))
  if (moved) return '该建筑在任务运行期间被移动过，位置已与任务开始时不同'
  const rotation = baseline.rotation || {}
  const currentRotation = currentModel.rotation || {}
  const rotated = ['x', 'y', 'z'].some(axis => (
    Math.abs((Number(currentRotation[axis]) || 0) - (Number(rotation[axis]) || 0)) > 1e-4
  ))
  if (rotated) return '该建筑在任务运行期间被旋转过，朝向已与任务开始时不同'
  return ''
}
