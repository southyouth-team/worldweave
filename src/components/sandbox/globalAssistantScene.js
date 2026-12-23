// 全局 AI 管理助手：统一场景清单与空间摘要（纯函数，可在 Vitest 中单测）。
//
// 目标：
// - 场景里所有对象（参考要素/树/资产实例/程序化模型/GLB/序列化模型）统一字段、统一可操作；
// - 清单包含足够规划空间任务的信息：assetId/kind、世界包围盒 footprint、旋转/缩放、
//   道路中心线/宽度、区域简化多边形、树的物种与冠幅/树高、能力摘要；
// - 避免把 1500+ 棵树逐棵塞进上下文：树按资产/物种聚合 + 少量代表实例，其余可通过按需查询获取。
import * as THREE from 'three'
import { resolveResourceCategory } from './editorUx.js'

const DEFAULT_MAX_OBJECTS = 320
const DEFAULT_TREE_SAMPLE_LIMIT = 12
const MAX_PATH_POINTS = 20
const MAX_POLYGON_POINTS = 16
const MAX_ROAD_ENTRIES = 60
const MAX_GATE_ENTRIES = 40

function round(value, digits = 3) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  const factor = 10 ** digits
  return Math.round(number * factor) / factor
}

function infoForFeature(infoIndex, featureId) {
  if (!featureId || !infoIndex) return null
  if (infoIndex instanceof Map) return infoIndex.get(featureId) || null
  if (typeof infoIndex.get === 'function') return infoIndex.get(featureId) || null
  return infoIndex[featureId] || null
}

function readBounds(value) {
  if (!value || typeof value !== 'object') return null
  const minX = Number(value.minX)
  const maxX = Number(value.maxX)
  const minZ = Number(value.minZ)
  const maxZ = Number(value.maxZ)
  if (![minX, maxX, minZ, maxZ].every(Number.isFinite)) return null
  if (maxX <= minX || maxZ <= minZ) return null
  return { minX, maxX, minZ, maxZ }
}

function simplifyPoints(points, maxPoints) {
  if (!Array.isArray(points) || points.length <= maxPoints) return points || []
  const step = (points.length - 1) / (maxPoints - 1)
  const result = []
  for (let index = 0; index < maxPoints; index += 1) {
    const source = points[Math.min(points.length - 1, Math.round(index * step))]
    if (source) result.push(source)
  }
  return result
}

function roundPoint(point) {
  return { x: round(point.x, 2), z: round(point.z, 2) }
}

function pointsToBounds(points) {
  if (!Array.isArray(points) || !points.length) return null
  const xs = points.map(point => Number(point.x)).filter(Number.isFinite)
  const zs = points.map(point => Number(point.z)).filter(Number.isFinite)
  if (!xs.length || !zs.length) return null
  const minX = Math.min(...xs)
  const maxX = Math.max(...xs)
  const minZ = Math.min(...zs)
  const maxZ = Math.max(...zs)
  return { minX, maxX, minZ, maxZ }
}

function mergeBounds(list) {
  const items = (Array.isArray(list) ? list : []).filter(Boolean)
  if (!items.length) return null
  return {
    minX: Math.min(...items.map(item => item.minX)),
    maxX: Math.max(...items.map(item => item.maxX)),
    minZ: Math.min(...items.map(item => item.minZ)),
    maxZ: Math.max(...items.map(item => item.maxZ)),
  }
}

function makeBounds(minX, maxX, minZ, maxZ, minY, maxY) {
  const result = { minX: round(minX), maxX: round(maxX), minZ: round(minZ), maxZ: round(maxZ) }
  if (Number.isFinite(minY) && Number.isFinite(maxY)) {
    result.minY = round(minY)
    result.maxY = round(maxY)
  }
  return result
}

function boundsFromBox(box, fallbackPosition) {
  if (box && !box.isEmpty()) {
    return makeBounds(box.min.x, box.max.x, box.min.z, box.max.z, box.min.y, box.max.y)
  }
  const position = fallbackPosition || { x: 0, y: 0, z: 0 }
  return makeBounds(position.x - 1, position.x + 1, position.z - 1, position.z + 1, position.y, position.y + 1)
}

function boundsSize(bounds) {
  if (!bounds) return null
  return {
    width: round(Math.max(0, bounds.maxX - bounds.minX)),
    height: round(Math.max(0, (Number.isFinite(bounds.maxY) ? bounds.maxY : 0) - (Number.isFinite(bounds.minY) ? bounds.minY : 0))),
    depth: round(Math.max(0, bounds.maxZ - bounds.minZ)),
  }
}

function transformLocalPoint(model, x, z) {
  const vector = new THREE.Vector3(Number(x) || 0, 0, Number(z) || 0)
  if (model?.matrixWorld) vector.applyMatrix4(model.matrixWorld)
  return roundPoint({ x: vector.x, z: vector.z })
}

function extractRoadPath(model, data) {
  const road = data?.proceduralRoad && typeof data.proceduralRoad === 'object' ? data.proceduralRoad : null
  let localPoints = []
  if (road && Array.isArray(road.points)) {
    for (const point of road.points) {
      if (!point || typeof point !== 'object') continue
      if (Number.isFinite(Number(point.lx)) && Number.isFinite(Number(point.lz))) {
        localPoints.push({
          x: (Number(point.lx) + Number(point.rx)) / 2,
          z: (Number(point.lz) + Number(point.rz)) / 2,
        })
      } else if (Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.z))) {
        localPoints.push({ x: Number(point.x), z: Number(point.z) })
      }
    }
  }
  if (localPoints.length < 2) {
    const recipe = data?.assetRecipe && typeof data.assetRecipe === 'object' ? data.assetRecipe : null
    const controlPoints = Array.isArray(recipe?.controlPoints) ? recipe.controlPoints : []
    for (const point of controlPoints) {
      if (!point || typeof point !== 'object') continue
      if (Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.z))) {
        localPoints.push({ x: Number(point.x), z: Number(point.z) })
      }
    }
  }
  if (localPoints.length < 2) return null
  model?.updateWorldMatrix?.(true, false)
  const worldPoints = localPoints.map(point => transformLocalPoint(model, point.x, point.z))
  const scaleX = Math.abs(Number(model?.scale?.x) || 1)
  const scaleZ = Math.abs(Number(model?.scale?.z) || 1)
  const width = Number(road?.width) > 0 ? Number(road.width) * Math.max(scaleX, scaleZ) : null
  return {
    points: simplifyPoints(worldPoints, MAX_PATH_POINTS).map(roundPoint),
    ...(width ? { width: round(width, 2) } : {}),
    closed: road?.closed === true,
  }
}

function extractPolygon(model, data) {
  const recipe = data?.assetRecipe && typeof data.assetRecipe === 'object' ? data.assetRecipe : null
  const raw = Array.isArray(recipe?.polygon)
    ? recipe.polygon
    : (Array.isArray(recipe?.footprint)
      ? recipe.footprint
      : (Array.isArray(data?.sandboxFootprintPolygon?.points)
        ? data.sandboxFootprintPolygon.points
        : (Array.isArray(data?.assetFeatureGeometry?.footprintLocal) ? data.assetFeatureGeometry.footprintLocal : [])))
  if (!Array.isArray(raw) || raw.length < 3) return null
  model?.updateWorldMatrix?.(true, false)
  const points = []
  for (const point of raw) {
    if (!point || typeof point !== 'object') continue
    const x = Number(point.x)
    const z = Number(point.z)
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue
    points.push(transformLocalPoint(model, x, z))
  }
  if (points.length < 3) return null
  return simplifyPoints(points, MAX_POLYGON_POINTS).map(roundPoint)
}

function resolveCategory(model, data, info) {
  let category = resolveResourceCategory(info)
  if (!category && info?.category) category = String(info.category)
  if (!category && (data?.proceduralRoad || data?.builtinAssetRef?.category === 'road')) category = 'road'
  if (!category && (data?.referenceTreeProxy || data?.referenceTreeRecipe || data?.treeVegetation || info?.objectType === 'tree')) category = 'tree'
  if (!category && data?.assetInstance) {
    const recipeKind = data?.assetRecipe?.kind
    if (recipeKind === 'road') category = 'road'
    else if (recipeKind === 'tree') category = 'tree'
    else if (recipeKind === 'building') category = 'building'
    else if (recipeKind === 'area') {
      const areaType = data?.assetRecipe?.areaType
      if (['water', 'green', 'sports', 'plaza'].includes(areaType)) category = areaType
    }
  }
  return category || 'custom'
}

function readTreeInfo(model, data, info, category) {
  const recipe = data?.referenceTreeRecipe && typeof data.referenceTreeRecipe === 'object'
    ? data.referenceTreeRecipe
    : (data?.assetRecipe?.kind === 'tree' ? data.assetRecipe : null)
  const metrics = info?.metrics && typeof info.metrics === 'object' ? info.metrics : {}
  const dimensions = data?.referenceTreeDimensions && typeof data.referenceTreeDimensions === 'object'
    ? data.referenceTreeDimensions
    : {}
  const isTree = category === 'tree'
    || Boolean(recipe)
    || Boolean(data?.referenceTreeProxy)
    || Boolean(data?.treeVegetation)
    || info?.objectType === 'tree'
  if (!isTree) return null
  const crownRadiusM = Number((dimensions.crownRadiusM ?? metrics.crownRadiusM ?? data?.treeCrownRadiusM ?? Math.abs(Number(model?.scale?.x) || 0)) || 0)
  const heightM = Number((dimensions.heightM ?? metrics.treeHeightM ?? metrics.heightM ?? data?.treeHeightM ?? Math.abs(Number(model?.scale?.y) || 0)) || 0)
  const species = String(recipe?.treeTypeName || recipe?.treeType || info?.tmSpecies || info?.species || info?.typeLabel || '').replace(/^树木\s*·\s*/, '')
  return {
    ...(species ? { species } : {}),
    ...(recipe?.variant !== undefined ? { variant: recipe.variant } : {}),
    ...(crownRadiusM > 0 ? { crownRadiusM: round(crownRadiusM, 2) } : {}),
    ...(heightM > 0 ? { heightM: round(heightM, 2) } : {}),
    ...(data?.assetId || data?.assetRef?.assetId ? { assetId: String(data.assetId || data.assetRef.assetId) } : {}),
  }
}

function capabilitiesSummary(data) {
  const manifest = data?.proceduralModelCapabilityManifest && typeof data.proceduralModelCapabilityManifest === 'object'
    ? data.proceduralModelCapabilityManifest
    : null
  const capabilities = manifest?.capabilities && typeof manifest.capabilities === 'object' ? manifest.capabilities : {}
  const spatial = capabilities.spatial && typeof capabilities.spatial === 'object' ? capabilities.spatial : {}
  const summary = {
    spatial: Boolean(manifest?.capabilities?.spatial),
    colliders: Array.isArray(spatial.colliders) ? spatial.colliders.length : 0,
    surfaces: Array.isArray(spatial.surfaces) ? spatial.surfaces.length : 0,
  }
  if (Array.isArray(spatial.polygonColliders) && spatial.polygonColliders.length) {
    summary.polygonColliders = spatial.polygonColliders.length
  }
  if (Array.isArray(spatial.waterVolumes) && spatial.waterVolumes.length) {
    summary.waterVolumes = spatial.waterVolumes.length
  }
  if (capabilities.interior && typeof capabilities.interior === 'object') summary.interior = true
  if (capabilities.interactions && typeof capabilities.interactions === 'object') summary.interactions = true
  if (Array.isArray(capabilities.environmentBindings) && capabilities.environmentBindings.length) {
    summary.environmentBindings = capabilities.environmentBindings.length
  }
  if (capabilities.visual?.animations) summary.animation = true
  if (spatial.traversability && typeof spatial.traversability === 'object') summary.traversability = true
  return summary
}

function isGateObject(name, info, featureId, data) {
  const text = [name, featureId, info?.typeLabel, info?.name].filter(Boolean).join(' ')
  return info?.kind === 'gate'
    || info?.isGateStructure === true
    || /建筑（校门）/.test(String(info?.typeLabel || ''))
    || /校门|学校大门|东门|南门|西门|北门|gate/i.test(text)
    || data?.referenceFeatureKind === 'gate'
}

/** 把单个引擎模型描述为统一清单对象（所有对象 editable=true，可被变换/复制/删除/实例覆盖）。 */
export function describeGlobalAssistantObject({ entry, model, info, assetSceneMode = false } = {}) {
  if (!entry || !model) return null
  const id = String(entry.id ?? model.userData?.sandboxModelId ?? '')
  if (!id) return null
  const data = model.userData && typeof model.userData === 'object' ? model.userData : {}
  const featureId = String(data.referenceFeatureId || info?.featureId || '')
  const name = String(entry.name || model.name || info?.name || featureId || id)
  const category = resolveCategory(model, data, info)
  const source = typeof data.proceduralModelSource === 'string' && data.proceduralModelSource.trim()
    ? data.proceduralModelSource
    : ''
  const glbRef = data.sandboxGlbAssetId || data.sandboxGlb || data.sandboxGlbRef
  const assetRef = data.assetRef && typeof data.assetRef === 'object' ? data.assetRef : null
  const assetId = String(data.assetId || assetRef?.assetId || '')
  const isAssetInstance = data.assetInstance === true || (Boolean(assetRef) && Boolean(assetId))
  const assetType = String(data.assetType || data.assetRef?.assetType || (isAssetInstance && data.assetRecipe ? 'recipe' : '') || '')
  const kind = isAssetInstance
    ? 'asset-instance'
    : (glbRef ? 'glb' : (source ? 'procedural' : 'serialized'))
  const assetKind = assetType || (source ? 'procedural' : (glbRef ? 'glb' : (isAssetInstance ? 'serialized' : 'serialized')))
  const position = { x: model.position?.x || 0, y: model.position?.y || 0, z: model.position?.z || 0 }
  const rotation = { x: model.rotation?.x || 0, y: model.rotation?.y || 0, z: model.rotation?.z || 0 }
  const scale = { x: model.scale?.x ?? 1, y: model.scale?.y ?? 1, z: model.scale?.z ?? 1 }
  const tree = readTreeInfo(model, data, info, category)
  let bounds = null
  if (tree && Number.isFinite(tree.crownRadiusM) && tree.crownRadiusM > 0) {
    const height = Number.isFinite(tree.heightM) && tree.heightM > 0 ? tree.heightM : (Math.abs(scale.y) || 1)
    bounds = makeBounds(
      position.x - tree.crownRadiusM,
      position.x + tree.crownRadiusM,
      position.z - tree.crownRadiusM,
      position.z + tree.crownRadiusM,
      position.y,
      position.y + height,
    )
  } else {
    try {
      model.updateWorldMatrix?.(true, true)
      const box = new THREE.Box3().setFromObject(model)
      bounds = boundsFromBox(box, position)
    } catch {
      bounds = boundsFromBox(null, position)
    }
  }
  const path = category === 'road' ? extractRoadPath(model, data) : null
  const polygon = extractPolygon(model, data)
  const infoObjectType = String(info?.objectType || info?.featureType || '')
  const objectType = String(data.proceduralModelConfig?.objectType || info?.typeLabel || infoObjectType || (glbRef ? 'GLB 模型' : '独立 3D 模型'))
  const typeLabel = String(info?.typeLabel || (category === 'road' ? '道路' : category === 'tree' ? '树木' : (glbRef ? 'GLB 模型' : (isAssetInstance ? '模型资产实例' : '模型'))))
  const capabilities = capabilitiesSummary(data)
  const overrides = Boolean(data.assetInstanceOverride === true || (data.assetInstanceOverrides && typeof data.assetInstanceOverrides === 'object' && Object.keys(data.assetInstanceOverrides).length))
  const hasProceduralSource = Boolean(source)
  return {
    id,
    name,
    category,
    typeLabel,
    objectType,
    featureId,
    kind,
    assetId,
    assetType,
    assetKind,
    instanceOf: assetId || '',
    isAssetInstance,
    isReference: Boolean(featureId) || info?.referenceData === true,
    isGate: isGateObject(name, info, featureId, data),
    editable: true,
    procedural: hasProceduralSource,
    hasProceduralSource,
    hasSpatialCapabilities: Boolean(capabilities.spatial) || category === 'tree',
    sourceKind: isAssetInstance ? 'asset-instance' : 'workspace-model',
    position: { x: round(position.x), y: round(position.y), z: round(position.z) },
    rotation: { x: round(rotation.x), y: round(rotation.y), z: round(rotation.z) },
    rotY: round(rotation.y),
    rotationY: round(rotation.y),
    scale: { x: round(scale.x), y: round(scale.y), z: round(scale.z) },
    bounds: bounds || null,
    size: boundsSize(bounds),
    ...(path ? { path } : {}),
    ...(polygon ? { polygon } : {}),
    ...(tree ? { tree } : {}),
    capabilities,
    overrides,
    ...(assetSceneMode ? { assetSceneMode: true } : {}),
  }
}

function normalizeSceneBounds(value) {
  const bounds = readBounds(value)
  if (!bounds) return null
  return {
    minX: round(bounds.minX),
    maxX: round(bounds.maxX),
    minZ: round(bounds.minZ),
    maxZ: round(bounds.maxZ),
  }
}

function aggregateTreeGroups(treeItems) {
  const groups = new Map()
  for (const item of treeItems) {
    const key = item.assetId || item.tree?.species || item.typeLabel || 'tree'
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        assetId: item.assetId || '',
        assetKind: item.assetKind || '',
        name: item.tree?.species || item.name || '树木',
        species: item.tree?.species || '',
        typeLabel: item.typeLabel || '树木',
        count: 0,
        sampleIds: [],
        items: [],
      })
    }
    const group = groups.get(key)
    group.count += 1
    if (group.sampleIds.length < 8) group.sampleIds.push(item.id)
    group.items.push(item)
  }
  return [...groups.values()]
}

/**
 * 组装全局 AI 场景清单 + 空间摘要：
 * - 非树对象全部详细列出（超出上限时按资产/类别聚合 + 样本 ID）；
 * - 树按资产/物种聚合，并附加少量代表实例（便于直接操作样本，其他实例可通过 query 获取）。
 */
export function buildGlobalAssistantScene({
  objects = [],
  getModel = () => null,
  featureInfoIndex = null,
  assetSceneMode = false,
  campusContext = null,
  worldState = null,
  maxObjects = DEFAULT_MAX_OBJECTS,
  treeSampleLimit = DEFAULT_TREE_SAMPLE_LIMIT,
} = {}) {
  const described = []
  for (const entry of Array.isArray(objects) ? objects : []) {
    const id = entry?.id !== undefined && entry?.id !== null ? String(entry.id) : ''
    if (!id) continue
    const model = typeof getModel === 'function' ? getModel(id) : null
    if (!model) continue
    const data = model.userData || {}
    const featureId = String(data.referenceFeatureId || '')
    const info = infoForFeature(featureInfoIndex, featureId)
    const item = describeGlobalAssistantObject({ entry, model, info, assetSceneMode })
    if (item) described.push(item)
  }

  const treeItems = described.filter(item => item.category === 'tree')
  const nonTreeItems = described.filter(item => item.category !== 'tree')

  // 非树对象数量保护：超出上限时把尾部对象按类别/资产聚合为 group + sampleIds
  // 预留 1 个位置给溢出聚合条目，保证总清单条目不超出 maxObjects（若产生多个 group 可能略超，执行前仍有服务端上限兜底）
  const nonTreeBudget = Math.max(1, Math.floor(Number(maxObjects) || DEFAULT_MAX_OBJECTS) - Math.max(0, Number(treeSampleLimit)) - 1)
  let detailedNonTree = nonTreeItems
  const nonTreeGroups = []
  if (nonTreeItems.length > nonTreeBudget) {
    detailedNonTree = nonTreeItems.slice(0, nonTreeBudget)
    const overflow = nonTreeItems.slice(nonTreeBudget)
    const grouped = new Map()
    for (const item of overflow) {
      const key = item.assetId || item.category || 'other'
      if (!grouped.has(key)) {
        grouped.set(key, { key, items: [] })
      }
      grouped.get(key).items.push(item)
    }
    for (const group of grouped.values()) {
      const sample = group.items.slice(0, 8)
      nonTreeGroups.push({
        id: 'group:' + group.key,
        name: (sample[0]?.name || group.key) + '（' + group.items.length + ' 个实例）',
        category: sample[0]?.category || 'custom',
        typeLabel: sample[0]?.typeLabel || '模型',
        objectType: sample[0]?.objectType || '模型',
        kind: 'asset-group',
        assetId: sample[0]?.assetId || '',
        assetKind: sample[0]?.assetKind || '',
        isAssetInstance: Boolean(sample[0]?.assetId),
        editable: true,
        procedural: false,
        sourceKind: 'workspace-model',
        instanceCount: group.items.length,
        sampleIds: sample.map(item => item.id),
        bounds: mergeBounds(group.items.map(item => item.bounds)),
        position: sample[0]?.position || null,
      })
    }
  }

  // 树：按资产/物种聚合 + 代表实例
  const treeGroups = aggregateTreeGroups(treeItems)
  const sampleTrees = []
  const wanted = Math.max(0, Math.floor(Number(treeSampleLimit) || 0))
  if (wanted > 0 && treeItems.length) {
    const seen = new Set()
    // 先每种树资产取 1 棵，再补齐
    for (const group of treeGroups) {
      if (sampleTrees.length >= wanted) break
      const first = group.items[0]
      if (first && !seen.has(first.id)) {
        sampleTrees.push(first)
        seen.add(first.id)
      }
    }
    for (const item of treeItems) {
      if (sampleTrees.length >= wanted) break
      if (!seen.has(item.id)) {
        sampleTrees.push(item)
        seen.add(item.id)
      }
    }
  }

  const inventory = [...detailedNonTree, ...sampleTrees, ...nonTreeGroups]
  const byCategory = {}
  const byKind = {}
  for (const item of described) {
    byCategory[item.category] = (byCategory[item.category] || 0) + 1
    byKind[item.kind] = (byKind[item.kind] || 0) + 1
  }

  const contextBounds = normalizeSceneBounds(campusContext?.contentBounds)
    || normalizeSceneBounds(campusContext?.walkableBounds)
    || normalizeSceneBounds(campusContext?.bounds)
    || normalizeSceneBounds(worldState?.bounds)
  const contentBounds = normalizeSceneBounds(campusContext?.contentBounds) || contextBounds
  const walkableBounds = normalizeSceneBounds(campusContext?.walkableBounds)
  const roads = detailedNonTree
    .filter(item => item.category === 'road')
    .slice(0, MAX_ROAD_ENTRIES)
    .map(item => ({
      id: item.id,
      name: item.name,
      ...(item.path?.width ? { width: item.path.width } : {}),
      ...(item.path ? { path: { points: item.path.points, closed: item.path.closed === true } } : {}),
      ...(item.bounds ? { bounds: item.bounds } : {}),
    }))
  const gates = described
    .filter(item => item.isGate)
    .slice(0, MAX_GATE_ENTRIES)
    .map(item => ({
      id: item.id,
      name: item.name,
      position: item.position,
      bounds: item.bounds,
      rotY: item.rotY,
    }))

  const sceneContext = {
    mode: assetSceneMode ? 'campus-assets' : (described.some(item => item.isReference) ? 'reference-campus' : 'sandbox'),
    units: 'meters',
    upAxis: '+Y',
    rotationUnit: 'radians',
    bounds: contextBounds,
    contentBounds,
    walkableBounds,
    counts: {
      totalModels: described.length,
      inventoryObjects: inventory.length,
      byCategory,
      byKind,
      treeTotal: treeItems.length,
      roadCount: roads.length,
      gateCount: gates.length,
      assetInstanceCount: described.filter(item => item.isAssetInstance).length,
      proceduralCount: described.filter(item => item.procedural).length,
    },
    roads,
    gates,
    treeSummary: {
      total: treeItems.length,
      groups: treeGroups.map(group => ({
        assetId: group.assetId,
        name: group.name,
        species: group.species,
        typeLabel: group.typeLabel,
        count: group.count,
        sampleIds: group.sampleIds,
      })),
    },
  }

  return { objects: inventory, sceneContext }
}

function matchesQuery(item, query) {
  if (query.ids?.length && !query.ids.includes(item.id)) return false
  if (query.category && item.category !== query.category) return false
  if (query.categories?.length && !query.categories.includes(item.category)) return false
  if (query.kind && item.kind !== query.kind && item.assetKind !== query.kind) return false
  if (query.kinds?.length && !query.kinds.includes(item.kind) && !query.kinds.includes(item.assetKind)) return false
  if (query.assetId && item.assetId !== query.assetId) return false
  if (query.assetIds?.length && !query.assetIds.includes(item.assetId)) return false
  if (query.featureId && item.featureId !== query.featureId) return false
  if (query.search) {
    const text = [item.name, item.typeLabel, item.objectType, item.id, item.featureId, item.tree?.species, item.assetId]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    if (!text.includes(String(query.search).toLowerCase())) return false
  }
  return true
}

/**
 * 解析 AI 返回的 query_scene / queries 请求：按条件在当前完整场景中检索对象并返回统一字段清单。
 * 用于「按需查询」场景（例如用户要求操作某片区域的树，AI 先按区域/资产查询具体 ID）。
 */
export function queryGlobalAssistantScene({
  objects = [],
  getModel = () => null,
  featureInfoIndex = null,
  assetSceneMode = false,
  query = {},
} = {}) {
  const normalizedQuery = query && typeof query === 'object' ? query : {}
  const limit = Math.max(1, Math.min(120, Math.floor(Number(normalizedQuery.limit) || 60)))
  const within = readBounds(normalizedQuery.within)
  const near = normalizedQuery.near && typeof normalizedQuery.near === 'object'
    ? {
        x: Number(normalizedQuery.near.x),
        z: Number(normalizedQuery.near.z),
        radius: Number(normalizedQuery.near.radius),
      }
    : null
  const results = []
  let totalMatched = 0
  for (const entry of Array.isArray(objects) ? objects : []) {
    const id = entry?.id !== undefined && entry?.id !== null ? String(entry.id) : ''
    if (!id) continue
    const model = typeof getModel === 'function' ? getModel(id) : null
    if (!model) continue
    const data = model.userData || {}
    const featureId = String(data.referenceFeatureId || '')
    const info = infoForFeature(featureInfoIndex, featureId)
    // 先做廉价过滤（类别/名称/资产等），避免为不相关对象计算包围盒
    const category = resolveCategory(model, data, info)
    const name = String(entry.name || model.name || info?.name || featureId || id)
    const preItem = {
      id,
      name,
      category,
      kind: data.assetInstance ? 'asset-instance' : (data.proceduralModelSource ? 'procedural' : (data.sandboxGlbAssetId ? 'glb' : 'serialized')),
      assetId: String(data.assetId || data.assetRef?.assetId || ''),
      assetKind: String(data.assetType || data.assetRef?.assetType || ''),
      featureId,
      typeLabel: String(info?.typeLabel || ''),
      objectType: String(data.proceduralModelConfig?.objectType || info?.typeLabel || ''),
      tree: null,
      bounds: null,
      position: model.position ? { x: model.position.x, y: model.position.y, z: model.position.z } : null,
    }
    if (!matchesQuery(preItem, normalizedQuery)) continue
    const described = describeGlobalAssistantObject({ entry, model, info, assetSceneMode })
    if (!described || !matchesQuery(described, normalizedQuery)) continue
    if (within && described.bounds) {
      const intersects = described.bounds.maxX >= within.minX && described.bounds.minX <= within.maxX
        && described.bounds.maxZ >= within.minZ && described.bounds.minZ <= within.maxZ
      if (!intersects) continue
    }
    if (near && Number.isFinite(near.x) && Number.isFinite(near.z) && Number.isFinite(near.radius)) {
      const centerX = described.bounds ? (described.bounds.minX + described.bounds.maxX) / 2 : (described.position?.x || 0)
      const centerZ = described.bounds ? (described.bounds.minZ + described.bounds.maxZ) / 2 : (described.position?.z || 0)
      if (Math.hypot(centerX - near.x, centerZ - near.z) > near.radius) continue
    }
    totalMatched += 1
    if (results.length < limit) results.push(described)
  }
  return { count: results.length, totalMatched, objects: results }
}
