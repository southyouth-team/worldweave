// GLB AI 直接编辑的客户端逻辑：请求上下文构造、结构化编辑操作校验/应用、视觉质检请求。
// 整体模型始终是原 GLB（assetId）+ 编辑层；这里只生成/合并同一套编辑数据，不生成程序化源码。
import {
  SANDBOX_GLB_PRIMITIVE_SHAPES,
  compactSandboxGlbEdits,
  normalizeGlbColor,
  normalizeSandboxGlbEdits,
} from './sandboxGlb.js'
import {
  describeGlbModificationPlanProblem,
  describeGlbOperationScopeProblems,
  normalizeGlbModificationPlan,
  summarizeGlbModificationPlan,
} from '../../../server/src/shared/glb-edit-plan.ts'

export const GLB_AI_EDIT_PATH = '/assets/ai-image/modify-glb-object'
export const GLB_VISUAL_QC_PATH = '/assets/ai-image/inspect-procedural-object'
export const GLB_AI_EDIT_MAX_OPERATIONS = 40
export const GLB_AI_EDIT_MAX_IMAGE_BYTES = 14 * 1024 * 1024

const IMAGE_DATA_URL_PATTERN = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/
const DEFAULT_ADDITION_SURFACE = { color: '#c9c4b8', roughness: 0.65, metalness: 0.05, opacity: 1 }
const OPERATION_ALIASES = {
  setMaterial: 'setMaterial',
  setColor: 'setMaterial',
  changeMaterial: 'setMaterial',
  setVisibility: 'setVisibility',
  setVisible: 'setVisibility',
  hidePart: 'setVisibility',
  showPart: 'setVisibility',
  setTransform: 'setTransform',
  transformPart: 'setTransform',
  movePart: 'setTransform',
  deletePart: 'deletePart',
  removePart: 'deletePart',
  duplicatePart: 'duplicatePart',
  copyPart: 'duplicatePart',
  addPrimitive: 'addPrimitive',
  addPart: 'addPrimitive',
  addParametricPart: 'addPrimitive',
  setCollider: 'setCollider',
  setBlocksMovement: 'setCollider',
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function cleanText(value, maxLength = 200) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : ''
}

function clampUnit(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return Math.min(1, Math.max(0, number))
}

function normalizeDimension(value, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(200, Math.max(0.02, number))
}

function normalizeVector(value) {
  if (Array.isArray(value)) {
    const numbers = [0, 1, 2].map((index) => Number(value[index]))
    return numbers.every(Number.isFinite) ? numbers : null
  }
  if (isPlainObject(value)) {
    const numbers = ['x', 'y', 'z'].map((axis) => Number(value[axis]))
    return numbers.every(Number.isFinite) ? numbers : null
  }
  return null
}

function addVectors(left, right) {
  return [0, 1, 2].map((index) => Number(left[index] || 0) + Number(right[index] || 0))
}

function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

export function isValidGlbImageDataUrl(value) {
  if (typeof value !== 'string') return false
  const text = value.trim()
  if (!text || text.length > GLB_AI_EDIT_MAX_IMAGE_BYTES) return false
  return IMAGE_DATA_URL_PATTERN.test(text)
}

function materialFieldsOf(operation) {
  const fields = {}
  const color = normalizeGlbColor(operation.color)
  if (color) fields.color = color
  for (const field of ['roughness', 'metalness', 'opacity']) {
    if (operation[field] == null) continue
    const value = clampUnit(operation[field])
    if (value !== null) fields[field] = value
  }
  return fields
}

/** 严格校验并规范化单条 AI 编辑操作；无效操作返回 null（由调用方跳过/回退）。 */
export function normalizeGlbAiOperation(raw) {
  if (!isPlainObject(raw)) return null
  const rawOp = cleanText(raw.op, 60)
  const op = OPERATION_ALIASES[rawOp]
  if (!op) return null
  if (op === 'setMaterial') {
    const partId = cleanText(raw.partId, 200)
    const materialId = cleanText(raw.materialId, 200)
    if (!partId && !materialId) return null
    const fields = materialFieldsOf(raw)
    if (!Object.keys(fields).length) return null
    return { op: 'setMaterial', ...(partId ? { partId } : {}), ...(materialId ? { materialId } : {}), ...fields }
  }
  if (op === 'setVisibility') {
    const partId = cleanText(raw.partId, 200)
    if (!partId) return null
    let visible = null
    if (typeof raw.visible === 'boolean') visible = raw.visible
    else if (typeof raw.hidden === 'boolean') visible = !raw.hidden
    else if (rawOp === 'hidePart') visible = false
    else if (rawOp === 'showPart') visible = true
    if (visible === null) return null
    return { op: 'setVisibility', partId, visible }
  }
  if (op === 'setTransform') {
    const partId = cleanText(raw.partId, 200)
    if (!partId) return null
    const result = { op: 'setTransform', partId }
    for (const field of ['position', 'rotation', 'scale']) {
      if (raw[field] == null) continue
      const vector = normalizeVector(raw[field])
      if (vector) result[field] = vector
    }
    if (!result.position && !result.rotation && !result.scale) return null
    return result
  }
  if (op === 'deletePart') {
    const partId = cleanText(raw.partId, 200)
    if (!partId) return null
    return { op: 'deletePart', partId }
  }
  if (op === 'duplicatePart') {
    const partId = cleanText(raw.partId, 200)
    if (!partId) return null
    const result = { op: 'duplicatePart', partId }
    const newPartId = cleanText(raw.newPartId, 120)
    if (newPartId) result.newPartId = newPartId
    const name = cleanText(raw.name, 120)
    if (name) result.name = name
    for (const field of ['position', 'offset', 'rotation', 'scale']) {
      if (raw[field] == null) continue
      const vector = normalizeVector(raw[field])
      if (vector) result[field] = vector
    }
    const fields = materialFieldsOf(raw)
    Object.assign(result, fields)
    if (typeof raw.blocksMovement === 'boolean') result.blocksMovement = raw.blocksMovement
    return result
  }
  if (op === 'addPrimitive') {
    const shape = SANDBOX_GLB_PRIMITIVE_SHAPES.includes(raw.shape) ? raw.shape : 'box'
    const rawDims = isPlainObject(raw.dimensions) ? raw.dimensions : {}
    const sizeArray = Array.isArray(raw.size) ? raw.size : null
    const readDim = (key, fallback, index = -1) => normalizeDimension(
      raw[key] ?? rawDims[key] ?? (sizeArray && index >= 0 ? sizeArray[index] : undefined)
        ?? (sizeArray && sizeArray.length === 1 ? sizeArray[0] : undefined),
      fallback,
    )
    let dimensions
    if (shape === 'box') {
      dimensions = {
        width: readDim('width', 1, 0),
        height: readDim('height', 1, 1),
        depth: readDim('depth', 1, 2),
      }
    } else if (shape === 'sphere') {
      dimensions = { radius: readDim('radius', 0.5, 0) }
    } else if (shape === 'cylinder') {
      const radius = readDim('radius', 0.5, 0)
      dimensions = {
        radiusTop: normalizeDimension(raw.radiusTop ?? rawDims.radiusTop, radius),
        radiusBottom: normalizeDimension(raw.radiusBottom ?? rawDims.radiusBottom, radius),
        height: normalizeDimension(raw.height ?? rawDims.height ?? (sizeArray && sizeArray.length >= 2 ? sizeArray[1] : undefined), 1),
      }
    } else {
      dimensions = {
        radius: readDim('radius', normalizeDimension(raw.radiusBottom ?? rawDims.radiusBottom, 0.5), 0),
        height: normalizeDimension(raw.height ?? rawDims.height ?? (sizeArray && sizeArray.length >= 2 ? sizeArray[1] : undefined), 1),
      }
    }
    const result = {
      op: 'addPrimitive',
      name: cleanText(raw.name, 120) || `${shape} 部件`,
      shape,
      dimensions,
    }
    const partId = cleanText(raw.partId, 120)
    if (partId) result.partId = partId
    const position = raw.position != null ? normalizeVector(raw.position) : null
    const groundY = shape === 'sphere' ? dimensions.radius : dimensions.height / 2
    result.position = position || [0, groundY, 0]
    if (raw.rotation != null) {
      const rotation = normalizeVector(raw.rotation)
      if (rotation) result.rotation = rotation
    }
    if (raw.scale != null) {
      const scale = normalizeVector(raw.scale)
      if (scale) result.scale = scale
    }
    Object.assign(result, materialFieldsOf(raw))
    if (typeof raw.blocksMovement === 'boolean') result.blocksMovement = raw.blocksMovement
    return result
  }
  if (op === 'setCollider') {
    let blocksMovement = null
    if (typeof raw.blocksMovement === 'boolean') blocksMovement = raw.blocksMovement
    else if (typeof raw.blocks === 'boolean') blocksMovement = raw.blocks
    if (blocksMovement === null) return null
    const target = cleanText(raw.target, 120)
    const partId = cleanText(raw.partId, 200)
    if (target === 'bounds' || partId === 'bounds' || partId === 'sandbox-glb-bounds') {
      return { op: 'setCollider', target: 'bounds', blocksMovement }
    }
    if (!partId) return null
    return { op: 'setCollider', partId, blocksMovement }
  }
  return null
}

export const normalizeGlbAiEditOperation = normalizeGlbAiOperation

export function normalizeGlbAiEditResponse(payload) {
  const root = isPlainObject(payload) ? payload : {}
  const body = isPlainObject(root.data) ? root.data : (isPlainObject(root.result) ? root.result : root)
  const operations = []
  for (const raw of (Array.isArray(body.operations) ? body.operations : []).slice(0, GLB_AI_EDIT_MAX_OPERATIONS * 2)) {
    if (operations.length >= GLB_AI_EDIT_MAX_OPERATIONS) break
    const operation = normalizeGlbAiOperation(raw)
    if (operation) operations.push(operation)
  }
  const changeSummary = cleanText(body.changeSummary, 1000) || (operations.length ? `已生成 ${operations.length} 项修改` : '')
  const reply = cleanText(body.reply, 4000) || changeSummary || 'AI 已处理该指令'
  const rawPlan = isPlainObject(body.modificationPlan) ? body.modificationPlan : null
  const modifiedPartIds = Array.isArray(body.modifiedPartIds)
    ? body.modifiedPartIds.filter(id => typeof id === 'string' && id.trim()).map(id => id.trim()).slice(0, 80)
    : null
  return {
    reply,
    changeSummary: changeSummary || reply,
    operations,
    generatedAt: cleanText(body.generatedAt, 80),
    ...(rawPlan ? {
      modificationPlan: rawPlan,
      planSummary: cleanText(body.planSummary, 1200),
      ...(modifiedPartIds ? { modifiedPartIds } : {}),
      scopeVerified: body.scopeVerified === true,
    } : {}),
  }
}

/** Build the plan/scope validation context from the live GLB catalog. */
export function buildGlbPlanContext({ model, edits, selectedPartId = '' } = {}) {
  const catalog = buildGlbEditCatalog({ model, edits })
  return {
    parts: catalog.parts.map(part => ({
      id: part.id,
      materialIds: Array.isArray(part.materialIds) ? [...part.materialIds] : [],
    })),
    materials: catalog.materials.map(material => ({
      id: material.id,
      sharedByParts: Number(material.sharedByParts) || 0,
    })),
    selectedPartId: cleanText(selectedPartId, 200),
  }
}

/**
 * Validate a returned GLB modification plan and operation scope against the
 * current model catalog before applying anything. Returns concrete problems.
 */
export function evaluateGlbAiPlanScope({ model, edits, response, selectedPartId = '' } = {}) {
  const context = buildGlbPlanContext({ model, edits, selectedPartId })
  const rawPlan = response?.modificationPlan ?? response?.plan ?? null
  if (!rawPlan) {
    return {
      ok: false,
      problems: ['AI 未返回结构化修改计划，已拒绝应用'],
      plan: null,
      planSummary: '',
      context,
    }
  }
  const planProblem = describeGlbModificationPlanProblem(rawPlan, context)
  if (planProblem) {
    return {
      ok: false,
      problems: ['修改计划不合法：' + planProblem],
      plan: null,
      planSummary: '',
      context,
    }
  }
  const plan = normalizeGlbModificationPlan(rawPlan, context)
  const scopeProblems = describeGlbOperationScopeProblems(response?.operations || [], plan, context)
  if (scopeProblems.length) {
    return {
      ok: false,
      problems: scopeProblems,
      plan,
      planSummary: summarizeGlbModificationPlan(plan, context),
      context,
    }
  }
  return {
    ok: true,
    problems: [],
    plan,
    planSummary: cleanText(response?.planSummary, 1200) || summarizeGlbModificationPlan(plan, context),
    context,
  }
}

function surfaceValuesFromDefaults(defaults = {}, override = {}) {
  return {
    color: normalizeGlbColor(override.color) || normalizeGlbColor(defaults.color) || '#ffffff',
    roughness: clampUnit(override.roughness ?? defaults.roughness) ?? 0.5,
    metalness: clampUnit(override.metalness ?? defaults.metalness) ?? 0,
    opacity: clampUnit(override.opacity ?? defaults.opacity) ?? 1,
  }
}

function additionSurfaceValues(addition) {
  return {
    color: normalizeGlbColor(addition?.color) || DEFAULT_ADDITION_SURFACE.color,
    roughness: clampUnit(addition?.roughness) ?? DEFAULT_ADDITION_SURFACE.roughness,
    metalness: clampUnit(addition?.metalness) ?? DEFAULT_ADDITION_SURFACE.metalness,
    opacity: clampUnit(addition?.opacity) ?? DEFAULT_ADDITION_SURFACE.opacity,
  }
}

/** 构造发送给 AI 的 GLB 上下文：部件树、材质清单、包围盒尺寸与当前编辑层。 */
export function buildGlbEditCatalog({ model, edits } = {}) {
  const userData = model?.userData || {}
  const full = normalizeSandboxGlbEdits(edits ?? userData.sandboxGlbEdits)
  const baseParts = Array.isArray(userData.sandboxGlbParts) ? userData.sandboxGlbParts : []
  const materialDefaults = isPlainObject(userData.sandboxGlbMaterialDefaults) ? userData.sandboxGlbMaterialDefaults : {}
  const partDefaults = isPlainObject(userData.sandboxGlbPartDefaults) ? userData.sandboxGlbPartDefaults : {}
  const effectiveMaterial = (id) => surfaceValuesFromDefaults(materialDefaults[id] || {}, full.materials[id] || {})

  const materialIds = []
  const seenMaterials = new Set()
  for (const part of baseParts) {
    for (const id of (Array.isArray(part?.materialIds) ? part.materialIds : [])) {
      if (!id || seenMaterials.has(id)) continue
      seenMaterials.add(id)
      materialIds.push(id)
    }
  }
  for (const id of Object.keys(materialDefaults)) {
    if (seenMaterials.has(id)) continue
    seenMaterials.add(id)
    materialIds.push(id)
  }
  const materials = materialIds.map((id) => ({
    id,
    ...effectiveMaterial(id),
    sharedByParts: baseParts.filter(part => (Array.isArray(part?.materialIds) ? part.materialIds : []).includes(id)).length,
  }))
  const parts = baseParts.map((part) => {
    const id = String(part.id)
    const defaults = partDefaults[id] || {}
    const override = full.parts[id] || {}
    return {
      id,
      name: part.name || id,
      source: 'glb',
      materialIds: Array.isArray(part.materialIds) ? [...part.materialIds] : [],
      hidden: override.hidden === true,
      deleted: override.deleted === true,
      position: override.position || defaults.position || [0, 0, 0],
      rotation: override.rotation || defaults.rotation || [0, 0, 0],
      scale: override.scale || defaults.scale || [1, 1, 1],
    }
  })
  for (const addition of full.additions) {
    const surface = additionSurfaceValues(addition)
    const materialId = `addition:${addition.id}`
    materials.push({ id: materialId, ...surface, sharedByParts: 1, additionId: addition.id })
    const position = addition.position || [0, addition.kind === 'primitive'
      ? (addition.shape === 'sphere' ? addition.dimensions?.radius || 0.5 : (addition.dimensions?.height || 1) / 2)
      : 0, 0]
    parts.push({
      id: addition.id,
      name: addition.name || addition.id,
      source: 'addition',
      kind: addition.kind,
      ...(addition.kind === 'primitive'
        ? { shape: addition.shape, dimensions: cloneJson(addition.dimensions) }
        : { sourcePartId: addition.sourcePartId }),
      materialIds: [materialId],
      hidden: addition.hidden === true,
      deleted: addition.deleted === true,
      blocksMovement: addition.blocksMovement === true,
      position: [...position],
      rotation: addition.rotation || [0, 0, 0],
      scale: addition.scale || [1, 1, 1],
      ...surface,
    })
  }
  const normalizedBounds = isPlainObject(userData.sandboxGlbNormalizedBounds)
    ? userData.sandboxGlbNormalizedBounds
    : {}
  const bounds = {
    width: Number(normalizedBounds.width) || 0,
    height: Number(normalizedBounds.height) || 0,
    depth: Number(normalizedBounds.depth) || 0,
    coordinateSystem: '模型根节点局部坐标，XZ 居中、底面 y=0，单位米；rotation 为欧拉弧度 [x,y,z]',
  }
  return {
    parts,
    materials,
    bounds,
    edits: compactSandboxGlbEdits(full),
  }
}

export function buildGlbAiEditRequestBody({
  model,
  edits,
  instruction,
  history = [],
  selectedPartId = '',
  referenceImageDataUrl = '',
  screenshots = [],
  planFirst = false,
} = {}) {
  const text = cleanText(instruction, 12000)
  if (!text) throw new Error('请输入要发送给 AI 的修改指令')
  const catalog = buildGlbEditCatalog({ model, edits })
  const referenceImage = isValidGlbImageDataUrl(referenceImageDataUrl)
    ? referenceImageDataUrl.trim()
    : undefined
  const shots = (Array.isArray(screenshots) ? screenshots : [])
    .filter(shot => shot && isValidGlbImageDataUrl(shot.imageDataUrl))
    .slice(0, 4)
    .map(shot => ({ label: cleanText(shot.label, 40) || 'view', imageDataUrl: shot.imageDataUrl.trim() }))
  const conversation = (Array.isArray(history) ? history : [])
    .map(message => ({
      role: message?.role === 'assistant' ? 'assistant' : 'user',
      text: cleanText(message?.text, 4000),
    }))
    .filter(message => message.text)
    .slice(-16)
  return {
    assetId: cleanText(model?.userData?.sandboxGlbAssetId, 120) || undefined,
    name: cleanText(model?.name, 160) || undefined,
    originalName: cleanText(model?.userData?.sandboxGlbOriginalName, 200) || undefined,
    objectType: 'GLB 模型',
    instruction: text,
    selectedPartId: cleanText(selectedPartId, 200),
    parts: catalog.parts,
    materials: catalog.materials,
    bounds: catalog.bounds,
    edits: catalog.edits,
    history: conversation,
    ...(planFirst ? { planFirst: true } : {}),
    ...(referenceImage ? { referenceImageDataUrl: referenceImage } : {}),
    ...(shots.length ? { screenshots: shots } : {}),
  }
}

/**
 * 把 AI 返回的结构化操作严格应用到编辑层并返回新编辑数据（纯函数，不修改入参）。
 * 目标不存在、操作非法等都会被跳过并记录 warnings；调用方只在确认后才提交候选结果。
 */
export function applyGlbAiEditOperations({ edits, operations, model } = {}) {
  const userData = model?.userData || {}
  const baseParts = Array.isArray(userData.sandboxGlbParts) ? userData.sandboxGlbParts : []
  const partDefaults = isPlainObject(userData.sandboxGlbPartDefaults) ? userData.sandboxGlbPartDefaults : {}
  const materialDefaults = isPlainObject(userData.sandboxGlbMaterialDefaults) ? userData.sandboxGlbMaterialDefaults : {}
  const basePartById = new Map(baseParts.map(part => [String(part.id), part]))
  const baseMaterialIds = new Set()
  for (const part of baseParts) {
    for (const id of (Array.isArray(part.materialIds) ? part.materialIds : [])) baseMaterialIds.add(String(id))
  }
  for (const id of Object.keys(materialDefaults)) baseMaterialIds.add(id)

  const full = normalizeSandboxGlbEdits(edits)
  const usedIds = new Set([...basePartById.keys(), ...full.additions.map(addition => addition.id)])
  let additionSequence = 0
  const warnings = []
  const appliedOperations = []

  function nextAdditionId(preferred, prefix = 'ai-part') {
    const clean = cleanText(preferred, 120)
    if (clean && !usedIds.has(clean)) {
      usedIds.add(clean)
      return clean
    }
    let id = ''
    do {
      additionSequence += 1
      id = `${prefix}-${additionSequence}`
    } while (usedIds.has(id))
    usedIds.add(id)
    return id
  }
  function findAddition(id) {
    return full.additions.find(addition => addition.id === id) || null
  }
  function findBasePart(id) {
    return basePartById.get(id) || null
  }
  function effectiveMaterialValues(materialId) {
    return surfaceValuesFromDefaults(materialDefaults[materialId] || {}, full.materials[materialId] || {})
  }
  function effectiveBasePartSurface(partId) {
    const part = basePartById.get(partId)
    const materialId = Array.isArray(part?.materialIds) ? part.materialIds[0] : ''
    return materialId ? effectiveMaterialValues(String(materialId)) : { ...DEFAULT_ADDITION_SURFACE }
  }
  function setAdditionSurface(addition, fields) {
    if (fields.color) addition.color = fields.color
    if (fields.roughness != null) addition.roughness = fields.roughness
    if (fields.metalness != null) addition.metalness = fields.metalness
    if (fields.opacity != null) addition.opacity = fields.opacity
  }
  function applyMaterialToBasePart(partId, fields) {
    const part = findBasePart(partId)
    const ids = Array.isArray(part?.materialIds) ? part.materialIds : []
    if (!part || !ids.length) return false
    for (const materialId of ids) {
      full.materials[materialId] = { ...(full.materials[materialId] || {}), ...fields }
    }
    return true
  }

  const normalizedOperations = (Array.isArray(operations) ? operations : [])
    .slice(0, GLB_AI_EDIT_MAX_OPERATIONS)
    .map(normalizeGlbAiOperation)
    .filter(Boolean)

  for (const operation of normalizedOperations) {
    let applied = false
    if (operation.op === 'setMaterial') {
      const fields = materialFieldsOf(operation)
      const materialId = operation.materialId || ''
      if (materialId.startsWith('addition:')) {
        const addition = findAddition(materialId.slice('addition:'.length))
        if (addition) {
          setAdditionSurface(addition, fields)
          applied = true
        }
      } else if (materialId && baseMaterialIds.has(materialId)) {
        full.materials[materialId] = { ...(full.materials[materialId] || {}), ...fields }
        applied = true
      }
      if (!applied && operation.partId) {
        const addition = findAddition(operation.partId)
        if (addition) {
          setAdditionSurface(addition, fields)
          applied = true
        } else if (findBasePart(operation.partId)) {
          applied = applyMaterialToBasePart(operation.partId, fields)
        }
      }
      if (!applied) warnings.push(`setMaterial 目标不存在：${operation.partId || operation.materialId}`)
    } else if (operation.op === 'setVisibility') {
      const addition = findAddition(operation.partId)
      if (addition) {
        if (operation.visible) {
          delete addition.hidden
          delete addition.deleted
        } else {
          addition.hidden = true
        }
        applied = true
      } else if (findBasePart(operation.partId)) {
        const entry = { ...(full.parts[operation.partId] || {}) }
        if (operation.visible) {
          delete entry.hidden
          delete entry.deleted
        } else {
          entry.hidden = true
        }
        if (Object.keys(entry).length) full.parts[operation.partId] = entry
        else delete full.parts[operation.partId]
        applied = true
      } else {
        warnings.push(`setVisibility 目标不存在：${operation.partId}`)
      }
    } else if (operation.op === 'setTransform') {
      const addition = findAddition(operation.partId)
      if (addition) {
        for (const field of ['position', 'rotation', 'scale']) {
          if (operation[field]) addition[field] = [...operation[field]]
        }
        applied = true
      } else if (findBasePart(operation.partId)) {
        const entry = { ...(full.parts[operation.partId] || {}) }
        for (const field of ['position', 'rotation', 'scale']) {
          if (operation[field]) entry[field] = [...operation[field]]
        }
        full.parts[operation.partId] = entry
        applied = true
      } else {
        warnings.push(`setTransform 目标不存在：${operation.partId}`)
      }
    } else if (operation.op === 'deletePart') {
      const addition = findAddition(operation.partId)
      if (addition) {
        addition.deleted = true
        applied = true
      } else if (findBasePart(operation.partId)) {
        const entry = { ...(full.parts[operation.partId] || {}), deleted: true }
        full.parts[operation.partId] = entry
        if (full.colliders.parts[operation.partId]) delete full.colliders.parts[operation.partId]
        applied = true
      } else {
        warnings.push(`deletePart 目标不存在：${operation.partId}`)
      }
    } else if (operation.op === 'duplicatePart') {
      const baseSource = findBasePart(operation.partId)
      const additionSource = findAddition(operation.partId)
      if (!baseSource && !additionSource) {
        warnings.push(`duplicatePart 目标不存在：${operation.partId}`)
      } else {
        let sourceTransform
        let sourceSurface
        let sourceName
        let kind = 'copy'
        let sourcePartId = operation.partId
        let shape = ''
        let dimensions = null
        let sourceBlocks = false
        if (baseSource) {
          const defaults = partDefaults[operation.partId] || {}
          const override = full.parts[operation.partId] || {}
          sourceTransform = {
            position: override.position || defaults.position || [0, 0, 0],
            rotation: override.rotation || defaults.rotation || [0, 0, 0],
            scale: override.scale || defaults.scale || [1, 1, 1],
          }
          sourceSurface = effectiveBasePartSurface(operation.partId)
          sourceName = baseSource.name || operation.partId
        } else {
          sourceTransform = {
            position: additionSource.position || [0, 0, 0],
            rotation: additionSource.rotation || [0, 0, 0],
            scale: additionSource.scale || [1, 1, 1],
          }
          sourceSurface = additionSurfaceValues(additionSource)
          sourceName = additionSource.name || additionSource.id
          sourceBlocks = additionSource.blocksMovement === true
          if (additionSource.kind === 'primitive') {
            kind = 'primitive'
            shape = additionSource.shape
            dimensions = cloneJson(additionSource.dimensions)
          } else {
            kind = 'copy'
            sourcePartId = additionSource.sourcePartId
          }
        }
        const offset = operation.offset || (operation.position ? [0, 0, 0] : [1, 0, 0])
        const position = operation.position || addVectors(sourceTransform.position, offset)
        const surface = {
          color: operation.color || sourceSurface.color,
          roughness: operation.roughness ?? sourceSurface.roughness,
          metalness: operation.metalness ?? sourceSurface.metalness,
          opacity: operation.opacity ?? sourceSurface.opacity,
        }
        const id = nextAdditionId(operation.newPartId, 'ai-copy')
        const entry = {
          id,
          kind,
          name: operation.name || `${sourceName} 副本`,
          position: [...position],
          rotation: [...(operation.rotation || sourceTransform.rotation)],
          scale: [...(operation.scale || sourceTransform.scale)],
          ...surface,
        }
        if (kind === 'primitive') {
          entry.shape = shape
          entry.dimensions = dimensions
        } else {
          entry.sourcePartId = sourcePartId
        }
        if (operation.blocksMovement === true || (sourceBlocks && operation.blocksMovement !== false)) {
          entry.blocksMovement = true
        }
        full.additions.push(entry)
        applied = true
      }
    } else if (operation.op === 'addPrimitive') {
      const id = nextAdditionId(operation.partId, 'ai-part')
      const entry = {
        id,
        kind: 'primitive',
        name: operation.name,
        shape: operation.shape,
        dimensions: cloneJson(operation.dimensions),
        position: [...(operation.position || [0, 0, 0])],
        rotation: [...(operation.rotation || [0, 0, 0])],
        scale: [...(operation.scale || [1, 1, 1])],
      }
      const fields = materialFieldsOf(operation)
      Object.assign(entry, fields)
      if (operation.blocksMovement === true) entry.blocksMovement = true
      full.additions.push(entry)
      applied = true
    } else if (operation.op === 'setCollider') {
      if (operation.target === 'bounds') {
        if (operation.blocksMovement) {
          full.colliders.bounds = true
          full.colliders.parts = {}
        } else {
          full.colliders.bounds = false
        }
        applied = true
      } else {
        const addition = findAddition(operation.partId)
        if (addition) {
          if (operation.blocksMovement) addition.blocksMovement = true
          else delete addition.blocksMovement
          applied = true
        } else if (findBasePart(operation.partId)) {
          if (operation.blocksMovement) {
            full.colliders.parts[operation.partId] = true
            full.colliders.bounds = false
          } else {
            delete full.colliders.parts[operation.partId]
          }
          applied = true
        } else {
          warnings.push(`setCollider 目标不存在：${operation.partId}`)
        }
      }
    }
    if (applied) appliedOperations.push(operation)
  }
  return {
    edits: normalizeSandboxGlbEdits(full),
    appliedCount: appliedOperations.length,
    appliedOperations,
    warnings,
  }
}

export function describeGlbAiOperation(operation) {
  if (!operation || typeof operation !== 'object') return ''
  if (operation.op === 'setMaterial') {
    const target = operation.materialId || operation.partId || '整体'
    const details = []
    if (operation.color) details.push(`颜色 ${operation.color}`)
    if (operation.roughness != null) details.push(`粗糙度 ${operation.roughness}`)
    if (operation.metalness != null) details.push(`金属度 ${operation.metalness}`)
    if (operation.opacity != null) details.push(`不透明度 ${operation.opacity}`)
    return `设置材质（${target}）：${details.join('，')}`
  }
  if (operation.op === 'setVisibility') return `${operation.visible ? '显示' : '隐藏'}部件：${operation.partId}`
  if (operation.op === 'setTransform') {
    const parts = []
    if (operation.position) parts.push('位置')
    if (operation.rotation) parts.push('旋转')
    if (operation.scale) parts.push('缩放')
    return `调整部件变换（${operation.partId}）：${parts.join('/')}`
  }
  if (operation.op === 'deletePart') return `删除部件：${operation.partId}`
  if (operation.op === 'duplicatePart') return `复制部件：${operation.partId}${operation.name ? ` → ${operation.name}` : ''}`
  if (operation.op === 'addPrimitive') {
    const dims = operation.dimensions || {}
    const size = operation.shape === 'box'
      ? `${dims.width}×${dims.height}×${dims.depth} m`
      : operation.shape === 'sphere'
        ? `半径 ${dims.radius} m`
        : `半径 ${dims.radiusTop ?? dims.radius ?? dims.radiusBottom}–${dims.radiusBottom ?? dims.radius ?? dims.radiusTop} m · 高 ${dims.height} m`
    return `新增部件「${operation.name}」（${operation.shape}，${size}）`
  }
  if (operation.op === 'setCollider') {
    return `碰撞阻挡（${operation.target === 'bounds' ? '整模包围盒' : operation.partId}）：${operation.blocksMovement ? '开启' : '关闭'}`
  }
  return ''
}

export function buildGlbAiVisualQcPayload({
  instruction = '',
  screenshots = [],
  baselineScreenshots = [],
  referenceImageDataUrl = '',
  plan = null,
  planSummary = '',
} = {}) {
  const normalizeShots = (list) => (Array.isArray(list) ? list : [])
    .filter(shot => shot && isValidGlbImageDataUrl(shot.imageDataUrl))
    .slice(0, 4)
    .map(shot => ({ label: cleanText(shot.label, 40) || 'view', imageDataUrl: shot.imageDataUrl.trim() }))
  const shots = normalizeShots(screenshots)
  if (!shots.length) throw new Error('缺少可送检的 GLB 渲染截图，无法执行视觉质检')
  const baseline = normalizeShots(baselineScreenshots)
  const text = cleanText(instruction, 4000)
  const payload = {
    prompt: 'GLB 模型 AI 编辑视觉质检：' + text,
    objectType: 'GLB 模型',
    screenshots: shots,
    regression: {
      instruction: text,
      ...(isPlainObject(plan) && typeof plan.expectedVisualChange === 'string'
        ? { expectedVisualChange: cleanText(plan.expectedVisualChange, 600) }
        : {}),
      ...(cleanText(planSummary, 1500) ? { planSummary: cleanText(planSummary, 1500) } : {}),
    },
  }
  if (baseline.length) payload.baselineScreenshots = baseline
  if (isValidGlbImageDataUrl(referenceImageDataUrl)) payload.referenceImageDataUrl = referenceImageDataUrl.trim()
  return payload
}

async function postJson({ apiBase, path, body, devUserId = '', fetchImpl, fallbackMessage }) {
  const base = String(apiBase || '').trim().replace(/\/+$/, '')
  if (!base) throw new Error(`${fallbackMessage}：缺少 API 地址`)
  const fetchFn = fetchImpl || globalThis.fetch
  if (typeof fetchFn !== 'function') throw new Error(`${fallbackMessage}：当前环境不支持网络请求`)
  const headers = { 'Content-Type': 'application/json' }
  if (typeof devUserId === 'string' && devUserId.trim()) headers['X-Dev-User-Id'] = devUserId.trim()
  let response
  try {
    response = await fetchFn(base + path, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(body || {}),
    })
  } catch (error) {
    throw new Error(`${fallbackMessage}：网络请求失败（${error?.message || '未知错误'}）`)
  }
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const raw = payload?.message ?? payload?.error?.message
    const detail = Array.isArray(raw) ? raw.filter(Boolean).join('；') : raw
    throw new Error(typeof detail === 'string' && detail.trim() ? detail.trim() : `${fallbackMessage}：HTTP ${response.status}`)
  }
  return payload
}

export async function requestGlbAiEdit({ apiBase, devUserId = '', payload, fetchImpl } = {}) {
  const body = await postJson({
    apiBase,
    path: GLB_AI_EDIT_PATH,
    body: payload,
    devUserId,
    fetchImpl,
    fallbackMessage: 'GLB 模型 AI 编辑失败',
  })
  return normalizeGlbAiEditResponse(body?.data || body?.result || body)
}

export async function requestGlbAiVisualQc({ apiBase, devUserId = '', payload, fetchImpl } = {}) {
  const body = await postJson({
    apiBase,
    path: GLB_VISUAL_QC_PATH,
    body: payload,
    devUserId,
    fetchImpl,
    fallbackMessage: '视觉质检失败',
  })
  return body?.data || body?.result || body
}
