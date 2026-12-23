/**
 * Build grounded movement obstacles from a model's data-only spatial manifest.
 * Coordinates are expressed in the target part's local space and transformed
 * into world-space AABBs. CollisionWorld currently resolves movement on XZ.
 */
import { resolveCapabilityRecords } from '../sandbox/capabilityControl.js'
import { analyzeModelTraversability } from '../sandbox/modelTraversabilityAnalyzer.js'
import { analyzeModelCollisionCompleteness } from '../sandbox/modelCollisionAnalyzer.js'

export function collectModelMovementObstacles(THREE, root, ownerId, { includeAllHeights = false, worldMatrixUpdated = false } = {}) {
  if (!THREE?.Box3 || !root?.traverse || !ownerId) return []
  const manifest = root.userData?.proceduralModelCapabilityManifest
  const colliders = manifest?.capabilities?.spatial?.colliders
  if (!Array.isArray(colliders) || !colliders.length) return []

  if (!worldMatrixUpdated) root.updateWorldMatrix(true, true)
  const rootComponentId = root.userData?.componentId != null ? String(root.userData.componentId) : null
  const targetsOnlyRoot = root.userData?.referenceTreeProxy === true
    && rootComponentId !== null
    && colliders.every(collider => collider && collider.targetPartId === rootComponentId)
  let parts = null
  if (!targetsOnlyRoot) {
    parts = new Map()
    root.traverse(object => {
      const id = object.userData?.componentId
      if (id != null) parts.set(String(id), object)
    })
  }

  const control = root.userData?.proceduralModelCapabilityControlDocument || {}
  const overrides = Array.isArray(control.overrides) ? control.overrides : []
  const proposals = Array.isArray(control.inference?.proposals) ? control.inference.proposals : []
  // 无碰撞能力覆盖/推断时无需走完整的 capability 解析；绝大多数程序化模型属于此路径。
  const needsCapabilityResolution = overrides.some(record => String(record?.capabilityId || '').startsWith('spatial.collider.'))
    || proposals.some(record => String(record?.capabilityId || '').startsWith('spatial.collider.'))
  let resolvedByKey = null
  if (needsCapabilityResolution) {
    const definitions = colliders.filter(collider => collider && typeof collider.targetPartId === 'string').map(collider => ({
      capabilityId: 'spatial.collider.' + String(collider.id || collider.targetPartId) + '.blocksMovement',
      scope: { targetType: 'part', targetId: collider.targetPartId },
      value: { blocksMovement: collider.blocksMovement !== false },
    }))
    const resolved = resolveCapabilityRecords({
      definitions,
      proposals,
      overrides,
    })
    resolvedByKey = new Map(resolved.map(record => [
      record.capabilityId + ':' + String(record.scope?.targetId || '*'),
      record,
    ]))
  }
  const parameterDefinitions = Array.isArray(manifest.parameters)
    ? manifest.parameters
    : (Array.isArray(root.userData?.proceduralModelParameters) ? root.userData.proceduralModelParameters : [])
  const boundParameters = parameterDefinitions.filter(parameter => parameter && typeof parameter.id === 'string' && Array.isArray(parameter.bindings) && parameter.bindings.length)
  const parameterValues = root.userData?.proceduralModelParameterValues || {}
  const obstacles = []
  for (const collider of colliders) {
    if (!collider || collider.enabled === false) continue
    if (collider.shape !== 'box' || typeof collider.targetPartId !== 'string') continue
    const capabilityId = 'spatial.collider.' + String(collider.id || collider.targetPartId) + '.blocksMovement'
    const capability = resolvedByKey?.get(capabilityId + ':' + collider.targetPartId)
    const hasUserOverride = capability?.source === 'user-override'
    let blocksMovement = capability?.value?.blocksMovement ?? collider.blocksMovement !== false

    // A state-conditioned collider is used for movable parts such as a hinged
    // door leaf. The model instance state is authoritative; absent state uses
    // the declared defaultValue. Explicit user capability overrides take priority.
    // Model parameters may bind to a capability property without coupling the
    // parameter UI to a particular model category. Explicit capability overrides
    // remain authoritative; otherwise a bound parameter controls this collider.
    let hasParameterBinding = false
    for (const parameter of (hasUserOverride || !boundParameters.length ? [] : boundParameters)) {
      const binding = parameter.bindings.find(item =>
        item && item.capabilityId === capabilityId && item.property === 'blocksMovement')
      if (!binding) continue
      const value = Object.prototype.hasOwnProperty.call(parameterValues, parameter.id)
        ? parameterValues[parameter.id]
        : parameter.default
      if (typeof value === 'boolean') {
        blocksMovement = value
        hasParameterBinding = true
      }
      break
    }

    const part = targetsOnlyRoot ? root : parts?.get(collider.targetPartId)
    if (!part) continue
    const condition = collider.stateCondition
    const partStateBinding = part.userData?.stateBinding
    // A collider attached to a state-driven moving part (for example a hinged
    // door leaf) must follow that part's transform and remain solid. Conditions
    // are for fixed doorway blockers, not for deleting the physical door itself.
    const followsStateTransform = Boolean(
      condition && partStateBinding?.key === condition.key
      && ['rotationY', 'rotationX', 'rotationZ'].includes(partStateBinding.property),
    )
    if (!hasUserOverride && !hasParameterBinding && !followsStateTransform
      && condition && typeof condition.key === 'string') {
      const worldState = root.userData?.worldState || {}
      const stateValue = Object.prototype.hasOwnProperty.call(worldState, condition.key)
        ? worldState[condition.key]
        : condition.defaultValue
      blocksMovement = blocksMovement && stateValue === condition.equals
    }

    if (capability?.enabled === false || !blocksMovement) continue
    const center = collider.center || {}
    const size = collider.size || {}
    const values = [center.x ?? 0, center.y ?? 0, center.z ?? 0, size.x, size.y, size.z].map(Number)
    if (!values.every(Number.isFinite) || values.slice(3).some(value => value <= 0)) continue
    const localBounds = new THREE.Box3().setFromCenterAndSize(
      new THREE.Vector3(values[0], values[1], values[2]),
      new THREE.Vector3(values[3], values[4], values[5]),
    )
    const worldBounds = localBounds.applyMatrix4(part.matrixWorld)
    // Preserve the oriented box transform for Rapier. The XZ fallback still
    // consumes the conservative world AABB above, while the 3D physics path
    // receives the actual part rotation so hinged leaves remain solid when open.
    const worldCenter = new THREE.Vector3(values[0], values[1], values[2]).applyMatrix4(part.matrixWorld)
    const worldPosition = new THREE.Vector3()
    const worldQuaternion = new THREE.Quaternion()
    const worldScale = new THREE.Vector3()
    part.matrixWorld.decompose(worldPosition, worldQuaternion, worldScale)
    const physicsBox = {
      translation: { x: worldCenter.x, y: worldCenter.y, z: worldCenter.z },
      halfExtents: {
        x: Math.abs(values[3] * worldScale.x) / 2,
        y: Math.abs(values[4] * worldScale.y) / 2,
        z: Math.abs(values[5] * worldScale.z) / 2,
      },
      rotation: { x: worldQuaternion.x, y: worldQuaternion.y, z: worldQuaternion.z, w: worldQuaternion.w },
    }
    // The current player controller is a grounded XZ mover. Ignore elevated
    // colliders that do not intersect the player's standing-height interval.
    if (!includeAllHeights && (worldBounds.min.y > 1.7 || worldBounds.max.y < 0)) continue
    obstacles.push({
      ownerId: String(ownerId),
      colliderId: String(collider.id || collider.targetPartId),
      targetPartId: collider.targetPartId,
      minY: worldBounds.min.y,
      maxY: worldBounds.max.y,
      minX: worldBounds.min.x,
      maxX: worldBounds.max.x,
      minZ: worldBounds.min.z,
      maxZ: worldBounds.max.z,
      physicsBox,
    })
  }
  return obstacles
}


/**
 * Collects declared standing/traversal surfaces from real model geometry.
 * Returned mesh references are transient Runtime handles, never manifest data.
 */
export function collectModelSupportSurfaces(root, ownerId, { worldMatrixUpdated = false } = {}) {
  if (!root?.traverse || !ownerId) return []
  // 树代理只含隐藏选中标记，几何由 InstancedMesh 渲染，不存在可站立面。
  if (root.userData?.referenceTreeProxy === true) return []

  if (!worldMatrixUpdated) root.updateWorldMatrix(true, true)
  const declarations = root.userData?.proceduralModelCapabilityManifest?.capabilities?.spatial?.surfaces
  const parts = new Map()
  root.traverse(object => {
    const id = object.userData?.componentId
    if (id != null) parts.set(String(id), object)
  })

  const result = []
  const registeredMeshes = new Set()

  // Reference-campus roads are converted from read-only GeoJSON features into
  // editable models. Older/AI-replaced models may not carry the explicit mesh
  // marker, so recover the deck from the stable road-surface component contract.
  if (root.userData?.referenceSceneFeatureKind === 'road') {
    root.traverse(part => {
      if (part.userData?.componentId !== 'road-surface' || !part.traverse) return
      part.traverse(mesh => {
        if (!mesh?.isMesh || !mesh.geometry?.getAttribute?.('position')) return
        for (let current = mesh; current; current = current.parent) {
          if (current.visible === false) return
        }
        mesh.userData = {
          ...(mesh.userData || {}),
          supportsStanding: true,
          walkable: true,
          supportSurfaceId: mesh.userData?.supportSurfaceId || 'reference-road:surface',
        }
      })
    })
  }

  for (const declaration of (Array.isArray(declarations) ? declarations : [])) {
    if (!declaration || declaration.enabled === false || declaration.shape !== 'mesh'
      || typeof declaration.targetPartId !== 'string') continue
    if (declaration.supportsStanding !== true && declaration.walkable !== true) continue
    const target = parts.get(declaration.targetPartId)
    if (!target?.traverse) continue
    const meshes = []
    target.traverse(object => {
      const position = object.geometry?.getAttribute?.('position')
      if (object.isMesh && position && position.count >= 3) {
        meshes.push(object)
        registeredMeshes.add(object)
      }
    })
    if (!meshes.length) continue
    result.push({
      ownerId: String(ownerId),
      surfaceId: String(declaration.id || declaration.targetPartId),
      targetPartId: declaration.targetPartId,
      supportsStanding: declaration.supportsStanding === true,
      walkable: declaration.walkable === true,
      meshes,
    })
  }

  // Built-in/procedural roads expose their continuous top deck directly on the
  // actual Mesh. They must remain walkable without requiring an AI-authored
  // spatial.surfaces manifest. Infer the deck for older serialized road models
  // too, whose userData predates the explicit support-surface marker.
  const isProceduralRoad = Boolean(
    root.userData?.proceduralRoad || root.userData?.builtinAssetRef?.category === 'road',
  )
  const taggedMeshes = new Map()
  root.traverse(object => {
    if (!object?.isMesh || registeredMeshes.has(object)) return
    const data = object.userData || {}
    const roadFeature = data.roadFeature
    const legacyRoadDeck = isProceduralRoad && roadFeature && (
      Number.isFinite(Number(roadFeature.topY)) || /-polyline-surface$/.test(String(object.name || ''))
    )
    if (!(data.supportsStanding === true && data.walkable === true) && !legacyRoadDeck) return
    const position = object.geometry?.getAttribute?.('position')
    if (!position || position.count < 3) return
    for (let current = object; current; current = current.parent) {
      if (current.visible === false) return
    }
    // Mark inferred legacy decks before static batching; the batcher preserves
    // these Mesh references while the live CollisionWorld registry owns them.
    if (legacyRoadDeck) {
      data.supportsStanding = true
      data.walkable = true
      data.supportSurfaceId = data.supportSurfaceId || 'procedural-road:surface'
    }
    const surfaceId = String(data.supportSurfaceId || data.roadSurfaceId || 'model:walkable-surface')
    const meshes = taggedMeshes.get(surfaceId) || []
    meshes.push(object)
    taggedMeshes.set(surfaceId, meshes)
  })
  for (const [surfaceId, meshes] of taggedMeshes) {
    result.push({
      ownerId: String(ownerId),
      surfaceId,
      targetPartId: '',
      supportsStanding: true,
      walkable: true,
      meshes,
    })
  }
  return result
}


/**
 * Compile explicitly declared static Mesh blockers into world-space Rapier
 * triangle buffers. This is opt-in: visible render meshes never become
 * colliders unless their component has a spatial collider declaration.
 *
 * Mesh geometry is preserved as authored (including real openings); callers
 * should provide collision-ready geometry rather than decorative render detail.
 */
export function collectModelDeclaredMeshColliders(THREE, model, ownerId, declarations = null) {
  if (!THREE?.Vector3 || !model?.traverse || !ownerId) return []
  model.updateWorldMatrix(true, true)
  const colliders = Array.isArray(declarations) ? declarations : model.userData?.proceduralModelCapabilityManifest
    ?.capabilities?.spatial?.colliders
  if (!Array.isArray(colliders) || !colliders.length) return []

  const parts = new Map()
  const duplicates = new Set()
  model.traverse(object => {
    const id = object.userData?.componentId
    if (typeof id !== 'string' || !id.trim()) return
    if (parts.has(id)) duplicates.add(id)
    else parts.set(id, object)
  })

  const output = []
  const seenTargets = new Set()
  for (const declaration of colliders) {
    if (!declaration || declaration.enabled === false || declaration.shape !== 'mesh'
      || declaration.blocksMovement === false
      || typeof declaration.targetPartId !== 'string') continue
    const condition = declaration.stateCondition
    if (condition && typeof condition.key === 'string') {
      const worldState = model.userData?.worldState || {}
      const stateValue = Object.prototype.hasOwnProperty.call(worldState, condition.key)
        ? worldState[condition.key]
        : condition.defaultValue
      if (stateValue !== condition.equals) continue
    }
    const targetPartId = declaration.targetPartId
    if (duplicates.has(targetPartId) || seenTargets.has(targetPartId)) continue
    const target = parts.get(targetPartId)
    if (!target?.traverse) continue

    const vertices = []
    const indices = []
    target.traverse(mesh => {
      if (!mesh.isMesh || mesh.visible === false
        || mesh.userData?.physicsCollision === false
        || mesh.userData?.collisionMode === 'none') return
      const meshComponentId = mesh.userData?.componentId
      if (mesh !== target && typeof meshComponentId === 'string'
        && meshComponentId !== targetPartId) return
      let ancestor = mesh.parent
      while (ancestor && ancestor !== target) {
        const ancestorComponentId = ancestor.userData?.componentId
        if (typeof ancestorComponentId === 'string' && ancestorComponentId !== targetPartId) return
        ancestor = ancestor.parent
      }
      const position = mesh.geometry?.getAttribute?.('position')
      if (!position || position.itemSize < 3 || position.count < 3) return
      const index = mesh.geometry.index
      const availableCount = index ? index.count : position.count
      const start = Math.max(0, Number(mesh.geometry.drawRange?.start) || 0)
      const requestedCount = Number(mesh.geometry.drawRange?.count)
      const end = Math.min(
        availableCount,
        Number.isFinite(requestedCount) ? start + requestedCount : availableCount,
      )
      const vertexOffset = vertices.length / 3
      const point = new THREE.Vector3()
      for (let vertexIndex = 0; vertexIndex < position.count; vertexIndex += 1) {
        point.fromBufferAttribute(position, vertexIndex).applyMatrix4(mesh.matrixWorld)
        vertices.push(point.x, point.y, point.z)
      }
      const readIndex = i => index ? index.getX(i) : i
      for (let i = start; i + 2 < end; i += 3) {
        indices.push(
          vertexOffset + readIndex(i),
          vertexOffset + readIndex(i + 1),
          vertexOffset + readIndex(i + 2),
        )
      }
    })
    if (vertices.length < 9 || indices.length < 3) continue
    seenTargets.add(targetPartId)
    output.push({
      ownerId: String(ownerId),
      colliderId: String(declaration.id || targetPartId),
      surfaceId: String(declaration.id || targetPartId),
      targetPartId,
      vertices: new Float32Array(vertices),
      indices: new Uint32Array(indices),
    })
  }
  return output
}


/**
 * Compile validated stair/ramp Mesh geometry into world-space triangle buffers.
 * These are static collision shapes; they do not by themselves certify that a
 * character can traverse the complete route.
 */
export function collectModelTraversalTrimeshes(THREE, model, ownerId) {
  if (!THREE?.Vector3 || !model?.traverse || !ownerId) return []
  model.updateWorldMatrix(true, true)
  const manifest = model.userData?.proceduralModelCapabilityManifest
  const declarations = manifest?.capabilities?.spatial?.traversability || {}
  const analysis = analyzeModelTraversability(THREE, model)
  model.userData.proceduralModelTraversabilityAnalysis = analysis
  const parts = new Map()
  model.traverse(object => {
    const id = object.userData?.componentId
    if (typeof id === 'string' && !parts.has(id)) parts.set(id, object)
  })
  const output = []
  const seenParts = new Set()
  for (const record of analysis.records || []) {
    if (!record.bound || record.status !== 'geometry-bound'
      || !['stairs', 'ramps'].includes(record.type)
      || seenParts.has(record.targetPartId)) continue
    seenParts.add(record.targetPartId)
    const target = parts.get(record.targetPartId)
    if (!target?.traverse) continue
    const vertices = []
    const indices = []
    target.traverse(mesh => {
      if (!mesh.isMesh || mesh.visible === false) return
      const position = mesh.geometry?.getAttribute?.('position')
      if (!position || position.itemSize < 3 || position.count < 3) return
      const index = mesh.geometry.index
      const availableCount = index ? index.count : position.count
      const start = Math.max(0, Number(mesh.geometry.drawRange?.start) || 0)
      const requestedCount = Number(mesh.geometry.drawRange?.count)
      const end = Math.min(availableCount, Number.isFinite(requestedCount) ? start + requestedCount : availableCount)
      const vertexOffset = vertices.length / 3
      const point = new THREE.Vector3()
      for (let vertexIndex = 0; vertexIndex < position.count; vertexIndex += 1) {
        point.fromBufferAttribute(position, vertexIndex).applyMatrix4(mesh.matrixWorld)
        vertices.push(point.x, point.y, point.z)
      }
      for (let cursor = start; cursor + 2 < end; cursor += 3) {
        const readIndex = index ? item => index.getX(item) : item => item
        const a = readIndex(cursor)
        const b = readIndex(cursor + 1)
        const c = readIndex(cursor + 2)
        if ([a, b, c].every(value => Number.isInteger(value) && value >= 0 && value < position.count)) {
          indices.push(vertexOffset + a, vertexOffset + b, vertexOffset + c)
        }
      }
    })
    if (vertices.length < 9 || indices.length < 3) continue
    output.push({
      ownerId: String(ownerId),
      surfaceId: String(record.id || record.targetPartId),
      targetPartId: record.targetPartId,
      type: record.type,
      vertices: new Float32Array(vertices),
      indices: new Uint32Array(indices),
    })
  }
  return output
}


/**
 * Replace an instance's live collision/support registrations from its current
 * manifest and Object3D hierarchy. The registry is rebuilt from the same model
 * that the renderer currently owns, so removed declarations cannot leave stale
 * obstacle or Mesh handles behind.
 */
export function refreshModelSpatialRegistration(THREE, model, collisionWorld, { replaceExisting = true } = {}) {
  const ownerId = model?.userData?.sandboxModelId
  if (!ownerId || !collisionWorld) return 0
  model.updateWorldMatrix?.(true, true)
  if (replaceExisting) {
    collisionWorld.removeObstaclesByOwner?.(String(ownerId))
    collisionWorld.removeSupportSurfacesByOwner?.(String(ownerId))
  }
  const obstacles = collectModelMovementObstacles(THREE, model, ownerId, { worldMatrixUpdated: true })
  const surfaces = collectModelSupportSurfaces(model, ownerId, { worldMatrixUpdated: true })
  let added = 0
  for (const obstacle of obstacles) {
    if (collisionWorld.addObstacle(obstacle, ownerId)) added += 1
  }
  // 参考水体等多边形区域可由模型 manifest 声明 polygonColliders（局部坐标，随模型变换/移动/缩放）。
  const polygonColliders = model.userData?.proceduralModelCapabilityManifest?.capabilities?.spatial?.polygonColliders
  if (Array.isArray(polygonColliders) && typeof collisionWorld.addPolygonObstacle === 'function') {
    model.updateWorldMatrix?.(true, true)
    const toWorld = point => {
      const world = new THREE.Vector3(Number(point?.x) || 0, 0, Number(point?.z) || 0)
        .applyMatrix4(model.matrixWorld)
      return { x: world.x, z: world.z }
    }
    for (const collider of polygonColliders) {
      if (!collider || collider.enabled === false || collider.blocksMovement === false) continue
      if (!Array.isArray(collider.polygon) || collider.polygon.length < 3) continue
      const outer = collider.polygon.map(toWorld)
      const holes = (Array.isArray(collider.holes) ? collider.holes : [])
        .filter(ring => Array.isArray(ring) && ring.length >= 3)
        .map(ring => ring.map(toWorld))
      if (collisionWorld.addPolygonObstacle({ outer, holes, ownerId })) added += 1
    }
  }
  for (const surface of surfaces) collisionWorld.addSupportSurface(surface)
  return added
}


/**
 * Rebuild a model instance's Rapier colliders from the currently executable
 * spatial declarations: state-aware Box blockers plus geometry-bound stair/ramp
 * static triangle meshes. This is not yet a general Mesh-to-collider compiler.
 * Box blockers currently use conservative world-space AABBs; oriented/compound
 * collider fidelity and general static-mesh cooking remain later milestones.
 */
export function refreshModelPhysicsRegistration(THREE, model, physicsRuntime) {
  const ownerId = model?.userData?.sandboxModelId
  if (!ownerId || !physicsRuntime) return 0
  const key = String(ownerId)
  physicsRuntime.removeOwner(key)
  model.userData.proceduralModelCollisionAnalysis = analyzeModelCollisionCompleteness(model)
  const traversalMeshes = collectModelTraversalTrimeshes(THREE, model, key)
  const declaredMeshColliders = collectModelDeclaredMeshColliders(THREE, model, key)
  const spatial = model.userData?.proceduralModelCapabilityManifest?.capabilities?.spatial || {}
  const supportSurfaceDeclarations = (Array.isArray(spatial.surfaces) ? spatial.surfaces : [])
    .filter(surface => surface && surface.enabled !== false
      && surface.shape === 'mesh'
      && (surface.supportsStanding === true || surface.walkable === true)
      && typeof surface.targetPartId === 'string')
    .filter(surface => !declaredMeshColliders.some(collider => collider.targetPartId === surface.targetPartId)
      && !traversalMeshes.some(mesh => mesh.targetPartId === surface.targetPartId))
    .map(surface => ({ ...surface, shape: 'mesh', blocksMovement: true }))
  const supportSurfaceColliders = collectModelDeclaredMeshColliders(THREE, model, key, supportSurfaceDeclarations)
  const trimeshPartIds = new Set([
    ...traversalMeshes.map(item => item.targetPartId),
    ...declaredMeshColliders.map(item => item.targetPartId),
    ...supportSurfaceColliders.map(item => item.targetPartId),
  ])
  const boxes = collectModelMovementObstacles(THREE, model, key, { includeAllHeights: true })
    .filter(box => !trimeshPartIds.has(box.targetPartId))
  let added = 0
  try {
    [...traversalMeshes, ...declaredMeshColliders, ...supportSurfaceColliders].forEach(item => {
      physicsRuntime.createStaticTrimesh({
        id: key + ':manifest-trimesh:' + (item.surfaceId || item.colliderId),
        ownerId: key,
        vertices: item.vertices,
        indices: item.indices,
        friction: 0.85,
      })
      added += 1
    })
    boxes.forEach((box, index) => {
      const halfExtents = box.physicsBox?.halfExtents || {
        x: (box.maxX - box.minX) / 2,
        y: (box.maxY - box.minY) / 2,
        z: (box.maxZ - box.minZ) / 2,
      }
      if (![halfExtents.x, halfExtents.y, halfExtents.z].every(value => Number.isFinite(value) && value > 0.001)) return
      physicsRuntime.createStaticBox({
        id: key + ':manifest-box:' + box.colliderId + ':' + index,
        ownerId: key,
        translation: box.physicsBox?.translation || {
          x: (box.minX + box.maxX) / 2,
          y: (box.minY + box.maxY) / 2,
          z: (box.minZ + box.maxZ) / 2,
        },
        rotation: box.physicsBox?.rotation,
        halfExtents,
        friction: 0.85,
      })
      added += 1
    })
  } catch (error) {
    physicsRuntime.removeOwner(key)
    throw error
  }
  return added
}


function roundSpatialNumber(value) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return 0
  return Math.round(numeric * 1000) / 1000
}

function normalizeSpatialBox(bounds) {
  return {
    minX: roundSpatialNumber(bounds.minX),
    maxX: roundSpatialNumber(bounds.maxX),
    minZ: roundSpatialNumber(bounds.minZ),
    maxZ: roundSpatialNumber(bounds.maxZ),
  }
}

function normalizeSpatialPolygon(points, holes) {
  const roundRing = ring => (Array.isArray(ring) ? ring : []).map(point => [
    roundSpatialNumber(point?.x ?? point?.[0]),
    roundSpatialNumber(point?.z ?? point?.[1]),
  ])
  const outer = roundRing(points)
  const inner = (Array.isArray(holes) ? holes : [])
    .map(roundRing)
    .filter(ring => ring.length >= 3)
  return {
    polygon: outer,
    holes: inner,
    pointCount: outer.length,
  }
}

function spatialSortKey(value) {
  return JSON.stringify(value)
}

function isSpatialMeshDescendant(mesh, root) {
  let node = mesh
  while (node) {
    if (node === root) return true
    node = node.parent
  }
  return false
}

/**
 * Compare a model instance's live collision/support-surface registrations with
 * registrations derived from the same live model. Used by the model edit
 * verification lifecycle to prove that replacement did not leave stale
 * obstacle/support handles or lose declared capabilities.
 */
export function verifyModelSpatialRegistration(THREE, model, collisionWorld) {
  const ownerId = model?.userData?.sandboxModelId ? String(model.userData.sandboxModelId) : ''
  if (!ownerId || !collisionWorld) {
    return { consistent: false, issues: ['缺少模型所有者 ID 或碰撞世界'], expectedSummary: null, actualSummary: null }
  }
  const issues = []
  model.updateWorldMatrix?.(true, true)

  const expectedObstacles = collectModelMovementObstacles(THREE, model, ownerId)
    .map(item => normalizeSpatialBox(item))
  const expectedPolygons = []
  const polygonColliders = model.userData?.proceduralModelCapabilityManifest?.capabilities?.spatial?.polygonColliders
  if (Array.isArray(polygonColliders)) {
    const toWorld = point => {
      const world = new THREE.Vector3(Number(point?.x) || 0, 0, Number(point?.z) || 0).applyMatrix4(model.matrixWorld)
      return { x: roundSpatialNumber(world.x), z: roundSpatialNumber(world.z) }
    }
    for (const collider of polygonColliders) {
      if (!collider || collider.enabled === false || collider.blocksMovement === false) continue
      if (!Array.isArray(collider.polygon) || collider.polygon.length < 3) continue
      const outer = collider.polygon.map(toWorld)
      const holes = (Array.isArray(collider.holes) ? collider.holes : [])
        .filter(ring => Array.isArray(ring) && ring.length >= 3)
        .map(ring => ring.map(toWorld))
      expectedPolygons.push(normalizeSpatialPolygon(outer, holes))
    }
  }

  const liveObstacles = Array.isArray(collisionWorld.obstacles)
    ? collisionWorld.obstacles.filter(obstacle => obstacle?.ownerId === ownerId)
    : []
  const actualObstacles = []
  const actualPolygons = []
  for (const obstacle of liveObstacles) {
    if (Array.isArray(obstacle.polygon)) {
      actualPolygons.push(normalizeSpatialPolygon(obstacle.polygon, obstacle.holes))
    } else {
      actualObstacles.push(normalizeSpatialBox(obstacle))
    }
  }

  const expectedObstacleKeys = expectedObstacles.map(spatialSortKey).sort()
  const actualObstacleKeys = actualObstacles.map(spatialSortKey).sort()
  if (expectedObstacleKeys.join('|') !== actualObstacleKeys.join('|')) {
    issues.push('碰撞障碍注册与当前模型声明不一致（期望 ' + expectedObstacleKeys.length + ' 项，实际 ' + actualObstacleKeys.length + ' 项）')
  }
  const expectedPolygonKeys = expectedPolygons.map(spatialSortKey).sort()
  const actualPolygonKeys = actualPolygons.map(spatialSortKey).sort()
  if (expectedPolygonKeys.join('|') !== actualPolygonKeys.join('|')) {
    issues.push('多边形障碍注册与当前模型声明不一致（期望 ' + expectedPolygonKeys.length + ' 项，实际 ' + actualPolygonKeys.length + ' 项）')
  }

  const expectedSurfaces = collectModelSupportSurfaces(model, ownerId)
  const liveSurfaces = Array.isArray(collisionWorld.supportSurfaces)
    ? collisionWorld.supportSurfaces.filter(surface => surface?.ownerId === ownerId)
    : []
  const summarizeSurface = surface => ({
    surfaceId: String(surface.surfaceId),
    targetPartId: String(surface.targetPartId || ''),
    supportsStanding: surface.supportsStanding === true,
    walkable: surface.walkable === true,
    meshCount: Array.isArray(surface.meshes) ? surface.meshes.length : 0,
  })
  const expectedSurfaceList = expectedSurfaces.map(summarizeSurface)
  const actualSurfaceList = liveSurfaces.map(summarizeSurface)
  const expectedSurfaceKeys = expectedSurfaceList.map(spatialSortKey).sort()
  const actualSurfaceKeys = actualSurfaceList.map(spatialSortKey).sort()
  if (expectedSurfaceKeys.join('|') !== actualSurfaceKeys.join('|')) {
    issues.push('支撑面注册与当前模型声明不一致（期望 ' + expectedSurfaceKeys.length + ' 项，实际 ' + actualSurfaceKeys.length + ' 项）')
  }
  for (const surface of liveSurfaces) {
    for (const mesh of (Array.isArray(surface.meshes) ? surface.meshes : [])) {
      if (!isSpatialMeshDescendant(mesh, model)) {
        issues.push('支撑面 ' + surface.surfaceId + ' 仍引用旧模型或非当前模型的 Mesh')
        break
      }
    }
  }

  const actualSummary = {
    obstacles: actualObstacleKeys,
    polygons: actualPolygonKeys,
    supportSurfaces: actualSurfaceKeys,
    obstacleCount: actualObstacles.length + actualPolygons.length,
    supportSurfaceCount: liveSurfaces.length,
  }
  const expectedSummary = {
    obstacles: expectedObstacleKeys,
    polygons: expectedPolygonKeys,
    supportSurfaces: expectedSurfaceKeys,
    obstacleCount: expectedObstacles.length + expectedPolygons.length,
    supportSurfaceCount: expectedSurfaces.length,
  }
  return {
    consistent: issues.length === 0,
    issues,
    expectedSummary,
    actualSummary,
  }
}
