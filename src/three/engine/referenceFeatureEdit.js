/**
 * 参考校园底景建筑的可编辑化支撑：
 * - 从场景中的底景建筑节点反推世界占地、尺寸与可保存的展示信息；
 * - 从 createCampusScene 写入的 rebuildOptions 解析出程序化重建配方，供
 *   referenceBuildingProceduralSource 生成带源码的沙盒模型；
 * - 提供生成模型（AI 优化/重做）与参考建筑的对齐算法；
 * - 解析快照中的底景覆盖记录（顶层字段 + 模型 userData 双保险，兼容协作合并只保留模型的情况）。
 */
import * as THREE from 'three'
import {
  CAMPUS_BUILDING_TEMPLATES,
  getBuildingFloorLayout,
  normalizeBuildingParameters,
} from '../world/campus/campusAssetLibrary.js'
import { fitModelToFootprint } from '../sandbox/footprintFit.js'
import { REFERENCE_CAMPUS_PALETTE } from '../world/campus/referenceCampusPalette.js'

// 参考校园「校园 Demo」配色兜底值（与 referenceBuildingProceduralSource / 参考底景同源）。
const DEFAULT_COLORS = Object.freeze({
  wall: REFERENCE_CAMPUS_PALETTE.building.kindWalls.default[2],
  roof: REFERENCE_CAMPUS_PALETTE.building.defaultRoof,
  window: REFERENCE_CAMPUS_PALETTE.building.details.window,
  trim: REFERENCE_CAMPUS_PALETTE.building.details.trim,
  door: REFERENCE_CAMPUS_PALETTE.building.details.door,
  roofDark: '#bab6ab',
  stone: REFERENCE_CAMPUS_PALETTE.building.details.stone,
  stoneLight: REFERENCE_CAMPUS_PALETTE.building.details.stoneLight,
})

function finite(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function hasNumericOverride(value) {
  return value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value))
}

function materialColor(material, fallback) {
  const hex = material?.color?.getHexString?.()
  return hex ? '#' + hex : fallback
}

function materialNumber(material, property, fallback) {
  const value = material?.[property]
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value))
    ? Number(value)
    : fallback
}

function findPrimaryReferenceTarget(targets) {
  const list = Array.isArray(targets) ? targets.filter(target => target?.isObject3D) : []
  return list.find(target => target.userData?.buildingId || target.userData?.objectType === 'building') || list[0] || null
}

function findFoundationTarget(targets, primary) {
  const list = Array.isArray(targets) ? targets : []
  return list.find(target => target?.isMesh && String(target.name || '').startsWith('building-foundation'))
    || list.find(target => target?.isMesh && target.userData?.featureId && target !== primary)
    || primary?.userData?.foundationMesh
    || null
}

/** 从底景建筑节点提取世界占地、尺寸与展示信息（不修改场景/Feature 数据）。 */
export function collectReferenceFeatureGeometry(targets, { featureId = '', info = null } = {}) {
  const primary = findPrimaryReferenceTarget(targets)
  if (!primary) return null
  const list = (Array.isArray(targets) ? targets : []).filter(target => target?.isObject3D)
  primary.updateWorldMatrix(true, true)
  const worldCenter = primary.getWorldPosition(new THREE.Vector3())
  const rotationY = finite(primary.rotation?.y, 0)
  const isBuildingTarget = Boolean(primary.userData?.buildingId || primary.userData?.objectType === 'building')
  const isTreeTarget = primary.userData?.objectType === 'tree' || info?.objectType === 'tree'

  const totalBounds = new THREE.Box3()
  for (const target of list) totalBounds.expandByObject(target)
  let primaryBounds = new THREE.Box3().setFromObject(primary)
  let treeFallback = false
  if (isTreeTarget && primaryBounds.isEmpty()) {
    // 参考树在底景中是空 Feature 节点（视觉由 InstancedMesh 代理），按真实冠幅/树高合成包围盒与占地。
    const crownRadius = Number(primary.userData?.crownRadiusM) || Number(info?.metrics?.crownRadiusM) || 3
    const treeHeight = Number(primary.userData?.heightM) || Number(info?.metrics?.treeHeightM) || Math.max(6, crownRadius * 2.2)
    primaryBounds = new THREE.Box3(
      new THREE.Vector3(worldCenter.x - crownRadius, 0, worldCenter.z - crownRadius),
      new THREE.Vector3(worldCenter.x + crownRadius, treeHeight, worldCenter.z + crownRadius),
    )
    if (totalBounds.isEmpty()) totalBounds.copy(primaryBounds)
    treeFallback = true
  }
  if (totalBounds.isEmpty()) return null
  if (primaryBounds.isEmpty()) primaryBounds = totalBounds.clone()

  // 建筑 Group / 树节点以节点世界位置为原点；道路/区域/水体 Mesh 的几何直接写入世界坐标，
  // 原点在 (0,0,0)，必须取包围盒中心，否则模型会被错误放到世界原点。
  let center
  if (isBuildingTarget || treeFallback || primaryBounds.isEmpty()) {
    center = { x: worldCenter.x, z: worldCenter.z }
  } else {
    const boundsCenter = primaryBounds.getCenter(new THREE.Vector3())
    center = { x: boundsCenter.x, z: boundsCenter.z }
  }

  const rawPolygon = Array.isArray(primary.userData?.collisionPolygon) && primary.userData.collisionPolygon.length >= 3
    ? primary.userData.collisionPolygon
      .map(point => Array.isArray(point) ? { x: finite(point[0], NaN), z: finite(point[1], NaN) } : null)
      .filter(point => point && Number.isFinite(point.x) && Number.isFinite(point.z))
    : []
  let footprintWorld = rawPolygon
  if (footprintWorld.length < 3) {
    footprintWorld = [
      { x: primaryBounds.min.x, z: primaryBounds.min.z },
      { x: primaryBounds.max.x, z: primaryBounds.min.z },
      { x: primaryBounds.max.x, z: primaryBounds.max.z },
      { x: primaryBounds.min.x, z: primaryBounds.max.z },
    ]
  }
  const footprintLocal = footprintWorld.map(point => ({
    x: point.x - center.x,
    z: point.z - center.z,
  }))
  const xs = footprintLocal.map(point => point.x)
  const zs = footprintLocal.map(point => point.z)
  const width = Math.max(0.01, Math.max(...xs) - Math.min(...xs))
  const depth = Math.max(0.01, Math.max(...zs) - Math.min(...zs))
  const totalSize = totalBounds.getSize(new THREE.Vector3())
  const primaryTop = primaryBounds.max.y
  const primaryBottom = primaryBounds.min.y
  const totalTop = totalBounds.max.y
  const totalBottom = totalBounds.min.y
  const wallHeight = finite(primary.userData?.buildingHeight, Math.max(0.1, primaryTop - primaryBottom))
  const floors = finite(primary.userData?.floorCount, finite(info?.metrics?.floors, 1))
  const name = String(info?.name || primary.userData?.displayName || primary.name || featureId || '参考建筑')

  return {
    featureId: String(featureId || ''),
    name,
    buildingId: primary.userData?.buildingId ? String(primary.userData.buildingId) : null,
    rotationY,
    center: { x: center.x, y: 0, z: center.z },
    footprintLocal,
    footprintWorld: footprintWorld.map(point => ({ x: point.x, z: point.z })),
    size: {
      width,
      depth,
      height: Math.max(0.01, totalTop - totalBottom),
      wallHeight,
      floors,
    },
    bounds: {
      minX: totalBounds.min.x,
      maxX: totalBounds.max.x,
      minY: totalBounds.min.y,
      maxY: totalBounds.max.y,
      minZ: totalBounds.min.z,
      maxZ: totalBounds.max.z,
      top: totalTop,
    },
    primarySize: {
      width: Math.max(0.01, primaryBounds.max.x - primaryBounds.min.x),
      depth: Math.max(0.01, primaryBounds.max.z - primaryBounds.min.z),
      height: Math.max(0.01, primaryTop - primaryBottom),
    },
    totalSize: { width: totalSize.x, height: totalSize.y, depth: totalSize.z },
    featureInfo: info ? JSON.parse(JSON.stringify(info)) : null,
  }
}

/**
 * 解析底景建筑的 createPixelBuilding 重建配方。
 * 优先读取 createCampusScene 写入的 rebuildOptions，保证与底景外观使用同一套参数。
 */
export function collectReferenceBuildingRecipe(targets, geometry, { featureId = '', info = null } = {}) {
  const primary = findPrimaryReferenceTarget(targets)
  if (!primary || !geometry?.footprintLocal?.length) return null
  const rebuild = primary.userData?.rebuildOptions && typeof primary.userData.rebuildOptions === 'object'
    ? primary.userData.rebuildOptions
    : {}
  const materials = rebuild.materials && typeof rebuild.materials === 'object' ? rebuild.materials : {}
  const template = String(rebuild.template || primary.userData?.buildingTemplate || '教学楼')
  const basePreset = CAMPUS_BUILDING_TEMPLATES[template] || CAMPUS_BUILDING_TEMPLATES['教学楼']
  const preset = normalizeBuildingParameters(basePreset, {
    height: hasNumericOverride(rebuild.height) ? Number(rebuild.height) : undefined,
    floors: rebuild.floors,
    roofRise: rebuild.roofRise,
    windowDensity: rebuild.windowDensity,
    windowWidth: rebuild.windowWidth,
    windowHeight: rebuild.windowHeight,
    doorWidth: rebuild.doorWidth,
    roofStyle: rebuild.roofStyle,
  })
  const buildingHeight = Math.max(0.1, finite(primary.userData?.buildingHeight, preset.height))
  const basePresetHeight = Math.max(1, Number(basePreset.height) || 4)
  const basePresetFloors = Math.max(1, Number(basePreset.floors) || 1)
  const basePresetFloorHeight = Math.max(0.5, basePresetHeight / basePresetFloors)
  const templateWindowHeight = Math.max(0.2, Number(basePreset.windowHeight) || 0.6)
  const templateWindowWidth = Math.max(0.2, Number(basePreset.windowWidth) || 0.48)
  const requestedFloors = hasNumericOverride(rebuild.floors) ? Number(rebuild.floors) : preset.floors
  const clampedRequestedFloors = Math.max(1, Math.min(30, Math.floor(requestedFloors) || 1))
  const floorCount = Math.max(1, Math.min(30, Math.floor(finite(primary.userData?.floorCount, clampedRequestedFloors)) || 1))
  const metricFloorHeight = buildingHeight / clampedRequestedFloors
  const metricWindowHeightRatio = Math.max(0.12, Math.min(0.62, templateWindowHeight / basePresetFloorHeight))
  const floorLayout = getBuildingFloorLayout(buildingHeight, floorCount, metricFloorHeight * metricWindowHeightRatio)
  const windowHeight = floorLayout.windowHeight
  const windowWidthRatio = templateWindowWidth / templateWindowHeight
  const metricRoofRise = !hasNumericOverride(rebuild.roofRise)
    ? Math.max(0.1, Math.min(buildingHeight * 0.35, buildingHeight * ((Number(basePreset.roofRise) || 0) / basePresetHeight)))
    : null
  const roofRise = metricRoofRise !== null ? metricRoofRise : Math.max(0, Number(preset.roofRise) || 0)

  const roofMesh = primary.children?.find?.(child => child?.userData?.objectType === 'building-roof') || null
  const roofStyle = String(primary.userData?.roofStyle || roofMesh?.userData?.roofStyle || preset.roofStyle || 'flat')
  const roofGlass = roofStyle === 'glass'
  const wallMaterial = rebuild.wallMaterial
    || primary.children?.find?.(child => child?.userData?.objectType === 'building-wall')?.material
    || null
  // 屋顶色以底景建筑实际屋顶 Mesh 的材质为准（参考校园每栋屋顶按校园 Demo 取色：默认 #e3ded1、
  // 图书馆 #c9d3d2、文化建筑 #5d5248、校门 #8b6d57），保证预转换模型与底景逐栋同色；
  // 缺失屋顶 Mesh 时才回退到旧 materials.roofRed / window。
  const roofMaterial = roofMesh?.material
    || (roofGlass ? materials.window : (materials.roofRed || materials.roof))
  const wallShape = rebuild.footprint && typeof rebuild.footprint.extractPoints === 'function' ? rebuild.footprint : null
  let footprint = []
  if (wallShape) {
    footprint = wallShape.extractPoints(1).shape
      .map(point => ({ x: finite(point.x, NaN), y: finite(point.y, NaN) }))
      .filter(point => Number.isFinite(point.x) && Number.isFinite(point.y))
  }
  if (footprint.length < 3) {
    footprint = geometry.footprintLocal.map(point => ({ x: point.x, y: -point.z }))
  }
  const hasFootprintShape = footprint.length >= 3
  const foundation = findFoundationTarget(targets, primary)
  const foundationY = Number.isFinite(Number(foundation?.position?.y)) ? Number(foundation.position.y) : 0.08
  const entranceIndexRaw = primary.userData?.entrance?.edgeIndex ?? rebuild.entranceEdgeIndex
  const entranceEdgeIndex = Number.isInteger(Number(entranceIndexRaw)) && Number(entranceIndexRaw) >= 0
    ? Number(entranceIndexRaw)
    : null
  const name = String(info?.name || geometry.name || primary.userData?.displayName || primary.name || featureId || '参考校园建筑')

  return {
    version: 1,
    featureId: String(featureId || geometry.featureId || ''),
    name,
    template,
    footprint,
    hasFootprintShape,
    width: geometry.size.width,
    depth: geometry.size.depth,
    height: buildingHeight,
    floors: floorCount,
    roofStyle,
    roofRise,
    roofGlass,
    // 与底景建筑材质一致的墙/屋顶粗糙度与金属度（图书馆青灰墙 r0.32/m0.12、玻璃屋顶 r0.62/m0.05 等）。
    wallRoughness: materialNumber(wallMaterial, 'roughness', 0.82),
    wallMetalness: materialNumber(wallMaterial, 'metalness', 0),
    roofRoughness: materialNumber(roofMaterial, 'roughness', roofGlass ? 0.62 : 0.84),
    roofMetalness: materialNumber(roofMaterial, 'metalness', roofGlass ? 0.05 : 0),
    windowDensity: preset.windowDensity,
    windowWidthRatio,
    metricWindowHeightRatio,
    doorWidth: preset.doorWidth,
    entranceEdgeIndex,
    buildingBaseY: Number.isFinite(Number(primary.position?.y)) ? Number(primary.position.y) : 0.16,
    foundationY,
    colors: {
      wall: materialColor(wallMaterial, DEFAULT_COLORS.wall),
      roof: materialColor(roofMaterial, roofGlass ? DEFAULT_COLORS.window : DEFAULT_COLORS.roof),
      window: materialColor(materials.window, DEFAULT_COLORS.window),
      trim: materialColor(materials.windowTrim, DEFAULT_COLORS.trim),
      door: materialColor(materials.door, DEFAULT_COLORS.door),
      roofDark: materialColor(materials.roofDark || materials.roof, DEFAULT_COLORS.roofDark),
      stone: materialColor(materials.stone, DEFAULT_COLORS.stone),
      stoneLight: materialColor(materials.stoneLight || materials.windowTrim, DEFAULT_COLORS.stoneLight),
    },
  }
}

/**
 * 把 AI 生成模型对齐到参考建筑：底面贴合 footprint、水平居中、落地 y=0，并把总高度缩放到参考建筑高度。
 */
export function alignGeneratedModelToReference(model, geometry, options = {}) {
  if (!model?.isObject3D || !Array.isArray(geometry?.footprintLocal) || geometry.footprintLocal.length < 3) return null
  const mode = options.mode === 'space' ? 'space' : 'area'
  const fit = fitModelToFootprint(model, geometry.footprintLocal, mode)
  if (!fit) return null
  const targetHeight = Number(geometry?.size?.height)
  let heightScale = 1
  if (Number.isFinite(targetHeight) && targetHeight > 0) {
    const beforeHeightBounds = new THREE.Box3().setFromObject(model)
    const currentHeight = beforeHeightBounds.max.y - beforeHeightBounds.min.y
    if (Number.isFinite(currentHeight) && currentHeight > 1e-4) {
      heightScale = Math.min(5, Math.max(0.2, targetHeight / currentHeight))
      model.scale.y *= heightScale
      model.updateMatrixWorld(true)
      const scaledBounds = new THREE.Box3().setFromObject(model)
      model.position.y -= scaledBounds.min.y
      model.updateMatrixWorld(true)
    }
  }
  const finalBounds = new THREE.Box3().setFromObject(model)
  const finalCenter = finalBounds.getCenter(new THREE.Vector3())
  model.position.x -= finalCenter.x
  model.position.z -= finalCenter.z
  model.position.y -= finalBounds.min.y
  model.updateMatrixWorld(true)
  const alignedBounds = new THREE.Box3().setFromObject(model)
  const alignedSize = alignedBounds.getSize(new THREE.Vector3())
  return {
    mode,
    scaleX: fit.scaleX,
    scaleZ: fit.scaleZ,
    heightScale,
    width: fit.width,
    depth: fit.depth,
    alignedWidth: alignedSize.x,
    alignedDepth: alignedSize.z,
    alignedHeight: alignedSize.y,
    targetHeight: Number.isFinite(targetHeight) ? targetHeight : null,
  }
}

export function normalizeReferenceFeatureOverrideEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
  const featureId = String(entry.featureId ?? '').trim()
  const modelId = String(entry.modelId ?? '').trim()
  if (!featureId || !modelId) return null
  return {
    featureId,
    modelId,
    mode: entry.mode === 'ai' ? 'ai' : 'converted',
    name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : null,
    featureName: typeof entry.featureName === 'string' && entry.featureName.trim() ? entry.featureName.trim() : null,
    createdAt: typeof entry.createdAt === 'string' && entry.createdAt.trim() ? entry.createdAt.trim() : null,
  }
}

function readSerializedModelUserData(item) {
  const root = item?.object?.object && typeof item.object.object === 'object' ? item.object.object : item?.object
  return root?.userData && typeof root.userData === 'object' ? root.userData : {}
}

/**
 * 从沙盒快照恢复底景覆盖映射：
 * - 顶层 referenceFeatureOverrides 是权威展示信息；
 * - 模型 userData 的 referenceFeatureId / referenceFeatureOverrideMode 是持久化兜底，
 *   协作服务端按地块合并快照时即使顶层字段缺失/过期也能还原覆盖关系；
 * - 忽略已不存在的模型，避免残留覆盖把底景错误隐藏。
 */
export function collectSnapshotReferenceFeatureOverrides(snapshot) {
  const models = Array.isArray(snapshot?.models) ? snapshot.models : []
  const validModelIds = new Set()
  for (const item of models) {
    if (item?.id === undefined || item?.id === null) continue
    if (!item.object && !item.referenceModel?.featureId) continue
    validModelIds.add(String(item.id))
  }
  const byModelId = new Map()
  for (const raw of Array.isArray(snapshot?.referenceFeatureOverrides) ? snapshot.referenceFeatureOverrides : []) {
    const entry = normalizeReferenceFeatureOverrideEntry(raw)
    if (!entry || !validModelIds.has(entry.modelId)) continue
    byModelId.set(entry.modelId, entry)
  }
  for (const item of models) {
    if (item?.id === undefined || item?.id === null) continue
    const modelId = String(item.id)
    if (!validModelIds.has(modelId)) continue
    const existing = byModelId.get(modelId) || null
    const itemName = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : null
    // 轻量描述（未修改预转换模型）：只需 featureId，名称/覆盖模式由参考数据与默认 converted 推导。
    const referenceModel = item.referenceModel && typeof item.referenceModel === 'object' ? item.referenceModel : null
    if (referenceModel?.featureId) {
      const featureId = String(referenceModel.featureId).trim()
      if (!featureId) continue
      byModelId.set(modelId, {
        featureId,
        modelId,
        mode: referenceModel.mode === 'ai' ? 'ai' : 'converted',
        name: existing?.name || (typeof referenceModel.name === 'string' && referenceModel.name.trim() ? referenceModel.name.trim() : itemName),
        featureName: existing?.featureName || (typeof referenceModel.featureName === 'string' && referenceModel.featureName.trim() ? referenceModel.featureName.trim() : null),
        createdAt: existing?.createdAt || (typeof referenceModel.createdAt === 'string' && referenceModel.createdAt.trim() ? referenceModel.createdAt.trim() : null),
      })
      continue
    }
    if (!item.object) continue
    const userData = readSerializedModelUserData(item)
    const featureId = typeof userData.referenceFeatureId === 'string' ? userData.referenceFeatureId.trim() : ''
    if (!featureId) continue
    const mode = userData.referenceFeatureOverrideMode === 'ai'
      ? 'ai'
      : (userData.referenceFeatureOverrideMode === 'converted' ? 'converted' : (existing?.mode || 'converted'))
    byModelId.set(modelId, {
      featureId,
      modelId,
      mode,
      name: existing?.name || itemName,
      featureName: typeof userData.referenceFeatureName === 'string' && userData.referenceFeatureName.trim()
        ? userData.referenceFeatureName.trim()
        : (existing?.featureName || null),
      createdAt: existing?.createdAt || null,
    })
  }
  return Array.from(byModelId.values())
}
