// 全局 AI 管理助手：批量实例布局展开（纯函数，可单测）。
//
// 约定（与服务端 scene-assistant.actions 校验保持一致）：
// - 单位米，+Y 向上，rotY 为绕 Y 轴弧度；
// - 路径排布时 rotY = atan2(-dz, dx)，模型局部 +X 沿路径方向；
// - offset 沿法线 n = (-dz, dx)（即局部 +Z 方向）偏移，正值取该方向，负值反向。

export const ASSISTANT_MAX_INSTANCES_PER_ACTION = 500

function finite(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function requireNumber(value, fallback) {
  const number = finite(value)
  return number === null ? fallback : number
}

function normalizePoints(rawPoints) {
  if (!Array.isArray(rawPoints)) return []
  const points = []
  for (const raw of rawPoints) {
    if (Array.isArray(raw)) {
      const x = finite(raw[0])
      const z = finite(raw[1])
      if (x !== null && z !== null) points.push({ x, z })
      continue
    }
    if (!raw || typeof raw !== 'object') continue
    let x = finite(raw.x)
    let z = finite(raw.z)
    if (x === null && raw.lx !== undefined && raw.rx !== undefined) {
      const lx = finite(raw.lx)
      const rx = finite(raw.rx)
      if (lx !== null && rx !== null) x = (lx + rx) / 2
    }
    if (z === null && raw.lz !== undefined && raw.rz !== undefined) {
      const lz = finite(raw.lz)
      const rz = finite(raw.rz)
      if (lz !== null && rz !== null) z = (lz + rz) / 2
    }
    if (x !== null && z !== null) points.push({ x, z })
  }
  return points
}

export function polylineLength(points, closed = false) {
  let total = 0
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z)
  }
  if (closed && points.length >= 2) {
    const first = points[0]
    const last = points[points.length - 1]
    total += Math.hypot(first.x - last.x, first.z - last.z)
  }
  return total
}

function samplePointAlongPath(points, closed, distance) {
  const segments = []
  let total = 0
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]
    const end = points[index]
    const length = Math.hypot(end.x - start.x, end.z - start.z)
    if (length > 1e-9) segments.push({ start, end, length })
    total += length
  }
  if (closed && points.length >= 2) {
    const start = points[points.length - 1]
    const end = points[0]
    const length = Math.hypot(end.x - start.x, end.z - start.z)
    if (length > 1e-9) segments.push({ start, end, length })
    total += length
  }
  if (!segments.length || total <= 0) {
    const point = points[0] || { x: 0, z: 0 }
    return { x: point.x, z: point.z, tx: 1, tz: 0, total: 0 }
  }
  let remaining = closed ? ((distance % total) + total) % total : Math.max(0, Math.min(total, distance))
  let chosen = segments[segments.length - 1]
  let offsetInSegment = chosen.length
  for (const segment of segments) {
    if (remaining <= segment.length + 1e-9) {
      chosen = segment
      offsetInSegment = Math.max(0, Math.min(segment.length, remaining))
      break
    }
    remaining -= segment.length
  }
  const dx = (chosen.end.x - chosen.start.x) / chosen.length
  const dz = (chosen.end.z - chosen.start.z) / chosen.length
  return {
    x: chosen.start.x + dx * offsetInSegment,
    z: chosen.start.z + dz * offsetInSegment,
    tx: dx,
    tz: dz,
    total,
  }
}

function readScale(value, fallback = { x: 1, y: 1, z: 1 }) {
  if (value === undefined || value === null) return { ...fallback }
  if (typeof value === 'number' && Number.isFinite(value)) return { x: value, y: value, z: value }
  if (Array.isArray(value) && value.length >= 3) {
    return {
      x: requireNumber(value[0], fallback.x),
      y: requireNumber(value[1], fallback.y),
      z: requireNumber(value[2], fallback.z),
    }
  }
  if (typeof value === 'object') {
    return {
      x: value.x === undefined ? fallback.x : requireNumber(value.x, fallback.x),
      y: value.y === undefined ? fallback.y : requireNumber(value.y, fallback.y),
      z: value.z === undefined ? fallback.z : requireNumber(value.z, fallback.z),
    }
  }
  return { ...fallback }
}

function readRotation(value, rotY, fallback = { x: 0, y: 0, z: 0 }) {
  if (value !== undefined && value !== null) {
    if (typeof value === 'number') return { x: 0, y: requireNumber(value, fallback.y), z: 0 }
    if (Array.isArray(value) && value.length >= 1) {
      return {
        x: value.length >= 3 ? requireNumber(value[0], fallback.x) : 0,
        y: requireNumber(value.length >= 3 ? value[1] : value[0], fallback.y),
        z: value.length >= 3 ? requireNumber(value[2], fallback.z) : 0,
      }
    }
    if (typeof value === 'object') {
      return {
        x: value.x === undefined ? fallback.x : requireNumber(value.x, fallback.x),
        y: value.y === undefined ? fallback.y : requireNumber(value.y, fallback.y),
        z: value.z === undefined ? fallback.z : requireNumber(value.z, fallback.z),
      }
    }
  }
  if (rotY !== undefined && rotY !== null) {
    return { x: 0, y: requireNumber(rotY, fallback.y), z: 0 }
  }
  return { ...fallback }
}

function readPosition(value, fallbackY = 0) {
  if (!value || typeof value !== 'object') return null
  if (Array.isArray(value)) {
    if (value.length < 2) return null
    const x = finite(value[0])
    const z = finite(value.length >= 3 ? value[2] : value[1])
    const y = value.length >= 3 ? finite(value[1]) : fallbackY
    if (x === null || z === null || y === null) return null
    return { x, y, z }
  }
  const x = finite(value.x)
  const z = finite(value.z)
  const y = value.y === undefined ? fallbackY : finite(value.y)
  if (x === null || z === null || y === null) return null
  return { x, y, z }
}

/** 把一条路径描述展开为逐个实例变换。 */
export function expandPathPlacements(pathSpecInput, options = {}) {
  const spec = Array.isArray(pathSpecInput) ? { points: pathSpecInput } : (pathSpecInput || {})
  const points = normalizePoints(spec.points ?? spec.path ?? spec.centerline ?? spec.line)
  if (points.length < 2) throw new Error('路径至少需要 2 个有效点')
  const closed = spec.closed === true
  const total = polylineLength(points, closed)
  if (total <= 0) throw new Error('路径长度必须大于 0')
  const spacing = Math.max(0.1, requireNumber(spec.spacing ?? spec.step ?? spec.segmentLength ?? spec.segmentSpacing, 6))
  const startOffset = Math.max(0, requireNumber(spec.startOffset ?? spec.trimStart ?? spec.startTrim, 0))
  const endOffset = Math.max(0, requireNumber(spec.endOffset ?? spec.trimEnd ?? spec.endTrim, 0))
  const offset = requireNumber(spec.offset ?? spec.lateralOffset ?? spec.normalOffset, 0)
  const align = spec.align === 'fixed' || spec.fixed === true ? 'fixed' : 'tangent'
  const fixedRotationY = requireNumber(spec.rotationY ?? spec.rotY ?? options.defaultRotationY, 0)
  const y = spec.y === undefined || spec.y === null ? requireNumber(options.defaultY, 0) : requireNumber(spec.y, 0)
  const scale = readScale(spec.scale ?? options.defaultScale, { x: 1, y: 1, z: 1 })
  const usable = Math.max(0, total - startOffset - endOffset)
  if (usable <= 1e-6) throw new Error('路径在扣除两端留空后长度不足')
  const explicitCount = spec.count === undefined || spec.count === null
    ? null
    : Math.max(1, Math.min(ASSISTANT_MAX_INSTANCES_PER_ACTION, Math.floor(requireNumber(spec.count, 1))))
  const maxCount = Math.max(1, Math.floor(requireNumber(options.maxCount, ASSISTANT_MAX_INSTANCES_PER_ACTION)))

  let count
  let step
  if (explicitCount !== null) {
    count = explicitCount
    step = closed ? total / count : (count > 1 ? usable / (count - 1) : 0)
  } else if (closed) {
    count = Math.max(1, Math.floor(usable / spacing + 1e-9))
    step = spacing
  } else {
    count = Math.max(1, Math.floor(usable / spacing + 1e-9) + 1)
    step = spacing
  }
  if (count > maxCount) {
    throw new Error('路径排布预计创建 ' + count + ' 个实例，超过单动作上限 ' + maxCount + '；请增大 spacing/段长或拆分动作')
  }

  const placements = []
  const namePrefix = options.namePrefix || ''
  for (let index = 0; index < count; index += 1) {
    const distance = closed
      ? (explicitCount !== null ? startOffset + step * index : startOffset + step * index)
      : (explicitCount !== null
        ? startOffset + step * index
        : startOffset + step * index)
    const sample = samplePointAlongPath(points, closed, distance)
    // 法线 n = (-dz, dx)，offset 正值沿该方向
    const nx = -sample.tz
    const nz = sample.tx
    const rotY = align === 'fixed' ? fixedRotationY : Math.atan2(-sample.tz, sample.tx)
    placements.push({
      position: {
        x: sample.x + nx * offset,
        y,
        z: sample.z + nz * offset,
      },
      rotation: { x: 0, y: rotY, z: 0 },
      rotY,
      scale: { ...scale },
      ...(namePrefix ? { name: namePrefix + ' ' + (index + 1) } : {}),
      pathIndex: index,
    })
  }
  return placements
}

function normalizeExplicitPlacements(rawPlacements, options = {}) {
  if (!Array.isArray(rawPlacements)) return []
  const defaultY = requireNumber(options.defaultY, 0)
  const defaultScale = readScale(options.defaultScale, { x: 1, y: 1, z: 1 })
  const namePrefix = options.namePrefix || ''
  return rawPlacements.map((raw, index) => {
    const item = Array.isArray(raw) ? { position: raw } : (raw && typeof raw === 'object' ? raw : {})
    const position = readPosition(item.position ?? item.at ?? (item.x !== undefined ? { x: item.x, y: item.y, z: item.z } : null), defaultY)
    if (!position) throw new Error('第 ' + (index + 1) + ' 个放置项缺少有效 position')
    if (item.position === undefined && item.y === undefined && defaultY !== 0) position.y = defaultY
    const rotation = readRotation(item.rotation, item.rotY ?? item.rotationY)
    const scale = readScale(item.scale, defaultScale)
    const name = item.name ? String(item.name) : (namePrefix ? namePrefix + ' ' + (index + 1) : '')
    return {
      position,
      rotation,
      rotY: rotation.y,
      scale,
      ...(name ? { name } : {}),
      pathIndex: index,
    }
  })
}

/**
 * 展开 place_instances 参数：支持显式 placements/positions，或 paths/path 沿路径等距排布。
 */
export function expandPlacementSpec(paramsInput = {}, options = {}) {
  const params = paramsInput && typeof paramsInput === 'object' ? paramsInput : {}
  const defaultY = params.y === undefined ? requireNumber(options.defaultY, 0) : requireNumber(params.y, 0)
  const defaultScale = params.scale !== undefined ? readScale(params.scale) : readScale(options.defaultScale, { x: 1, y: 1, z: 1 })
  const namePrefix = params.namePrefix || options.namePrefix || ''
  const rawPlacements = params.placements ?? params.positions
  if (rawPlacements !== undefined) {
    if (!Array.isArray(rawPlacements)) throw new Error('placements 必须是数组')
    const placements = normalizeExplicitPlacements(rawPlacements, { defaultY, defaultScale, namePrefix })
    if (!placements.length) throw new Error('placements 不能为空')
    if (placements.length > ASSISTANT_MAX_INSTANCES_PER_ACTION) {
      throw new Error('单次放置实例数超过上限 ' + ASSISTANT_MAX_INSTANCES_PER_ACTION)
    }
    return placements
  }
  const rawPaths = params.paths !== undefined ? params.paths : (params.path !== undefined ? [params.path] : null)
  if (!rawPaths) throw new Error('缺少 placements 或 paths/path')
  const paths = Array.isArray(rawPaths) ? rawPaths : [rawPaths]
  const results = []
  for (const pathSpec of paths) {
    const placements = expandPathPlacements(pathSpec, {
      defaultY,
      defaultScale,
      defaultRotationY: params.rotationY,
      namePrefix,
      maxCount: Math.max(1, ASSISTANT_MAX_INSTANCES_PER_ACTION - results.length),
    })
    for (const placement of placements) {
      results.push({
        ...placement,
        ...(namePrefix && !placement.name ? { name: namePrefix + ' ' + (results.length + 1) } : {}),
      })
      if (results.length > ASSISTANT_MAX_INSTANCES_PER_ACTION) {
        throw new Error('单次放置实例数超过上限 ' + ASSISTANT_MAX_INSTANCES_PER_ACTION)
      }
    }
  }
  return results
}

function sourceTransform(model) {
  return {
    position: {
      x: requireNumber(model?.position?.x, 0),
      y: requireNumber(model?.position?.y, 0),
      z: requireNumber(model?.position?.z, 0),
    },
    rotation: {
      x: requireNumber(model?.rotation?.x, 0),
      y: requireNumber(model?.rotation?.y, 0),
      z: requireNumber(model?.rotation?.z, 0),
    },
    scale: {
      x: requireNumber(model?.scale?.x, 1),
      y: requireNumber(model?.scale?.y, 1),
      z: requireNumber(model?.scale?.z, 1),
    },
  }
}

function multiplyScale(scale, factor) {
  return {
    x: scale.x * factor,
    y: scale.y * factor,
    z: scale.z * factor,
  }
}

/**
 * 展开 duplicate_instances 参数：返回每个副本的目标变换（绝对变换，相对源模型计算）。
 */
export function expandDuplicateSpec(sourceModel, paramsInput = {}, options = {}) {
  const params = paramsInput && typeof paramsInput === 'object' ? paramsInput : {}
  const base = sourceTransform(sourceModel)
  const nameSuffix = params.nameSuffix !== undefined ? String(params.nameSuffix) : ' 副本'
  const baseName = options.sourceName || sourceModel?.name || '模型'
  const makeName = index => baseName + nameSuffix + ' ' + (index + 1)

  // 路径复制：在路径采样点上各生成一个副本
  const rawPaths = params.paths !== undefined ? params.paths : (params.path !== undefined ? [params.path] : null)
  if (rawPaths) {
    const placements = expandPlacementSpec({
      paths: Array.isArray(rawPaths) ? rawPaths : [rawPaths],
      y: params.y,
      scale: params.scale,
      namePrefix: options.namePrefix || baseName + (nameSuffix || ''),
    })
    const rotationY = params.rotationY
    return placements.map((placement, index) => ({
      position: placement.position,
      rotation: rotationY !== undefined
        ? { x: 0, y: requireNumber(rotationY, placement.rotation.y), z: 0 }
        : placement.rotation,
      scale: placement.scale,
      name: placement.name || makeName(index),
    }))
  }

  // 显式 copies 列表
  if (params.copies !== undefined) {
    if (!Array.isArray(params.copies) || !params.copies.length) throw new Error('copies 必须是非空数组')
    if (params.copies.length > ASSISTANT_MAX_INSTANCES_PER_ACTION) throw new Error('副本数量超过上限')
    return params.copies.map((raw, index) => {
      const copy = raw && typeof raw === 'object' ? raw : {}
      const offset = copy.offset && typeof copy.offset === 'object'
        ? {
            x: requireNumber(copy.offset.x, 0),
            y: requireNumber(copy.offset.y, 0),
            z: requireNumber(copy.offset.z, 0),
          }
        : { x: 0, y: 0, z: 0 }
      const absolutePosition = readPosition(copy.position)
      const position = absolutePosition
        ? absolutePosition
        : { x: base.position.x + offset.x, y: base.position.y + offset.y, z: base.position.z + offset.z }
      const rotYDelta = requireNumber(copy.rotYDelta, 0)
      const rotation = copy.rotation !== undefined || copy.rotY !== undefined || copy.rotationY !== undefined
        ? readRotation(copy.rotation, copy.rotY ?? copy.rotationY, base.rotation)
        : { x: base.rotation.x, y: base.rotation.y + rotYDelta, z: base.rotation.z }
      const scaleFactor = copy.scaleFactor === undefined ? 1 : requireNumber(copy.scaleFactor, 1)
      const scale = copy.scale !== undefined ? readScale(copy.scale, base.scale) : multiplyScale(base.scale, scaleFactor)
      return { position, rotation, scale, name: makeName(index) }
    })
  }

  // count + offset 步进（第 i 个副本偏移 i * offset，i 从 1 开始）
  const count = Math.floor(requireNumber(params.count, 0))
  if (count > 0) {
    if (count > ASSISTANT_MAX_INSTANCES_PER_ACTION) throw new Error('副本数量超过上限')
    const offset = params.offset && typeof params.offset === 'object'
      ? {
          x: requireNumber(params.offset.x ?? params.offset[0], 0),
          y: requireNumber(params.offset.y ?? params.offset[1], 0),
          z: requireNumber(params.offset.z ?? params.offset[2], 0),
        }
      : { x: 0, y: 0, z: 0 }
    const rotYDelta = requireNumber(params.rotYDelta, 0)
    const scaleFactor = params.scaleFactor === undefined ? 1 : requireNumber(params.scaleFactor, 1)
    const results = []
    for (let index = 1; index <= count; index += 1) {
      results.push({
        position: {
          x: base.position.x + offset.x * index,
          y: base.position.y + offset.y * index,
          z: base.position.z + offset.z * index,
        },
        rotation: params.rotationY !== undefined
          ? { x: base.rotation.x, y: requireNumber(params.rotationY, base.rotation.y), z: base.rotation.z }
          : { x: base.rotation.x, y: base.rotation.y + rotYDelta * index, z: base.rotation.z },
        scale: params.scale !== undefined
          ? readScale(params.scale, base.scale)
          : multiplyScale(base.scale, scaleFactor),
        name: makeName(index - 1),
      })
    }
    return results
  }
  throw new Error('duplicate_instances 需要 copies、count 或 paths 之一')
}

/**
 * 展开 transform_instances 参数：返回每个目标 ID 对应的最终变换。
 * - 支持绝对 position/rotation/scale、相对 offset/rotYDelta/scaleFactor/y；
 * - 支持 paths/path 按路径对齐（展开数量必须与目标数量一致）。
 */
export function expandTransformAssignments(targets = [], paramsInput = {}) {
  const params = paramsInput && typeof paramsInput === 'object' ? paramsInput : {}
  const list = Array.isArray(targets) ? targets : []
  if (!list.length) throw new Error('transform_instances 缺少目标')
  const rawPaths = params.paths !== undefined ? params.paths : (params.path !== undefined ? [params.path] : null)
  if (rawPaths || params.mode === 'path') {
    if (!rawPaths) throw new Error('按路径对齐缺少 paths/path')
    const placements = expandPlacementSpec({
      paths: Array.isArray(rawPaths) ? rawPaths : [rawPaths],
      y: params.y,
      scale: params.scale,
      rotationY: params.rotationY,
    })
    if (placements.length !== list.length) {
      throw new Error('按路径对齐时路径展开数量（' + placements.length + '）必须与目标数量（' + list.length + '）一致')
    }
    return list.map((target, index) => ({
      id: String(target.id ?? target),
      name: target.name || '',
      position: placements[index].position,
      rotation: placements[index].rotation,
      scale: placements[index].scale,
    }))
  }
  const absolutePosition = readPosition(params.position)
  if (absolutePosition && list.length > 1) {
    throw new Error('绝对 position 只能用于单个目标；批量请用 offset 或 paths')
  }
  const offset = params.offset && typeof params.offset === 'object'
    ? {
        x: requireNumber(params.offset.x ?? params.offset[0], 0),
        y: requireNumber(params.offset.y ?? params.offset[1], 0),
        z: requireNumber(params.offset.z ?? params.offset[2], 0),
      }
    : { x: 0, y: 0, z: 0 }
  const rotYDelta = requireNumber(params.rotYDelta, 0)
  const hasAbsoluteRotation = params.rotation !== undefined || params.rotY !== undefined || params.rotationY !== undefined
  const absoluteRotation = hasAbsoluteRotation ? readRotation(params.rotation, params.rotY ?? params.rotationY) : null
  const absoluteScale = params.scale !== undefined ? readScale(params.scale) : null
  const scaleFactor = params.scaleFactor === undefined ? 1 : requireNumber(params.scaleFactor, 1)
  const yOverride = params.y === undefined ? null : requireNumber(params.y, 0)
  if (!absolutePosition && !hasAbsoluteRotation && !absoluteScale && !params.offset && params.rotYDelta === undefined && params.scaleFactor === undefined && yOverride === null) {
    throw new Error('transform_instances 缺少有效变换参数')
  }
  return list.map(target => {
    const model = target.model || null
    const base = sourceTransform(model)
    const position = absolutePosition
      ? { ...absolutePosition }
      : {
          x: base.position.x + offset.x,
          y: (yOverride !== null ? yOverride : base.position.y) + offset.y,
          z: base.position.z + offset.z,
        }
    const rotation = absoluteRotation
      ? { ...absoluteRotation }
      : { x: base.rotation.x, y: base.rotation.y + rotYDelta, z: base.rotation.z }
    const scale = absoluteScale ? { ...absoluteScale } : multiplyScale(base.scale, scaleFactor)
    return {
      id: String(target.id ?? target),
      name: target.name || '',
      position: { x: position.x, y: position.y, z: position.z },
      rotation: { x: rotation.x, y: rotation.y, z: rotation.z },
      scale: { x: scale.x, y: scale.y, z: scale.z },
    }
  })
}
