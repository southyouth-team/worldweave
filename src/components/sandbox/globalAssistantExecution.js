/**
 * 全局 AI 管理助手的执行链路（可单测，不依赖 Vue 组件）。
 *
 * 支持的统一动作：
 * - modify_model（兼容旧 {targetId, instruction}）：AI 改程序化源码 → Worker 构建验收 → 替换/回滚；
 * - create_asset：服务端生成/入库模型资产（AI/参数化/源码/复用）→ 编辑台 Worker 构建验证；
 * - place_instances：引用资产批量创建实例（显式 placements 或沿路径等距排布），走引擎 addSandboxModel；
 * - duplicate_instances：复制实例（共享 assetRef、独立变换/覆盖），走引擎 addSandboxModel；
 * - transform_instances：引擎 setSandboxModelTransform（同步空间/碰撞/可行走/树批渲染）；
 * - delete_instances：引擎 removeSandboxModel（只删实例，不动共享资产）；
 * - set_instance_override：实例级轻量覆盖（外观/状态/参数），材质变更走实例 override 持久化。
 *
 * 所有动作：操作前采集撤销快照；操作内失败原子回滚；批次部分失败保留结果可重试；整批可撤销。
 */
import * as THREE from 'three'
import { createCapabilityControlDocument } from '../../three/sandbox/capabilityControl.js'
import { executeEditedProceduralModel } from '../../three/sandbox/proceduralModelEdit.js'
import {
  reconcileProceduralParameterValues,
  valuesEqual,
} from '../../three/sandbox/proceduralModelParameterSync.js'
import { canRetryWithDefaultParameters } from '../../three/sandbox/modelEditVerification.js'
import { clonePlacedSandboxModel, disposeSandboxObjectResources } from '../../three/engine/sandboxModelLifecycle.js'
import { applyTextPlates } from '../../three/sandbox/textPlateRuntime.js'
import {
  applyTreeInstanceColliderManifest,
  buildModelFromAssetAsync,
} from '../../sandbox/modelAssets.js'
import {
  ASSISTANT_MAX_INSTANCES_PER_ACTION,
  expandDuplicateSpec,
  expandPlacementSpec,
  expandTransformAssignments,
} from './assistantLayout.js'
import {
  buildCreateRoadPlan,
  buildRoadModelFromSpec,
  buildUpdateRoadPlan,
  readRoadModelState,
  roadTypeLabel,
  validateRoadModel,
} from '../../three/sandbox/roadPlanning.js'

const DEFAULT_API_BASE = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL) || 'http://localhost:3001/api/v1'
const ASSET_PATH = '/assets/sandbox-model-assets'
const assetCache = new Map() // assetId -> asset record

function clonePlainData(value, fallback = null) {
  if (value === undefined || value === null) return fallback
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    return fallback
  }
}

function nowIso() {
  return new Date().toISOString()
}

function normalizeApiBase(apiBase) {
  return String(apiBase || '').trim().replace(/\/+$/, '') || DEFAULT_API_BASE
}

function operationAction(operation) {
  const raw = String(operation?.action || operation?.type || '').trim().toLowerCase()
  if (!raw) return 'modify_model'
  const aliases = {
    modify: 'modify_model',
    edit_model: 'modify_model',
    create: 'create_asset',
    generate_asset: 'create_asset',
    place: 'place_instances',
    instantiate: 'place_instances',
    duplicate: 'duplicate_instances',
    copy_instances: 'duplicate_instances',
    transform: 'transform_instances',
    move_instances: 'transform_instances',
    delete: 'delete_instances',
    remove_instances: 'delete_instances',
    override_instance: 'set_instance_override',
    update_instance: 'set_instance_override',
    road: 'create_road',
    add_road: 'create_road',
    draw_road: 'create_road',
    place_road: 'create_road',
    make_road: 'create_road',
    generate_road: 'create_road',
    build_road: 'create_road',
    edit_road: 'update_road',
    modify_road: 'update_road',
    reshape_road: 'update_road',
    road_update: 'update_road',
    change_road: 'update_road',
  }
  return aliases[raw] || raw
}

function operationTargetIds(operation) {
  if (Array.isArray(operation?.target?.ids)) return operation.target.ids.map(String).filter(Boolean)
  if (Array.isArray(operation?.targetIds)) return operation.targetIds.map(String).filter(Boolean)
  if (typeof operation?.targetId === 'string' && operation.targetId) return [operation.targetId]
  return []
}

function operationFromAction(operation) {
  return String(operation?.target?.fromAction || '').trim()
}

function operationParams(operation) {
  return operation?.params && typeof operation.params === 'object' && !Array.isArray(operation.params)
    ? operation.params
    : {}
}

function operationLabel(operation) {
  const action = operationAction(operation)
  const labels = {
    modify_model: '修改程序化模型',
    create_asset: '生成模型资产',
    place_instances: '批量放置实例',
    duplicate_instances: '复制实例',
    transform_instances: '变换实例',
    delete_instances: '删除实例',
    set_instance_override: '设置实例覆盖',
    query_scene: '查询场景',
    create_road: '新建道路',
    update_road: '修改道路',
  }
  return labels[action] || action
}

function operationSummary(operation) {
  const action = operationAction(operation)
  const params = operationParams(operation)
  if (typeof operation?.summary === 'string' && operation.summary.trim()) return operation.summary.trim()
  if (action === 'modify_model') {
    return String(operation?.instruction || params.instruction || operation?.reason || '修改程序化模型源码').slice(0, 160)
  }
  if (action === 'create_asset') return '生成模型资产' + (params.name ? '「' + params.name + '」' : '')
  if (action === 'place_instances') return '批量放置实例' + (params.assetId ? '（' + params.assetId.slice(0, 24) + '）' : '')
  if (action === 'delete_instances') return '删除 ' + operationTargetIds(operation).length + ' 个实例'
  if (action === 'create_road') return '新建' + roadTypeLabel(params.roadType) + '道路' + (params.name ? '「' + params.name + '」' : '')
  if (action === 'update_road') return '修改道路' + (operationTargetIds(operation)[0] ? '（' + operationTargetIds(operation)[0] + '）' : '')
  return operationLabel(operation)
}

function actionAssetRef(asset) {
  return {
    assetId: String(asset.assetId),
    hash: String(asset.hash),
    version: Number(asset.version) || 1,
    ...(asset.assetType ? { assetType: String(asset.assetType) } : {}),
  }
}

/** 读取单个资产记录（优先内存缓存 / 测试注入的 assetLoader）。 */
export async function loadGlobalAssistantAsset(assetId, { apiBase = DEFAULT_API_BASE, assetLoader = null, fetchImpl = null } = {}) {
  const id = String(assetId || '').trim()
  if (!id) throw new Error('缺少模型资产 ID')
  if (assetCache.has(id)) return assetCache.get(id)
  if (typeof assetLoader === 'function') {
    const loaded = await assetLoader(id)
    if (loaded?.assetId) {
      assetCache.set(id, loaded)
      return loaded
    }
    throw new Error('模型资产不存在或无法加载：' + id)
  }
  const fetchFn = fetchImpl || (typeof fetch === 'function' ? fetch : null)
  if (!fetchFn) throw new Error('当前环境无法读取模型资产：' + id)
  const response = await fetchFn(normalizeApiBase(apiBase) + ASSET_PATH + '/' + encodeURIComponent(id), {
    headers: { Accept: 'application/json' },
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(payload?.message || ('读取模型资产失败：HTTP ' + response.status))
  }
  const asset = payload?.asset || payload
  if (!asset?.assetId || !asset?.hash) throw new Error('模型资产数据无效：' + id)
  assetCache.set(id, asset)
  return asset
}

export function clearGlobalAssistantAssetCache() {
  assetCache.clear()
}

async function defaultAssetBuilder(asset, entry, { apiBase } = {}) {
  const built = await buildModelFromAssetAsync(THREE, asset, entry, {
    apiBase: normalizeApiBase(apiBase),
    treeProxy: false,
  })
  return built?.model || built
}

async function buildAssetModel(asset, entry, options = {}) {
  const builder = typeof options.assetBuilder === 'function' ? options.assetBuilder : defaultAssetBuilder
  const model = await builder(asset, entry, { apiBase: normalizeApiBase(options.apiBase) })
  if (!model?.isObject3D) throw new Error('模型资产构建结果不是有效 3D 模型')
  return model
}

function ensureAssetInstanceMetadata(model, asset, assetRef, entry) {
  if (!model.userData) model.userData = {}
  const entryOverrides = entry?.overrides && typeof entry.overrides === 'object' ? entry.overrides : {}
  const hasOverrideObject = Boolean(entryOverrides.object)
  model.userData = {
    ...model.userData,
    assetInstance: true,
    assetRef: clonePlainData(assetRef),
    assetId: String(asset.assetId),
    ...(asset.assetType ? { assetType: String(asset.assetType) } : {}),
    assetInstanceOverrides: model.userData.assetInstanceOverrides && typeof model.userData.assetInstanceOverrides === 'object'
      ? model.userData.assetInstanceOverrides
      : {},
    assetInstanceOverride: model.userData.assetInstanceOverride === true || hasOverrideObject,
  }
  return model
}

function validateAssetTemplate(model, { assetName = '模型资产', maxDimension = 2000 } = {}) {
  const warnings = []
  model.updateMatrixWorld?.(true)
  const box = new THREE.Box3().setFromObject(model)
  if (box.isEmpty()) throw new Error('模型资产构建结果没有可用几何体（包围盒为空）')
  const size = box.getSize(new THREE.Vector3())
  if (![size.x, size.y, size.z].every(Number.isFinite)) throw new Error('模型资产几何尺寸包含非有限数值')
  if (size.x <= 0 && size.y <= 0 && size.z <= 0) throw new Error('模型资产几何尺寸为 0')
  if (size.x > maxDimension || size.y > maxDimension || size.z > maxDimension) {
    throw new Error('模型资产尺寸过大（' + Math.round(Math.max(size.x, size.y, size.z)) + 'm > ' + maxDimension + 'm）')
  }
  if (size.x > 200 || size.z > 200) {
    warnings.push('资产「' + assetName + '」平面尺寸约 ' + Math.round(size.x) + '×' + Math.round(size.z) + 'm，可能不适合作为重复实例')
  }
  return { size: { width: size.x, height: size.y, depth: size.z }, warnings }
}

async function ensureAssetTemplate(asset, context, options = {}) {
  const assetId = String(asset.assetId)
  if (context.assetTemplates.has(assetId)) return context.assetTemplates.get(assetId)
  const ref = actionAssetRef(asset)
  const assetName = String(asset.metadata?.name || asset.metadata?.title || assetId)
  const entry = {
    id: 'template-' + assetId.slice(0, 20),
    name: assetName,
    assetRef: ref,
    object: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  }
  const template = await buildAssetModel(asset, entry, options)
  ensureAssetInstanceMetadata(template, asset, ref, entry)
  const validation = validateAssetTemplate(template, { assetName })
  const record = { asset, template, assetRef: ref, validation }
  context.assetTemplates.set(assetId, record)
  context.assetsById.set(assetId, record)
  return record
}

function resolveAssetFromContext(assetIdInput, context, operation) {
  const assetId = String(assetIdInput || '').trim()
  if (!assetId) return null
  if (context.assetsById.has(assetId)) return context.assetsById.get(assetId)
  if (context.assetsByAlias.has(assetId)) return context.assetsByAlias.get(assetId)
  const resolved = operation?.resolvedAssetId ? String(operation.resolvedAssetId) : ''
  if (resolved && context.assetsById.has(resolved)) return context.assetsById.get(resolved)
  return null
}

function resolveRuntimeTargetIds(operation, context) {
  const ids = operationTargetIds(operation)
  if (ids.length) return ids
  if (Array.isArray(operation?.resolvedTargetIds) && operation.resolvedTargetIds.length) {
    return operation.resolvedTargetIds.map(String).filter(Boolean)
  }
  const fromAction = operationFromAction(operation)
  if (fromAction) {
    const produced = context.createdIdsByAction.get(fromAction)
    if (Array.isArray(produced) && produced.length) return produced.slice()
  }
  return []
}

function placementToEntryTransform(placement) {
  const rotation = placement.rotation && typeof placement.rotation === 'object'
    ? {
        x: Number(placement.rotation.x) || 0,
        y: Number(placement.rotY ?? placement.rotation.y ?? 0) || 0,
        z: Number(placement.rotation.z) || 0,
      }
    : { x: 0, y: Number(placement.rotY) || 0, z: 0 }
  return {
    position: [
      Number(placement.position?.x) || 0,
      Number(placement.position?.y) || 0,
      Number(placement.position?.z) || 0,
    ],
    rotation: [rotation.x, rotation.y, rotation.z],
    scale: [
      Number(placement.scale?.x ?? 1),
      Number(placement.scale?.y ?? 1),
      Number(placement.scale?.z ?? 1),
    ],
  }
}

function applyTransformToModel(model, transform) {
  const position = transform?.position || { x: 0, y: 0, z: 0 }
  const rotation = transform?.rotation || { x: 0, y: 0, z: 0 }
  const scale = transform?.scale || { x: 1, y: 1, z: 1 }
  model.position.set(Number(position.x) || 0, Number(position.y) || 0, Number(position.z) || 0)
  model.rotation.set(Number(rotation.x) || 0, Number(rotation.y) || 0, Number(rotation.z) || 0)
  model.scale.set(Number(scale.x) || 0, Number(scale.y) || 0, Number(scale.z) || 0)
  model.updateMatrixWorld?.(true)
}

function captureTransform(model) {
  return {
    position: {
      x: model.position?.x || 0,
      y: model.position?.y || 0,
      z: model.position?.z || 0,
    },
    rotation: {
      x: model.rotation?.x || 0,
      y: model.rotation?.y || 0,
      z: model.rotation?.z || 0,
    },
    scale: {
      x: model.scale?.x ?? 1,
      y: model.scale?.y ?? 1,
      z: model.scale?.z ?? 1,
    },
  }
}

function pointToSegmentDistance(px, pz, ax, az, bx, bz) {
  const dx = bx - ax
  const dz = bz - az
  const lengthSq = dx * dx + dz * dz
  if (lengthSq <= 1e-9) return Math.hypot(px - ax, pz - az)
  let t = ((px - ax) * dx + (pz - az) * dz) / lengthSq
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t))
}

function pointInBounds(x, z, bounds) {
  if (!bounds) return false
  return x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ
}

/**
 * 执行后静态校验：越界/覆盖关键对象（建筑/校门/道路）给出警告；超出边界安全余量时整动作拒绝。
 */
function validatePlacementPlacementWarnings(placements, { sceneBounds = null, sceneObjects = [], excludeIds = [] } = {}) {
  const warnings = []
  if (!placements.length) return warnings
  const exclude = new Set(excludeIds.map(String))
  if (sceneBounds && [sceneBounds.minX, sceneBounds.maxX, sceneBounds.minZ, sceneBounds.maxZ].every(value => Number.isFinite(Number(value)))) {
    const margin = 300
    const hard = {
      minX: Number(sceneBounds.minX) - margin,
      maxX: Number(sceneBounds.maxX) + margin,
      minZ: Number(sceneBounds.minZ) - margin,
      maxZ: Number(sceneBounds.maxZ) + margin,
    }
    let outsideCount = 0
    let maxOutside = 0
    let hardCount = 0
    for (const placement of placements) {
      const x = Number(placement.position?.x) || 0
      const z = Number(placement.position?.z) || 0
      if (x < hard.minX || x > hard.maxX || z < hard.minZ || z > hard.maxZ) {
        hardCount += 1
        continue
      }
      const dx = Math.max(Number(sceneBounds.minX) - x, 0, x - Number(sceneBounds.maxX))
      const dz = Math.max(Number(sceneBounds.minZ) - z, 0, z - Number(sceneBounds.maxZ))
      const out = Math.hypot(dx, dz)
      if (out > 0.5) {
        outsideCount += 1
        maxOutside = Math.max(maxOutside, out)
      }
    }
    if (hardCount > 0) {
      throw new Error('有 ' + hardCount + ' 个实例位置超出场景边界安全范围，已取消该动作（未创建任何实例）')
    }
    if (outsideCount > 0) {
      warnings.push(outsideCount + ' 个实例中心超出校园内容边界约 ' + Math.max(1, Math.round(maxOutside)) + 'm，请检查是否在预期范围内')
    }
  }
  const list = Array.isArray(sceneObjects) ? sceneObjects : []
  const buildings = list.filter(item => item && item.bounds && !exclude.has(String(item.id))
    && (item.category === 'building' || item.isGate === true))
  const gates = list.filter(item => item && item.isGate && !exclude.has(String(item.id)))
  const roads = list.filter(item => item && item.category === 'road' && item.path?.points?.length >= 2 && !exclude.has(String(item.id)))
  let buildingHits = 0
  let gateHits = 0
  let roadHits = 0
  for (const placement of placements) {
    const x = Number(placement.position?.x) || 0
    const z = Number(placement.position?.z) || 0
    for (const item of buildings) {
      if (pointInBounds(x, z, item.bounds)) {
        if (item.isGate) gateHits += 1
        else buildingHits += 1
        break
      }
    }
    for (const gate of gates) {
      if (pointInBounds(x, z, gate.bounds)) {
        // 建筑遍历已统计 gate 的跳过重复计数
        if (!buildings.includes(gate)) gateHits += 1
        break
      }
    }
    for (const road of roads) {
      const halfWidth = Math.max(1, Number(road.path.width || road.width) / 2 || 2)
      const points = road.path.points
      let hit = false
      for (let index = 1; index < points.length; index += 1) {
        const distance = pointToSegmentDistance(x, z, points[index - 1].x, points[index - 1].z, points[index].x, points[index].z)
        if (distance < halfWidth * 0.75) {
          hit = true
          break
        }
      }
      if (hit) {
        roadHits += 1
        break
      }
    }
  }
  if (buildingHits > 0) warnings.push(buildingHits + ' 个实例中心落在建筑范围内，可能与建筑重叠/穿模，请检查位置')
  if (gateHits > 0) warnings.push(gateHits + ' 个实例中心落在校门/出入口范围内，请确认是否需要留出通行缺口')
  if (roadHits > 0) warnings.push(roadHits + ' 个实例中心落在道路路面范围内，请检查是否应放在道路内侧偏移位置')
  return warnings
}

function failOutcome(action, targetId, targetName, error, extra = {}) {
  return {
    result: {
      targetId,
      targetName,
      action,
      success: false,
      status: 'failed',
      error,
      ...extra,
    },
    snapshot: null,
    applied: false,
    replacement: null,
  }
}

async function yieldToHost() {
  await new Promise(resolve => setTimeout(resolve, 0))
}

// ---- modify_model（保留原有程序化源码修改与验收/回滚逻辑） ----
async function buildGlobalAssistantReplacement({
  result,
  current,
  userData,
  targetId,
  instruction,
  previousDefinitions,
  previousValues,
  previousControl,
  executeSource,
  resetToDefaults,
}) {
  const built = await executeEditedProceduralModel({
    source: result.generatedCode,
    result,
    currentUserData: userData,
    previousDefinitions,
    previousValues,
    explicitValues: {},
    resetToDefaults,
    capabilityControlDocument: previousControl,
    executeSource,
  })
  const replacement = built.replacement
  const definitions = built.definitions
  const manifest = built.manifest || {
    version: 1,
    parameters: definitions,
    capabilities: built.environmentBindings?.length ? { environmentBindings: built.environmentBindings } : {},
  }
  const timestamp = nowIso()
  replacement.userData = {
    ...userData,
    ...(replacement.userData || {}),
    sandboxModelId: targetId,
    proceduralModelSource: result.generatedCode,
    proceduralModelParameters: definitions,
    proceduralModelParts: built.parts,
    proceduralModelEnvironmentBindings: built.environmentBindings,
    proceduralModelCapabilityManifest: manifest,
    proceduralModelCapabilityControlDocument: replacement.userData?.proceduralModelCapabilityControlDocument
      || createCapabilityControlDocument({ manifest, previousDocument: previousControl }),
    proceduralModelParameterValues: built.values,
    proceduralModelConfig: { ...(userData.proceduralModelConfig || {}), updatedAt: timestamp },
    proceduralModelChatHistory: [
      ...(Array.isArray(userData.proceduralModelChatHistory) ? userData.proceduralModelChatHistory : []),
      { id: 'global-' + Date.now() + '-user', role: 'user', text: instruction, at: timestamp },
      {
        id: 'global-' + Date.now() + '-assistant',
        role: 'assistant',
        text: result.changeSummary || '全局 AI 已完成模型修改',
        at: timestamp,
      },
    ],
  }
  replacement.name = current.name
  replacement.position.set(current.position.x, current.position.y, current.position.z)
  replacement.quaternion.set(current.quaternion.x, current.quaternion.y, current.quaternion.z, current.quaternion.w)
  replacement.scale.set(current.scale.x, current.scale.y, current.scale.z)
  replacement.updateMatrixWorld(true)
  return built
}

async function executeModifyOperation(operation, { engine, requestModification, executeSource } = {}) {
  const targetId = operationTargetIds(operation)[0] || String(operation?.targetId || '')
  const params = operationParams(operation)
  const current = engine?.getSandboxModel?.(targetId)
  const userData = current?.userData || {}
  const source = typeof userData.proceduralModelSource === 'string' ? userData.proceduralModelSource : ''
  const targetName = current?.name || operation?.targetName || targetId
  const instruction = String(operation?.instruction || params.instruction || '').trim()
  const fail = (error, verification = null) => ({
    result: {
      targetId,
      targetName,
      action: 'modify_model',
      success: false,
      status: 'failed',
      error,
      verification,
    },
    snapshot: null,
    applied: false,
    replacement: null,
  })
  if (!current || !source || !targetId || !instruction) {
    return fail('目标已不存在或不具备可编辑程序化源码')
  }
  const beforeState = typeof engine.captureSandboxModelVerificationState === 'function'
    ? engine.captureSandboxModelVerificationState(targetId)
    : null
  const snapshot = {
    type: 'modify_model',
    id: targetId,
    name: current.name,
    userData: clonePlainData(userData, {}),
    position: { x: current.position.x, y: current.position.y, z: current.position.z },
    quaternion: { x: current.quaternion.x, y: current.quaternion.y, z: current.quaternion.z, w: current.quaternion.w },
    scale: { x: current.scale.x, y: current.scale.y, z: current.scale.z },
    modelState: beforeState?.model || null,
  }

  try {
    const previousValues = { ...(userData.proceduralModelParameterValues || {}) }
    const previousDefinitions = Array.isArray(userData.proceduralModelParameters)
      ? userData.proceduralModelParameters
      : (Array.isArray(userData.proceduralModelCapabilityManifest?.parameters)
        ? userData.proceduralModelCapabilityManifest.parameters
        : [])
    const previousControl = userData.proceduralModelCapabilityControlDocument || null
    const result = await requestModification({
      targetId,
      source,
      instruction,
      objectType: userData.proceduralModelConfig?.objectType || '独立 3D 模型',
      parameters: previousDefinitions,
      parameterValues: previousValues,
      parts: userData.proceduralModelParts || [],
      environmentBindings: userData.proceduralModelEnvironmentBindings || [],
      modelCapabilityManifest: userData.proceduralModelCapabilityManifest || null,
      geometryDiagnostics: userData.proceduralModelGeometryDiagnostics || null,
    })
    if (!result || typeof result.generatedCode !== 'string' || !result.generatedCode.trim()) {
      throw new Error('AI 未返回可用模型源码')
    }

    const build = resetToDefaults => buildGlobalAssistantReplacement({
      result,
      current,
      userData,
      targetId,
      instruction,
      previousDefinitions,
      previousValues,
      previousControl,
      executeSource,
      resetToDefaults,
    })
    const replaceWith = built => engine.replaceSandboxModelVerified(targetId, built.replacement, {
      name: current.name,
      instruction,
      changeSummary: result.changeSummary || '',
      beforeState,
    })

    let built = await build(false)
    let outcome = replaceWith(built)
    if (!outcome?.ok && canRetryWithDefaultParameters(outcome?.report)) {
      const defaults = reconcileProceduralParameterValues({
        previousDefinitions,
        previousValues,
        nextDefinitions: built.definitions,
        explicitValues: {},
        resetToDefaults: true,
      })
      if (!valuesEqual(defaults.values, built.values)) {
        const retried = await build(true)
        const retryOutcome = replaceWith(retried)
        if (retryOutcome?.ok) {
          built = retried
          outcome = retryOutcome
        } else {
          outcome = retryOutcome?.ok === false
            ? retryOutcome
            : { ok: false, status: 'failed', error: retryOutcome?.error || outcome?.error || '模型替换后验收失败，已恢复原模型', report: outcome?.report || null, verification: retryOutcome?.verification || outcome?.verification || null }
        }
      }
    }
    if (!outcome?.ok) {
      const error = outcome?.error || '模型替换后验收失败，已恢复原模型'
      return fail(error, outcome?.verification || null)
    }
    const committed = engine.getSandboxModel?.(targetId) || built.replacement
    const status = outcome.status === 'pending' ? 'pending' : 'success'
    return {
      result: {
        targetId,
        targetName,
        action: 'modify_model',
        success: status === 'success',
        status,
        error: '',
        pendingReason: status === 'pending'
          ? (outcome.report?.summary || '修改已应用，待视觉验收')
          : '',
        verification: outcome.verification || null,
      },
      snapshot,
      applied: true,
      replacement: committed,
    }
  } catch (error) {
    return fail(error?.message || '模型修改失败')
  }
}

// ---- create_asset ----
async function executeCreateAssetOperation(operation, { requestAction, assetBuilder, assetLoader, apiBase, context, onNotice } = {}) {
  const opId = String(operation?.id || 'create-asset')
  const params = operationParams(operation)
  const name = String(params.name || operation?.summary || '模型资产')
  if (typeof requestAction !== 'function') {
    return failOutcome('create_asset', opId, name, '缺少服务端动作执行通道，无法生成模型资产')
  }
  try {
    onNotice?.({ message: '正在生成模型资产' + (params.name ? '「' + params.name + '」' : '') + '…' })
    const rawResponse = await requestAction({
      action: 'create_asset',
      id: opId,
      params,
    })
    const response = rawResponse?.asset ? rawResponse : (rawResponse?.data || rawResponse?.result || rawResponse)
    if (!response || response.action && response.action !== 'create_asset') {
      throw new Error('模型资产生成返回无效结果')
    }
    if (response.success === false || response.error) {
      throw new Error(response.error || response.message || '模型资产生成失败')
    }
    let asset = response.asset && typeof response.asset === 'object' ? response.asset : null
    if (!asset && response.assetId) {
      asset = await loadGlobalAssistantAsset(response.assetId, { apiBase, assetLoader })
    }
    if (!asset?.assetId || !asset?.hash || !asset?.assetType || !asset?.payload) {
      throw new Error('服务端未返回完整的模型资产记录')
    }
    assetCache.set(String(asset.assetId), asset)
    const ref = actionAssetRef(asset)
    const assetName = String(asset.metadata?.name || response.name || params.name || asset.assetId)
    // 编辑台 Worker 构建验证：构建失败不进入场景，依赖它的 place 动作会明确失败
    const entry = {
      id: 'validate-' + String(asset.assetId).slice(0, 20),
      name: assetName,
      assetRef: ref,
      object: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
    }
    const template = await buildAssetModel(asset, entry, { assetBuilder, apiBase })
    ensureAssetInstanceMetadata(template, asset, ref, entry)
    const validation = validateAssetTemplate(template, { assetName })
    const record = { asset, template, assetRef: ref, validation, name: assetName, summary: response.summary || '' }
    context.assetsById.set(String(asset.assetId), record)
    context.assetsByAlias.set(opId, record)
    if (params.alias) context.assetsByAlias.set(String(params.alias), record)
    if (params.name) context.assetsByAlias.set(String(params.name), record)
    return {
      result: {
        targetId: opId,
        targetName: assetName,
        action: 'create_asset',
        success: true,
        status: 'success',
        error: '',
        assetId: String(asset.assetId),
        assetRef: ref,
        assetType: asset.assetType,
        summary: response.summary || ('已创建模型资产「' + assetName + '」'),
        warnings: validation.warnings || [],
        deduplicated: response.deduplicated === true,
        verification: { kind: 'asset-build', size: validation.size },
      },
      snapshot: null,
      applied: true,
      replacement: null,
      createdAsset: record,
    }
  } catch (error) {
    return failOutcome('create_asset', opId, name, '模型资产生成失败：' + (error?.message || '未知错误'))
  }
}

// ---- 实例相关公共辅助 ----
function collectCreatedModels(engine, ids) {
  const models = []
  for (const id of ids) {
    const model = engine.getSandboxModel?.(id)
    if (model) models.push({ id, model })
  }
  return models
}

function removeCreatedModels(engine, ids) {
  for (const id of [...ids].reverse()) {
    try {
      engine.removeSandboxModel?.(id)
    } catch {
      // 回滚尽力而为
    }
  }
}

function addInstanceModel(engine, model, { id = null, name, position }) {
  return engine.addSandboxModel(model, {
    ...(id ? { id } : {}),
    name,
    position: { x: position.x, y: position.y, z: position.z },
    select: false,
    deferCallback: true,
  })
}

function prepareClonedModelForEngine(clone, { asset, assetRef, name, placement }) {
  const transform = placementToEntryTransform(placement)
  if (!clone.userData || typeof clone.userData !== 'object') clone.userData = {}
  clone.userData = clonePlainData(clone.userData, {})
  delete clone.userData.sandboxModelId
  delete clone.userData.isSandboxModel
  clone.userData.assetInstance = true
  clone.userData.assetRef = clonePlainData(assetRef)
  clone.userData.assetId = String(asset.assetId)
  if (asset.assetType) clone.userData.assetType = String(asset.assetType)
  clone.userData.assetInstanceOverrides = clone.userData.assetInstanceOverrides && typeof clone.userData.assetInstanceOverrides === 'object'
    ? clone.userData.assetInstanceOverrides
    : {}
  if (clone.userData.assetInstanceOverride !== true) clone.userData.assetInstanceOverride = false
  clone.name = name
  applyTransformToModel(clone, {
    position: { x: transform.position[0], y: transform.position[1], z: transform.position[2] },
    rotation: { x: transform.rotation[0], y: transform.rotation[1], z: transform.rotation[2] },
    scale: { x: transform.scale[0], y: transform.scale[1], z: transform.scale[2] },
  })
  return clone
}

async function executePlaceInstancesOperation(operation, {
  engine,
  assetBuilder,
  assetLoader,
  apiBase,
  context,
  sceneBounds,
  sceneObjects,
  onNotice,
  isCancelled,
} = {}) {
  const opId = String(operation?.id || 'place-instances')
  const params = operationParams(operation)
  const assetKey = String(params.assetId || operation?.assetRef || operation?.target?.assetId || '').trim()
  let placements = []
  let resolvedAssetId = ''
  try {
    if (!assetKey) throw new Error('缺少 assetId')
    const previousResult = context.actionResults.get(assetKey)
    if (previousResult && previousResult.status === 'failed') {
      throw new Error('依赖的 create_asset 动作「' + assetKey + '」失败，无法放置实例')
    }
    placements = expandPlacementSpec(params)
    if (!placements.length) throw new Error('没有可放置的实例')
    if (placements.length > ASSISTANT_MAX_INSTANCES_PER_ACTION) {
      throw new Error('单次放置实例数超过上限 ' + ASSISTANT_MAX_INSTANCES_PER_ACTION)
    }
    const warnings = validatePlacementPlacementWarnings(placements, { sceneBounds, sceneObjects })
    if (placements.length > 300) {
      warnings.push('本次将创建 ' + placements.length + ' 个实例，数量较大可能影响渲染性能；建议增大墙段长度/间距或拆分为多个批次')
    }
    const resolved = resolveAssetFromContext(assetKey, context, operation)
    let record = resolved
    if (!record) {
      const hintId = String(operation?.resolvedAssetId || '').trim()
      let fetchId = ''
      if (assetKey.startsWith('sma_')) fetchId = assetKey
      else if (hintId) fetchId = hintId
      if (!fetchId) {
        throw new Error('依赖的模型资产未创建成功或不存在：' + assetKey)
      }
      const asset = await loadGlobalAssistantAsset(fetchId, { apiBase, assetLoader })
      assetCache.set(String(asset.assetId), asset)
      context.assetsById.set(String(asset.assetId), { asset })
      record = await ensureAssetTemplate(asset, context, { assetBuilder, apiBase })
    } else if (!record.template) {
      record = await ensureAssetTemplate(record.asset, context, { assetBuilder, apiBase })
    }
    resolvedAssetId = String(record.asset.assetId)
    const asset = record.asset
    const assetRef = record.assetRef || actionAssetRef(asset)
    const template = record.template
    const assetName = String(record.name || asset.metadata?.name || asset.metadata?.title || params.namePrefix || '实例')
    const namePrefix = String(params.namePrefix || assetName)
    const createdIds = []
    const createdModels = []
    try {
      for (let index = 0; index < placements.length; index += 1) {
        if (typeof isCancelled === 'function' && isCancelled()) throw new Error('已取消执行')
        const placement = placements[index]
        const name = String(placement.name || (namePrefix + ' ' + (index + 1))).slice(0, 120)
        let clone
        if (typeof template.clone === 'function') {
          clone = clonePlacedSandboxModel(template)
        } else {
          clone = template
        }
        prepareClonedModelForEngine(clone, { asset, assetRef, name, placement })
        const position = clone.position || placement.position
        let addedId
        try {
          addedId = addInstanceModel(engine, clone, { name, position: { x: position.x, y: position.y, z: position.z } })
        } catch (error) {
          try { disposeSandboxObjectResources(clone) } catch { /* ignore */ }
          throw error
        }
        createdIds.push(String(addedId))
        createdModels.push({ id: String(addedId), model: engine.getSandboxModel?.(addedId) || clone })
        if (index % 25 === 24) {
          onNotice?.({ message: '正在创建实例 ' + (index + 1) + ' / ' + placements.length + '…' })
          await yieldToHost()
        }
      }
    } catch (error) {
      removeCreatedModels(engine, createdIds)
      throw error
    }
    engine.notifySandboxModelsChange?.()
    const result = {
      targetId: createdIds[0] || opId,
      targetIds: createdIds,
      targetName: String(operation?.summary || ('放置 ' + createdIds.length + ' 个实例')).slice(0, 160),
      action: 'place_instances',
      success: true,
      status: 'success',
      error: '',
      createdIds,
      count: createdIds.length,
      assetId: resolvedAssetId,
      resolvedAssetId,
      summary: operation?.summary || ('已放置 ' + createdIds.length + ' 个实例'),
      warnings,
    }
    return {
      result,
      snapshot: { type: 'instances-created', ids: createdIds, name: result.targetName },
      applied: true,
      replacement: createdModels[0]?.model || null,
      createdModels,
    }
  } catch (error) {
    const resolvedHint = resolvedAssetId || String(operation?.resolvedAssetId || '')
    return failOutcome('place_instances', opId, String(operation?.summary || '批量放置实例'), error?.message || '批量放置失败', {
      ...(resolvedHint ? { resolvedAssetId: resolvedHint } : {}),
    })
  }
}

// ---- duplicate_instances ----
function cloneSourceModelForDuplicate(engine, sourceId, sourceModel, copy, index, params) {
  const sourceData = sourceModel.userData && typeof sourceModel.userData === 'object' ? sourceModel.userData : {}
  const isTreeProxy = sourceData.referenceTreeProxy === true && sourceData.referenceTreeRecipe
  let clone
  if (isTreeProxy) {
    clone = clonePlacedSandboxModel(sourceModel)
    clone.userData = clonePlainData(sourceData, {})
    delete clone.userData.sandboxModelId
    delete clone.userData.isSandboxModel
    clone.userData.referenceTreeProxy = true
    // 树的顶点/实例几何按根节点缩放还原，复制后保留同一资产引用与树批渲染
    if (clone.userData.assetInstance === true && clone.userData.assetRef) {
      clone.userData.assetInstance = true
      clone.userData.assetRef = clonePlainData(sourceData.assetRef)
      clone.userData.assetInstanceOverrides = clonePlainData(sourceData.assetInstanceOverrides || {}, {})
    }
  } else {
    clone = clonePlacedSandboxModel(sourceModel)
    clone.userData = clonePlainData(sourceData, {})
    delete clone.userData.sandboxModelId
    delete clone.userData.isSandboxModel
    for (const key of [
      'referenceFeatureId', 'referenceFeatureOverrideMode', 'referenceFeatureName', 'referenceFeaturePrompt',
      'referenceFeatureAuto', 'indoorEntrance', 'referenceTreeProxy', 'referenceTreeRecipe', 'referenceFeatureInfo',
    ]) {
      delete clone.userData[key]
    }
    if (sourceData.assetInstance === true && sourceData.assetRef) {
      clone.userData.assetInstance = true
      clone.userData.assetRef = clonePlainData(sourceData.assetRef)
      clone.userData.assetId = sourceData.assetId || sourceData.assetRef.assetId
      if (sourceData.assetType) clone.userData.assetType = sourceData.assetType
      clone.userData.assetInstanceOverrides = clonePlainData(sourceData.assetInstanceOverrides || {}, {})
      clone.userData.assetInstanceOverride = sourceData.assetInstanceOverride === true
      if (sourceData.assetFeatureGeometry) clone.userData.assetFeatureGeometry = clonePlainData(sourceData.assetFeatureGeometry)
      if (sourceData.assetRecipe) clone.userData.assetRecipe = clonePlainData(sourceData.assetRecipe)
      if (sourceData.referenceTreeDimensions) clone.userData.referenceTreeDimensions = clonePlainData(sourceData.referenceTreeDimensions)
    }
  }
  const name = String(copy.name || (sourceModel.name + (params.nameSuffix !== undefined ? String(params.nameSuffix) : ' 副本') + ' ' + (index + 1))).slice(0, 120)
  applyTransformToModel(clone, copy)
  clone.name = name
  if (isTreeProxy || clone.userData.referenceTreeProxy === true) {
    const scaleX = Math.abs(Number(clone.scale?.x) || 1)
    const scaleY = Math.abs(Number(clone.scale?.y) || 1)
    const hasNormalizedAssetGeometry = sourceData.assetInstance === true && sourceData.referenceTreeDimensions
    const dimensions = hasNormalizedAssetGeometry
      ? { crownRadiusM: scaleX, heightM: scaleY }
      : {
          crownRadiusM: Number(clone.userData.treeCrownRadiusM ?? clone.userData.referenceTreeDimensions?.crownRadiusM ?? scaleX) || 1,
          heightM: Number(clone.userData.treeHeightM ?? clone.userData.referenceTreeDimensions?.heightM ?? scaleY) || 1,
        }
    try {
      applyTreeInstanceColliderManifest(clone, dimensions)
      clone.userData.treeCrownRadiusM = dimensions.crownRadiusM
      clone.userData.treeHeightM = dimensions.heightM
    } catch {
      // 碰撞声明换算失败不阻塞复制，引擎会按默认碰撞注册
    }
  }
  clone.updateMatrixWorld?.(true)
  return { clone, isTreeProxy }
}

async function executeDuplicateInstancesOperation(operation, {
  engine,
  context,
  sceneBounds,
  sceneObjects,
  onNotice,
  isCancelled,
} = {}) {
  const opId = String(operation?.id || 'duplicate-instances')
  const params = operationParams(operation)
  try {
    const targetIds = resolveRuntimeTargetIds(operation, context)
    if (!targetIds.length) {
      const fromAction = operationFromAction(operation)
      throw new Error(fromAction ? '前序动作「' + fromAction + '」未创建可用实例或执行失败，无法复制' : '缺少要复制的源实例')
    }
    const sources = targetIds.map(id => ({ id, model: engine.getSandboxModel?.(id) }))
    const missing = sources.filter(item => !item.model).map(item => item.id)
    if (missing.length) throw new Error('源实例不存在：' + missing.slice(0, 5).join('、'))
    const planned = []
    for (const source of sources) {
      const copies = expandDuplicateSpec(source.model, params, { sourceName: source.model.name })
      for (const copy of copies) planned.push({ source, copy })
      if (planned.length > ASSISTANT_MAX_INSTANCES_PER_ACTION) {
        throw new Error('复制实例总数超过单动作上限 ' + ASSISTANT_MAX_INSTANCES_PER_ACTION + '；请拆分动作')
      }
    }
    if (!planned.length) throw new Error('没有需要复制的实例')
    const copyPlacements = planned.map(item => ({ position: item.copy.position }))
    const warnings = validatePlacementPlacementWarnings(copyPlacements, {
      sceneBounds,
      sceneObjects,
      excludeIds: targetIds,
    })
    if (planned.length > 300) {
      warnings.push('本次将复制 ' + planned.length + ' 个实例，数量较大可能影响渲染性能；建议拆分批次')
    }
    const createdIds = []
    const createdModels = []
    let hasTreeProxy = false
    try {
      for (let index = 0; index < planned.length; index += 1) {
        if (typeof isCancelled === 'function' && isCancelled()) throw new Error('已取消执行')
        const { source, copy } = planned[index]
        const built = cloneSourceModelForDuplicate(engine, source.id, source.model, copy, index, params)
        hasTreeProxy = hasTreeProxy || built.isTreeProxy
        const position = built.clone.position || copy.position
        let addedId
        try {
          addedId = addInstanceModel(engine, built.clone, { name: built.clone.name, position })
        } catch (error) {
          try { disposeSandboxObjectResources(built.clone) } catch { /* ignore */ }
          throw error
        }
        createdIds.push(String(addedId))
        createdModels.push({ id: String(addedId), model: engine.getSandboxModel?.(addedId) || built.clone })
        if (index % 25 === 24) {
          onNotice?.({ message: '正在复制实例 ' + (index + 1) + ' / ' + planned.length + '…' })
          await yieldToHost()
        }
      }
    } catch (error) {
      removeCreatedModels(engine, createdIds)
      throw error
    }
    if (hasTreeProxy) engine.rebuildReferenceTreeBatch?.()
    engine.notifySandboxModelsChange?.()
    const result = {
      targetId: createdIds[0] || opId,
      targetIds: createdIds,
      sourceIds: targetIds,
      targetName: String(operation?.summary || ('复制 ' + createdIds.length + ' 个实例')).slice(0, 160),
      action: 'duplicate_instances',
      success: true,
      status: 'success',
      error: '',
      createdIds,
      count: createdIds.length,
      summary: operation?.summary || ('已复制 ' + createdIds.length + ' 个实例'),
      warnings,
    }
    return {
      result,
      snapshot: { type: 'instances-created', ids: createdIds, name: result.targetName, tree: hasTreeProxy },
      applied: true,
      replacement: createdModels[0]?.model || null,
      createdModels,
    }
  } catch (error) {
    return failOutcome('duplicate_instances', opId, String(operation?.summary || '复制实例'), error?.message || '复制实例失败')
  }
}

// ---- transform_instances ----
async function executeTransformInstancesOperation(operation, { engine, context, sceneBounds, sceneObjects } = {}) {
  const opId = String(operation?.id || 'transform-instances')
  const params = operationParams(operation)
  try {
    const targetIds = resolveRuntimeTargetIds(operation, context)
    if (!targetIds.length) {
      const fromAction = operationFromAction(operation)
      throw new Error(fromAction ? '前序动作「' + fromAction + '」未创建可用实例或执行失败' : '缺少要变换的目标实例')
    }
    if (targetIds.length > 500) throw new Error('单次变换目标数量超过上限 500')
    const targets = targetIds.map(id => ({ id, model: engine.getSandboxModel?.(id) }))
    const missing = targets.filter(item => !item.model).map(item => item.id)
    if (missing.length) throw new Error('目标实例不存在：' + missing.slice(0, 5).join('、'))
    if (typeof engine.setSandboxModelTransform !== 'function') throw new Error('引擎不支持实例变换 API')
    const assignments = expandTransformAssignments(targets, params)
    const priorItems = []
    const warnings = validatePlacementPlacementWarnings(
      assignments.map(item => ({ position: item.position })),
      { sceneBounds, sceneObjects, excludeIds: targetIds },
    )
    const applied = []
    try {
      for (const assignment of assignments) {
        const target = targets.find(item => item.id === assignment.id)
        if (!target?.model) throw new Error('目标实例不存在：' + assignment.id)
        const prior = captureTransform(target.model)
        const ok = engine.setSandboxModelTransform(assignment.id, {
          position: assignment.position,
          rotation: assignment.rotation,
          scale: assignment.scale,
        })
        if (ok === false) throw new Error('引擎拒绝变换目标：' + assignment.id)
        applied.push({ id: assignment.id, prior })
        priorItems.push({
          id: assignment.id,
          name: target.model.name || assignment.name || assignment.id,
          ...prior,
        })
      }
    } catch (error) {
      for (const item of applied.reverse()) {
        try { engine.setSandboxModelTransform(item.id, item.prior) } catch { /* ignore */ }
      }
      throw error
    }
    engine.notifySandboxModelsChange?.()
    const result = {
      targetId: targetIds[0],
      targetIds,
      targetName: String(operation?.summary || ('变换 ' + targetIds.length + ' 个实例')).slice(0, 160),
      action: 'transform_instances',
      success: true,
      status: 'success',
      error: '',
      count: targetIds.length,
      summary: operation?.summary || ('已变换 ' + targetIds.length + ' 个实例'),
      warnings,
    }
    return {
      result,
      snapshot: { type: 'transforms', items: priorItems, name: result.targetName },
      applied: true,
      replacement: null,
    }
  } catch (error) {
    return failOutcome('transform_instances', opId, String(operation?.summary || '变换实例'), error?.message || '变换实例失败')
  }
}

// ---- 快照/恢复 ----
function captureModelSnapshotForRestore(engine, id, nameHint = '') {
  const model = engine.getSandboxModel?.(id)
  if (!model) throw new Error('目标实例不存在')
  const name = model.name || nameHint || id
  const transform = captureTransform(model)
  let serialized = null
  try {
    serialized = typeof engine.serializeSandboxModel === 'function' ? engine.serializeSandboxModel(id) : null
  } catch {
    serialized = null
  }
  if (!serialized && typeof model.toJSON === 'function') serialized = model.toJSON()
  if (serialized && serialized.assetRef && serialized.object && typeof serialized.object === 'object'
    && !serialized.object.object && !serialized.object.metadata && !serialized.object.type) {
    const entry = {
      id: String(id),
      name,
      assetRef: clonePlainData(serialized.assetRef),
      object: clonePlainData(serialized.object),
      ...(serialized.overrides ? { overrides: clonePlainData(serialized.overrides) } : {}),
      ...(serialized.info ? { info: clonePlainData(serialized.info) } : {}),
    }
    return { id: String(id), name, entry, transform }
  }
  if (serialized && typeof serialized === 'object') {
    return {
      id: String(id),
      name,
      entry: { id: String(id), name, object: clonePlainData(serialized) },
      transform,
    }
  }
  throw new Error('无法序列化模型以创建撤销快照：' + id)
}

async function buildModelFromRestoreEntry(item, { assetBuilder, assetLoader, apiBase } = {}) {
  const entry = item.entry || {}
  if (entry.assetRef) {
    const asset = await loadGlobalAssistantAsset(entry.assetRef.assetId, { apiBase, assetLoader })
    assetCache.set(String(asset.assetId), asset)
    const instanceEntry = {
      ...clonePlainData(entry),
      name: item.name || entry.name || '实例',
      object: entry.object || {
        position: [item.transform?.position?.x || 0, item.transform?.position?.y || 0, item.transform?.position?.z || 0],
        rotation: [item.transform?.rotation?.x || 0, item.transform?.rotation?.y || 0, item.transform?.rotation?.z || 0],
        scale: [item.transform?.scale?.x ?? 1, item.transform?.scale?.y ?? 1, item.transform?.scale?.z ?? 1],
      },
    }
    const model = await buildAssetModel(asset, instanceEntry, { assetBuilder, apiBase })
    ensureAssetInstanceMetadata(model, asset, actionAssetRef(asset), instanceEntry)
    if (item.name) model.name = item.name
    return model
  }
  const objectJson = entry.object
  if (!objectJson || typeof objectJson !== 'object') throw new Error('历史快照缺少模型数据：' + item.id)
  let model
  try {
    model = new THREE.ObjectLoader().parse(clonePlainData(objectJson))
  } catch (error) {
    throw new Error('模型快照解析失败：' + (error?.message || '数据无效'))
  }
  if (!model?.isObject3D) throw new Error('模型快照无法还原为 3D 模型')
  try { applyTextPlates(THREE, model) } catch { /* ignore */ }
  model.traverse(object => {
    if (object.isMesh) {
      object.castShadow = true
      object.receiveShadow = true
    }
  })
  if (item.name) model.name = item.name
  return model
}

async function restoreDeletedItem(engine, item, options = {}) {
  const model = await buildModelFromRestoreEntry(item, options)
  const transform = item.transform || captureTransform(model)
  applyTransformToModel(model, transform)
  const addedId = addInstanceModel(engine, model, {
    id: item.id,
    name: item.name || model.name || item.id,
    position: transform.position,
  })
  if (String(addedId) !== String(item.id)) {
    try { engine.removeSandboxModel?.(addedId) } catch { /* ignore */ }
    throw new Error('恢复实例 ID 不一致：' + item.id)
  }
  return addedId
}

async function replaceModelWithSnapshot(engine, item, options = {}) {
  const model = await buildModelFromRestoreEntry(item, options)
  const transform = item.transform || captureTransform(model)
  applyTransformToModel(model, transform)
  if (typeof engine.replaceSandboxModelVerified === 'function') {
    const outcome = engine.replaceSandboxModelVerified(item.id, model, {
      name: item.name || model.name || item.id,
      transform,
      verificationMode: 'sync-only',
    })
    if (!outcome?.ok) {
      try { disposeSandboxObjectResources(model) } catch { /* ignore */ }
      throw new Error(outcome?.error || '引擎拒绝恢复实例')
    }
    return
  }
  const removed = engine.removeSandboxModel?.(item.id)
  if (!removed) throw new Error('目标实例已不存在：' + item.id)
  const addedId = addInstanceModel(engine, model, {
    id: item.id,
    name: item.name || model.name || item.id,
    position: transform.position,
  })
  if (String(addedId) !== String(item.id)) throw new Error('恢复实例 ID 不一致：' + item.id)
}

// ---- delete_instances ----
async function executeDeleteInstancesOperation(operation, { engine, context, assetBuilder, assetLoader, apiBase } = {}) {
  const opId = String(operation?.id || 'delete-instances')
  try {
    const targetIds = resolveRuntimeTargetIds(operation, context)
    if (!targetIds.length) {
      const fromAction = operationFromAction(operation)
      throw new Error(fromAction ? '前序动作「' + fromAction + '」未创建可用实例或执行失败' : '缺少要删除的目标实例')
    }
    if (targetIds.length > 500) throw new Error('单次删除目标数量超过上限 500')
    const missing = targetIds.filter(id => !engine.getSandboxModel?.(id))
    if (missing.length) throw new Error('目标实例不存在：' + missing.slice(0, 5).join('、'))
    const items = []
    for (const id of targetIds) {
      items.push(captureModelSnapshotForRestore(engine, id))
    }
    const hasTreeProxy = targetIds.some(id => engine.getSandboxModel?.(id)?.userData?.referenceTreeProxy === true)
    const deleted = []
    try {
      for (const item of items) {
        const ok = engine.removeSandboxModel?.(item.id)
        if (!ok) throw new Error('引擎拒绝删除实例：' + item.id)
        deleted.push(item.id)
      }
    } catch (error) {
      // 回滚已删除实例
      for (const item of items.filter(entry => deleted.includes(entry.id))) {
        try {
          await restoreDeletedItem(engine, item, { assetBuilder, assetLoader, apiBase })
        } catch {
          // 复原失败保持尽力而为
        }
      }
      throw error
    }
    engine.notifySandboxModelsChange?.()
    const result = {
      targetId: targetIds[0],
      targetIds,
      targetName: String(operation?.summary || ('删除 ' + targetIds.length + ' 个实例')).slice(0, 160),
      action: 'delete_instances',
      success: true,
      status: 'success',
      error: '',
      deletedIds: targetIds,
      count: targetIds.length,
      summary: operation?.summary || ('已删除 ' + targetIds.length + ' 个实例'),
    }
    return {
      result,
      snapshot: { type: 'deletes', items, name: result.targetName, tree: hasTreeProxy },
      applied: true,
      replacement: null,
    }
  } catch (error) {
    return failOutcome('delete_instances', opId, String(operation?.summary || '删除实例'), error?.message || '删除实例失败')
  }
}

// ---- set_instance_override ----
function setMeshMaterialColor(model, color) {
  let changed = false
  model.traverse?.(object => {
    if (!object.isMesh || !object.material) return
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) {
      if (!material?.color?.set) continue
      material.color.set(color)
      changed = true
    }
  })
  return changed
}

function applyTreeAppearanceColors(model, appearance) {
  const data = model.userData || {}
  const recipe = data.referenceTreeRecipe && typeof data.referenceTreeRecipe === 'object' ? data.referenceTreeRecipe : null
  if (recipe) {
    if (appearance.crownColor) {
      recipe.crownColor = appearance.crownColor
      recipe.crownDarkColor = appearance.crownColor
      recipe.crownLightColor = appearance.crownColor
    }
    if (appearance.trunkColor) recipe.trunkColor = appearance.trunkColor
    data.referenceTreeRecipe = recipe
  }
  if (data.assetRecipe && data.assetRecipe.kind === 'tree') {
    if (appearance.crownColor) {
      data.assetRecipe.crownColor = appearance.crownColor
      data.assetRecipe.crownDarkColor = appearance.crownColor
      data.assetRecipe.crownLightColor = appearance.crownColor
    }
    if (appearance.trunkColor) data.assetRecipe.trunkColor = appearance.trunkColor
  }
  const crownColor = appearance.crownColor
  const trunkColor = appearance.trunkColor
  if ((crownColor || trunkColor) && !data.referenceTreeProxy) {
    model.traverse?.(object => {
      if (!object.isMesh || !object.material?.color?.set) return
      const name = String(object.name || object.material?.name || '')
      if (trunkColor && /干|trunk/i.test(name)) object.material.color.set(trunkColor)
      else if (crownColor && /冠|crown|leaf|树/i.test(name)) object.material.color.set(crownColor)
    })
  }
}

async function executeSetInstanceOverrideOperation(operation, { engine, context, sceneBounds, sceneObjects, assetBuilder, assetLoader, apiBase } = {}) {
  const opId = String(operation?.id || 'set-instance-override')
  const params = operationParams(operation)
  try {
    const targetIds = resolveRuntimeTargetIds(operation, context)
    if (!targetIds.length) {
      const fromAction = operationFromAction(operation)
      throw new Error(fromAction ? '前序动作「' + fromAction + '」未创建可用实例或执行失败' : '缺少要设置覆盖的目标实例')
    }
    const targets = targetIds.map(id => ({ id, model: engine.getSandboxModel?.(id) }))
    const missing = targets.filter(item => !item.model).map(item => item.id)
    if (missing.length) throw new Error('目标实例不存在：' + missing.slice(0, 5).join('、'))
    const beforeItems = targets.map(item => captureModelSnapshotForRestore(engine, item.id, item.model.name))
    const warnings = []
    const applied = []
    try {
      for (const target of targets) {
        const model = target.model
        const data = model.userData && typeof model.userData === 'object' ? model.userData : (model.userData = {})
        const overrides = data.assetInstanceOverrides && typeof data.assetInstanceOverrides === 'object'
          ? clonePlainData(data.assetInstanceOverrides, {})
          : {}
        const isTree = Boolean(data.referenceTreeRecipe || data.assetRecipe?.kind === 'tree' || data.referenceTreeProxy)
        const appearance = params.appearance && typeof params.appearance === 'object' ? params.appearance : null
        const materialColor = params.materialColor ? String(params.materialColor) : ''
        let needsFullOverride = false
        if (materialColor || appearance?.color) {
          const color = materialColor || appearance.color
          if (isTree) {
            applyTreeAppearanceColors(model, { ...(appearance || {}), crownColor: appearance?.crownColor || color })
            overrides.appearance = { ...(overrides.appearance || {}), ...(appearance?.crownColor || color ? { crownColor: appearance?.crownColor || color } : {}), ...(appearance?.trunkColor ? { trunkColor: appearance.trunkColor } : {}) }
          } else {
            setMeshMaterialColor(model, color)
            overrides.appearance = { ...(overrides.appearance || {}), color }
            if (data.assetInstance === true) needsFullOverride = true
          }
        }
        if (appearance?.crownColor || appearance?.trunkColor) {
          applyTreeAppearanceColors(model, appearance)
          overrides.appearance = {
            ...(overrides.appearance || {}),
            ...(appearance.crownColor ? { crownColor: appearance.crownColor } : {}),
            ...(appearance.trunkColor ? { trunkColor: appearance.trunkColor } : {}),
          }
          if (!isTree && data.assetInstance === true) needsFullOverride = true
        }
        if (params.parameters && typeof params.parameters === 'object') {
          overrides.parameters = { ...(overrides.parameters || {}), ...clonePlainData(params.parameters, {}) }
          warnings.push('参数覆盖已保存为实例覆盖；若需立即改变几何，请在模型编辑器中调整或使用 modify_model（程序化源码模型）')
        }
        if (params.state && typeof params.state === 'object') {
          if (typeof engine.setSandboxModelState === 'function') {
            const state = engine.setSandboxModelState(target.id, clonePlainData(params.state, {}))
            if (state === false || state === null) throw new Error('状态设置失败：' + target.id)
          } else if (typeof engine.applySandboxModelInteraction === 'function') {
            // 无 setSandboxModelState 的简化引擎直接写入 worldState
            data.worldState = { ...(data.worldState || {}), ...clonePlainData(params.state, {}) }
          }
          overrides.state = { ...(overrides.state || {}), ...clonePlainData(params.state, {}) }
        }
        if (params.environmentOverrides && typeof params.environmentOverrides === 'object') {
          for (const [variable, value] of Object.entries(params.environmentOverrides)) {
            if (typeof engine.setSandboxModelEnvironmentOverride === 'function') {
              engine.setSandboxModelEnvironmentOverride(target.id, variable, value)
            }
          }
          overrides.environmentOverrides = { ...(overrides.environmentOverrides || {}), ...clonePlainData(params.environmentOverrides, {}) }
        }
        data.assetInstanceOverrides = overrides
        if (needsFullOverride && data.assetInstance === true) data.assetInstanceOverride = true
        applied.push(target.id)
      }
    } catch (error) {
      // 回滚已修改实例
      for (const item of beforeItems) {
        if (!applied.includes(item.id)) continue
        try {
          await replaceModelWithSnapshot(engine, item, { assetBuilder, assetLoader, apiBase })
        } catch {
          // 尽力回滚
        }
      }
      throw error
    }
    const hasTreeProxy = targets.some(item => item.model.userData?.referenceTreeProxy === true)
    if (hasTreeProxy) engine.rebuildReferenceTreeBatch?.()
    engine.notifySandboxModelsChange?.()
    const result = {
      targetId: targetIds[0],
      targetIds,
      targetName: String(operation?.summary || ('设置 ' + targetIds.length + ' 个实例覆盖')).slice(0, 160),
      action: 'set_instance_override',
      success: true,
      status: 'success',
      error: '',
      count: targetIds.length,
      summary: operation?.summary || ('已设置 ' + targetIds.length + ' 个实例覆盖'),
      warnings,
    }
    return {
      result,
      snapshot: { type: 'overrides', items: beforeItems, name: result.targetName, tree: hasTreeProxy },
      applied: true,
      replacement: null,
    }
  } catch (error) {
    return failOutcome('set_instance_override', opId, String(operation?.summary || '设置实例覆盖'), error?.message || '设置实例覆盖失败')
  }
}

// ---- create_road / update_road ----
function roadResultSummary(prefix, spec, metrics, plan = {}) {
  const label = roadTypeLabel(spec.roadType)
  const widthRange = metrics?.widthRange || { min: 0, max: 0 }
  const widthText = Math.abs(widthRange.max - widthRange.min) < 0.05
    ? widthRange.max + 'm'
    : widthRange.min + '~' + widthRange.max + 'm'
  const parts = [
    (metrics?.controlPoints || spec.points.length) + ' 个控制点',
    '总长 ' + (metrics?.totalLength ?? 0) + 'm',
    '宽 ' + widthText,
  ]
  if (spec.closed === true) parts.push('闭合环路')
  const snapParts = []
  if (plan.snapped?.start) {
    const target = plan.snapTargets?.start
    snapParts.push('起点' + (target?.roadName ? '→' + target.roadName : ''))
  }
  if (plan.snapped?.end) {
    const target = plan.snapTargets?.end
    snapParts.push('终点' + (target?.roadName ? '→' + target.roadName : ''))
  }
  if (snapParts.length) parts.push('已吸附已有道路端点（' + snapParts.join('，') + '）')
  return prefix + label + (spec.name ? '「' + spec.name + '」' : '') + '：' + parts.join('，')
}

async function executeCreateRoadOperation(operation, { engine, sceneBounds, sceneObjects, onNotice } = {}) {
  const opId = String(operation?.id || 'create-road')
  const params = operationParams(operation)
  let roadId = ''
  try {
    if (!engine || typeof engine.addSandboxModel !== 'function') throw new Error('引擎不支持添加模型 API')
    onNotice?.({ message: '正在生成道路' + (params.name ? '「' + params.name + '」' : '') + '…' })
    const plan = buildCreateRoadPlan(params, { sceneObjects, sceneBounds, engine })
    const spec = plan.spec
    const model = buildRoadModelFromSpec(spec)
    model.name = spec.name
    let metrics = validateRoadModel(model, { spec })
    try {
      roadId = String(engine.addSandboxModel(model, {
        name: spec.name,
        position: { x: 0, y: spec.y, z: 0 },
        select: false,
        deferCallback: true,
      }) || '')
      if (!roadId) throw new Error('引擎拒绝添加道路模型')
      const added = engine.getSandboxModel?.(roadId) || model
      metrics = validateRoadModel(added, { spec })
    } catch (error) {
      if (roadId) removeCreatedModels(engine, [roadId])
      else {
        try { disposeSandboxObjectResources(model) } catch { /* ignore */ }
      }
      throw error
    }
    engine.notifySandboxModelsChange?.()
    const targetName = String(spec.name || '新建道路').slice(0, 160)
    const result = {
      targetId: roadId,
      targetIds: [roadId],
      createdIds: [roadId],
      targetName,
      action: 'create_road',
      success: true,
      status: 'success',
      error: '',
      roadId,
      name: spec.name,
      roadType: spec.roadType,
      controlPoints: metrics.controlPoints,
      totalLength: metrics.totalLength,
      widthRange: metrics.widthRange,
      closed: spec.closed === true,
      snapped: plan.snapped,
      snapTargets: plan.snapTargets,
      summary: roadResultSummary('已新建', spec, metrics, plan),
      warnings: plan.warnings || [],
    }
    return {
      result,
      snapshot: { type: 'instances-created', ids: [roadId], name: targetName, road: true },
      applied: true,
      replacement: engine.getSandboxModel?.(roadId) || model,
      createdModels: [{ id: roadId, model: engine.getSandboxModel?.(roadId) || model }],
    }
  } catch (error) {
    return failOutcome(
      'create_road',
      opId,
      String(operation?.summary || params.name || '新建道路').slice(0, 160),
      '道路创建失败：' + (error?.message || '未知错误'),
    )
  }
}

function roadModelTransformForSpec(spec) {
  return {
    position: { x: 0, y: Number(spec.y) || 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
  }
}

function applyRoadSpecToEngine(engine, id, spec) {
  const solution = {
    objectType: spec.roadType,
    width: Number(spec.width),
    points: spec.points,
    closed: spec.closed === true,
    name: spec.name,
    y: Number(spec.y) || 0,
  }
  if (typeof engine.updateSandboxRoad === 'function') {
    const outcome = engine.updateSandboxRoad(id, solution)
    if (!outcome?.ok) throw new Error(outcome?.error || '引擎拒绝更新道路')
    return outcome.replacement || engine.getSandboxModel?.(id) || null
  }
  if (typeof engine.replaceSandboxModel === 'function') {
    const replacement = buildRoadModelFromSpec(spec)
    const ok = engine.replaceSandboxModel(id, replacement, {
      name: spec.name,
      transform: roadModelTransformForSpec(spec),
    })
    if (!ok) {
      try { disposeSandboxObjectResources(replacement) } catch { /* ignore */ }
      throw new Error('引擎拒绝替换道路模型')
    }
    return engine.getSandboxModel?.(id) || replacement
  }
  throw new Error('引擎不支持道路更新 API（updateSandboxRoad / replaceSandboxModel）')
}

async function executeUpdateRoadOperation(operation, {
  engine,
  context,
  sceneBounds,
  sceneObjects,
  onNotice,
} = {}) {
  const opId = String(operation?.id || 'update-road')
  const params = operationParams(operation)
  let preview = null
  try {
    if (!engine || typeof engine.getSandboxModel !== 'function') throw new Error('引擎不支持读取模型 API')
    const targetIds = resolveRuntimeTargetIds(operation, context)
    if (targetIds.length !== 1) throw new Error('update_road 每次动作只能修改一条道路（target.ids 长度必须为 1）')
    const id = targetIds[0]
    const model = engine.getSandboxModel(id)
    if (!model) throw new Error('目标道路不存在：' + id)
    const current = { ...readRoadModelState(model), id }
    onNotice?.({ message: '正在更新道路' + (model.name ? '「' + model.name + '」' : '') + '…' })
    const plan = buildUpdateRoadPlan({
      params,
      current,
      sceneObjects,
      sceneBounds,
      engine,
    })
    const spec = plan.spec
    // 先在隔离模型上做完整生成与自检，避免引擎里的原道路被无效方案替换。
    preview = buildRoadModelFromSpec(spec)
    preview.name = spec.name
    validateRoadModel(preview, { spec })
    let replacement = null
    if (typeof engine.updateSandboxRoad === 'function') {
      try { disposeSandboxObjectResources(preview) } catch { /* ignore */ }
      preview = null
      replacement = applyRoadSpecToEngine(engine, id, spec)
    } else if (typeof engine.replaceSandboxModel === 'function') {
      const consumed = preview
      preview = null
      const ok = engine.replaceSandboxModel(id, consumed, {
        name: spec.name,
        transform: roadModelTransformForSpec(spec),
      })
      if (!ok) {
        try { disposeSandboxObjectResources(consumed) } catch { /* ignore */ }
        throw new Error('引擎拒绝替换道路模型')
      }
      replacement = engine.getSandboxModel?.(id) || consumed
    } else {
      throw new Error('引擎不支持道路更新 API（updateSandboxRoad / replaceSandboxModel）')
    }
    // 后置自检：替换后的模型仍必须是合法折线道路且手柄可编辑
    if (!replacement) throw new Error('引擎未返回更新后的道路模型')
    const metrics = validateRoadModel(replacement, { spec })
    engine.notifySandboxModelsChange?.()
    const targetName = String(spec.name || current.name || '道路').slice(0, 160)
    const result = {
      targetId: id,
      targetIds: [id],
      targetName,
      action: 'update_road',
      success: true,
      status: 'success',
      error: '',
      roadId: id,
      name: spec.name,
      roadType: spec.roadType,
      controlPoints: metrics.controlPoints,
      totalLength: metrics.totalLength,
      widthRange: metrics.widthRange,
      closed: spec.closed === true,
      snapped: plan.snapped,
      snapTargets: plan.snapTargets,
      previous: {
        roadType: current.roadType,
        closed: current.closed,
        width: current.width,
        controlPoints: current.points.length,
      },
      summary: roadResultSummary('已更新', spec, metrics, plan),
      warnings: plan.warnings || [],
    }
    const previousRoad = {
      roadType: current.roadType,
      name: current.name,
      closed: current.closed,
      width: current.width,
      y: current.y,
      points: current.points,
    }
    return {
      result,
      snapshot: {
        type: 'road-updates',
        items: [{ id, name: current.name || id, road: previousRoad }],
        name: targetName,
      },
      applied: true,
      replacement,
      createdModels: null,
    }
  } catch (error) {
    if (preview) {
      try { disposeSandboxObjectResources(preview) } catch { /* ignore */ }
    }
    return failOutcome(
      'update_road',
      opId,
      String(operation?.summary || params.name || '修改道路').slice(0, 160),
      '道路更新失败：' + (error?.message || '未知错误'),
    )
  }
}

/**
 * 执行单个动作。旧格式 { targetId, instruction } 仍按 modify_model 执行。
 */
export async function executeGlobalAssistantOperation(operation, {
  engine,
  requestModification,
  requestAction,
  executeSource,
  assetBuilder,
  assetLoader,
  apiBase = DEFAULT_API_BASE,
  context = null,
  sceneBounds = null,
  sceneObjects = [],
  onNotice = null,
  isCancelled = null,
} = {}) {
  const op = operation && typeof operation === 'object' ? operation : {}
  const action = operationAction(op)
  const runtimeContext = context || {
    assetsByAlias: new Map(),
    assetsById: new Map(),
    assetTemplates: new Map(),
    createdIdsByAction: new Map(),
    actionResults: new Map(),
  }
  if (action === 'modify_model') {
    return executeModifyOperation(op, { engine, requestModification, executeSource })
  }
  if (action === 'create_asset') {
    return executeCreateAssetOperation(op, { requestAction, assetBuilder, assetLoader, apiBase, context: runtimeContext, onNotice })
  }
  if (action === 'place_instances') {
    return executePlaceInstancesOperation(op, {
      engine, assetBuilder, assetLoader, apiBase, context: runtimeContext, sceneBounds, sceneObjects, onNotice, isCancelled,
    })
  }
  if (action === 'duplicate_instances') {
    return executeDuplicateInstancesOperation(op, {
      engine, context: runtimeContext, sceneBounds, sceneObjects, onNotice, isCancelled,
    })
  }
  if (action === 'transform_instances') {
    return executeTransformInstancesOperation(op, { engine, context: runtimeContext, sceneBounds, sceneObjects })
  }
  if (action === 'delete_instances') {
    return executeDeleteInstancesOperation(op, { engine, context: runtimeContext, assetBuilder, assetLoader, apiBase })
  }
  if (action === 'set_instance_override') {
    return executeSetInstanceOverrideOperation(op, { engine, context: runtimeContext, sceneBounds, sceneObjects, assetBuilder, assetLoader, apiBase })
  }
  if (action === 'create_road') {
    return executeCreateRoadOperation(op, { engine, sceneBounds, sceneObjects, onNotice })
  }
  if (action === 'update_road') {
    return executeUpdateRoadOperation(op, { engine, context: runtimeContext, sceneBounds, sceneObjects, onNotice })
  }
  if (action === 'query_scene') {
    return {
      result: {
        targetId: String(op.id || 'query'),
        targetName: '查询场景',
        action: 'query_scene',
        success: true,
        status: 'success',
        error: '',
        summary: '查询已在规划阶段解析',
      },
      snapshot: null,
      applied: false,
      replacement: null,
    }
  }
  const targetId = operationTargetIds(op)[0] || String(op.id || '')
  return failOutcome(
    action,
    targetId,
    operationSummary(op),
    op.error || ('未注册/不支持的动作：' + action + '。请检查全局 AI 助手动作能力说明，或改用已注册动作。'),
  )
}

export async function runGlobalAssistantOperations({
  operations = [],
  engine,
  requestModification,
  requestAction,
  executeSource,
  assetBuilder,
  assetLoader,
  apiBase = DEFAULT_API_BASE,
  sceneBounds = null,
  sceneObjects = [],
  onProgress = null,
  onNotice = null,
  onOperationApplied = null,
  shouldCancel = null,
} = {}) {
  const list = Array.isArray(operations) ? operations : []
  const results = []
  const snapshots = []
  const failedOperations = []
  const context = {
    assetsByAlias: new Map(),
    assetsById: new Map(),
    assetTemplates: new Map(),
    createdIdsByAction: new Map(),
    actionResults: new Map(),
  }
  let cancelled = false
  for (let index = 0; index < list.length; index += 1) {
    const operation = list[index]
    if (typeof shouldCancel === 'function' && shouldCancel()) {
      cancelled = true
      break
    }
    const action = operationAction(operation)
    if (typeof onNotice === 'function') {
      onNotice({
        message: '正在执行第 ' + (index + 1) + ' / ' + list.length + ' 项：' + operationLabel(operation) + '…',
        action,
        operationId: operation?.id || '',
      })
    }
    const outcome = await executeGlobalAssistantOperation(operation, {
      engine,
      requestModification,
      requestAction,
      executeSource,
      assetBuilder,
      assetLoader,
      apiBase,
      context,
      sceneBounds,
      sceneObjects,
      onNotice,
      isCancelled: shouldCancel,
    })
    const result = outcome.result
    results.push(result)
    const opId = String(operation?.id || '')
    if (opId) {
      context.actionResults.set(opId, result)
      if (Array.isArray(result.createdIds) && result.createdIds.length) {
        context.createdIdsByAction.set(opId, result.createdIds.slice())
      }
      const alias = operationParams(operation).alias
      if (typeof alias === 'string' && alias) {
        context.actionResults.set(alias, result)
        if (Array.isArray(result.createdIds) && result.createdIds.length) {
          context.createdIdsByAction.set(alias, result.createdIds.slice())
        }
      }
    }
    if (outcome.snapshot) snapshots.push(outcome.snapshot)
    if (outcome.applied) {
      onOperationApplied?.({
        targetId: result.targetId,
        targetIds: result.targetIds || null,
        createdIds: result.createdIds || null,
        deletedIds: result.deletedIds || null,
        model: outcome.replacement || null,
        models: outcome.createdModels || null,
        result,
      })
    }
    if (result.status === 'failed') {
      const fromAction = operationFromAction(operation)
      const producedTargets = fromAction ? context.createdIdsByAction.get(fromAction) : null
      failedOperations.push({
        ...operation,
        ...(result.resolvedAssetId ? { resolvedAssetId: result.resolvedAssetId } : {}),
        ...(Array.isArray(producedTargets) && producedTargets.length
          ? { resolvedTargetIds: producedTargets.slice() }
          : {}),
      })
    }
    onProgress?.({
      processed: results.length,
      total: list.length,
      results: [...results],
      failedOperations: [...failedOperations],
      action,
      operationId: opId,
      cancelled,
    })
  }
  return { results, snapshots, failedOperations, cancelled }
}

// ---- 撤销 ----
async function undoLegacyModifySnapshot(snapshot, { engine, executeSource }) {
  const targetId = String(snapshot?.id || '')
  const current = engine?.getSandboxModel?.(targetId)
  if (!current) throw new Error('目标模型已不存在')
  const data = snapshot.userData || {}
  const source = typeof data.proceduralModelSource === 'string' ? data.proceduralModelSource : ''
  if (!source) throw new Error('历史版本缺少程序化源码')
  const restored = await executeSource(source, {
    timeoutMs: 60000,
    parameters: data.proceduralModelParameterValues || {},
    capabilityControlDocument: data.proceduralModelCapabilityControlDocument || null,
  })
  restored.userData = clonePlainData(data, {})
  restored.name = snapshot.name
  restored.position.set(snapshot.position.x, snapshot.position.y, snapshot.position.z)
  restored.quaternion.set(snapshot.quaternion.x, snapshot.quaternion.y, snapshot.quaternion.z, snapshot.quaternion.w)
  restored.scale.set(snapshot.scale.x, snapshot.scale.y, snapshot.scale.z)
  restored.updateMatrixWorld(true)
  const outcome = engine.replaceSandboxModelVerified(targetId, restored, {
    name: snapshot.name,
    transform: {
      position: snapshot.position,
      quaternion: snapshot.quaternion,
      scale: snapshot.scale,
    },
    verificationMode: snapshot.modelState ? 'restore' : 'sync-only',
    targetState: snapshot.modelState || null,
    compareTransform: true,
    instruction: '',
  })
  if (!outcome?.ok) throw new Error(outcome?.error || '引擎拒绝恢复历史模型')
  return outcome.verification || null
}

function snapshotType(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return 'modify_model'
  if (snapshot.type === 'transforms' || snapshot.type === 'deletes' || snapshot.type === 'overrides'
    || snapshot.type === 'instances-created' || snapshot.type === 'create_asset'
    || snapshot.type === 'road-updates') return snapshot.type
  if (snapshot.type === 'transform' || snapshot.type === 'delete' || snapshot.type === 'override') {
    return snapshot.type + 's'
  }
  if (Array.isArray(snapshot.items)) return String(snapshot.type || 'transforms')
  if (Array.isArray(snapshot.ids)) return 'instances-created'
  if (snapshot.userData && snapshot.id) return 'modify_model'
  return snapshot.type || 'modify_model'
}

export async function undoGlobalAssistantSnapshots({
  snapshots = [],
  engine,
  executeSource,
  assetBuilder,
  assetLoader,
  apiBase = DEFAULT_API_BASE,
  onProgress = null,
} = {}) {
  const results = []
  const failedSnapshots = []
  const list = [...(Array.isArray(snapshots) ? snapshots : [])].reverse()
  let changedModels = false
  for (const snapshot of list) {
    const type = snapshotType(snapshot)
    const fallbackId = String(snapshot?.id || snapshot?.ids?.[0] || snapshot?.items?.[0]?.id || '')
    const targetName = String(snapshot?.name || snapshot?.items?.[0]?.name || fallbackId || '批量操作')
    try {
      if (type === 'modify_model') {
        const verification = await undoLegacyModifySnapshot(snapshot, { engine, executeSource })
        changedModels = true
        results.push({
          targetId: String(snapshot.id || ''),
          targetName: snapshot.name || String(snapshot.id || ''),
          action: 'modify_model',
          success: true,
          status: 'success',
          error: '',
          verification: verification || null,
        })
      } else if (type === 'instances-created') {
        const ids = Array.isArray(snapshot.ids) ? snapshot.ids.map(String) : []
        const missing = []
        for (const id of [...ids].reverse()) {
          const removed = engine.removeSandboxModel?.(id)
          if (!removed && engine.getSandboxModel?.(id)) missing.push(id)
        }
        if (missing.length) throw new Error('撤销删除实例失败：' + missing.slice(0, 5).join('、'))
        if (snapshot.tree === true) engine.rebuildReferenceTreeBatch?.()
        engine.notifySandboxModelsChange?.()
        changedModels = true
        results.push({
          targetId: ids[0] || fallbackId,
          targetName: targetName || ('新建的 ' + ids.length + ' 个实例'),
          action: 'undo_instances',
          success: true,
          status: 'success',
          error: '',
          removedIds: ids,
        })
      } else if (type === 'transforms') {
        const items = Array.isArray(snapshot.items) ? snapshot.items : []
        const restored = []
        try {
          for (const item of [...items].reverse()) {
            const model = engine.getSandboxModel?.(item.id)
            if (!model) throw new Error('目标实例已不存在：' + item.id)
            const ok = engine.setSandboxModelTransform?.(item.id, {
              position: item.position,
              rotation: item.rotation,
              scale: item.scale,
            })
            if (ok === false) throw new Error('引擎拒绝恢复变换：' + item.id)
            restored.push(item.id)
          }
        } catch (error) {
          // 部分失败：保持当前状态并抛出（failedSnapshots 保留供重试）
          throw error
        }
        engine.notifySandboxModelsChange?.()
        changedModels = true
        results.push({
          targetId: items[0]?.id || fallbackId,
          targetName: targetName || ('变换的 ' + items.length + ' 个实例'),
          action: 'undo_transform',
          success: true,
          status: 'success',
          error: '',
          restoredIds: restored,
        })
      } else if (type === 'deletes') {
        const items = Array.isArray(snapshot.items) ? snapshot.items : []
        const restoredIds = []
        for (const item of [...items].reverse()) {
          if (engine.getSandboxModel?.(item.id)) {
            restoredIds.push(item.id)
            continue
          }
          await restoreDeletedItem(engine, item, { assetBuilder, assetLoader, apiBase })
          restoredIds.push(item.id)
        }
        if (snapshot.tree === true) engine.rebuildReferenceTreeBatch?.()
        engine.notifySandboxModelsChange?.()
        changedModels = true
        results.push({
          targetId: items[0]?.id || fallbackId,
          targetName: targetName || ('删除的 ' + items.length + ' 个实例'),
          action: 'undo_delete',
          success: true,
          status: 'success',
          error: '',
          restoredIds,
        })
      } else if (type === 'overrides') {
        const items = Array.isArray(snapshot.items) ? snapshot.items : []
        for (const item of [...items].reverse()) {
          await replaceModelWithSnapshot(engine, item, { assetBuilder, assetLoader, apiBase })
        }
        if (snapshot.tree === true) engine.rebuildReferenceTreeBatch?.()
        engine.notifySandboxModelsChange?.()
        changedModels = true
        results.push({
          targetId: items[0]?.id || fallbackId,
          targetName: targetName || ('覆盖的 ' + items.length + ' 个实例'),
          action: 'undo_override',
          success: true,
          status: 'success',
          error: '',
          restoredIds: items.map(item => item.id),
        })
      } else if (type === 'road-updates') {
        const items = Array.isArray(snapshot.items) ? snapshot.items : []
        const restoredIds = []
        for (const item of [...items].reverse()) {
          const existing = engine.getSandboxModel?.(item.id)
          if (!existing) throw new Error('目标道路已不存在：' + item.id)
          const road = item.road && typeof item.road === 'object' ? item.road : {}
          const points = Array.isArray(road.points) ? road.points : []
          const width = Number(road.width) || 1
          const spec = {
            roadType: road.roadType || 'asphalt-road',
            name: item.name || road.name || existing.name || '道路',
            closed: road.closed === true,
            width,
            y: Number.isFinite(Number(road.y)) ? Number(road.y) : 0,
            points,
          }
          applyRoadSpecToEngine(engine, item.id, spec)
          restoredIds.push(item.id)
        }
        engine.notifySandboxModelsChange?.()
        changedModels = true
        results.push({
          targetId: items[0]?.id || fallbackId,
          targetName: targetName || ('修改的 ' + items.length + ' 条道路'),
          action: 'undo_road_update',
          success: true,
          status: 'success',
          error: '',
          restoredIds,
        })
      } else if (type === 'create_asset') {
        // 资产库不可变，创建的资产保留在资产库（不影响已撤销的场景实例）
        results.push({
          targetId: fallbackId || String(snapshot.assetId || ''),
          targetName: targetName || '模型资产',
          action: 'undo_create_asset',
          success: true,
          status: 'success',
          error: '',
          note: '模型资产保留在资产库（不可变内容寻址），场景实例已按撤销栈移除',
        })
      } else {
        throw new Error('未知的撤销快照类型：' + String(type))
      }
    } catch (error) {
      results.push({
        targetId: fallbackId,
        targetName,
        action: 'undo_' + type,
        success: false,
        status: 'failed',
        error: error?.message || '恢复失败',
        verification: null,
      })
      if (snapshot) failedSnapshots.push(snapshot)
    }
    onProgress?.({
      processed: results.length,
      total: list.length,
      results: [...results],
      changedModels,
    })
  }
  return { results, failedSnapshots }
}
