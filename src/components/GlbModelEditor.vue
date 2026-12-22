<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  cloneSandboxObjectResources,
  disposeSandboxObjectResources,
} from '../three/engine/sandboxModelLifecycle.js'
import { buildComparisonSheet } from '../three/sandbox/comparisonSheet.js'
import {
  applySandboxGlbEditsToModel,
  compactSandboxGlbEdits,
  getSandboxModelGlbRef,
  normalizeGlbColor,
  normalizeSandboxGlbEdits,
} from './sandbox/sandboxGlb.js'
import {
  applyGlbAiEditOperations,
  buildGlbAiEditRequestBody,
  buildGlbAiVisualQcPayload,
  describeGlbAiOperation,
  evaluateGlbAiPlanScope,
  requestGlbAiEdit,
  requestGlbAiVisualQc,
} from './sandbox/glbAiEdit.js'
import { evaluateVisualRegression } from './sandbox/proceduralAiRegression.js'

const MAX_REFERENCE_IMAGE_BYTES = 8 * 1024 * 1024
const REFERENCE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp']

const props = defineProps({
  model: { type: Object, default: null },
  environment: { type: Object, default: () => ({}) },
  apiBase: { type: String, default: '' },
  devUserId: { type: String, default: '' },
  busy: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['close', 'save'])

const canvasHost = ref(null)
const composerImageInput = ref(null)
const selectedPartId = ref('')
const editsState = ref(normalizeSandboxGlbEdits(null))
const history = ref([])
const initialEditsJson = ref(JSON.stringify(compactSandboxGlbEdits(null)))
const chatMessages = ref([])
const chatInstruction = ref('')
const aiBusy = ref(false)
const aiError = ref('')
// 未确认的 AI 候选：{ baseEdits, candidateEdits, reply, summary, operations, warnings, qcReport, qcError, beforeShot, afterShot, instruction }
const pendingAi = ref(null)
const composerAttachment = ref('')
const composerAttachmentName = ref('')
const composerAttachmentError = ref('')

const requestLocked = computed(() => props.busy || aiBusy.value)
const locked = computed(() => requestLocked.value || Boolean(pendingAi.value))
const glbRef = computed(() => getSandboxModelGlbRef(props.model))
const parts = computed(() => {
  const userData = props.model?.userData || {}
  if (Array.isArray(userData.sandboxGlbParts) && userData.sandboxGlbParts.length) {
    return userData.sandboxGlbParts
      .filter(part => part && part.id != null)
      .map(part => ({
        id: String(part.id),
        name: String(part.name || part.id),
        materialIds: Array.isArray(part.materialIds) ? part.materialIds.filter(Boolean) : [],
      }))
  }
  const fallback = []
  props.model?.traverse?.(object => {
    const id = object.userData?.componentId
    if (id == null || String(id) === 'sandbox-glb-bounds') return
    fallback.push({
      id: String(id),
      name: String(object.name || id),
      materialIds: Array.isArray(object.userData?.sandboxGlbMaterialIds)
        ? object.userData.sandboxGlbMaterialIds.filter(Boolean)
        : [],
    })
  })
  return fallback
})
const selectedPart = computed(() => parts.value.find(part => part.id === selectedPartId.value) || null)
const materialDefaults = computed(() => {
  const value = props.model?.userData?.sandboxGlbMaterialDefaults
  return value && typeof value === 'object' ? value : {}
})
const partDefaults = computed(() => {
  const value = props.model?.userData?.sandboxGlbPartDefaults
  return value && typeof value === 'object' ? value : {}
})
const allMaterialIds = computed(() => {
  const ids = []
  const seen = new Set()
  for (const part of parts.value) {
    for (const id of part.materialIds || []) {
      if (!id || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }
  }
  for (const id of Object.keys(materialDefaults.value)) {
    if (seen.has(id)) continue
    seen.add(id)
    ids.push(id)
  }
  return ids
})
const targetMaterialIds = computed(() => (
  selectedPart.value ? selectedPart.value.materialIds : allMaterialIds.value
))
const primaryMaterialId = computed(() => targetMaterialIds.value[0] || '')
const materialShareCount = computed(() => {
  const id = primaryMaterialId.value
  if (!id) return 0
  return parts.value.filter(part => (part.materialIds || []).includes(id)).length
})
const materialValues = computed(() => {
  const id = primaryMaterialId.value
  const defaults = materialDefaults.value[id] || {}
  const override = editsState.value.materials[id] || {}
  return {
    color: normalizeGlbColor(override.color) || normalizeGlbColor(defaults.color) || '#ffffff',
    roughness: Number.isFinite(Number(override.roughness ?? defaults.roughness)) ? Number(override.roughness ?? defaults.roughness) : 0.5,
    metalness: Number.isFinite(Number(override.metalness ?? defaults.metalness)) ? Number(override.metalness ?? defaults.metalness) : 0,
    opacity: Number.isFinite(Number(override.opacity ?? defaults.opacity)) ? Number(override.opacity ?? defaults.opacity) : 1,
  }
})
const selectedTransform = computed(() => {
  const partId = selectedPartId.value
  const defaults = partDefaults.value[partId] || {}
  const override = editsState.value.parts[partId] || {}
  return {
    position: Array.isArray(override.position) ? override.position : (defaults.position || [0, 0, 0]),
    rotation: Array.isArray(override.rotation) ? override.rotation : (defaults.rotation || [0, 0, 0]),
    scale: Array.isArray(override.scale) ? override.scale : (defaults.scale || [1, 1, 1]),
  }
})
const boundsBlocks = computed(() => editsState.value.colliders.bounds !== false)
const dirty = computed(() => {
  return JSON.stringify(compactSandboxGlbEdits(editsState.value) || null) !== initialEditsJson.value
})

function isPartHidden(partId) {
  const entry = editsState.value.parts?.[partId]
  return entry?.hidden === true || entry?.deleted === true
}
function partStatusLabel(partId) {
  const entry = editsState.value.parts?.[partId]
  if (entry?.deleted === true) return '已删除'
  if (entry?.hidden === true) return '已隐藏'
  return ''
}
function isPartBlocking(partId) {
  return editsState.value.colliders?.parts?.[partId] === true
}
function currentPreviewEdits() {
  return pendingAi.value ? pendingAi.value.candidateEdits : editsState.value
}
function formatNumber(value, digits = 2) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '0'
  return String(Math.round(number * Math.pow(10, digits)) / Math.pow(10, digits))
}
function transformDisplayValue(kind, index) {
  const value = Number(selectedTransform.value[kind]?.[index])
  if (!Number.isFinite(value)) return kind === 'scale' ? 1 : 0
  if (kind === 'rotation') return Math.round((value * 180 / Math.PI) * 100) / 100
  return Math.round(value * 1000) / 1000
}

function snapshotState() {
  return JSON.parse(JSON.stringify(editsState.value))
}
function pushHistory() {
  history.value.push(JSON.stringify(editsState.value))
  if (history.value.length > 30) history.value.shift()
}
function commitEdit(next) {
  pushHistory()
  editsState.value = normalizeSandboxGlbEdits(next)
  applyDraftToPreview()
}
function undo() {
  if (locked.value || !history.value.length) return
  const previous = history.value.pop()
  try {
    editsState.value = normalizeSandboxGlbEdits(JSON.parse(previous))
  } catch {
    editsState.value = normalizeSandboxGlbEdits(null)
  }
  applyDraftToPreview()
}
function selectPart(partId) {
  selectedPartId.value = partId || ''
}
function updateMaterialField(field, rawValue) {
  if (locked.value) return
  const ids = targetMaterialIds.value
  if (!ids.length) return
  let value
  if (field === 'color') {
    value = normalizeGlbColor(String(rawValue || ''))
    if (!value) return
  } else {
    value = Number(rawValue)
    if (!Number.isFinite(value)) return
    value = Math.min(1, Math.max(0, value))
  }
  const next = snapshotState()
  for (const id of ids) {
    const entry = { ...(next.materials[id] || {}) }
    entry[field] = value
    next.materials[id] = entry
  }
  commitEdit(next)
}
function updatePartVisibility(visible) {
  const partId = selectedPartId.value
  if (!partId || locked.value) return
  const next = snapshotState()
  const entry = { ...(next.parts[partId] || {}) }
  if (visible) {
    delete entry.hidden
    delete entry.deleted
  } else {
    entry.hidden = true
  }
  if (Object.keys(entry).length) next.parts[partId] = entry
  else delete next.parts[partId]
  commitEdit(next)
}
function updatePartTransformField(kind, index, rawValue, { degrees = false } = {}) {
  const partId = selectedPartId.value
  if (!partId || locked.value) return
  const number = Number(rawValue)
  if (!Number.isFinite(number)) return
  const value = degrees ? number * Math.PI / 180 : number
  const defaults = partDefaults.value[partId]?.[kind]
  const next = snapshotState()
  const entry = { ...(next.parts[partId] || {}) }
  const current = Array.isArray(entry[kind])
    ? [...entry[kind]]
    : (Array.isArray(defaults) ? [...defaults] : (kind === 'scale' ? [1, 1, 1] : [0, 0, 0]))
  current[index] = value
  const rounded = current.map(item => Math.round(Number(item) * 1e5) / 1e5)
  const sameAsDefault = Array.isArray(defaults)
    && rounded.every((item, axis) => Math.abs(item - Number(defaults[axis])) < 1e-5)
  if (sameAsDefault) delete entry[kind]
  else entry[kind] = rounded
  if (Object.keys(entry).length) next.parts[partId] = entry
  else delete next.parts[partId]
  commitEdit(next)
}
function resetSelectedPartTransform() {
  const partId = selectedPartId.value
  if (!partId || locked.value) return
  const next = snapshotState()
  const entry = { ...(next.parts[partId] || {}) }
  delete entry.position
  delete entry.rotation
  delete entry.scale
  if (Object.keys(entry).length) next.parts[partId] = entry
  else delete next.parts[partId]
  commitEdit(next)
}
function toggleBoundsBlocking(checked) {
  if (locked.value) return
  const next = snapshotState()
  if (checked) {
    next.colliders.bounds = true
    next.colliders.parts = {}
  } else {
    next.colliders.bounds = false
  }
  commitEdit(next)
}
function togglePartBlocking(partId, checked) {
  if (!partId || locked.value) return
  const next = snapshotState()
  if (checked) {
    next.colliders.parts = { ...(next.colliders.parts || {}), [partId]: true }
    next.colliders.bounds = false
  } else {
    const enabled = { ...(next.colliders.parts || {}) }
    delete enabled[partId]
    next.colliders.parts = enabled
  }
  commitEdit(next)
}

function readComposerImage(file) {
  if (!file) return
  if (!REFERENCE_IMAGE_TYPES.includes(String(file.type || ''))) {
    composerAttachmentError.value = '参考图仅支持 PNG、JPG 或 WebP 图片'
    return
  }
  if (Number(file.size) > MAX_REFERENCE_IMAGE_BYTES) {
    composerAttachmentError.value = '参考图不能超过 8 MB'
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    composerAttachment.value = typeof reader.result === 'string' ? reader.result : ''
    composerAttachmentName.value = file.name || '参考图'
    composerAttachmentError.value = ''
  }
  reader.onerror = () => { composerAttachmentError.value = '参考图读取失败' }
  reader.readAsDataURL(file)
}
function onComposerImageChange(event) {
  const file = event?.target?.files?.[0]
  if (file) readComposerImage(file)
  if (event?.target) event.target.value = ''
}
function clearComposerAttachment() {
  composerAttachment.value = ''
  composerAttachmentName.value = ''
  composerAttachmentError.value = ''
}
function extractImageFromHtml(html) {
  if (!html) return ''
  const match = String(html).match(/<img[^>]+src=["'](data:image\/[^"']+)["']/i)
  return match ? match[1] : ''
}
function onComposerPaste(event) {
  const clipboard = event.clipboardData
  if (!clipboard) return
  const files = Array.from(clipboard.files || []).filter(file => String(file.type || '').startsWith('image/'))
  let file = files[0] || null
  if (!file) {
    const item = Array.from(clipboard.items || []).find(entry => String(entry.type || '').startsWith('image/'))
    file = item?.getAsFile?.() || null
  }
  if (!file) {
    const dataUrl = extractImageFromHtml(clipboard.getData?.('text/html'))
      || (String(clipboard.getData?.('text/plain') || '').startsWith('data:image/') ? clipboard.getData('text/plain') : '')
    if (dataUrl) {
      event.preventDefault?.()
      composerAttachment.value = dataUrl
      composerAttachmentName.value = '粘贴的图片'
      composerAttachmentError.value = ''
    }
    return
  }
  event.preventDefault?.()
  readComposerImage(file)
}
function onComposerDrop(event) {
  const file = Array.from(event.dataTransfer?.files || []).find(entry => String(entry.type || '').startsWith('image/'))
  if (!file) return
  event.preventDefault?.()
  readComposerImage(file)
}

function appendChat(role, text, meta = {}) {
  const entry = {
    id: 'glbmsg_' + Date.now().toString(36) + '_' + chatMessages.value.length,
    role,
    text,
    at: new Date().toISOString(),
    ...meta,
  }
  chatMessages.value = [...chatMessages.value, entry]
  if (chatMessages.value.length > 120) chatMessages.value = chatMessages.value.slice(-120)
  return entry
}
function chatHistoryForRequest() {
  return chatMessages.value
    .filter(message => (message.role === 'user' || message.role === 'assistant')
      && message.text
      && (!message.type || message.type === 'ai-reply'))
    .map(message => ({ role: message.role, text: message.text }))
    .slice(-16)
}
function confirmPendingAi() {
  const pending = pendingAi.value
  if (!pending || requestLocked.value) return
  pushHistory()
  editsState.value = normalizeSandboxGlbEdits(pending.candidateEdits)
  pendingAi.value = null
  appendChat('assistant', `已应用 AI 修改：${pending.summary || '已完成调整'}`, { type: 'stage' })
  applyDraftToPreview()
}
function rejectPendingAi() {
  if (!pendingAi.value || requestLocked.value) return
  pendingAi.value = null
  appendChat('assistant', '已放弃本次 AI 修改，模型保持修改前状态。', { type: 'stage' })
  applyDraftToPreview()
}

async function submitAiInstruction() {
  const instructionText = chatInstruction.value.trim()
  if (requestLocked.value || (!instructionText && !composerAttachment.value)) return
  const effectiveInstruction = instructionText || '参考这张图片调整 GLB 模型'
  // 继续对话迭代：如果上一轮 AI 候选尚未确认，先把它并入当前工作草稿再继续叠加新修改
  if (pendingAi.value) {
    const previousCandidate = pendingAi.value.candidateEdits
    pushHistory()
    editsState.value = normalizeSandboxGlbEdits(previousCandidate)
    pendingAi.value = null
    appendChat('assistant', '已保留上一轮 AI 修改，继续迭代。', { type: 'stage' })
    applyDraftToPreview()
  }
  const referenceImageDataUrl = composerAttachment.value || ''
  const historyForRequest = chatHistoryForRequest()
  appendChat('user', effectiveInstruction, {
    referenceImage: Boolean(referenceImageDataUrl),
    referenceImageName: composerAttachmentName.value || '',
  })
  chatInstruction.value = ''
  clearComposerAttachment()
  composerAttachmentError.value = ''
  aiBusy.value = true
  aiError.value = ''
  try {
    const baseEdits = normalizeSandboxGlbEdits(editsState.value)
    let screenshots = []
    try {
      await nextTick()
      screenshots = await captureVisualViews()
    } catch (error) {
      console.warn('[GlbModelEditor] 采集 GLB 预览截图失败', error)
      screenshots = []
    }
    const baselineShots = screenshots.map(shot => ({ ...shot }))
    let retryFeedback = ''
    const maxAttempts = 2
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const requestInstruction = retryFeedback
        ? effectiveInstruction + '\n\n' + retryFeedback
        : effectiveInstruction
      const body = buildGlbAiEditRequestBody({
        model: props.model,
        edits: baseEdits,
        instruction: requestInstruction,
        history: historyForRequest,
        selectedPartId: selectedPartId.value,
        referenceImageDataUrl,
        screenshots: baselineShots,
        planFirst: true,
      })
      const response = await requestGlbAiEdit({
        apiBase: props.apiBase,
        devUserId: props.devUserId,
        payload: body,
      })
      if (!response.operations.length) {
        appendChat('assistant', response.reply || 'AI 没有返回可应用的修改', { type: 'ai-reply' })
        pendingAi.value = null
        editsState.value = baseEdits
        applyDraftToPreview()
        return
      }
      const planCheck = evaluateGlbAiPlanScope({
        model: props.model,
        edits: baseEdits,
        response,
        selectedPartId: selectedPartId.value,
      })
      if (!planCheck.ok) {
        const reasons = planCheck.problems.join('；') || '修改计划或操作范围校验未通过'
        pendingAi.value = null
        editsState.value = baseEdits
        applyDraftToPreview()
        if (attempt < maxAttempts) {
          retryFeedback = '上一次候选被拒绝并已回退：' + reasons + '。请只操作修改计划目标内的部件/材质，保持计划外部件不变。'
          appendChat('assistant', `第 ${attempt} 次候选未通过范围校验，已回退原模型并自动重试：${reasons}`, { type: 'stage' })
          continue
        }
        aiError.value = 'AI 修改超出修改计划范围，已回退原模型：' + reasons
        appendChat('assistant', aiError.value, { type: 'stage' })
        return
      }
      appendChat('assistant', '修改计划（已校验）：' + planCheck.planSummary, { type: 'stage' })
      const applied = applyGlbAiEditOperations({
        edits: baseEdits,
        operations: response.operations,
        model: props.model,
      })
      if (!applied.appliedCount) {
        const detail = applied.warnings?.[0] ? `（${applied.warnings[0]}）` : ''
        aiError.value = `AI 返回的修改未能应用到当前 GLB 模型${detail}，原模型保持不变`
        appendChat('assistant', response.reply || 'AI 返回的修改未能应用', { type: 'ai-reply' })
        pendingAi.value = null
        editsState.value = baseEdits
        applyDraftToPreview()
        return
      }
      const pending = {
        baseEdits,
        candidateEdits: applied.edits,
        reply: response.reply,
        summary: response.changeSummary,
        operations: applied.appliedOperations,
        warnings: applied.warnings,
        plan: planCheck.plan,
        planSummary: planCheck.planSummary,
        regression: null,
        qcReport: null,
        qcError: '',
        beforeShot: baselineShots.find(shot => shot.label === 'front') || baselineShots[0] || null,
        afterShot: null,
        instruction: effectiveInstruction,
      }
      pendingAi.value = pending
      applyDraftToPreview()
      let candidateShots = []
      try {
        await nextTick()
        candidateShots = await captureVisualViews()
      } catch (error) {
        console.warn('[GlbModelEditor] 采集 AI 候选截图失败', error)
        candidateShots = []
      }
      let qcReport = null
      let qcError = ''
      let regression = null
      const afterShot = candidateShots.find(shot => shot.label === 'front') || candidateShots[0] || null
      if (pendingAi.value) {
        pendingAi.value = { ...pendingAi.value, afterShot }
      }
      if (candidateShots.length && baselineShots.length) {
        try {
          let reviewScreenshots = candidateShots
          let baselinePayload = baselineShots
          try {
            const afterSheet = await buildComparisonSheet(candidateShots, { title: 'GLB 模型 AI 修改后' })
            if (afterSheet) reviewScreenshots = [{ label: 'candidate-comparison-sheet', imageDataUrl: afterSheet }]
            const beforeSheet = await buildComparisonSheet(baselineShots, { title: 'GLB 模型修改前基线' })
            if (beforeSheet) baselinePayload = [{ label: 'baseline-comparison-sheet', imageDataUrl: beforeSheet }]
          } catch {
            // 退回多张原始截图
          }
          const qcPayload = buildGlbAiVisualQcPayload({
            instruction: effectiveInstruction,
            screenshots: reviewScreenshots,
            baselineScreenshots: baselinePayload,
            referenceImageDataUrl,
            plan: planCheck.plan,
            planSummary: planCheck.planSummary,
          })
          qcReport = await requestGlbAiVisualQc({
            apiBase: props.apiBase,
            devUserId: props.devUserId,
            payload: qcPayload,
          })
          regression = evaluateVisualRegression(qcReport)
        } catch (error) {
          qcError = error?.message || '视觉质检失败'
          regression = evaluateVisualRegression({
            regression: { verdict: 'unverified', achieved: false, regressed: false, unchanged: false, reasons: [qcError] },
          })
        }
      } else {
        qcError = '未能采集足够的多视角截图，跳过自动视觉质检'
        regression = evaluateVisualRegression({
          regression: { verdict: 'unverified', achieved: false, regressed: false, unchanged: false, reasons: [qcError] },
        })
      }
      if (!regression.passed) {
        const reasons = regression.reasons?.length ? regression.reasons.join('；') : (qcError || '视觉回归判定未通过')
        await nextTick()
        pendingAi.value = null
        editsState.value = baseEdits
        applyDraftToPreview()
        if (attempt < maxAttempts) {
          retryFeedback = '上一次候选已自动回退：' + reasons + '。请重新返回能真正达成修改要求、且不破坏其余部件的操作。'
          appendChat('assistant', `第 ${attempt} 次候选未通过视觉回归，已回退原模型并自动重试：${reasons}`, { type: 'stage' })
          continue
        }
        aiError.value = 'AI 修改未通过视觉回归，已回退原模型：' + reasons
        appendChat('assistant', aiError.value, { type: 'stage' })
        return
      }
      if (pendingAi.value) {
        pendingAi.value = { ...pendingAi.value, qcReport, qcError, regression }
      }
      appendChat('assistant', response.reply || response.changeSummary || '已生成 AI 修改候选', {
        type: 'ai-reply',
      })
      return
    }
  } catch (error) {
    const detail = error?.message || 'GLB 模型 AI 编辑失败'
    aiError.value = detail
    appendChat('assistant', 'AI 编辑失败：' + detail, { type: 'stage' })
    pendingAi.value = null
    editsState.value = normalizeSandboxGlbEdits(editsState.value)
    applyDraftToPreview()
  } finally {
    aiBusy.value = false
  }
}

function saveChanges() {
  if (locked.value || !props.model) return
  emit('save', { edits: normalizeSandboxGlbEdits(editsState.value) })
}

// ---- 预览渲染（资源隔离克隆，编辑只作用于预览；保存时才写回主场景模型） ----
let renderer = null
let scene = null
let camera = null
let controls = null
let previewRoot = null
let resizeObserver = null
let raycaster = null
let selectionHelper = null
let highlightedMeshes = []
let previewMaterialMap = new Map()
let previewPartNodes = new Map()
let frame = 0
const SELECTION_COLOR = 0x6fce9f
const pointer = new THREE.Vector2()

function clearSelectionHighlight() {
  if (selectionHelper) {
    scene?.remove(selectionHelper)
    selectionHelper.geometry?.dispose?.()
    selectionHelper.material?.dispose?.()
    selectionHelper = null
  }
  for (const record of highlightedMeshes) {
    record.mesh.material = record.original
    for (const clone of record.clones) clone?.dispose?.()
  }
  highlightedMeshes = []
}
function highlightMaterial(material, dimRest) {
  if (!material?.clone) return { material, clone: null }
  const clone = material.clone()
  if (dimRest) {
    clone.transparent = true
    clone.opacity = Math.min(Number.isFinite(clone.opacity) ? clone.opacity : 1, 0.32)
    clone.depthWrite = false
  } else if (clone.emissive) {
    clone.emissive.setHex(SELECTION_COLOR)
    clone.emissiveIntensity = 0.32
  } else {
    return { material, clone: null }
  }
  clone.needsUpdate = true
  return { material: clone, clone }
}
function replaceMeshMaterial(mesh, dimRest) {
  const original = mesh.material
  if (Array.isArray(original)) {
    const results = original.map(material => highlightMaterial(material, dimRest))
    const clones = results.map(result => result.clone).filter(Boolean)
    if (!clones.length) return
    mesh.material = results.map(result => result.material)
    highlightedMeshes.push({ mesh, original, clones })
    return
  }
  const result = highlightMaterial(original, dimRest)
  if (!result.clone) return
  mesh.material = result.material
  highlightedMeshes.push({ mesh, original, clones: [result.clone] })
}
function applySelectionHighlight() {
  clearSelectionHighlight()
  if (!scene || !previewRoot || !selectedPartId.value) return
  const target = previewPartNodes.get(selectedPartId.value) || null
  if (!target) return
  const selectedMeshes = new Set()
  target.traverse(object => { if (object.isMesh) selectedMeshes.add(object) })
  previewRoot.traverse(object => {
    if (!object.isMesh || !object.material) return
    replaceMeshMaterial(object, !selectedMeshes.has(object))
  })
  selectionHelper = new THREE.BoxHelper(target, SELECTION_COLOR)
  selectionHelper.material.depthTest = false
  selectionHelper.material.transparent = true
  selectionHelper.material.opacity = 0.6
  selectionHelper.renderOrder = 999
  scene.add(selectionHelper)
}
function render() {
  if (!renderer || !scene || !camera) return
  controls?.update()
  selectionHelper?.update()
  renderer.render(scene, camera)
}
function animate(now) {
  render()
  frame = requestAnimationFrame(animate)
}
function resize() {
  if (!renderer || !canvasHost.value) return
  const width = Math.max(1, canvasHost.value.clientWidth)
  const height = Math.max(1, canvasHost.value.clientHeight)
  renderer.setSize(width, height, false)
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  render()
}
function applyDraftToPreview() {
  if (!previewRoot) return
  clearSelectionHighlight()
  applySandboxGlbEditsToModel(previewRoot, currentPreviewEdits())
  applySelectionHighlight()
  render()
}
function syncPreview() {
  if (!scene) return
  clearSelectionHighlight()
  if (previewRoot) {
    scene.remove(previewRoot)
    disposeSandboxObjectResources(previewRoot)
    previewRoot = null
  }
  previewMaterialMap = new Map()
  previewPartNodes = new Map()
  if (!props.model) {
    render()
    return
  }
  previewRoot = cloneSandboxObjectResources(props.model)
  previewRoot.position.set(0, 0, 0)
  previewRoot.rotation.set(0, 0, 0)
  previewRoot.scale.set(1, 1, 1)
  scene.add(previewRoot)
  const partIds = new Set(parts.value.map(part => part.id))
  previewRoot.traverse(object => {
    const componentId = object.userData?.componentId != null ? String(object.userData.componentId) : ''
    if (componentId && partIds.has(componentId)) previewPartNodes.set(componentId, object)
    if (!object.isMesh) return
    const ids = Array.isArray(object.userData?.sandboxGlbMaterialIds) ? object.userData.sandboxGlbMaterialIds : []
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    materials.forEach((material, slot) => {
      const id = ids[slot]
      if (id && material) previewMaterialMap.set(id, material)
    })
  })
  applySandboxGlbEditsToModel(previewRoot, currentPreviewEdits())
  previewRoot.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(previewRoot)
  if (!box.isEmpty()) {
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    previewRoot.position.sub(center)
    const maxSize = Math.max(size.x, size.y, size.z, 1)
    camera.position.set(maxSize * 1.35, maxSize * 1.05, maxSize * 1.35)
    camera.near = Math.max(0.01, maxSize / 1000)
    camera.far = maxSize * 100
    camera.updateProjectionMatrix()
    controls.target.set(0, 0, 0)
    controls.update()
  }
  applySelectionHighlight()
  render()
}
function selectPartFromPreview(event) {
  if (!renderer || !previewRoot) return
  const rect = renderer.domElement.getBoundingClientRect()
  pointer.set(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  )
  raycaster.setFromCamera(pointer, camera)
  const hit = raycaster.intersectObject(previewRoot, true)[0]
  if (!hit) {
    selectedPartId.value = ''
    return
  }
  let part = hit.object
  while (part && part !== previewRoot && part.userData?.componentId == null) part = part.parent
  const id = part && part !== previewRoot ? String(part.userData.componentId) : ''
  if (id === 'sandbox-glb-bounds') {
    selectedPartId.value = ''
    return
  }
  selectedPartId.value = parts.value.some(item => item.id === id) ? id : ''
}

async function captureVisualViews() {
  if (!renderer || !previewRoot || !camera || !controls) {
    throw new Error('GLB 模型预览尚未完成渲染，无法采集参考截图')
  }
  const originalPosition = camera.position.clone()
  const originalUp = camera.up.clone()
  const originalAspect = camera.aspect
  const originalTarget = controls.target.clone()
  const distance = Math.max(2, camera.position.distanceTo(controls.target))
  const directions = [
    { label: 'front', direction: new THREE.Vector3(0, 0.15, 1), up: new THREE.Vector3(0, 1, 0) },
    { label: 'side', direction: new THREE.Vector3(1, 0.15, 0), up: new THREE.Vector3(0, 1, 0) },
    { label: 'top', direction: new THREE.Vector3(0, 1, 0.001), up: new THREE.Vector3(0, 0, -1) },
    { label: 'isometric', direction: new THREE.Vector3(1, 0.75, 1), up: new THREE.Vector3(0, 1, 0) },
  ]
  const screenshots = []
  try {
    for (const view of directions) {
      controls.target.copy(originalTarget)
      camera.up.copy(view.up)
      camera.position.copy(originalTarget).add(view.direction.normalize().multiplyScalar(distance))
      camera.aspect = 4 / 3
      camera.lookAt(originalTarget)
      camera.updateProjectionMatrix()
      const width = 512
      const height = 384
      const target = new THREE.WebGLRenderTarget(width, height, {
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
      })
      target.texture.colorSpace = THREE.SRGBColorSpace
      const previousTarget = renderer.getRenderTarget()
      const pixels = new Uint8Array(width * height * 4)
      const helperWasVisible = selectionHelper ? selectionHelper.visible : false
      if (selectionHelper) selectionHelper.visible = false
      try {
        renderer.setRenderTarget(target)
        renderer.setViewport(0, 0, width, height)
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels)
      } finally {
        renderer.setRenderTarget(previousTarget)
        target.dispose()
        if (selectionHelper) selectionHelper.visible = helperWasVisible
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('无法创建 GLB 参考截图画布')
      const image = context.createImageData(width, height)
      for (let row = 0; row < height; row += 1) {
        const sourceStart = (height - row - 1) * width * 4
        image.data.set(pixels.subarray(sourceStart, sourceStart + width * 4), row * width * 4)
      }
      context.putImageData(image, 0, 0)
      screenshots.push({ label: view.label, imageDataUrl: canvas.toDataURL('image/jpeg', 0.68) })
    }
  } finally {
    camera.up.copy(originalUp)
    camera.aspect = originalAspect
    camera.position.copy(originalPosition)
    controls.target.copy(originalTarget)
    camera.lookAt(originalTarget)
    controls.update()
    render()
  }
  return screenshots
}
defineExpose({ captureVisualViews })

function resetDraftFromModel() {
  const full = normalizeSandboxGlbEdits(props.model?.userData?.sandboxGlbEdits)
  editsState.value = full
  initialEditsJson.value = JSON.stringify(compactSandboxGlbEdits(full) || null)
  history.value = []
  selectedPartId.value = ''
  pendingAi.value = null
  chatMessages.value = []
  chatInstruction.value = ''
  aiBusy.value = false
  aiError.value = ''
  clearComposerAttachment()
  composerAttachmentError.value = ''
}

watch(selectedPartId, () => {
  applySelectionHighlight()
  render()
})
watch(() => props.model, () => {
  resetDraftFromModel()
  syncPreview()
}, { flush: 'post' })

onMounted(() => {
  resetDraftFromModel()
  scene = new THREE.Scene()
  scene.background = new THREE.Color('#edf2ef')
  camera = new THREE.PerspectiveCamera(42, 1, 0.01, 1000)
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.shadowMap.enabled = true
  canvasHost.value?.appendChild(renderer.domElement)
  scene.add(new THREE.HemisphereLight(0xffffff, 0x52616b, 2.1))
  const key = new THREE.DirectionalLight(0xffffff, 2.4)
  key.position.set(8, 12, 10)
  key.castShadow = true
  scene.add(key)
  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  raycaster = new THREE.Raycaster()
  renderer.domElement.addEventListener('click', selectPartFromPreview)
  resizeObserver = new ResizeObserver(resize)
  if (canvasHost.value) resizeObserver.observe(canvasHost.value)
  syncPreview()
  resize()
  frame = requestAnimationFrame(animate)
})
onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  clearSelectionHighlight()
  resizeObserver?.disconnect()
  renderer?.domElement?.removeEventListener('click', selectPartFromPreview)
  controls?.dispose()
  if (previewRoot) {
    scene?.remove(previewRoot)
    disposeSandboxObjectResources(previewRoot)
    previewRoot = null
  }
  renderer?.dispose()
  renderer?.domElement?.remove()
  previewMaterialMap = new Map()
  previewPartNodes = new Map()
})
</script>

<template>
  <div class="glb-editor" role="dialog" aria-modal="true" aria-label="GLB 模型编辑工作台" @paste="onComposerPaste">
    <header class="glb-editor__header">
      <div>
        <strong>GLB 模型编辑工作台</strong>
        <span>{{ model?.name || 'GLB 模型' }}<template v-if="glbRef?.originalName"> · {{ glbRef.originalName }}</template></span>
      </div>
      <div class="glb-editor__header-actions">
        <button type="button" :disabled="locked || !history.length" @click="undo">撤销上一步</button>
        <button type="button" :disabled="requestLocked" @click="emit('close')">关闭</button>
      </div>
    </header>

    <div class="glb-editor__body">
      <section class="glb-editor__left">
        <div class="glb-editor__preview">
          <div ref="canvasHost" class="glb-editor__canvas"></div>
          <div v-if="model" class="glb-editor__preview-hint">单击预览中的部件选中 · 拖动旋转 · 滚轮缩放</div>
          <div v-if="model" class="glb-editor__part-chip">当前范围：{{ selectedPart?.name || '整体模型' }}</div>
        </div>
        <div v-if="model" class="glb-editor__panel">
          <div class="glb-editor__block">
            <div class="glb-editor__section-title"><h3>部件结构</h3><span>{{ parts.length }} 个部件</span></div>
            <div class="glb-editor__parts">
              <button type="button" :class="{ active: !selectedPartId }" @click="selectPart('')">整体模型</button>
              <button
                v-for="part in parts"
                :key="part.id"
                type="button"
                :class="{ active: selectedPartId === part.id, 'is-hidden': isPartHidden(part.id) }"
                :title="part.id"
                @click="selectPart(part.id)"
              >
                {{ part.name }}<small v-if="partStatusLabel(part.id)">{{ partStatusLabel(part.id) }}</small>
              </button>
            </div>
          </div>

          <div class="glb-editor__block">
            <div class="glb-editor__section-title">
              <h3>材质{{ selectedPart ? '（' + selectedPart.name + '）' : '（整体模型）' }}</h3>
              <span>{{ targetMaterialIds.length }} 个材质槽</span>
            </div>
            <p v-if="!targetMaterialIds.length" class="glb-editor__empty">当前范围没有可编辑材质。</p>
            <template v-else>
              <p v-if="materialShareCount > 1" class="glb-editor__note is-info">材质「{{ primaryMaterialId }}」与 {{ materialShareCount }} 个部件共享，修改会同时影响这些部件。</p>
              <p v-if="targetMaterialIds.length > 1" class="glb-editor__note">当前范围包含 {{ targetMaterialIds.length }} 个材质槽，修改会应用到全部材质。</p>
              <label class="glb-editor__field">
                <span>颜色<small>{{ primaryMaterialId }}</small></span>
                <input type="color" :value="materialValues.color" :disabled="locked" @input="updateMaterialField('color', $event.target.value)">
              </label>
              <label class="glb-editor__field">
                <span>粗糙度<small>{{ formatNumber(materialValues.roughness) }}</small></span>
                <input type="range" min="0" max="1" step="0.01" :value="materialValues.roughness" :disabled="locked" @input="updateMaterialField('roughness', $event.target.value)">
              </label>
              <label class="glb-editor__field">
                <span>金属度<small>{{ formatNumber(materialValues.metalness) }}</small></span>
                <input type="range" min="0" max="1" step="0.01" :value="materialValues.metalness" :disabled="locked" @input="updateMaterialField('metalness', $event.target.value)">
              </label>
              <label class="glb-editor__field">
                <span>不透明度<small>{{ formatNumber(materialValues.opacity) }}</small></span>
                <input type="range" min="0" max="1" step="0.01" :value="materialValues.opacity" :disabled="locked" @input="updateMaterialField('opacity', $event.target.value)">
              </label>
            </template>
          </div>

          <div v-if="selectedPart" class="glb-editor__block">
            <div class="glb-editor__section-title"><h3>部件变换与显隐</h3><span>{{ selectedPart.name }}</span></div>
            <label class="glb-editor__toggle-row">
              <span>显示该部件</span>
              <input type="checkbox" :checked="!isPartHidden(selectedPart.id)" :disabled="locked" @change="updatePartVisibility($event.target.checked)">
            </label>
            <div class="glb-editor__transform-row">
              <span>位置（m）</span>
              <input v-for="(axis, index) in ['X', 'Y', 'Z']" :key="'pos:' + axis" type="number" step="0.05" :aria-label="'位置 ' + axis" :value="transformDisplayValue('position', index)" :disabled="locked" @change="updatePartTransformField('position', index, $event.target.value)">
            </div>
            <div class="glb-editor__transform-row">
              <span>旋转（°）</span>
              <input v-for="(axis, index) in ['X', 'Y', 'Z']" :key="'rot:' + axis" type="number" step="1" :aria-label="'旋转 ' + axis" :value="transformDisplayValue('rotation', index)" :disabled="locked" @change="updatePartTransformField('rotation', index, $event.target.value, { degrees: true })">
            </div>
            <div class="glb-editor__transform-row">
              <span>缩放</span>
              <input v-for="(axis, index) in ['X', 'Y', 'Z']" :key="'scale:' + axis" type="number" step="0.02" :aria-label="'缩放 ' + axis" :value="transformDisplayValue('scale', index)" :disabled="locked" @change="updatePartTransformField('scale', index, $event.target.value)">
            </div>
            <button type="button" class="glb-editor__link-btn" :disabled="locked" @click="resetSelectedPartTransform">重置该部件变换</button>
          </div>

          <div class="glb-editor__block">
            <div class="glb-editor__section-title"><h3>碰撞阻挡</h3><span>spatial box colliders</span></div>
            <p class="glb-editor__note">默认与上传后行为一致：整模真实包围盒阻挡玩家移动。开启任意部件碰撞会自动关闭整模包围盒，避免重复阻挡；也可关闭整模包围盒并仅开启需要的部件。保存后立即生效并写入快照。</p>
            <label class="glb-editor__collider-row is-primary">
              <span><strong>整模包围盒</strong><small>按真实包围盒阻止玩家移动</small></span>
              <span class="glb-editor__toggle">
                <input type="checkbox" :checked="boundsBlocks" :disabled="locked" @change="toggleBoundsBlocking($event.target.checked)">
                <span>阻挡玩家移动</span>
              </span>
            </label>
            <div class="glb-editor__collider-list">
              <label v-for="part in parts" :key="'collider:' + part.id" class="glb-editor__collider-row" :class="{ active: selectedPartId === part.id }">
                <span><strong>{{ part.name }}</strong><small>按部件包围盒</small></span>
                <span class="glb-editor__toggle">
                  <input type="checkbox" :checked="isPartBlocking(part.id)" :disabled="locked" @change="togglePartBlocking(part.id, $event.target.checked)">
                  <span>阻挡玩家移动</span>
                </span>
              </label>
            </div>
          </div>

          <div class="glb-editor__info-card">
            <h3>模型信息</h3>
            <dl>
              <div><dt>原始文件</dt><dd>{{ glbRef?.originalName || '—' }}</dd></div>
              <div><dt>部件 / 材质</dt><dd>{{ parts.length }} 个部件 · {{ allMaterialIds.length }} 个材质</dd></div>
              <div><dt>资产 ID</dt><dd>{{ glbRef?.assetId || '—' }}</dd></div>
            </dl>
            <p class="glb-editor__note">整体模型始终是原 GLB + 编辑层；保存修改会写回场景模型并随沙盒快照保存。保存前可随时撤销或关闭不保存。想复用该 GLB 时，可在检查器「更多 ⋯」中点击「存入资产库」。</p>
          </div>
        </div>
      </section>

      <section class="glb-editor__side">
        <div class="glb-editor__ai-head">
          <strong>AI 对话直接编辑 GLB</strong>
          <span>多轮对话 · 可附参考图 · 使用你的 AI 凭证或站点默认；AI 只修改 GLB 编辑层</span>
        </div>
        <div class="glb-editor__messages">
          <p v-if="!chatMessages.length && !pendingAi" class="glb-editor__note">
            描述你想怎么改，例如：把屋顶改成深蓝色、把长椅复制一份放到旁边、给入口加一个雨棚和两级台阶、隐藏广告牌、把圆桌改成金属材质……
          </p>
          <article
            v-for="message in chatMessages"
            :key="message.id"
            class="glb-msg"
            :class="['glb-msg--' + message.role, message.type ? 'glb-msg--' + message.type : '']"
          >
            <p>{{ message.text }}</p>
            <div v-if="message.referenceImage" class="glb-msg__tags">
              <span>含参考图{{ message.referenceImageName ? ' · ' + message.referenceImageName : '' }}</span>
            </div>
          </article>

          <article v-if="pendingAi" class="glb-msg glb-msg--assistant glb-msg--pending">
            <div class="glb-msg__head">
              <strong>AI 修改候选（未确认）</strong>
              <span>{{ pendingAi.operations.length }} 项操作</span>
            </div>
            <p v-if="pendingAi.summary">{{ pendingAi.summary }}</p>
            <div v-if="pendingAi.planSummary" class="glb-plan-card">
              <div class="glb-msg__head">
                <strong>修改计划（已校验）</strong>
                <span class="is-passed">范围校验通过</span>
              </div>
              <p>{{ pendingAi.planSummary }}</p>
            </div>
            <ul v-if="pendingAi.operations.length" class="glb-pending__ops">
              <li v-for="(operation, index) in pendingAi.operations" :key="index">{{ describeGlbAiOperation(operation) }}</li>
            </ul>
            <p v-if="pendingAi.warnings?.length" class="glb-editor__note">已跳过 {{ pendingAi.warnings.length }} 项无效操作：{{ pendingAi.warnings[0] }}</p>
            <div v-if="pendingAi.beforeShot || pendingAi.afterShot" class="glb-pending__compare">
              <figure v-if="pendingAi.beforeShot">
                <img :src="pendingAi.beforeShot.imageDataUrl" alt="修改前">
                <figcaption>修改前</figcaption>
              </figure>
              <figure v-if="pendingAi.afterShot">
                <img :src="pendingAi.afterShot.imageDataUrl" alt="AI 修改后">
                <figcaption>AI 修改后</figcaption>
              </figure>
            </div>
            <div v-if="pendingAi.regression" class="glb-qc-card glb-regression-card">
              <div class="glb-msg__head">
                <strong>视觉回归判定</strong>
                <span :class="pendingAi.regression.passed ? 'is-passed' : 'is-warning'">
                  {{ pendingAi.regression.passed ? '通过' : '未通过' }} · {{ pendingAi.regression.verdict }}
                </span>
              </div>
              <p v-if="pendingAi.regression.reasons?.length">{{ pendingAi.regression.reasons.join('；') }}</p>
            </div>
            <div v-if="pendingAi.qcReport" class="glb-qc-card">
              <div class="glb-msg__head">
                <strong>AI 多视角视觉质检</strong>
                <span :class="pendingAi.qcReport.passed ? 'is-passed' : 'is-warning'">
                  {{ pendingAi.qcReport.passed ? '通过' : '未通过' }} · {{ pendingAi.qcReport.score }}/100
                </span>
              </div>
              <p v-if="pendingAi.qcReport.summary">{{ pendingAi.qcReport.summary }}</p>
              <ul v-if="pendingAi.qcReport.issues?.length">
                <li v-for="(issue, index) in pendingAi.qcReport.issues.slice(0, 4)" :key="index">
                  <strong>{{ issue.severity === 'critical' ? '严重' : issue.severity === 'major' ? '主要' : '轻微' }}</strong>
                  <span>{{ issue.issue }}</span>
                </li>
              </ul>
            </div>
            <p v-else-if="pendingAi.qcError" class="glb-editor__note">视觉质检未完成：{{ pendingAi.qcError }}</p>
            <p v-else class="glb-editor__note">视觉质检进行中…</p>
            <div class="glb-pending__actions">
              <button type="button" class="primary" :disabled="requestLocked" @click="confirmPendingAi">确认应用</button>
              <button type="button" :disabled="requestLocked" @click="rejectPendingAi">放弃本次修改</button>
            </div>
          </article>

          <article v-if="aiBusy" class="glb-msg glb-msg--assistant glb-msg--progress">
            <div class="glb-msg__head">
              <strong>AI 正在处理…</strong>
              <span>GLB 直接编辑</span>
            </div>
            <p>{{ pendingAi ? '正在采集候选模型截图并执行视觉质检…' : '正在采集当前模型截图并请求 AI 编辑…' }}</p>
          </article>
          <p v-if="aiError" class="glb-editor__error" role="alert">{{ aiError }}</p>
        </div>

        <div class="glb-editor__composer" @dragover.prevent @drop="onComposerDrop">
          <div v-if="selectedPart" class="glb-editor__target-chip">当前选中：{{ selectedPart.name }}（未明确要求全局修改时只改该部件）</div>
          <div v-if="composerAttachment" class="glb-editor__ref-chip">
            <img :src="composerAttachment" alt="参考图">
            <span>{{ composerAttachmentName || '参考图' }}</span>
            <button type="button" aria-label="移除参考图" @click="clearComposerAttachment">×</button>
          </div>
          <p v-if="composerAttachmentError" class="glb-editor__error">{{ composerAttachmentError }}</p>
          <textarea
            v-model="chatInstruction"
            rows="3"
            :placeholder="selectedPart
              ? `针对「${selectedPart.name}」描述修改，例如：把这个部件改成红色并调整位置。`
              : '描述想要的修改，例如：把屋顶改成红色、复制长椅到旁边、给门口加一个雨棚…'"
            @keydown.ctrl.enter="submitAiInstruction"
          ></textarea>
          <div class="glb-editor__composer-bar">
            <span class="glb-editor__composer-tip">Ctrl + Enter 发送 · 可粘贴/拖入参考图 · 未确认前原模型保持不变</span>
            <span class="glb-editor__composer-actions">
              <input ref="composerImageInput" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="onComposerImageChange">
              <button type="button" class="glb-editor__link-btn" :disabled="requestLocked" @click="composerImageInput?.click()">上传参考图</button>
              <button
                type="button"
                class="primary"
                :disabled="requestLocked || (!chatInstruction.trim() && !composerAttachment)"
                @click="submitAiInstruction"
              >{{ aiBusy ? 'AI 正在处理…' : (pendingAi ? '继续对话迭代' : '发送') }}</button>
            </span>
          </div>
        </div>
      </section>
    </div>

    <footer class="glb-editor__footer">
      <span>
        <template v-if="pendingAi">有未确认的 AI 修改：请先「确认应用」或「放弃本次修改」</template>
        <template v-else>{{ dirty ? '有未保存的 GLB 编辑修改' : '尚未修改 GLB 模型' }}</template>
        <template v-if="error"> · {{ error }}</template>
      </span>
      <div class="glb-editor__footer-actions">
        <button type="button" :disabled="requestLocked" @click="emit('close')">关闭不保存</button>
        <button type="button" class="primary" :disabled="locked" @click="saveChanges">保存修改</button>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.glb-editor {
  --ge-pine: #0f2a22;
  --ge-chalk: #f2efe3;
  --ge-sage: #a9b8a6;
  --ge-mint: #7ff0c8;
  --ge-mint-strong: #35c99b;
  --ge-ink: #0f2a22;
  --ge-ink-soft: #4c665a;
  --ge-ink-dim: #6f8679;
  --ge-paper: #fdfcf8;
  --ge-paper-2: #f4f3ed;
  --ge-line: rgba(15, 42, 34, 0.12);
  position: fixed;
  z-index: 79;
  inset: 3vh 3vw;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--ge-ink);
  background: var(--ge-paper);
  border: 1px solid var(--ge-line);
  border-radius: 18px;
  box-shadow: 0 28px 90px rgba(4, 18, 13, 0.42);
  font-family: 'Noto Sans SC', 'Microsoft YaHei', sans-serif;
  font-size: 13px;
  line-height: 1.5;
}
.glb-editor *, .glb-editor *::before, .glb-editor *::after { box-sizing: border-box; }
.glb-editor button { font-family: inherit; }
.glb-editor__header {
  height: 64px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 20px;
  color: var(--ge-chalk);
  background: #0f2a22;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.glb-editor__header strong, .glb-editor__header span { display: block; }
.glb-editor__header strong { font-size: 16px; font-weight: 700; color: var(--ge-chalk); }
.glb-editor__header span { margin-top: 2px; color: var(--ge-sage); font-size: 12px; }
.glb-editor__header-actions { display: flex; gap: 8px; flex: none; }
.glb-editor__header-actions button {
  height: 34px;
  padding: 0 13px;
  border: 1px solid rgba(242, 239, 227, 0.16);
  border-radius: 9px;
  color: var(--ge-chalk);
  background: rgba(255, 255, 255, 0.05);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.glb-editor__header-actions button:hover:not(:disabled) { border-color: rgba(127, 240, 200, 0.5); background: rgba(127, 240, 200, 0.1); }
.glb-editor__header-actions button:disabled { opacity: 0.4; cursor: not-allowed; }
.glb-editor__body {
  min-height: 0;
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1.12fr) minmax(320px, 0.88fr);
}
.glb-editor__left {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-right: 1px solid var(--ge-line);
}
.glb-editor__preview { position: relative; flex: 1; min-height: 220px; background: #edf2ef; overflow: hidden; }
.glb-editor__canvas { position: absolute; inset: 0; }
.glb-editor__canvas :deep(canvas) { width: 100%; height: 100%; display: block; }
.glb-editor__preview-hint, .glb-editor__part-chip {
  position: absolute;
  left: 14px;
  z-index: 2;
  padding: 7px 11px;
  border: 1px solid var(--ge-line);
  border-radius: 10px;
  color: var(--ge-ink-soft);
  background: rgba(255, 255, 255, 0.88);
  box-shadow: 0 2px 10px rgba(8, 28, 20, 0.08);
  font-size: 12px;
  pointer-events: none;
}
.glb-editor__preview-hint { bottom: 14px; }
.glb-editor__part-chip { top: 14px; color: var(--ge-ink); font-weight: 600; }
.glb-editor__panel {
  flex: none;
  max-height: 52%;
  overflow: auto;
  padding: 14px 16px;
  border-top: 1px solid var(--ge-line);
  display: grid;
  gap: 18px;
  background: var(--ge-paper);
  scrollbar-width: thin;
  scrollbar-color: rgba(15, 42, 34, 0.24) transparent;
}
.glb-editor__block { display: grid; gap: 9px; min-width: 0; }
.glb-editor__section-title { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.glb-editor__section-title span { color: var(--ge-ink-dim); font-size: 12px; }
.glb-editor h3 { margin: 0; color: var(--ge-ink); font-size: 14px; font-weight: 700; }
.glb-editor__parts { display: flex; flex-wrap: wrap; gap: 6px; max-height: 132px; overflow: auto; }
.glb-editor__parts button {
  min-height: 30px;
  padding: 4px 11px;
  border: 1px solid var(--ge-line);
  border-radius: 8px;
  color: var(--ge-ink);
  background: #ffffff;
  cursor: pointer;
  font-size: 12px;
  font-weight: 500;
}
.glb-editor__parts button small { margin-left: 4px; color: #a2671c; font-size: 11px; }
.glb-editor__parts button:hover { background: var(--ge-paper-2); }
.glb-editor__parts button.active { border-color: var(--ge-mint-strong); color: #0c5c44; background: #eaf9f3; font-weight: 700; }
.glb-editor__parts button.is-hidden { opacity: 0.62; text-decoration: line-through; }
.glb-editor__parts button.is-hidden.active { opacity: 1; }
.glb-editor__field {
  display: grid;
  grid-template-columns: minmax(110px, 1fr) minmax(120px, 0.9fr);
  align-items: center;
  gap: 12px;
  margin: 0;
  font-size: 12px;
}
.glb-editor__field small { display: block; margin-top: 2px; color: var(--ge-ink-dim); font-size: 11px; }
.glb-editor__field input[type="color"] { width: 100%; height: 34px; padding: 2px; border: 1px solid var(--ge-line); border-radius: 9px; background: #fff; }
.glb-editor__field input[type="range"] { width: 100%; accent-color: #1f9d78; }
.glb-editor__note { margin: 0; color: var(--ge-ink-soft); font-size: 12px; line-height: 1.6; }
.glb-editor__note.is-info { padding: 8px 10px; border: 1px solid rgba(53, 201, 155, 0.35); border-radius: 9px; color: #145c46; background: #eefaf5; }
.glb-editor__empty { margin: 0; color: var(--ge-ink-dim); font-size: 12px; }
.glb-editor__toggle-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 12px; }
.glb-editor__toggle-row input, .glb-editor__toggle input { width: 15px; height: 15px; accent-color: #1f9d78; }
.glb-editor__transform-row { display: grid; grid-template-columns: 82px repeat(3, minmax(0, 1fr)); gap: 6px; align-items: center; font-size: 12px; color: var(--ge-ink-soft); }
.glb-editor__transform-row input {
  width: 100%;
  min-width: 0;
  height: 32px;
  padding: 4px 7px;
  border: 1px solid var(--ge-line);
  border-radius: 8px;
  color: var(--ge-ink);
  background: #ffffff;
  font: inherit;
  font-size: 12px;
}
.glb-editor__link-btn {
  justify-self: start;
  padding: 4px 0;
  border: 0;
  color: #14664f;
  background: transparent;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.glb-editor__link-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.glb-editor__collider-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid var(--ge-line);
  color: var(--ge-ink-soft);
  font-size: 12px;
}
.glb-editor__collider-row strong { display: block; color: var(--ge-ink); font-size: 12px; }
.glb-editor__collider-row small { display: block; margin-top: 2px; color: var(--ge-ink-dim); font-size: 11px; }
.glb-editor__collider-row.is-primary { padding: 9px 10px; border: 1px solid var(--ge-line); border-radius: 10px; background: var(--ge-paper-2); }
.glb-editor__collider-row.active { background: #eefaf5; }
.glb-editor__collider-list { display: grid; max-height: 190px; overflow: auto; padding-right: 2px; }
.glb-editor__toggle { display: flex; align-items: center; gap: 6px; flex: none; color: var(--ge-ink); font-size: 12px; }
.glb-editor__side {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: #f5f4ee;
}
.glb-editor__ai-head {
  flex: none;
  display: grid;
  gap: 3px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ge-line);
  background: #fdfcf8;
}
.glb-editor__ai-head strong { font-size: 14px; color: var(--ge-ink); }
.glb-editor__ai-head span { color: var(--ge-ink-dim); font-size: 12px; line-height: 1.5; }
.glb-editor__messages {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 14px 16px;
  display: grid;
  gap: 10px;
  align-content: start;
  scrollbar-width: thin;
  scrollbar-color: rgba(15, 42, 34, 0.24) transparent;
}
.glb-msg {
  max-width: 94%;
  min-width: 0;
  padding: 10px 12px;
  border: 1px solid var(--ge-line);
  border-radius: 12px;
  color: var(--ge-ink);
  background: #ffffff;
  box-shadow: 0 3px 10px rgba(8, 28, 20, 0.04);
  font-size: 13px;
  line-height: 1.65;
}
.glb-msg p { margin: 0; white-space: pre-wrap; word-break: break-word; }
.glb-msg--user { justify-self: end; color: #0c3b2e; background: #dff7ee; border-color: rgba(53, 201, 155, 0.38); }
.glb-msg--assistant { justify-self: start; }
.glb-msg--stage { justify-self: center; max-width: 100%; padding: 2px 0; border: 0; color: var(--ge-ink-dim); background: transparent; box-shadow: none; font-size: 12px; text-align: center; }
.glb-msg--progress { border-left: 3px solid var(--ge-mint-strong); color: var(--ge-ink-soft); font-size: 12px; }
.glb-msg--pending { max-width: 100%; border-left: 3px solid var(--ge-mint-strong); background: #ffffff; }
.glb-msg__head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
.glb-msg__head strong { font-size: 13px; }
.glb-msg__head span { color: var(--ge-ink-dim); font-size: 12px; font-variant-numeric: tabular-nums; }
.glb-msg .is-passed { color: #1a7a5e; font-weight: 600; }
.glb-msg .is-warning { color: #a2671c; font-weight: 600; }
.glb-msg ul { margin: 6px 0 0; padding-left: 16px; display: grid; gap: 4px; font-size: 12px; color: var(--ge-ink-soft); }
.glb-msg li strong { margin-right: 6px; }
.glb-msg__tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.glb-msg__tags span { padding: 1px 8px; border: 1px solid var(--ge-line); border-radius: 999px; color: var(--ge-ink-soft); font-size: 11.5px; }
.glb-pending__ops { margin: 6px 0 0 !important; }
.glb-pending__compare { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
.glb-pending__compare figure { margin: 0; display: grid; gap: 3px; }
.glb-pending__compare img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 8px; border: 1px solid var(--ge-line); display: block; background: #edf2ef; }
.glb-pending__compare figcaption { color: var(--ge-ink-dim); font-size: 11px; text-align: center; }
.glb-qc-card { margin-top: 10px; padding: 9px 10px; border: 1px solid var(--ge-line); border-radius: 10px; background: var(--ge-paper-2); }
.glb-qc-card p { font-size: 12px; color: var(--ge-ink-soft); }
.glb-plan-card { margin-top: 8px; padding: 9px 10px; border: 1px solid rgba(53, 201, 155, 0.35); border-radius: 10px; background: #f2fbf7; }
.glb-plan-card p { margin: 6px 0 0; font-size: 12px; line-height: 1.55; color: var(--ge-ink-soft); overflow-wrap: anywhere; }
.glb-regression-card { border-color: rgba(53, 201, 155, 0.35); }
.glb-pending__actions { display: flex; gap: 8px; margin-top: 11px; }
.glb-pending__actions button {
  height: 34px;
  padding: 0 13px;
  border: 1px solid var(--ge-line);
  border-radius: 9px;
  color: var(--ge-ink);
  background: #ffffff;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
}
.glb-pending__actions button.primary {
  border: 0;
  color: #073b2e;
  background: var(--ge-mint);
  font-weight: 700;
  box-shadow: 0 6px 16px rgba(53, 201, 155, 0.22);
}
.glb-pending__actions button:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }
.glb-editor__composer {
  flex: none;
  border-top: 1px solid var(--ge-line);
  padding: 12px 14px;
  display: grid;
  gap: 8px;
  background: #fdfcf8;
}
.glb-editor__composer textarea {
  width: 100%;
  min-height: 66px;
  padding: 10px 11px;
  border: 1px solid var(--ge-line);
  border-radius: 10px;
  outline: none;
  color: var(--ge-ink);
  background: #ffffff;
  font: inherit;
  font-size: 13px;
  line-height: 1.55;
  resize: vertical;
}
.glb-editor__composer textarea::placeholder { color: #93a59c; }
.glb-editor__composer-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.glb-editor__composer-tip { color: var(--ge-ink-dim); font-size: 11.5px; }
.glb-editor__composer-actions { display: flex; align-items: center; gap: 8px; }
.glb-editor__composer-actions button.primary {
  height: 34px;
  padding: 0 15px;
  border: 0;
  border-radius: 9px;
  color: #073b2e;
  background: var(--ge-mint);
  cursor: pointer;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  box-shadow: 0 6px 16px rgba(53, 201, 155, 0.22);
}
.glb-editor__composer-actions button.primary:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }
.glb-editor__target-chip {
  display: inline-flex;
  align-items: center;
  justify-self: start;
  max-width: 100%;
  padding: 3px 9px;
  border: 1px solid rgba(53, 201, 155, 0.38);
  border-radius: 9px;
  color: #0c3b2e;
  background: #e4f8ef;
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.glb-editor__ai-card, .glb-editor__info-card {
  display: grid;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--ge-line);
  border-radius: 14px;
  background: #ffffff;
}
.glb-editor__ai-card p { margin: 0; color: var(--ge-ink-soft); font-size: 12px; line-height: 1.65; }
.glb-editor__ai-ref { display: grid; gap: 8px; }
.glb-editor__ref-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  justify-self: start;
  max-width: 100%;
  padding: 4px 7px 4px 4px;
  border: 1px solid var(--ge-line);
  border-radius: 9px;
  background: var(--ge-paper);
  font-size: 12px;
}
.glb-editor__ref-chip img { width: 32px; height: 32px; object-fit: cover; border-radius: 6px; display: block; }
.glb-editor__ref-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.glb-editor__ref-chip button { padding: 0 4px; border: 0; background: transparent; color: var(--ge-ink-soft); cursor: pointer; font-size: 15px; line-height: 1; }
.glb-editor__ai-button {
  height: 40px;
  padding: 0 16px;
  border: 0;
  border-radius: 11px;
  color: #073b2e;
  background: var(--ge-mint);
  cursor: pointer;
  font-size: 13px;
  font-weight: 700;
  box-shadow: 0 8px 18px rgba(53, 201, 155, 0.22);
}
.glb-editor__ai-button:hover:not(:disabled) { filter: brightness(1.04); }
.glb-editor__ai-button:disabled { opacity: 0.5; cursor: not-allowed; box-shadow: none; }
.glb-editor__error {
  margin: 0;
  padding: 9px 11px;
  border: 1px solid #efc2b8;
  border-radius: 10px;
  color: #8c2f20;
  background: #fff0ec;
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.glb-editor__progress { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.glb-editor__progress li { display: flex; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--ge-line); color: var(--ge-ink-dim); font-size: 12px; }
.glb-editor__progress li:last-child { border-bottom: 0; }
.glb-editor__progress li.active { color: var(--ge-ink); }
.glb-editor__progress li.done { color: var(--ge-ink-soft); }
.glb-editor__progress li.failed { color: #a53c28; }
.glb-editor__progress-mark { display: grid; place-items: center; width: 22px; height: 22px; flex: none; border: 1px solid currentColor; border-radius: 50%; font-size: 12px; }
.glb-editor__progress strong, .glb-editor__progress small { display: block; }
.glb-editor__progress strong { font-size: 12px; }
.glb-editor__progress small { margin-top: 3px; color: var(--ge-ink-dim); font-size: 11.5px; line-height: 1.5; }
.glb-editor__info-card { padding: 11px 12px; border: 1px solid var(--ge-line); border-radius: 12px; background: #fff; }
.glb-editor__info-card h3 { margin: 0; font-size: 13px; }
.glb-editor__info-card dl { margin: 0; display: grid; gap: 7px; }
.glb-editor__info-card dl > div { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 12px; }
.glb-editor__info-card dt { flex: none; color: var(--ge-ink-dim); }
.glb-editor__info-card dd { margin: 0; min-width: 0; color: var(--ge-ink); font-weight: 600; text-align: right; overflow-wrap: anywhere; }
.glb-editor__footer {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
  border-top: 1px solid var(--ge-line);
  color: var(--ge-ink-soft);
  background: var(--ge-paper);
  font-size: 12px;
}
.glb-editor__footer-actions { display: flex; gap: 8px; flex: none; }
.glb-editor__footer-actions button {
  height: 36px;
  padding: 0 15px;
  border: 1px solid var(--ge-line);
  border-radius: 9px;
  color: var(--ge-ink);
  background: #ffffff;
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.glb-editor__footer-actions button.primary {
  border: 0;
  color: #073b2e;
  background: var(--ge-mint);
  font-weight: 700;
  box-shadow: 0 6px 16px rgba(53, 201, 155, 0.22);
}
.glb-editor__footer-actions button:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }

@media (max-width: 900px) {
  .glb-editor { inset: 10px 8px; border-radius: 16px; }
  .glb-editor__body { grid-template-columns: 1fr; grid-template-rows: minmax(300px, 52vh) minmax(0, 1fr); }
  .glb-editor__left { border-right: 0; border-bottom: 1px solid var(--ge-line); }
  .glb-editor__panel { max-height: 42%; }
  .glb-editor__header { height: 58px; padding: 0 14px; }
  .glb-editor__footer { padding: 10px 14px; flex-wrap: wrap; }
  .glb-editor__side { min-height: 320px; }
}
@media (max-width: 600px) {
  .glb-editor { inset: 8px 6px; border-radius: 14px; }
  .glb-editor__header { height: auto; min-height: 54px; padding: 8px 12px; }
  .glb-editor__header span { display: none; }
  .glb-editor__field { grid-template-columns: 1fr; gap: 6px; }
}
</style>
