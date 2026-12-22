/**
 * Deterministic structural fingerprints for procedural model parts.
 *
 * Used before/after AI edits to prove that parts outside the modification plan
 * were not changed (id, transform, geometry bounds/vertex counts, material
 * properties) and to provide concrete rollback reasons.
 */

function round(value, digits = 4) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  const factor = 10 ** digits
  return Math.round(number * factor) / factor
}

function roundVector(vector, digits = 4) {
  return [round(vector?.x ?? 0, digits), round(vector?.y ?? 0, digits), round(vector?.z ?? 0, digits)]
}

function colorHex(color) {
  if (!color) return ''
  if (typeof color === 'string') return color.toLowerCase()
  if (typeof color.getHexString === 'function') return '#' + color.getHexString().toLowerCase()
  return String(color)
}

function materialFingerprint(material) {
  if (!material) return null
  return {
    type: material.type || '',
    color: colorHex(material.color),
    roughness: round(material.roughness ?? 0, 3),
    metalness: round(material.metalness ?? 0, 3),
    opacity: round(material.opacity ?? 1, 3),
    transparent: Boolean(material.transparent),
    emissive: colorHex(material.emissive),
    emissiveIntensity: round(material.emissiveIntensity ?? 0, 3),
    visible: material.visible !== false,
    side: material.side ?? null,
    wireframe: Boolean(material.wireframe),
    hasMap: Boolean(material.map),
  }
}

function materialsFingerprint(material) {
  if (Array.isArray(material)) return material.map(materialFingerprint)
  return materialFingerprint(material)
}

function geometryFingerprint(geometry) {
  if (!geometry) return null
  const position = geometry.attributes?.position
  const vertexCount = position ? position.count : 0
  const indexCount = geometry.index ? geometry.index.count : 0
  let checksum = 0
  const stride = Math.max(1, Math.floor(vertexCount / 600))
  if (position && vertexCount) {
    for (let index = 0; index < vertexCount; index += stride) {
      const x = Number(position.getX(index)) || 0
      const y = Number(position.getY(index)) || 0
      const z = Number(position.getZ(index)) || 0
      checksum += x + y * 1.37 + z * 1.91
    }
  }
  let bounds = null
  try {
    if (!geometry.boundingBox && typeof geometry.computeBoundingBox === 'function') geometry.computeBoundingBox()
    const box = geometry.boundingBox
    if (box) {
      bounds = {
        min: [round(box.min.x, 3), round(box.min.y, 3), round(box.min.z, 3)],
        max: [round(box.max.x, 3), round(box.max.y, 3), round(box.max.z, 3)],
      }
    }
  } catch {
    bounds = null
  }
  return {
    type: geometry.type || '',
    vertexCount,
    indexCount,
    checksum: round(checksum, 2),
    bounds,
  }
}

function effectiveVisible(object, root, stopAt) {
  let current = object
  let visible = true
  while (current && current !== root) {
    if (current.visible === false) visible = false
    if (current === stopAt) break
    current = current.parent
  }
  return visible
}

/**
 * Build a JSON-serializable snapshot of all parts (objects carrying
 * userData.componentId) and the model's overall bounding size.
 */
export function buildModelStructureSnapshot(THREE, model) {
  if (!THREE || !model?.isObject3D) {
    return { bounds: { width: 0, height: 0, depth: 0 }, partIds: [], visiblePartIds: [], parts: {} }
  }
  model.updateMatrixWorld(true)
  const overallBox = new THREE.Box3().setFromObject(model)
  const overallSize = overallBox.isEmpty() ? new THREE.Vector3() : overallBox.getSize(new THREE.Vector3())
  const parts = {}
  const partIds = []
  const visiblePartIds = []
  const partObjects = []
  model.traverse(object => {
    const componentId = object?.userData?.componentId
    if (typeof componentId === 'string' && componentId.trim()) {
      partObjects.push({ id: componentId.trim(), object })
    }
  })
  for (const { id, object } of partObjects) {
    if (!partIds.includes(id)) partIds.push(id)
    const visible = effectiveVisible(object, model, object)
    if (visible) visiblePartIds.push(id)
    const meshes = []
    const childPartIds = []
    const collect = (node, isRoot) => {
      if (!node) return
      if (!isRoot && typeof node.userData?.componentId === 'string' && node.userData.componentId.trim()) {
        if (node.userData.componentId.trim() !== id) childPartIds.push(node.userData.componentId.trim())
        return
      }
      if (node.isMesh) {
        const geometry = node.geometry
        const worldBox = new THREE.Box3()
        if (geometry) {
          if (!geometry.boundingBox && typeof geometry.computeBoundingBox === 'function') geometry.computeBoundingBox()
          if (geometry.boundingBox) {
            worldBox.copy(geometry.boundingBox).applyMatrix4(node.matrixWorld)
          }
        }
        meshes.push({
          name: typeof node.name === 'string' ? node.name : '',
          visible: effectiveVisible(node, model, object),
          geometry: geometryFingerprint(geometry),
          material: materialsFingerprint(node.material),
          worldBounds: worldBox.isEmpty()
            ? null
            : {
                min: [round(worldBox.min.x, 3), round(worldBox.min.y, 3), round(worldBox.min.z, 3)],
                max: [round(worldBox.max.x, 3), round(worldBox.max.y, 3), round(worldBox.max.z, 3)],
              },
        })
      }
      for (const child of node.children || []) collect(child, false)
    }
    collect(object, true)
    parts[id] = {
      visible,
      transform: {
        position: roundVector(object.position),
        rotation: [round(object.rotation?.x ?? 0), round(object.rotation?.y ?? 0), round(object.rotation?.z ?? 0)],
        scale: roundVector(object.scale),
      },
      meshCount: meshes.length,
      vertexCount: meshes.reduce((total, mesh) => total + (mesh.geometry?.vertexCount || 0), 0),
      meshes,
      childPartIds: childPartIds.sort(),
    }
  }
  return {
    bounds: {
      width: round(overallSize.x, 3),
      height: round(overallSize.y, 3),
      depth: round(overallSize.z, 3),
    },
    partIds,
    visiblePartIds,
    parts,
  }
}

export function snapshotsEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

/** Diff two snapshots into added/removed/changed part id lists. */
export function diffModelSnapshots(before, after) {
  const beforeParts = before?.parts || {}
  const afterParts = after?.parts || {}
  const beforeIds = Object.keys(beforeParts)
  const afterIds = Object.keys(afterParts)
  const addedPartIds = afterIds.filter(id => !(id in beforeParts))
  const removedPartIds = beforeIds.filter(id => !(id in afterParts))
  const changedPartIds = beforeIds.filter(id => (id in afterParts) && !snapshotsEqual(beforeParts[id], afterParts[id]))
  return {
    addedPartIds,
    removedPartIds,
    changedPartIds,
    beforeBounds: before?.bounds || null,
    afterBounds: after?.bounds || null,
  }
}

function describePartChange(beforePart, afterPart) {
  const reasons = []
  if (!beforePart || !afterPart) return reasons
  if (!snapshotsEqual(beforePart.transform, afterPart.transform)) reasons.push('变换')
  if (!snapshotsEqual(beforePart.meshes?.map(mesh => mesh.material), afterPart.meshes?.map(mesh => mesh.material))) reasons.push('材质')
  if (!snapshotsEqual(beforePart.meshes?.map(mesh => mesh.geometry), afterPart.meshes?.map(mesh => mesh.geometry))) reasons.push('几何')
  if (!snapshotsEqual(beforePart.meshes?.map(mesh => mesh.worldBounds), afterPart.meshes?.map(mesh => mesh.worldBounds))) reasons.push('包围盒')
  if (beforePart.visible !== afterPart.visible) reasons.push('显隐')
  if (!snapshotsEqual(beforePart.childPartIds, afterPart.childPartIds)) reasons.push('子部件')
  return reasons
}

/**
 * Verify non-target parts stayed untouched. `allowedPartIds` is the full
 * allowed set (targets + their descendants + planned new part ids).
 */
export function describeProtectedPartChanges(before, after, options = {}) {
  const allowedIds = new Set([...(options.allowedPartIds || [])].map(id => String(id)))
  const protectedIds = Array.isArray(options.protectedPartIds)
    ? options.protectedPartIds.map(id => String(id))
    : (before?.partIds || []).filter(id => !allowedIds.has(id))
  const problems = []
  const beforeParts = before?.parts || {}
  const afterParts = after?.parts || {}
  for (const id of protectedIds) {
    if (!(id in afterParts)) {
      problems.push('计划外部件被删除：' + id)
      continue
    }
    if (!(id in beforeParts)) continue
    if (!snapshotsEqual(beforeParts[id], afterParts[id])) {
      const reasons = describePartChange(beforeParts[id], afterParts[id])
      problems.push('计划外部件被改动：' + id + (reasons.length ? '（' + reasons.join('、') + ' 变化）' : ''))
    }
  }
  for (const id of after?.partIds || []) {
    if (id in beforeParts || allowedIds.has(id)) continue
    problems.push('新增了计划外部件：' + id)
  }
  return [...new Set(problems)]
}

/** Guard against pathological global size collapse/explosion unless the plan allows overall geometry changes. */
export function describeOverallSizeProblems(before, after, options = {}) {
  if (options.allowOverallChange) return []
  const beforeBounds = before?.bounds
  const afterBounds = after?.bounds
  if (!beforeBounds || !afterBounds) return []
  const beforeMax = Math.max(beforeBounds.width, beforeBounds.height, beforeBounds.depth, 0)
  const afterMax = Math.max(afterBounds.width, afterBounds.height, afterBounds.depth, 0)
  if (beforeMax <= 0.01) return []
  const problems = []
  const ratio = afterMax / beforeMax
  if (ratio < 0.2 || ratio > 5) {
    problems.push('整体尺寸异常变化：修改前 ' + beforeMax.toFixed(2) + ' m，修改后 ' + afterMax.toFixed(2) + ' m')
  }
  const axisChecks = [
    ['宽度', beforeBounds.width, afterBounds.width],
    ['高度', beforeBounds.height, afterBounds.height],
    ['进深', beforeBounds.depth, afterBounds.depth],
  ]
  for (const [label, previous, next] of axisChecks) {
    if (previous <= 0.2) continue
    const axisRatio = next / previous
    if (axisRatio < 0.15 || axisRatio > 6) {
      problems.push('整体' + label + '异常变化：修改前 ' + previous.toFixed(2) + ' m，修改后 ' + next.toFixed(2) + ' m')
    }
  }
  return problems
}

/** Compact summary string for chat/regression cards. */
export function summarizeModelSnapshot(snapshot) {
  if (!snapshot) return ''
  const bounds = snapshot.bounds || {}
  return '部件 ' + (snapshot.partIds?.length || 0) + ' 个 · 尺寸 '
    + round(bounds.width, 2) + '×' + round(bounds.height, 2) + '×' + round(bounds.depth, 2) + ' m'
}
