/**
 * 程序化模型修改结果验收。
 *
 * 修改成功的判定必须基于「实际场景中的模型实例」而不是后端源码生成成功或隔离构建成功：
 * - 生命周期检查：新旧实例替换、场景挂载、可见性、WorldMatrix、空间注册一致性、渲染刷新请求；
 * - 结果验收：对比修改前后实际渲染 Mesh 的材质属性、几何顶点/面/边界、部件集合与指纹、
 *   实际实例 Transform、实时空间注册与查询结果；
 * - 无法自动判定的视觉类要求显式标记 pending（待视觉验收），不会伪装成成功；
 * - 修改前后没有任何实际变化时判定失败（避免“报告成功但场景没变”）。
 */
import * as THREE from 'three'

const EPSILON = 1e-4
const GEOMETRY_QUANTIZE = 1000

const MATERIAL_FIELDS = Object.freeze([
  'type',
  'color',
  'roughness',
  'metalness',
  'opacity',
  'transparent',
  'emissive',
  'emissiveIntensity',
  'side',
  'flatShading',
  'vertexColors',
  'wireframe',
  'map',
  'alphaMap',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'specularIntensity',
  'specularColor',
  'envMapIntensity',
  'depthWrite',
  'depthTest',
])

const UNASSIGNED_PART_ID = '(unassigned)'

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function finiteNumber(value, fallback = null, digits = 4) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return fallback
  const factor = 10 ** digits
  return Math.round(numeric * factor) / factor
}

function roundVector(vector, digits = 4) {
  if (!vector) return null
  return {
    x: finiteNumber(vector.x, 0, digits),
    y: finiteNumber(vector.y, 0, digits),
    z: finiteNumber(vector.z, 0, digits),
  }
}

export function canonicalize(value) {
  if (value === null || value === undefined) return JSON.stringify(value ?? null)
  if (Array.isArray(value)) return '[' + value.map(item => canonicalize(item)).join(',') + ']'
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort()
    return '{' + keys.map(key => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}'
  }
  if (typeof value === 'number') return JSON.stringify(finiteNumber(value, 0, 6))
  return JSON.stringify(value)
}

function hashString32(text) {
  let hash = 2166136261
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function mix32(hash, value) {
  let mixed = hash ^ (value | 0)
  mixed = Math.imul(mixed, 0x5bd1e995) >>> 0
  mixed ^= mixed >>> 13
  mixed = Math.imul(mixed, 0x27d4eb2d) >>> 0
  mixed ^= mixed >>> 15
  return mixed >>> 0
}

function describeMaterial(material) {
  if (!material) return null
  const fields = {
    type: String(material.type || 'Material'),
    color: material.color?.isColor ? '#' + material.color.getHexString() : null,
    roughness: finiteNumber(material.roughness, null, 4),
    metalness: finiteNumber(material.metalness, null, 4),
    opacity: finiteNumber(material.opacity, null, 4),
    transparent: material.transparent === true,
    emissive: material.emissive?.isColor ? '#' + material.emissive.getHexString() : null,
    emissiveIntensity: finiteNumber(material.emissiveIntensity, null, 4),
    side: material.side ?? null,
    flatShading: material.flatShading === true,
    vertexColors: material.vertexColors === true,
    wireframe: material.wireframe === true,
    map: Boolean(material.map),
    alphaMap: Boolean(material.alphaMap),
    normalMap: Boolean(material.normalMap),
    roughnessMap: Boolean(material.roughnessMap),
    metalnessMap: Boolean(material.metalnessMap),
    emissiveMap: Boolean(material.emissiveMap),
    aoMap: Boolean(material.aoMap),
    specularIntensity: Object.prototype.hasOwnProperty.call(material, 'specularIntensity')
      ? finiteNumber(material.specularIntensity, null, 4)
      : null,
    specularColor: material.specularColor?.isColor ? '#' + material.specularColor.getHexString() : null,
    envMapIntensity: finiteNumber(material.envMapIntensity, null, 4),
    depthWrite: material.depthWrite !== false,
    depthTest: material.depthTest !== false,
  }
  const key = canonicalize(fields)
  return { key, fields }
}

function meshMaterialList(mesh) {
  if (Array.isArray(mesh.material)) return mesh.material.filter(Boolean)
  return mesh.material ? [mesh.material] : []
}

function isVisibleInModel(model, object) {
  let node = object
  while (node && node !== model) {
    if (node.visible === false) return false
    node = node.parent
  }
  return model?.visible !== false
}

function nearestComponentId(mesh, root) {
  let node = mesh
  while (node) {
    const id = node.userData?.componentId
    if (id !== undefined && id !== null && String(id).trim()) return String(id)
    if (node === root) break
    node = node.parent
  }
  return null
}

function createGeometryAccumulator() {
  return {
    sourceVertexCount: 0,
    triangleCount: 0,
    sum: 0,
    xor: 0,
    minX: Infinity,
    minY: Infinity,
    minZ: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
    maxZ: -Infinity,
  }
}

function addAccumulatorBounds(accumulator, x, y, z) {
  if (x < accumulator.minX) accumulator.minX = x
  if (y < accumulator.minY) accumulator.minY = y
  if (z < accumulator.minZ) accumulator.minZ = z
  if (x > accumulator.maxX) accumulator.maxX = x
  if (y > accumulator.maxY) accumulator.maxY = y
  if (z > accumulator.maxZ) accumulator.maxZ = z
}

function transformPoint(elements, x, y, z) {
  return [
    elements[0] * x + elements[4] * y + elements[8] * z + elements[12],
    elements[1] * x + elements[5] * y + elements[9] * z + elements[13],
    elements[2] * x + elements[6] * y + elements[10] * z + elements[14],
  ]
}

function accumulateGeometry(accumulators, geometry, relativeMatrix, rangeStart, rangeCount) {
  const position = geometry?.attributes?.position
  if (!position || position.itemSize < 3) return
  const index = geometry.index || null
  const elements = relativeMatrix?.elements || new THREE.Matrix4().elements
  const totalAvailable = index ? index.count : position.count
  const start = Math.max(0, Number.isFinite(rangeStart) ? Math.floor(rangeStart) : 0)
  const count = Math.max(0, Math.min(totalAvailable - start, Number.isFinite(rangeCount) ? Math.floor(rangeCount) : totalAvailable))
  if (count <= 0) return

  for (const accumulator of accumulators) {
    if (accumulator) accumulator.sourceVertexCount += count
  }

  const readVertex = (cursor) => {
    const vertexIndex = index ? index.getX(cursor) : cursor
    const x = position.getX(vertexIndex)
    const y = position.getY(vertexIndex)
    const z = position.getZ(vertexIndex)
    return transformPoint(elements, x, y, z)
  }

  for (let cursor = start; cursor + 2 < start + count; cursor += 3) {
    let a
    let b
    let c
    try {
      a = readVertex(cursor)
      b = readVertex(cursor + 1)
      c = readVertex(cursor + 2)
    } catch {
      continue
    }
    if (![a, b, c].every(point => point.every(Number.isFinite))) continue
    // 量化到 1e-3，吸收浮点往返误差但保留真实的顶点/面/边界变化。
    let hash = 2166136261
    for (const point of [a, b, c]) {
      for (const axis of point) {
        hash = mix32(hash, Math.round(axis * GEOMETRY_QUANTIZE))
      }
    }
    hash = mix32(hash, 0x9e3779b9)
    for (const accumulator of accumulators) {
      if (!accumulator) continue
      accumulator.triangleCount += 1
      accumulator.sum = (accumulator.sum + hash) >>> 0
      accumulator.xor = (accumulator.xor ^ hash) >>> 0
      addAccumulatorBounds(accumulator, a[0], a[1], a[2])
      addAccumulatorBounds(accumulator, b[0], b[1], b[2])
      addAccumulatorBounds(accumulator, c[0], c[1], c[2])
    }
  }
}

function summarizeGeometryAccumulator(accumulator) {
  if (!accumulator || accumulator.triangleCount === 0) {
    return {
      key: canonicalize({ vertices: 0, triangles: 0, bounds: null, sum: 0, xor: 0 }),
      vertexCount: 0,
      triangleCount: 0,
      bounds: null,
    }
  }
  const bounds = {
    min: {
      x: finiteNumber(accumulator.minX, 0, 4),
      y: finiteNumber(accumulator.minY, 0, 4),
      z: finiteNumber(accumulator.minZ, 0, 4),
    },
    max: {
      x: finiteNumber(accumulator.maxX, 0, 4),
      y: finiteNumber(accumulator.maxY, 0, 4),
      z: finiteNumber(accumulator.maxZ, 0, 4),
    },
  }
  const summary = {
    vertexCount: accumulator.sourceVertexCount,
    triangleCount: accumulator.triangleCount,
    bounds,
    sum: accumulator.sum >>> 0,
    xor: accumulator.xor >>> 0,
  }
  return { key: canonicalize(summary), ...summary }
}

/**
 * 采集一个实际场景模型的完整可验证状态（与 Three.js 对象解耦的纯数据）。
 */
export function captureModelState(model) {
  if (!model?.isObject3D) return { exists: false }
  model.updateMatrixWorld?.(true, true)

  const rootInverse = new THREE.Matrix4().copy(model.matrixWorld).invert()
  const catalog = {}
  const partAccumulators = new Map()
  const partMaterialKeys = new Map()
  const partMeshCounts = new Map()
  const materialDescriptors = {}
  const materialKeys = new Set()
  const wholeAccumulator = createGeometryAccumulator()
  let meshCount = 0
  let visibleMeshCount = 0
  let renderableMeshCount = 0
  let visibleRenderableMeshCount = 0

  function ensurePart(id) {
    const key = String(id || UNASSIGNED_PART_ID)
    if (!partAccumulators.has(key)) partAccumulators.set(key, createGeometryAccumulator())
    if (!partMaterialKeys.has(key)) partMaterialKeys.set(key, new Set())
    if (!partMeshCounts.has(key)) partMeshCounts.set(key, 0)
    if (!catalog[key]) catalog[key] = { id: key, name: '' }
    return key
  }

  function addMaterialForPart(partId, material) {
    const descriptor = describeMaterial(material)
    if (!descriptor) return
    materialDescriptors[descriptor.key] = descriptor.fields
    materialKeys.add(descriptor.key)
    partMaterialKeys.get(partId)?.add(descriptor.key)
  }

  model.traverse(object => {
    const componentId = object.userData?.componentId
    if (componentId !== undefined && componentId !== null && String(componentId).trim()) {
      const id = String(componentId)
      const existing = catalog[id] || { id, name: '' }
      if (!existing.name && object.name) existing.name = object.name
      catalog[id] = existing
      ensurePart(id)
    }
  })
  if (Array.isArray(model.userData?.proceduralModelParts)) {
    for (const part of model.userData.proceduralModelParts) {
      if (!part || typeof part.id !== 'string' || !part.id.trim()) continue
      const id = part.id.trim()
      catalog[id] = { id, name: typeof part.name === 'string' ? part.name : (catalog[id]?.name || '') }
    }
  }

  model.traverse(mesh => {
    if (!mesh?.isMesh || !mesh.geometry) return
    meshCount += 1
    const visible = isVisibleInModel(model, mesh)
    if (visible) visibleMeshCount += 1
    const position = mesh.geometry.attributes?.position
    const renderable = Boolean(position && position.count >= 3)
    if (renderable) renderableMeshCount += 1
    if (renderable && visible) visibleRenderableMeshCount += 1

    const relativeMatrix = new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld)
    const materials = meshMaterialList(mesh)
    const isBatchMesh = mesh.userData?.staticBatch === true
      && Array.isArray(mesh.userData?.staticBatchSourceRanges)
      && mesh.userData.staticBatchSourceRanges.length > 0

    if (isBatchMesh) {
      accumulateGeometry([wholeAccumulator], mesh.geometry, relativeMatrix)
      for (const range of mesh.userData.staticBatchSourceRanges) {
        const partId = ensurePart(range?.partId ? String(range.partId) : UNASSIGNED_PART_ID)
        partMeshCounts.set(partId, (partMeshCounts.get(partId) || 0) + 1)
        accumulateGeometry([partAccumulators.get(partId)], mesh.geometry, relativeMatrix, range?.start, range?.count)
        for (const material of materials) addMaterialForPart(partId, material)
      }
      return
    }

    const rawPartId = nearestComponentId(mesh, model) || UNASSIGNED_PART_ID
    const partId = ensurePart(rawPartId)
    partMeshCounts.set(partId, (partMeshCounts.get(partId) || 0) + 1)
    accumulateGeometry([wholeAccumulator, partAccumulators.get(partId)], mesh.geometry, relativeMatrix)
    for (const material of materials) addMaterialForPart(partId, material)
  })

  const partIds = [...partAccumulators.keys()].sort()
  const partMaterials = {}
  const partGeometry = {}
  for (const partId of partIds) {
    const keys = [...(partMaterialKeys.get(partId) || [])].sort()
    partMaterials[partId] = keys
    partGeometry[partId] = {
      ...summarizeGeometryAccumulator(partAccumulators.get(partId)),
      meshCount: partMeshCounts.get(partId) || 0,
    }
  }

  const geometry = summarizeGeometryAccumulator(wholeAccumulator)
  const position = roundVector(model.position)
  const quaternion = model.quaternion
    ? {
        x: finiteNumber(model.quaternion.x, 0, 6),
        y: finiteNumber(model.quaternion.y, 0, 6),
        z: finiteNumber(model.quaternion.z, 0, 6),
        w: finiteNumber(model.quaternion.w, 1, 6),
      }
    : null
  const rotation = model.rotation
    ? {
        x: finiteNumber(model.rotation.x, 0, 6),
        y: finiteNumber(model.rotation.y, 0, 6),
        z: finiteNumber(model.rotation.z, 0, 6),
      }
    : null
  const scale = roundVector(model.scale)
  const worldPosition = roundVector(new THREE.Vector3().setFromMatrixPosition(model.matrixWorld))
  const matrixFinite = Array.isArray(model.matrixWorld?.elements)
    && model.matrixWorld.elements.every(Number.isFinite)

  const colors = []
  for (const key of materialKeys) {
    const color = materialDescriptors[key]?.color
    if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) colors.push(color.toLowerCase())
  }
  colors.sort()

  return {
    exists: true,
    uuid: model.uuid || null,
    name: model.name || '',
    visible: model.visible !== false,
    transform: { position, quaternion, rotation, scale, worldPosition, matrixFinite },
    meshCount,
    visibleMeshCount,
    renderableMeshCount,
    visibleRenderableMeshCount,
    geometry: {
      key: geometry.key,
      vertexCount: geometry.vertexCount,
      triangleCount: geometry.triangleCount,
      bounds: geometry.bounds,
    },
    parts: {
      catalog,
      partIds,
      partMaterials,
      partGeometry,
    },
    materials: {
      keys: [...materialKeys].sort(),
      descriptors: materialDescriptors,
      colors,
    },
  }
}

function colorLuminance(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return null
  const value = hex.slice(1)
  const red = Number.parseInt(value.slice(0, 2), 16) / 255
  const green = Number.parseInt(value.slice(2, 4), 16) / 255
  const blue = Number.parseInt(value.slice(4, 6), 16) / 255
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function colorSaturation(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return 0
  const value = hex.slice(1)
  const channels = [0, 2, 4].map(offset => Number.parseInt(value.slice(offset, offset + 2), 16) / 255)
  const max = Math.max(...channels)
  const min = Math.min(...channels)
  return max === 0 ? 0 : (max - min) / max
}

function colorChannels(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return null
  const value = hex.slice(1)
  return [0, 2, 4].map(offset => Number.parseInt(value.slice(offset, offset + 2), 16))
}

function colorMatchesHint(hex, hint) {
  if (!hint || !colorChannels(hex)) return true
  const [red, green, blue] = colorChannels(hex)
  const luminance = colorLuminance(hex)
  if (hint === 'dark') return luminance !== null && luminance <= 0.38
  if (hint === 'light') return luminance !== null && luminance >= 0.72
  if (hint === 'gray') return colorSaturation(hex) <= 0.25
  if (hint === 'red') return red >= green * 1.25 && red >= blue * 1.25
  if (hint === 'green') return green >= red * 1.15 && green >= blue * 1.15
  if (hint === 'blue') return blue >= red * 1.15 && blue >= green * 1.1
  if (hint === 'yellow') return red >= blue * 1.4 && green >= blue * 1.4
  return true
}

function colorDistance(left, right) {
  const a = colorChannels(left)
  const b = colorChannels(right)
  if (!a || !b) return Infinity
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
}

function vectorsEqual(left, right, epsilon = EPSILON) {
  if (!left || !right) return left === right
  return Math.abs(left.x - right.x) <= epsilon
    && Math.abs(left.y - right.y) <= epsilon
    && Math.abs(left.z - right.z) <= epsilon
}

function quaternionsEqual(left, right, epsilon = EPSILON) {
  if (!left || !right) return left === right
  const dot = left.x * right.x + left.y * right.y + left.z * right.z + left.w * right.w
  const sign = dot < 0 ? -1 : 1
  return Math.abs(left.x - sign * right.x) <= epsilon
    && Math.abs(left.y - sign * right.y) <= epsilon
    && Math.abs(left.z - sign * right.z) <= epsilon
    && Math.abs(left.w - sign * right.w) <= epsilon
}

function compareTransform(before, after) {
  const a = before?.transform || {}
  const b = after?.transform || {}
  const positionChanged = !vectorsEqual(a.position, b.position)
  const rotationChanged = !quaternionsEqual(a.quaternion, b.quaternion)
    || !vectorsEqual(a.rotation, b.rotation, 1e-5)
  const scaleChanged = !vectorsEqual(a.scale, b.scale)
  const worldPositionChanged = !vectorsEqual(a.worldPosition, b.worldPosition)
  return {
    positionChanged,
    rotationChanged,
    scaleChanged,
    worldPositionChanged,
    changed: positionChanged || rotationChanged || scaleChanged || worldPositionChanged,
  }
}

function commonPartIds(before, after) {
  const afterIds = new Set(after?.parts?.partIds || [])
  return (before?.parts?.partIds || []).filter(id => afterIds.has(id))
}

function compareMaterials(before, after) {
  const common = commonPartIds(before, after)
  const beforeParts = before?.parts?.partMaterials || {}
  const afterParts = after?.parts?.partMaterials || {}
  const changedParts = []
  for (const partId of common) {
    if (canonicalize(beforeParts[partId] || []) !== canonicalize(afterParts[partId] || [])) {
      changedParts.push(partId)
    }
  }
  const fieldChanges = {}
  for (const field of MATERIAL_FIELDS) {
    let changed = false
    for (const partId of common) {
      const collect = (state, part) => {
        const keys = state?.parts?.partMaterials?.[part] || []
        const descriptors = state?.materials?.descriptors || {}
        return [...new Set(keys.map(key => descriptors[key]?.[field] ?? null))].sort()
      }
      if (canonicalize(collect(before, partId)) !== canonicalize(collect(after, partId))) {
        changed = true
        break
      }
    }
    fieldChanges[field] = changed
  }
  const beforeColors = new Set(before?.materials?.colors || [])
  const afterColors = new Set(after?.materials?.colors || [])
  const addedColors = [...afterColors].filter(color => !beforeColors.has(color))
  const removedColors = [...beforeColors].filter(color => !afterColors.has(color))
  const beforeLuminance = (before?.materials?.colors || []).map(colorLuminance).filter(Number.isFinite)
  const afterLuminance = (after?.materials?.colors || []).map(colorLuminance).filter(Number.isFinite)
  const meanLuminance = list => list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null
  const minLuminance = list => list.length ? Math.min(...list) : null
  return {
    changed: changedParts.length > 0,
    changedParts,
    fieldChanges,
    colorChanged: fieldChanges.color === true,
    addedColors,
    removedColors,
    luminance: {
      beforeMean: finiteNumber(meanLuminance(beforeLuminance), null, 4),
      afterMean: finiteNumber(meanLuminance(afterLuminance), null, 4),
      beforeMin: finiteNumber(minLuminance(beforeLuminance), null, 4),
      afterMin: finiteNumber(minLuminance(afterLuminance), null, 4),
    },
  }
}

function compareGeometry(before, after) {
  const wholeChanged = before?.geometry?.key !== after?.geometry?.key
  const common = commonPartIds(before, after)
  const changedParts = []
  const beforeParts = before?.parts?.partGeometry || {}
  const afterParts = after?.parts?.partGeometry || {}
  for (const partId of common) {
    if (beforeParts[partId]?.key !== afterParts[partId]?.key) changedParts.push(partId)
  }
  const boundsChanged = canonicalize(before?.geometry?.bounds || null) !== canonicalize(after?.geometry?.bounds || null)
  const countsChanged = before?.geometry?.vertexCount !== after?.geometry?.vertexCount
    || before?.geometry?.triangleCount !== after?.geometry?.triangleCount
  return {
    changed: wholeChanged || changedParts.length > 0 || boundsChanged || countsChanged,
    wholeChanged,
    boundsChanged,
    countsChanged,
    changedParts,
  }
}

function compareParts(before, after) {
  const beforeIds = new Set(before?.parts?.partIds || [])
  const afterIds = new Set(after?.parts?.partIds || [])
  const added = [...afterIds].filter(id => !beforeIds.has(id)).sort()
  const removed = [...beforeIds].filter(id => !afterIds.has(id)).sort()
  const common = commonPartIds(before, after)
  const beforeMaterials = before?.parts?.partMaterials || {}
  const afterMaterials = after?.parts?.partMaterials || {}
  const beforeGeometry = before?.parts?.partGeometry || {}
  const afterGeometry = after?.parts?.partGeometry || {}
  const changedParts = []
  for (const partId of common) {
    const materialChanged = canonicalize(beforeMaterials[partId] || []) !== canonicalize(afterMaterials[partId] || [])
    const geometryChanged = beforeGeometry[partId]?.key !== afterGeometry[partId]?.key
    if (materialChanged || geometryChanged) changedParts.push(partId)
  }
  return {
    changed: added.length > 0 || removed.length > 0 || changedParts.length > 0,
    added,
    removed,
    changedParts,
  }
}

function compareSpatial(before, after) {
  const beforeSpatial = before?.spatial || {}
  const afterSpatial = after?.spatial || {}
  const manifestChanged = beforeSpatial.manifestSignature !== afterSpatial.manifestSignature
  const liveChanged = beforeSpatial.liveSignature !== afterSpatial.liveSignature
  const interactionsChanged = beforeSpatial.interactionsSignature !== afterSpatial.interactionsSignature
  const waterVolumesChanged = beforeSpatial.waterVolumesSignature !== afterSpatial.waterVolumesSignature
  const physicsChanged = beforeSpatial.physicsSignature !== afterSpatial.physicsSignature
  return {
    manifestChanged,
    liveChanged,
    interactionsChanged,
    waterVolumesChanged,
    physicsChanged,
    changed: manifestChanged || liveChanged || interactionsChanged || waterVolumesChanged || physicsChanged,
  }
}

export function compareModelStates(before, after) {
  if (!before?.exists || !after?.exists) {
    return {
      any: false,
      transform: { changed: false, positionChanged: false, rotationChanged: false, scaleChanged: false, worldPositionChanged: false },
      material: { changed: false, fieldChanges: {}, colorChanged: false, changedParts: [], addedColors: [], removedColors: [] },
      geometry: { changed: false, wholeChanged: false, boundsChanged: false, countsChanged: false, changedParts: [] },
      parts: { changed: false, added: [], removed: [], changedParts: [] },
      spatial: { changed: false, manifestChanged: false, liveChanged: false },
    }
  }
  const transform = compareTransform(before, after)
  const material = compareMaterials(before, after)
  const geometry = compareGeometry(before, after)
  const parts = compareParts(before, after)
  const spatial = compareSpatial(before, after)
  return {
    transform,
    material,
    geometry,
    parts,
    spatial,
    any: transform.changed || material.changed || geometry.changed || parts.changed || spatial.changed,
  }
}

// ---- 指令解析：从自然语言指令推断需要验收的修改类型 ----

const COLOR_WORD_RULES = Object.freeze([
  { hint: 'dark', direction: -1, pattern: /黑色|黑|深色|深灰|暗色|暗|墨|black|dark/i },
  { hint: 'light', direction: 1, pattern: /白色|白|浅色|浅灰|亮色|亮|white|light/i },
  { hint: 'gray', direction: null, pattern: /灰色|灰|gray|grey/i },
  { hint: 'red', direction: null, pattern: /红色|红|red/i },
  { hint: 'green', direction: null, pattern: /绿色|绿|green/i },
  { hint: 'blue', direction: null, pattern: /蓝色|蓝|blue/i },
  { hint: 'yellow', direction: null, pattern: /黄色|黄|yellow/i },
])

const COLOR_TEXT_PATTERN = /颜色|色彩|色值|配色|(?:黑|白|红|黄|蓝|绿|灰|棕|橙|紫|粉|青)色|color|colour|hex/i
const ASPHALT_PATTERN = /柏油|沥青|asphalt/i

const PRESERVATION_CLAUSE_PATTERN = /(?:保留|保持|维持|不变|原样|逐项不变|不得|不要|禁止|无需|不需要|不用|不新增|不删除|不修改|不改动|不改变|不影响|未改动|未修改|^未|^不(?!透明)|^不要|^勿|^别)/

function stripNegatedClauses(instruction) {
  const text = String(instruction || '').replace(/\r/g, '')
  // 按标点与转折连词切分，避免把「保留原有几何」这类约束当成“需要修改几何”。
  const clauses = text.split(/\s*(?:[，,。;；\n]+|并且|同时|并(?=确保|将|把|使|调整|修改|替换|更改|新增|删除|保留|保持|维持|不|让|在|对|优化|应用|设置))\s*/)
  const kept = []
  for (const clause of clauses) {
    const trimmed = clause.trim()
    if (!trimmed) continue
    if (PRESERVATION_CLAUSE_PATTERN.test(trimmed)) continue
    if (/(?:未|不|不要|勿|别|避免)(?:重新)?(?:改变|改动|修改|影响|变更|调整|动)/.test(trimmed)) continue
    kept.push(trimmed)
  }
  return kept.join('；')
}

function tokenizeHints(text, partCatalog = {}) {
  const mentions = []
  const haystack = String(text || '').toLowerCase()
  for (const [id, info] of Object.entries(partCatalog || {})) {
    if (!id) continue
    const names = [id, info?.name].filter(value => typeof value === 'string' && value.trim().length >= 2)
    for (const name of names) {
      if (haystack.includes(name.toLowerCase())) {
        mentions.push(id)
        break
      }
    }
  }
  for (const match of String(text || '').matchAll(/[`"']([A-Za-z][A-Za-z0-9_-]{1,})[`"']/g)) {
    if (partCatalog?.[match[1]] && !mentions.includes(match[1])) mentions.push(match[1])
  }
  return mentions
}

/**
 * 解析修改指令需要的验收类别与材质字段要求。
 */
export function classifyEditRequest(instruction, { partCatalog = {} } = {}) {
  const rawText = String(instruction || '')
  const text = stripNegatedClauses(rawText)
  if (!text.trim()) {
    return {
      categories: [],
      material: { fields: [], fieldGroups: [], satisfactionChecks: [], colorDirection: null, colorHints: [], expectedColors: [] },
      visualRequested: false,
      partAction: null,
      mentionedParts: [],
      negated: rawText.trim().length > 0,
    }
  }

  const categories = []
  const material = { fields: [], fieldGroups: [], satisfactionChecks: [], colorDirection: null, colorHints: [], expectedColors: [] }
  const materialPattern = /材质|material|color|colour|颜色|色彩|色值|配色|(?:黑|白|红|黄|蓝|绿|灰|棕|橙|紫|粉|青)色|涂|漆|粗糙|光滑|哑光|反光|金属|metal|透明|opacity|transparent|发光|自发光|emissive|glow|纹理|贴图|texture|柏油|沥青|asphalt|混凝土|concrete|砖|brick|石材|stone|木材|wood|玻璃|glass/i
  const colorMentioned = COLOR_TEXT_PATTERN.test(text) || ASPHALT_PATTERN.test(text) || /#[0-9a-fA-F]{6}/.test(text)
  if (materialPattern.test(text)) {
    categories.push('material')
    if (colorMentioned) {
      material.fieldGroups.push(['color'])
      material.fields.push('color')
    }
    if (/粗糙|光滑|哑光|反光|光泽|镜面|roughness|matte|gloss|shiny/i.test(text)) {
      const roughnessComparative = /(?:更|再|稍微|调高|调低|提高|降低|增加|减少|加大|减小|变得更?|more|less|increase|decrease|raise|lower)[^，,。;；\n]{0,10}(?:粗糙|光滑|哑光|反光|rough)/i
        .test(text)
        || /(?:粗糙|光滑|哑光|反光|roughness)[^，,。;；\n]{0,10}(?:调高|调低|提高|降低|增加|减少|更高|更低|more|less)/i.test(text)
      if (roughnessComparative) {
        material.fieldGroups.push(['roughness'])
        material.fields.push('roughness')
      } else if (/哑光|低反光|不反光|无反射|无镜面|不镜面|无高光|低光泽|粗糙|磨砂|matte/i.test(text)) {
        material.satisfactionChecks.push({ field: 'roughness', op: '>=', value: 0.75, label: '哑光/低反光' })
        material.fields.push('roughness')
      } else if (!/无镜面|不镜面|无反射/.test(text) && /光滑|镜面|高反光|反光|gloss|shiny/i.test(text)) {
        material.satisfactionChecks.push({ field: 'roughness', op: '<=', value: 0.45, label: '光滑/反光' })
        material.fields.push('roughness')
      }
    }
    if (/金属|metalness|\bmetal\b/i.test(text)) {
      const metalnessComparative = /(?:更|再|调高|调低|提高|降低|增加|减少|more|less|increase|decrease)[^，,。;；\n]{0,10}(?:金属|metal)|(?:金属|metal)[^，,。;；\n]{0,10}(?:更|提高|降低|增加|减少|more|less)/i.test(text)
      if (metalnessComparative) {
        material.fieldGroups.push(['metalness'])
        material.fields.push('metalness')
      } else if (/低金属|非金属|无金属|不导电|low[-\s]?metal|non[-\s]?metal/i.test(text)) {
        material.satisfactionChecks.push({ field: 'metalness', op: '<=', value: 0.25, label: '低金属度' })
        material.fields.push('metalness')
      } else if (/高金属|金属质感|金属材质|metallic/i.test(text)) {
        material.satisfactionChecks.push({ field: 'metalness', op: '>=', value: 0.5, label: '金属质感' })
        material.fields.push('metalness')
      } else {
        material.fieldGroups.push(['metalness'])
        material.fields.push('metalness')
      }
    }
    if (/透明|不透明|opacity|transparent/i.test(text)) {
      material.fieldGroups.push(['opacity', 'transparent'])
      material.fields.push('opacity', 'transparent')
    }
    if (/发光|自发光|emissive|glow/i.test(text)) {
      material.fieldGroups.push(['emissive', 'emissiveIntensity'])
      material.fields.push('emissive', 'emissiveIntensity')
    }
    if (!material.fieldGroups.length) material.fieldGroups.push(MATERIAL_FIELDS.slice())
    material.fields = [...new Set(material.fields)]
    for (const match of text.matchAll(/#([0-9a-fA-F]{6})/g)) {
      const color = ('#' + match[1]).toLowerCase()
      if (!material.expectedColors.includes(color)) material.expectedColors.push(color)
    }
    for (const rule of COLOR_WORD_RULES) {
      if (!rule.pattern.test(text)) continue
      if (rule.hint && !material.colorHints.includes(rule.hint)) material.colorHints.push(rule.hint)
      if (rule.direction && material.colorDirection === null) material.colorDirection = rule.direction
    }
  }

  if (/几何|形状|造型|轮廓|网格|尺寸|大小|高度|宽度|长度|厚度|顶点|面数|细分|倒角|弯曲|拉伸|geometry|shape|silhouette|\bmesh\b|size|dimension|height|width|length|thickness|vertex|\bface\b|subdiv|bevel|curve|extrude/i.test(text)) {
    categories.push('geometry')
  }
  if (/移动|位移|位置|平移|挪动|挪到|放到|坐标|\bmove\b|position|translate|shift|relocate/i.test(text)) {
    categories.push('position')
  }
  if (/旋转|朝向|角度|转向|\brotate\b|rotation|\borient\b|\bangle\b/i.test(text)) {
    categories.push('rotation')
  }
  if (/缩放|放大|缩小|比例|\bscale\b|resize|enlarge|shrink/i.test(text)) {
    categories.push('scale')
  }

  const mentionedParts = tokenizeHints(text, partCatalog)
  let partAction = null
  if (/删除|移除|去掉|去除|remove|delete/i.test(text)) partAction = 'remove'
  else if (/添加|新增|增加|加一个|加上|\badd\b/i.test(text)) partAction = 'add'
  else if (/替换|更换|替换为|replace/i.test(text)) partAction = 'replace'
  else if (/修改|调整|改造|重做|更改|modify|change|update/i.test(text)) partAction = 'modify'
  const explicitPartWord = /部件|零件|组件|\bpart\b|\bcomponent\b/i.test(text)
  const implicitPartAction = Boolean(mentionedParts.length && ['remove', 'add', 'replace'].includes(partAction))
  if (explicitPartWord || implicitPartAction) categories.push('part')

  if (/碰撞|collider|collision|障碍|obstacle|支撑|support|可行走|行走|站立|walkable|passable|通行|穿模|物理|physics|空间能力|空间属性|polygon/i.test(text)) {
    categories.push('spatial')
  }

  const visualRequested = /美观|好看|漂亮|精致|细节|丰富|质感|真实|自然|协调|风格|beautif|aesthetic|\bdetail|style|realistic|natural|\blook\b|appearance|视觉|visual/i.test(text)

  return {
    categories: [...new Set(categories)],
    material,
    visualRequested,
    partAction,
    mentionedParts,
    text,
  }
}

function buildLifecycleChecks(before, after, { mode = 'edit' } = {}) {
  const checks = []
  const afterScene = after?.scene || {}
  const afterModel = after?.model || {}
  const beforeScene = before?.scene || {}
  const sceneIssues = []
  if (!afterModel.exists) sceneIssues.push('替换后模型实例不存在')
  if (afterScene.registered !== true) sceneIssues.push('模型未注册到场景模型索引')
  if (afterScene.inScene !== true) sceneIssues.push('模型未挂载到渲染场景根节点')
  if (afterScene.visibleChain !== true) sceneIssues.push('模型或父节点不可见')
  if (afterScene.matrixWorldFinite !== true) sceneIssues.push('模型 matrixWorld 含非有限值')
  if (afterScene.previousModelDetached === false || afterScene.previousModelInScene === true) {
    sceneIssues.push('旧模型实例仍留在场景中')
  }
  if (Number.isFinite(afterScene.duplicateModelCount) && afterScene.duplicateModelCount > 1) {
    sceneIssues.push('场景中存在重复的模型根实例（' + afterScene.duplicateModelCount + '）')
  }
  if (afterModel.exists && !(afterModel.visibleRenderableMeshCount > 0)) {
    sceneIssues.push('替换后模型没有可见的可渲染 Mesh')
  }
  if (beforeScene.sandboxModelId && afterScene.sandboxModelId
    && String(beforeScene.sandboxModelId) !== String(afterScene.sandboxModelId)) {
    sceneIssues.push('替换后模型 ID 与目标不一致')
  }
  checks.push({
    id: 'scene-instance',
    kind: 'lifecycle',
    category: 'scene',
    label: '场景实例同步',
    passed: sceneIssues.length === 0,
    detail: sceneIssues.length ? sceneIssues.join('；') : '新实例已注册并挂载，旧实例已移除',
  })

  if (mode !== 'sync-only') {
    const replaced = Boolean(beforeScene.uuid && afterScene.uuid && beforeScene.uuid !== afterScene.uuid)
    checks.push({
      id: 'instance-replaced',
      kind: 'lifecycle',
      category: 'scene',
      label: '模型实例替换',
      passed: replaced,
      detail: replaced ? '已创建并挂载新的模型实例' : '未检测到新的模型实例替换旧实例',
    })
  }

  const spatial = after?.spatial || {}
  const spatialIssues = Array.isArray(spatial.issues) ? spatial.issues.slice() : []
  if (spatial.consistent !== true && !spatialIssues.length) spatialIssues.push('空间注册未与新模型同步')
  checks.push({
    id: 'spatial-sync',
    kind: 'lifecycle',
    category: 'spatial',
    label: '空间注册同步',
    passed: spatial.consistent === true,
    detail: spatial.consistent === true ? '碰撞/支撑面/交互注册与当前模型一致' : spatialIssues.join('；'),
  })

  const renderRequested = Number(after?.render?.requestCount) > Number(before?.render?.requestCount)
  const renderedAfter = Number(after?.render?.renderedFrameCount) > Number(before?.render?.renderedFrameCount)
  checks.push({
    id: 'render-update',
    kind: 'lifecycle',
    category: 'render',
    label: '渲染更新',
    passed: renderRequested || renderedAfter,
    detail: renderRequested || renderedAfter ? '已请求并触发场景渲染更新' : '未触发渲染刷新',
  })
  return checks
}

function finishReport({ status, categories = [], checks, summary, diff = null, classification = null }) {
  return {
    status,
    passed: status !== 'failed',
    categories,
    checks,
    summary,
    diff,
    classification: classification
      ? {
          categories: classification.categories,
          materialFields: classification.material?.fields || [],
          visualRequested: classification.visualRequested === true,
          partAction: classification.partAction || null,
          mentionedParts: classification.mentionedParts || [],
        }
      : null,
    failedChecks: checks.filter(check => !check.passed).map(check => check.id),
  }
}

function failedSummary(checks, fallback) {
  const failed = checks.filter(check => !check.passed)
  if (!failed.length) return fallback
  return failed.map(check => check.label + '：' + check.detail).join('；')
}

function verifyPartExpectation({ categories, classification, before, after, diff, expected }) {
  if (!categories.includes('part')) return null
  const expectedParts = expected?.parts || null
  const checks = []
  const action = expectedParts?.action || classification.partAction
  const mentioned = Array.isArray(expectedParts?.mentioned) ? expectedParts.mentioned : (classification.mentionedParts || [])
  const beforeIds = new Set(before?.parts?.partIds || [])
  const afterIds = new Set(after?.parts?.partIds || [])
  const issues = []

  if (expectedParts && Array.isArray(expectedParts.added)) {
    for (const id of expectedParts.added) if (!afterIds.has(id) || beforeIds.has(id)) issues.push('部件未新增：' + id)
  }
  if (expectedParts && Array.isArray(expectedParts.removed)) {
    for (const id of expectedParts.removed) if (afterIds.has(id) || !beforeIds.has(id)) issues.push('部件未删除：' + id)
  }
  if (expectedParts && isPlainObject(expectedParts.presence)) {
    for (const [id, present] of Object.entries(expectedParts.presence)) {
      if (present && !afterIds.has(id)) issues.push('目标部件不存在：' + id)
      if (!present && afterIds.has(id)) issues.push('目标部件仍存在：' + id)
    }
  }
  if (expectedParts && Array.isArray(expectedParts.changed)) {
    for (const id of expectedParts.changed) {
      if (!afterIds.has(id)) issues.push('目标部件不存在：' + id)
      else if (!diff.parts.changedParts.includes(id)) issues.push('目标部件未发生修改：' + id)
    }
  }

  if (expectedParts && Array.isArray(expectedParts.added) && expectedParts.added.length
    || expectedParts && Array.isArray(expectedParts.removed) && expectedParts.removed.length
    || expectedParts && Array.isArray(expectedParts.changed) && expectedParts.changed.length
    || expectedParts && isPlainObject(expectedParts.presence)) {
    checks.push({
      id: 'part-target',
      kind: 'expectation',
      category: 'part',
      label: '目标部件变更',
      passed: issues.length === 0,
      detail: issues.length ? issues.join('；') : '目标部件的存在/删除/修改符合预期',
    })
  }

  if (mentioned.length) {
    if (action === 'remove') {
      const remaining = mentioned.filter(id => afterIds.has(id))
      checks.push({
        id: 'part-remove',
        kind: 'expectation',
        category: 'part',
        label: '目标部件删除',
        passed: remaining.length === 0,
        detail: remaining.length ? '部件仍存在：' + remaining.join('、') : '目标部件已删除：' + mentioned.join('、'),
      })
    } else if (action === 'add') {
      const missing = mentioned.filter(id => !afterIds.has(id) || beforeIds.has(id))
      checks.push({
        id: 'part-add',
        kind: 'expectation',
        category: 'part',
        label: '目标部件新增',
        passed: missing.length === 0,
        detail: missing.length ? '目标部件未新增：' + missing.join('、') : '目标部件已新增：' + mentioned.join('、'),
      })
    } else if (action === 'replace' || action === 'modify') {
      const missing = mentioned.filter(id => !afterIds.has(id))
      const changed = mentioned.some(id => diff.parts.changedParts.includes(id)
        || diff.parts.added.includes(id)
        || diff.parts.removed.includes(id))
      checks.push({
        id: 'part-change',
        kind: 'expectation',
        category: 'part',
        label: '目标部件修改',
        passed: missing.length === 0 && changed,
        detail: missing.length
          ? '目标部件不存在：' + missing.join('、')
          : changed ? '目标部件已修改：' + mentioned.join('、') : '目标部件未发生实际变化：' + mentioned.join('、'),
      })
    } else if (!checks.length) {
      checks.push({
        id: 'part-change',
        kind: 'expectation',
        category: 'part',
        label: '部件修改',
        passed: diff.parts.changed,
        detail: diff.parts.changed ? '部件集合或部件内容已变化' : '未检测到部件变化',
      })
    }
  } else if (!checks.length) {
    let passed = diff.parts.changed
    let detail = passed ? '部件集合或部件内容已变化' : '未检测到部件变化'
    if (action === 'remove') {
      passed = diff.parts.removed.length > 0
      detail = passed ? '已删除部件：' + diff.parts.removed.join('、') : '未检测到部件删除'
    } else if (action === 'add') {
      passed = diff.parts.added.length > 0
      detail = passed ? '已新增部件：' + diff.parts.added.join('、') : '未检测到部件新增'
    } else if (action === 'replace') {
      passed = diff.parts.added.length > 0 || diff.parts.removed.length > 0 || diff.parts.changedParts.length > 0
      detail = passed ? '部件已替换或内容已变化' : '未检测到部件替换'
    }
    checks.push({
      id: action ? 'part-' + action : 'part-change',
      kind: 'expectation',
      category: 'part',
      label: '部件修改',
      passed,
      detail,
    })
  }
  return checks
}

function verifyCategoryExpectations({ classification, categories, before, after, diff, expected }) {
  const checks = []
  const text = classification.text || ''
  const materialExpected = expected?.material || {}

  if (categories.includes('material')) {
    const fieldGroups = Array.isArray(materialExpected.fieldGroups) && materialExpected.fieldGroups.length
      ? materialExpected.fieldGroups
      : (Array.isArray(materialExpected.fields) && materialExpected.fields.length
        ? materialExpected.fields.map(field => [field])
        : classification.material.fieldGroups)
    const groups = fieldGroups.length ? fieldGroups : [MATERIAL_FIELDS.slice()]
    for (const group of groups) {
      const fields = Array.isArray(group) ? group : [group]
      const passed = fields.some(field => diff.material.fieldChanges?.[field] === true)
      checks.push({
        id: 'material-' + fields.join('-'),
        kind: 'expectation',
        category: 'material',
        label: '材质属性变化（' + fields.join('/') + '）',
        passed,
        detail: passed
          ? '实际渲染 Mesh 的材质属性已发生预期变化：' + fields.join('/')
          : '实际渲染 Mesh 的材质属性未变化：' + fields.join('/'),
      })
    }

    const expectedColor = typeof materialExpected.expectedColor === 'string'
      ? materialExpected.expectedColor.toLowerCase()
      : null
    const expectedColors = [...new Set([
      ...(Array.isArray(materialExpected.expectedColors) ? materialExpected.expectedColors : []),
      ...classification.material.expectedColors,
    ].map(color => String(color).toLowerCase()))]
    const afterColors = after?.materials?.colors || []
    if (expectedColors.length) {
      const matched = expectedColors.every(target => afterColors.some(color => colorDistance(color, target) <= 18))
      checks.push({
        id: 'material-color-value',
        kind: 'expectation',
        category: 'material',
        label: '目标颜色匹配',
        passed: matched,
        detail: matched
          ? '实际渲染材质颜色匹配目标：' + expectedColors.join('、')
          : '实际渲染材质颜色未匹配目标：' + expectedColors.join('、') + '（当前：' + (afterColors.join('、') || '无颜色材质') + '）',
      })
    }
    if (expectedColor) {
      const matched = afterColors.some(color => colorDistance(color, expectedColor) <= 18)
      checks.push({
        id: 'material-expected-color',
        kind: 'expectation',
        category: 'material',
        label: '预期颜色匹配',
        passed: matched,
        detail: matched ? '实际材质颜色匹配 ' + expectedColor : '实际材质颜色未达到预期 ' + expectedColor,
      })
    }

    const satisfactionChecks = [
      ...(Array.isArray(materialExpected.satisfactionChecks) ? materialExpected.satisfactionChecks : []),
      ...(Array.isArray(classification.material?.satisfactionChecks) ? classification.material.satisfactionChecks : []),
    ]
    const seenSatisfaction = new Set()
    for (const satisfaction of satisfactionChecks) {
      if (!satisfaction || typeof satisfaction.field !== 'string') continue
      const key = satisfaction.field + '|' + satisfaction.op + '|' + satisfaction.value
      if (seenSatisfaction.has(key)) continue
      seenSatisfaction.add(key)
      const changedParts = diff.material.changedParts || []
      const targetParts = changedParts.length ? changedParts : (after?.parts?.partIds || [])
      const values = []
      const collectValues = (state, parts) => {
        for (const partId of parts) {
          const keys = state?.parts?.partMaterials?.[partId] || []
          for (const materialKey of keys) {
            const value = state?.materials?.descriptors?.[materialKey]?.[satisfaction.field]
            if (Number.isFinite(Number(value)) && value !== null) values.push(Number(value))
          }
        }
      }
      collectValues(after, targetParts)
      if (!values.length) {
        for (const descriptor of Object.values(after?.materials?.descriptors || {})) {
          const value = descriptor?.[satisfaction.field]
          if (Number.isFinite(Number(value)) && value !== null) values.push(Number(value))
        }
      }
      const threshold = Number(satisfaction.value)
      const passed = values.length > 0 && values.some(value => (
        satisfaction.op === '<=' ? value <= threshold : value >= threshold
      ))
      checks.push({
        id: 'material-' + satisfaction.field + '-satisfaction',
        kind: 'expectation',
        category: 'material',
        label: '材质属性满足要求（' + (satisfaction.label || satisfaction.field) + '）',
        passed,
        detail: passed
          ? '实际渲染 Mesh 的 ' + satisfaction.field + ' 满足要求（当前：' + [...new Set(values)].join('、') + '）'
          : '实际渲染 Mesh 的 ' + satisfaction.field + ' 不满足要求（期望 ' + satisfaction.op + ' ' + threshold + '，当前：' + ([...new Set(values)].join('、') || '无') + '）',
      })
    }

    const colorHints = Array.isArray(materialExpected.colorHints) && materialExpected.colorHints.length
      ? materialExpected.colorHints
      : classification.material.colorHints
    if (colorHints.length && afterColors.length) {
      const matched = colorHints.some(hint => afterColors.some(color => colorMatchesHint(color, hint)))
      checks.push({
        id: 'material-color-hint',
        kind: 'expectation',
        category: 'material',
        label: '颜色要求匹配',
        passed: matched,
        detail: matched ? '实际渲染材质颜色符合描述：' + colorHints.join('、') : '实际渲染材质颜色不符合描述：' + colorHints.join('、'),
      })
    }

    const direction = materialExpected.colorDirection ?? classification.material.colorDirection
    if (direction === -1 || direction === 1) {
      const beforeLum = diff.material.luminance?.beforeMean
      const afterLum = diff.material.luminance?.afterMean
      const passed = Number.isFinite(beforeLum) && Number.isFinite(afterLum)
        && (direction < 0 ? afterLum < beforeLum - 0.02 : afterLum > beforeLum + 0.02)
      checks.push({
        id: 'material-color-direction',
        kind: 'expectation',
        category: 'material',
        label: direction < 0 ? '颜色变深' : '颜色变浅',
        passed,
        detail: passed
          ? '实际材质颜色明度已按预期变化'
          : '实际材质颜色明度未按预期变化（修改前均值 ' + beforeLum + '，修改后均值 ' + afterLum + '）',
      })
    }
    if (!fieldGroups.length && !diff.material.changed) {
      checks.push({
        id: 'material-change',
        kind: 'expectation',
        category: 'material',
        label: '材质修改',
        passed: false,
        detail: '实际渲染 Mesh 的材质属性未发生变化',
      })
    }
  }

  if (categories.includes('geometry')) {
    const expectedGeometry = expected?.geometry || null
    let passed = diff.geometry.changed
    let detail = passed
      ? '实际模型几何顶点/面/边界数据已发生预期变化'
      : '实际模型几何顶点/面/边界数据未发生变化'
    if (expectedGeometry && isPlainObject(expectedGeometry.bounds)) {
      const target = expectedGeometry.bounds
      const actual = after?.geometry?.bounds
      const close = (point, pointTarget) => !pointTarget || (point && ['x', 'y', 'z'].every(axis => (
        pointTarget[axis] === undefined || Math.abs(Number(point[axis]) - Number(pointTarget[axis])) <= 1e-3
      )))
      const boundsMatch = Boolean(actual)
        && close(actual.min, target.min)
        && close(actual.max, target.max)
      passed = passed && boundsMatch
      detail = boundsMatch ? detail : '实际模型几何边界与预期不一致'
    }
    checks.push({
      id: 'geometry-change',
      kind: 'expectation',
      category: 'geometry',
      label: '几何修改',
      passed,
      detail,
    })
  }

  if (categories.includes('position')) {
    const expectedTransform = expected?.transform?.position || expected?.position || null
    let passed
    let detail
    if (expectedTransform) {
      const target = isPlainObject(expectedTransform) ? expectedTransform : null
      const actual = after?.transform?.position
      const worldTarget = expected?.transform?.worldPosition || null
      const actualWorld = after?.transform?.worldPosition
      const localMatch = target && actual && ['x', 'y', 'z'].every(axis => (
        target[axis] === undefined || Math.abs(Number(actual[axis]) - Number(target[axis])) <= 1e-3
      ))
      const worldMatch = worldTarget && actualWorld && ['x', 'y', 'z'].every(axis => (
        worldTarget[axis] === undefined || Math.abs(Number(actualWorld[axis]) - Number(worldTarget[axis])) <= 1e-3
      ))
      passed = Boolean(localMatch || worldMatch)
      detail = passed ? '实际场景实例位置符合预期' : '实际场景实例位置与预期不一致'
    } else {
      passed = diff.transform.positionChanged || diff.transform.worldPositionChanged
      detail = passed ? '实际场景实例位置已按预期变化' : '实际场景实例位置未发生变化'
    }
    checks.push({
      id: 'position-change',
      kind: 'expectation',
      category: 'position',
      label: '位置修改',
      passed,
      detail,
    })
  }

  if (categories.includes('rotation')) {
    const expectedRotation = expected?.transform?.rotation || expected?.rotation || null
    let passed
    let detail
    if (expectedRotation) {
      const actual = after?.transform?.rotation
      passed = Boolean(actual) && ['x', 'y', 'z'].every(axis => (
        expectedRotation[axis] === undefined
        || Math.abs(Number(actual[axis]) - Number(expectedRotation[axis])) <= 1e-3
      ))
      detail = passed ? '实际场景实例旋转符合预期' : '实际场景实例旋转与预期不一致'
    } else {
      passed = diff.transform.rotationChanged
      detail = passed ? '实际场景实例旋转已按预期变化' : '实际场景实例旋转未发生变化'
    }
    checks.push({
      id: 'rotation-change',
      kind: 'expectation',
      category: 'rotation',
      label: '旋转修改',
      passed,
      detail,
    })
  }

  if (categories.includes('scale')) {
    const expectedScale = expected?.transform?.scale || expected?.scale || null
    let passed
    let detail
    if (expectedScale) {
      const actual = after?.transform?.scale
      passed = Boolean(actual) && ['x', 'y', 'z'].every(axis => (
        expectedScale[axis] === undefined
        || Math.abs(Number(actual[axis]) - Number(expectedScale[axis])) <= 1e-3
      ))
      detail = passed ? '实际场景实例缩放符合预期' : '实际场景实例缩放与预期不一致'
    } else {
      passed = diff.transform.scaleChanged
      detail = passed ? '实际场景实例缩放已按预期变化' : '实际场景实例缩放未发生变化'
    }
    checks.push({
      id: 'scale-change',
      kind: 'expectation',
      category: 'scale',
      label: '缩放修改',
      passed,
      detail,
    })
  }

  const partChecks = verifyPartExpectation({ categories, classification, before, after, diff, expected })
  if (partChecks) checks.push(...partChecks)

  if (categories.includes('spatial')) {
    const expectedSpatial = expected?.spatial || null
    let passed = diff.spatial.changed
    let detail = passed
      ? '运行时空间注册/查询结果已按预期更新'
      : '运行时空间注册与能力声明未发生变化'
    if (expectedSpatial) {
      const signatureExpected = expectedSpatial.manifestSignature
      if (signatureExpected !== undefined && after?.spatial?.manifestSignature !== signatureExpected) {
        passed = false
        detail = '空间能力声明与预期不一致'
      }
      const liveExpected = expectedSpatial.liveSignature
      if (liveExpected !== undefined && after?.spatial?.liveSignature !== liveExpected) {
        passed = false
        detail = '运行时空间注册结果与预期不一致'
      }
    }
    checks.push({
      id: 'spatial-change',
      kind: 'expectation',
      category: 'spatial',
      label: '空间属性修改',
      passed,
      detail,
    })
  }
  return checks
}

/**
 * 校验一次模型修改后的实际场景状态。
 */
export function verifyModelModification({
  instruction = '',
  before,
  after,
  expected = null,
  mode = 'edit',
  partCatalog = null,
} = {}) {
  const checks = buildLifecycleChecks(before, after, { mode })
  const lifecyclePassed = checks.every(check => check.passed)
  if (mode === 'sync-only') {
    if (!lifecyclePassed) {
      return finishReport({
        status: 'failed',
        checks,
        summary: failedSummary(checks, '模型替换后场景同步验收失败'),
      })
    }
    return finishReport({
      status: 'verified',
      checks,
      summary: '模型实例已同步到场景并通过渲染刷新检查',
    })
  }
  if (!lifecyclePassed) {
    return finishReport({
      status: 'failed',
      checks,
      summary: failedSummary(checks, '模型替换后场景同步验收失败'),
    })
  }

  const modelDiff = compareModelStates(before?.model, after?.model)
  const spatialDiff = compareSpatial(before, after)
  const diff = {
    ...modelDiff,
    spatial: spatialDiff,
    any: modelDiff.any || spatialDiff.changed,
  }
  const classification = classifyEditRequest(instruction, {
    partCatalog: partCatalog || before?.model?.parts?.catalog || {},
  })
  let categories = classification.categories.slice()
  if (Array.isArray(expected?.categories)) {
    categories = [...new Set(expected.categories.map(String))]
  }
  const categoryChecks = verifyCategoryExpectations({ classification, categories, before: before?.model, after: after?.model, diff, expected })
  checks.push(...categoryChecks)

  if (!categories.length) {
    if (!diff.any) {
      checks.push({
        id: 'change-detected',
        kind: 'expectation',
        category: 'change',
        label: '实际场景变化',
        passed: false,
        detail: '未在实际场景模型中检测到任何材质、几何、部件、变换或空间属性变化',
      })
      return finishReport({
        status: 'failed',
        checks,
        summary: failedSummary(checks, '实际场景未发生任何变化，修改未生效'),
        diff: summarizeDiff(diff),
        classification,
      })
    }
    return finishReport({
      status: 'pending',
      checks,
      summary: '修改已同步到实际场景并检测到对象变化；该指令缺少可自动判定的属性要求，待视觉验收',
      diff: summarizeDiff(diff),
      classification,
    })
  }

  if (!diff.any) {
    checks.push({
      id: 'change-detected',
      kind: 'expectation',
      category: 'change',
      label: '实际场景变化',
      passed: false,
      detail: '未在实际场景模型中检测到任何变化',
    })
  }
  const passed = checks.every(check => check.passed)
  return finishReport({
    status: passed ? 'verified' : 'failed',
    categories,
    checks,
    summary: passed
      ? '已通过实际场景验证：' + categories.join('、') + ' 修改已反映到渲染模型'
      : failedSummary(checks, '修改结果未通过实际场景验收'),
    diff: summarizeDiff(diff),
    classification,
  })
}

/**
 * 校验撤销/恢复操作：恢复后的实际场景状态必须与修改前快照一致。
 */
export function verifyModelRestore({
  before,
  after,
  targetState,
  compareTransform = false,
  instruction = '',
} = {}) {
  const checks = buildLifecycleChecks(before, after, { mode: 'restore' })
  const lifecyclePassed = checks.every(check => check.passed)
  if (!lifecyclePassed) {
    return finishReport({
      status: 'failed',
      checks,
      summary: failedSummary(checks, '恢复后场景同步验收失败'),
    })
  }
  if (!targetState?.exists || !after?.model?.exists) {
    checks.push({
      id: 'restore-target',
      kind: 'expectation',
      category: 'restore',
      label: '历史版本恢复',
      passed: false,
      detail: '缺少有效的历史模型状态或恢复后的模型实例',
    })
    return finishReport({
      status: 'failed',
      checks,
      summary: failedSummary(checks, '历史版本恢复验收失败'),
    })
  }
  const actual = after.model
  const materialEqual = canonicalize(targetState.parts?.partMaterials || {}) === canonicalize(actual.parts?.partMaterials || {})
  const geometryEqual = targetState.geometry?.key === actual.geometry?.key
  const partsEqual = canonicalize(targetState.parts?.partIds || []) === canonicalize(actual.parts?.partIds || [])
    && canonicalize(targetState.parts?.partGeometry || {}) === canonicalize(actual.parts?.partGeometry || {})
  checks.push({
    id: 'restore-material',
    kind: 'expectation',
    category: 'restore',
    label: '恢复材质状态',
    passed: materialEqual,
    detail: materialEqual ? '材质属性已恢复为历史版本' : '恢复后的材质属性与历史版本不一致',
  })
  checks.push({
    id: 'restore-geometry',
    kind: 'expectation',
    category: 'restore',
    label: '恢复几何状态',
    passed: geometryEqual && partsEqual,
    detail: geometryEqual && partsEqual ? '几何与部件状态已恢复为历史版本' : '恢复后的几何/部件与历史版本不一致',
  })
  if (compareTransform) {
    const targetTransform = targetState.transform || {}
    const actualTransform = actual.transform || {}
    const transformEqual = vectorsEqual(targetTransform.position, actualTransform.position)
      && quaternionsEqual(targetTransform.quaternion, actualTransform.quaternion)
      && vectorsEqual(targetTransform.scale, actualTransform.scale)
    checks.push({
      id: 'restore-transform',
      kind: 'expectation',
      category: 'restore',
      label: '恢复位置与变换',
      passed: transformEqual,
      detail: transformEqual ? '实例位置/旋转/缩放已恢复为历史版本' : '实例位置/旋转/缩放与历史版本不一致',
    })
  }
  if (instruction) {
    // 保留参数以兼容统一调用签名；恢复验收只比对历史快照。
  }
  const passed = checks.every(check => check.passed)
  return finishReport({
    status: passed ? 'verified' : 'failed',
    checks,
    summary: passed ? '已通过实际场景验证：模型已完整恢复为历史版本' : failedSummary(checks, '历史版本恢复未通过验收'),
  })
}

function summarizeDiff(diff) {
  if (!diff) return null
  return {
    any: diff.any === true,
    materialChanged: diff.material?.changed === true,
    materialFields: Object.entries(diff.material?.fieldChanges || {})
      .filter(([, changed]) => changed)
      .map(([field]) => field),
    geometryChanged: diff.geometry?.changed === true,
    partsChanged: diff.parts?.changed === true,
    transformChanged: diff.transform?.changed === true,
    positionChanged: diff.transform?.positionChanged === true,
    rotationChanged: diff.transform?.rotationChanged === true,
    scaleChanged: diff.transform?.scaleChanged === true,
    spatialChanged: diff.spatial?.changed === true,
    addedParts: diff.parts?.added || [],
    removedParts: diff.parts?.removed || [],
    changedParts: diff.parts?.changedParts || [],
  }
}

export function summarizeVerificationReport(report) {
  if (!report) return null
  return {
    status: report.status,
    passed: report.passed === true,
    summary: report.summary || '',
    categories: report.categories || [],
    failedChecks: (report.failedChecks || []).slice(),
    checks: (report.checks || []).map(check => ({
      id: check.id,
      label: check.label,
      passed: check.passed === true,
      detail: check.detail || '',
      category: check.category || null,
      kind: check.kind || 'expectation',
    })),
    diff: report.diff || null,
  }
}

/**
 * 判断验收失败是否属于“预期变更未观测到”，可用于参数值旧默认值导致的失败重试。
 */
export function canRetryWithDefaultParameters(report) {
  if (!report || report.status !== 'failed') return false
  const checks = Array.isArray(report.checks) ? report.checks : []
  const lifecycleFailed = checks.some(check => check.kind === 'lifecycle' && !check.passed)
  if (lifecycleFailed) return false
  return checks.some(check => check.kind === 'expectation' && !check.passed && check.category !== 'change')
}
