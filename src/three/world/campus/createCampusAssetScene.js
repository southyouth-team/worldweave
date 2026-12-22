// 「模型资产 + 场景实例」模式下的校园地面/环境底座：
// 不再创建参考校园 v2 底景建筑/道路/水体/树等模型，只保留与原参考校园一致的地面、远景色、
// 地块/可行走范围、玩家角色与场景元数据；所有模型由资产库 + 场景实例按需构建并叠加。
import { REFERENCE_CAMPUS_PALETTE } from './referenceCampusPalette.js'
import { createCampusPlayer, REFERENCE_PLAYER_LOCOMOTION } from './createCampusPlayer.js'

const DEFAULT_MARGIN = 23.65
const DEFAULT_BOUNDS = Object.freeze({ minX: -800, maxX: 800, minZ: -505, maxZ: 505 })
const DEFAULT_SPAWN = Object.freeze({ x: -305, z: -193 })

function finite(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function normalizeBounds(input, fallback = DEFAULT_BOUNDS) {
  const source = input && typeof input === 'object' ? input : fallback
  const minX = finite(source.minX, fallback.minX)
  const maxX = finite(source.maxX, fallback.maxX)
  const minZ = finite(source.minZ, fallback.minZ)
  const maxZ = finite(source.maxZ, fallback.maxZ)
  if (!(maxX > minX) || !(maxZ > minZ)) return { ...fallback }
  return { minX, maxX, minZ, maxZ }
}

export function expandAssetSceneBounds(bounds, margin = DEFAULT_MARGIN) {
  const b = normalizeBounds(bounds)
  const pad = Math.max(0, finite(margin, DEFAULT_MARGIN))
  return { minX: b.minX - pad, maxX: b.maxX + pad, minZ: b.minZ - pad, maxZ: b.maxZ + pad }
}

/** 解析资产场景上下文：可来自新格式快照的 campusScene 字段，缺省时按世界 bounds 推导。 */
export function resolveAssetSceneContext(input = {}) {
  const source = input && typeof input === 'object' ? input : {}
  const contentBounds = normalizeBounds(
    source.contentBounds || (source.world ? source.world.bounds : null) || source.bounds,
    DEFAULT_BOUNDS,
  )
  const walkableBounds = normalizeBounds(
    source.walkableBounds,
    expandAssetSceneBounds(contentBounds, DEFAULT_MARGIN),
  )
  const width = Math.max(20, contentBounds.maxX - contentBounds.minX)
  const depth = Math.max(20, contentBounds.maxZ - contentBounds.minZ)
  const environment = source.environment && typeof source.environment === 'object'
    ? source.environment
    : REFERENCE_CAMPUS_PALETTE.environment
  return {
    contentBounds,
    walkableBounds,
    spawn: {
      x: finite(source.spawn?.x, DEFAULT_SPAWN.x),
      z: finite(source.spawn?.z, DEFAULT_SPAWN.z),
    },
    mapBounds: source.mapBounds && typeof source.mapBounds === 'object'
      ? source.mapBounds
      : { left: 153, top: 49, right: 844, bottom: 466 },
    worldUnitsPerPixel: finite(source.worldUnitsPerPixel, 1) > 0 ? finite(source.worldUnitsPerPixel, 1) : 1,
    worldUnitsPerMeter: finite(source.worldUnitsPerMeter, 1) > 0 ? finite(source.worldUnitsPerMeter, 1) : 1,
    isMetricReference: source.isMetricReference !== false,
    worldWidth: width,
    worldDepth: depth,
    worldScale: finite(source.worldScale, width / 150) || width / 150,
    environment,
    ground: {
      campus: source.ground?.campus || REFERENCE_CAMPUS_PALETTE.ground.campus,
      horizon: source.ground?.horizon || REFERENCE_CAMPUS_PALETTE.ground.horizon,
    },
  }
}

/** 生成与 resolveCampusWorldTransform 返回值同形的米制世界换算，供引擎既有代码复用。 */
export function createAssetCampusWorldTransform(contextInput = {}) {
  const context = resolveAssetSceneContext(contextInput)
  const mapBounds = context.mapBounds
  const centerX = (finite(mapBounds.left, 153) + finite(mapBounds.right, 844)) / 2
  const centerY = (finite(mapBounds.top, 49) + finite(mapBounds.bottom, 466)) / 2
  const units = context.worldUnitsPerPixel
  const pixelToWorld = (pixelX, pixelY) => ({
    x: (Number(pixelX) - centerX) * units,
    z: (Number(pixelY) - centerY) * units,
  })
  return {
    ...context,
    mapBounds,
    pixelToWorld,
    rectToWorld: ([left, top, right, bottom]) => {
      const center = pixelToWorld((left + right) / 2, (top + bottom) / 2)
      return { ...center, width: (right - left) * units, depth: (bottom - top) * units }
    },
    lengthToWorld: lengthPx => Number(lengthPx) * units,
  }
}

export function createCampusAssetScene(THREE, contextInput = {}) {
  const context = resolveAssetSceneContext(contextInput)
  const root = new THREE.Group()
  root.name = 'CampusModelAssetWorld'
  const content = context.contentBounds
  const worldWidth = Math.max(20, content.maxX - content.minX)
  const worldDepth = Math.max(20, content.maxZ - content.minZ)
  const centerX = (content.minX + content.maxX) / 2
  const centerZ = (content.minZ + content.maxZ) / 2

  const groundMaterial = new THREE.MeshStandardMaterial({
    color: context.ground.campus,
    roughness: 0.96,
    metalness: 0,
    flatShading: true,
  })
  const horizonMaterial = new THREE.MeshStandardMaterial({
    color: context.ground.horizon,
    roughness: 1,
    metalness: 0,
    flatShading: true,
  })

  // 与 createCampusScene 保持同名节点，便于隐藏整块底图/切换地块地面时复用既有逻辑。
  const soil = new THREE.Mesh(new THREE.BoxGeometry(worldWidth + 4, 0.9, worldDepth + 4), groundMaterial)
  soil.name = 'campus-ground-soil'
  soil.position.set(centerX, -0.45, centerZ)
  soil.receiveShadow = true
  root.add(soil)

  const horizonGround = new THREE.Mesh(new THREE.PlaneGeometry(20000, 20000), horizonMaterial)
  horizonGround.name = 'campus-horizon-ground'
  horizonGround.rotation.x = -Math.PI / 2
  horizonGround.position.set(centerX, 0.001, centerZ)
  horizonGround.receiveShadow = true
  horizonGround.userData.supportsStanding = true
  horizonGround.userData.walkable = true
  horizonGround.userData.supportSurfaceId = 'campus:horizon-ground'
  root.add(horizonGround)

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(worldWidth, worldDepth), groundMaterial)
  ground.name = 'campus-ground-plain'
  ground.rotation.x = -Math.PI / 2
  ground.position.set(centerX, 0.015, centerZ)
  ground.receiveShadow = true
  ground.userData.supportsStanding = true
  ground.userData.walkable = true
  ground.userData.supportSurfaceId = 'campus:ground'
  root.add(ground)

  const border = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(worldWidth, 0.04, worldDepth)),
    new THREE.LineBasicMaterial({ color: '#d6c49d' }),
  )
  border.name = 'campus-ground-border'
  border.position.set(centerX, 0.04, centerZ)
  root.add(border)

  const character = createCampusPlayer(THREE, { locomotion: REFERENCE_PLAYER_LOCOMOTION })
  character.position.set(context.spawn.x, 0, context.spawn.z)
  root.add(character)

  root.userData.playerSpawn = { x: context.spawn.x, z: context.spawn.z }
  root.userData.playerSprite = character
  root.userData.updatePlayerAnimation = (moving, seconds, dx = 0, dz = 0) => {
    character.userData.updateAnimation?.call(character, moving, seconds, dx, dz)
  }
  root.userData.contentBounds = {
    ...content,
    centerX,
    centerZ,
    width: worldWidth,
    depth: worldDepth,
  }
  root.userData.walkableBounds = { ...context.walkableBounds }
  root.userData.sampleBounds = {
    width: worldWidth,
    depth: worldDepth,
    centerX,
    centerZ,
  }
  root.userData.isVisualPrototype = true
  root.userData.assetStyle = 'reference-campus-model-assets'
  root.userData.coordinateSystem = 'campus-plan-pixel-to-world'
  root.userData.worldTransform = {
    worldUnitsPerPixel: context.worldUnitsPerPixel,
    worldUnitsPerMeter: context.worldUnitsPerMeter,
    worldWidth,
    worldDepth,
    isMetricReference: context.isMetricReference,
  }
  root.userData.referenceTheme = context.isMetricReference
  root.userData.assetCampusScene = true
  return root
}
