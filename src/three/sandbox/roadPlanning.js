// 全局 AI 道路动作（create_road / update_road）的纯逻辑层：
// - 参数解析与规范校验（坐标/段长/宽度/点数/总长/自交）；
// - 可选 Catmull-Rom 平滑重采样（开放/闭合，逐点宽度线性插值，边缘点保持不对称）；
// - 端点吸附到已有道路端点（默认 2.5m，可在执行时关闭）；
// - 与建筑/校门/水体/已有道路的冲突警告（不阻止执行，规则见 docs/GLOBAL_AI_ASSISTANT_ACTIONS.md）；
// - 生成折线道路模型（复用 createPolylineRoadModel）与执行后自检；
// - 读取现有道路状态（用于 update_road 与撤销快照）。
import * as THREE from 'three'
import {
  ROAD_EDGE_HALF_WIDTH_LIMITS,
  ROAD_POINT_SNAP_RADIUS,
  ROAD_SEGMENT_MIN_LENGTH,
  areRoadPointsValid,
  getRoadEdgeHandles,
  getRoadEdgeStations,
  getRoadStationNormals,
  getRoadStations,
  isAnyStretchableRoadModel,
  isPolylineRoadModel,
  pointsTotalLength,
  smoothRoadEdgeStations,
} from './roadEndpointMath.js'
import { ROAD_DEFINITIONS, createPolylineRoadModel } from './proceduralRoadGenerator.js'

const DEFINITION_BY_TYPE = Object.fromEntries(ROAD_DEFINITIONS.map(item => [item.objectType, item]))
const ROAD_TYPE_NAMES = ROAD_DEFINITIONS.map(item => item.objectType)

export const ROAD_PLANNING_LIMITS = Object.freeze({
  maxPoints: 500,
  maxLengthMeters: 5000,
  minWidthMeters: ROAD_EDGE_HALF_WIDTH_LIMITS.min * 2, // 1m（路缘最小间距 0.8m 之上留余量）
  maxWidthMeters: ROAD_EDGE_HALF_WIDTH_LIMITS.max * 2, // 20m
  minSegmentLengthMeters: ROAD_SEGMENT_MIN_LENGTH, // 1m
  duplicatePointTolerance: 0.05,
  defaultSnapRadius: ROAD_POINT_SNAP_RADIUS, // 2.5m
  minSnapRadius: 0.5,
  maxSnapRadius: 10,
  defaultSmoothSpacing: 4,
  minSmoothSpacing: 1,
  maxSmoothSpacing: 50,
  boundsMarginMeters: 250,
  closedMinPoints: 3,
  widthJumpRatioWarning: 1.6,
  widthJumpDiffWarning: 0.5,
  roadOverlapWarningMeters: 15,
  roadOverlapWarningRatio: 0.4,
  conflictSampleSpacing: 2,
  maxConflictSamples: 4000,
})

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function finiteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim()) {
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  }
  return null
}

function requireFinite(value, label) {
  const number = finiteNumber(value)
  if (number === null) throw new Error(label + ' 必须是有限数值')
  return number
}

function requireRange(value, label, min, max) {
  const number = requireFinite(value, label)
  if (number < min || number > max) throw new Error(label + ' 超出允许范围（' + min + ' ~ ' + max + '）')
  return number
}

function cleanString(value, maxLength = 100) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed
}

function round(value, digits = 2) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  const factor = 10 ** digits
  return Math.round(number * factor) / factor
}

function distance2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

export function normalizeRoadType(value, { fallback = 'asphalt-road' } = {}) {
  const text = cleanString(value, 60).toLowerCase()
  if (!text) return fallback
  if (DEFINITION_BY_TYPE[text]) return text
  throw new Error('未知道路类型：' + text + '（可用：' + ROAD_TYPE_NAMES.join('、') + '）')
}

export function roadTypeLabel(roadType) {
  return DEFINITION_BY_TYPE[roadType]?.label || String(roadType || '道路')
}

/** 控制点中心（兼容中心点 {x,z,hw} 与左右边缘点 {lx,lz,rx,rz}）。 */
export function stationCenter(point) {
  if (Number.isFinite(Number(point?.x))) return { x: Number(point.x), z: Number(point.z) }
  return {
    x: (Number(point.lx) + Number(point.rx)) / 2,
    z: (Number(point.lz) + Number(point.rz)) / 2,
  }
}

/** 控制点半宽（边缘距/2）。 */
export function stationHalfWidth(point) {
  if (Number.isFinite(Number(point?.x))) {
    const hw = Number(point?.hw)
    return Number.isFinite(hw) && hw > 0 ? hw : 0
  }
  return Math.hypot(Number(point.rx) - Number(point.lx), Number(point.rz) - Number(point.lz)) / 2
}

function stationFormat(points) {
  if (!Array.isArray(points) || !points.length) return 'center'
  return points.every(point => Number.isFinite(point?.lx) && Number.isFinite(point?.rx)
    && Number.isFinite(point?.lz) && Number.isFinite(point?.rz)) ? 'edge' : 'center'
}

function readBounds(value) {
  if (!value || typeof value !== 'object') return null
  const minX = finiteNumber(value.minX)
  const maxX = finiteNumber(value.maxX)
  const minZ = finiteNumber(value.minZ)
  const maxZ = finiteNumber(value.maxZ)
  if (minX === null || maxX === null || minZ === null || maxZ === null) return null
  if (maxX <= minX || maxZ <= minZ) return null
  return { minX, maxX, minZ, maxZ }
}

function readAllowedBounds(sceneBounds) {
  if (!sceneBounds) return null
  const margin = ROAD_PLANNING_LIMITS.boundsMarginMeters
  return {
    minX: sceneBounds.minX - margin,
    maxX: sceneBounds.maxX + margin,
    minZ: sceneBounds.minZ - margin,
    maxZ: sceneBounds.maxZ + margin,
  }
}

function checkWorldPoint(point, label, sceneBounds) {
  const x = Number(point.x)
  const z = Number(point.z)
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw new Error(label + ' 必须包含有限 X/Z 坐标')
  if (Math.abs(x) > 10000 || Math.abs(z) > 10000) throw new Error(label + ' 坐标超出世界坐标范围')
  const allowed = readAllowedBounds(sceneBounds)
  if (allowed && (x < allowed.minX || x > allowed.maxX || z < allowed.minZ || z > allowed.maxZ)) {
    throw new Error(label + ' 超出场景边界（允许范围含 ' + ROAD_PLANNING_LIMITS.boundsMarginMeters + 'm 余量）')
  }
}

function validateWidth(width, label) {
  if (!Number.isFinite(width)) throw new Error(label + ' 必须是有限数值')
  const { minWidthMeters, maxWidthMeters } = ROAD_PLANNING_LIMITS
  if (width < minWidthMeters - 1e-9) {
    throw new Error(label + ' ' + round(width, 2) + 'm 小于最小宽度 ' + minWidthMeters + 'm（道路两侧路缘最小间距 0.8m 限制）')
  }
  if (width > maxWidthMeters + 1e-9) {
    throw new Error(label + ' ' + round(width, 2) + 'm 超过最大宽度 ' + maxWidthMeters + 'm')
  }
  return width
}

function parseRawPointShape(raw, index) {
  const label = '第 ' + (index + 1) + ' 个控制点'
  if (Array.isArray(raw)) {
    const x = finiteNumber(raw[0])
    const z = finiteNumber(raw[1])
    if (x === null || z === null) throw new Error(label + ' 必须包含有限 x/z 坐标')
    return { kind: 'center', x, z }
  }
  if (!isPlainObject(raw)) throw new Error(label + ' 格式无效（应为 {x,z[,hw]}、[x,z] 或 {lx,lz,rx,rz}）')
  const hasEdge = ['lx', 'lz', 'rx', 'rz'].some(key => raw[key] !== undefined)
  if (hasEdge) {
    return {
      kind: 'edge',
      lx: requireFinite(raw.lx, label + '.lx'),
      lz: requireFinite(raw.lz, label + '.lz'),
      rx: requireFinite(raw.rx, label + '.rx'),
      rz: requireFinite(raw.rz, label + '.rz'),
    }
  }
  const x = finiteNumber(raw.x)
  const z = finiteNumber(raw.z)
  if (x === null || z === null) throw new Error(label + ' 必须包含有限 x/z 坐标')
  if (raw.width !== undefined) return { kind: 'center', x, z, width: requireFinite(raw.width, label + '.width') }
  if (raw.hw !== undefined) return { kind: 'center', x, z, hw: requireFinite(raw.hw, label + '.hw') }
  if (raw.halfWidth !== undefined) return { kind: 'center', x, z, hw: requireFinite(raw.halfWidth, label + '.halfWidth') }
  return { kind: 'center', x, z }
}

function parseRoadPoints(params, { defaultWidth, sceneBounds = null }) {
  const rawPoints = params.points
  if (!Array.isArray(rawPoints)) throw new Error('道路缺少 points 控制点数组')
  if (rawPoints.length < 2) throw new Error('道路至少需要 2 个控制点')
  if (rawPoints.length > ROAD_PLANNING_LIMITS.maxPoints) {
    throw new Error('道路控制点数量 ' + rawPoints.length + ' 超过上限 ' + ROAD_PLANNING_LIMITS.maxPoints)
  }
  const shapes = rawPoints.map((raw, index) => parseRawPointShape(raw, index))
  const edgeCount = shapes.filter(shape => shape.kind === 'edge').length
  if (edgeCount > 0 && edgeCount < shapes.length) {
    throw new Error('道路 points 不能混用中心点 {x,z} 与左右边缘点 {lx,lz,rx,rz} 两种格式')
  }
  const format = edgeCount === shapes.length ? 'edge' : 'center'

  if (format === 'edge') {
    const points = shapes.map((shape, index) => {
      const label = '第 ' + (index + 1) + ' 个控制点'
      checkWorldPoint({ x: shape.lx, z: shape.lz }, label + '左缘', sceneBounds)
      checkWorldPoint({ x: shape.rx, z: shape.rz }, label + '右缘', sceneBounds)
      const separation = Math.hypot(shape.rx - shape.lx, shape.rz - shape.lz)
      validateWidth(separation, label + '路宽（左右边缘间距）')
      return { lx: shape.lx, lz: shape.lz, rx: shape.rx, rz: shape.rz }
    })
    return { format, points }
  }

  if (params.width !== undefined) validateWidth(requireFinite(params.width, '道路宽度 width'), '道路宽度 width')
  let widthsArray = null
  if (params.widths !== undefined) {
    if (!Array.isArray(params.widths)) throw new Error('道路 widths 必须是宽度数组')
    if (params.widths.length !== rawPoints.length) {
      throw new Error('道路 widths 长度（' + params.widths.length + '）必须与 points 控制点数量（' + rawPoints.length + '）一致')
    }
    widthsArray = params.widths.map((value, index) => validateWidth(requireFinite(value, 'widths[' + index + ']'), '第 ' + (index + 1) + ' 个控制点宽度'))
  }
  const uniformWidth = params.width === undefined ? undefined : Number(params.width)
  const points = shapes.map((shape, index) => {
    const label = '第 ' + (index + 1) + ' 个控制点'
    checkWorldPoint({ x: shape.x, z: shape.z }, label, sceneBounds)
    let width
    if (shape.hw !== undefined) width = shape.hw * 2
    else if (shape.width !== undefined) width = shape.width
    else if (widthsArray) width = widthsArray[index]
    else if (uniformWidth !== undefined) width = uniformWidth
    else width = defaultWidth
    validateWidth(width, label + '宽度')
    return { x: shape.x, z: shape.z, hw: width / 2 }
  })
  return { format, points }
}

function cleanupPlanPoints(format, points, { closed, warnings }) {
  let list = points.map(point => ({ ...point }))
  if (closed) {
    // AI 常把闭合环路的首点重复写在末尾：闭合段隐含，去掉末尾重复首点。
    while (list.length >= 3) {
      const first = stationCenter(list[0])
      const last = stationCenter(list[list.length - 1])
      if (distance2D(first, last) <= ROAD_PLANNING_LIMITS.duplicatePointTolerance) list = list.slice(0, -1)
      else break
    }
  }
  const deduped = []
  let removed = 0
  for (const point of list) {
    const previous = deduped[deduped.length - 1]
    if (previous && distance2D(stationCenter(previous), stationCenter(point)) <= ROAD_PLANNING_LIMITS.duplicatePointTolerance) {
      removed += 1
      continue
    }
    deduped.push(point)
  }
  if (removed > 0) {
    warnings.push('已自动合并 ' + removed + ' 个重复/过近（< ' + ROAD_PLANNING_LIMITS.duplicatePointTolerance + 'm）控制点')
  }
  const minCount = closed ? ROAD_PLANNING_LIMITS.closedMinPoints : 2
  if (deduped.length < minCount) {
    throw new Error(closed ? '闭合环路至少需要 3 个不同控制点' : '道路至少需要 2 个不同控制点')
  }
  return deduped
}

// ---- 自交检测 ----
const GEOMETRY_EPSILON = 1e-7

function orientation(a, b, c) {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)
}

function pointOnSegment(a, b, point) {
  return point.x >= Math.min(a.x, b.x) - GEOMETRY_EPSILON
    && point.x <= Math.max(a.x, b.x) + GEOMETRY_EPSILON
    && point.z >= Math.min(a.z, b.z) - GEOMETRY_EPSILON
    && point.z <= Math.max(a.z, b.z) + GEOMETRY_EPSILON
}

function segmentsIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c)
  const o2 = orientation(a, b, d)
  const o3 = orientation(c, d, a)
  const o4 = orientation(c, d, b)
  const straddles = (first, second) => (first > GEOMETRY_EPSILON && second < -GEOMETRY_EPSILON)
    || (first < -GEOMETRY_EPSILON && second > GEOMETRY_EPSILON)
  if (straddles(o1, o2) && straddles(o3, o4)) return true
  if (Math.abs(o1) <= GEOMETRY_EPSILON && pointOnSegment(a, b, c)) return true
  if (Math.abs(o2) <= GEOMETRY_EPSILON && pointOnSegment(a, b, d)) return true
  if (Math.abs(o3) <= GEOMETRY_EPSILON && pointOnSegment(c, d, a)) return true
  if (Math.abs(o4) <= GEOMETRY_EPSILON && pointOnSegment(c, d, b)) return true
  return false
}

export function findCenterlineSelfIntersection(centers, closed = false) {
  if (!Array.isArray(centers) || centers.length < 3) return null
  const count = centers.length
  const segmentCount = closed ? count : count - 1
  const segments = []
  for (let index = 0; index < segmentCount; index += 1) {
    segments.push([centers[index], centers[(index + 1) % count]])
  }
  for (let first = 0; first < segmentCount; first += 1) {
    for (let second = first + 1; second < segmentCount; second += 1) {
      if (second === first + 1) continue
      if (closed && first === 0 && second === segmentCount - 1) continue
      if (segmentsIntersect(segments[first][0], segments[first][1], segments[second][0], segments[second][1])) {
        return { a: first + 1, b: second + 1 }
      }
    }
  }
  return null
}

function validatePlanPoints(format, points, { closed, sceneBounds = null }) {
  const minCount = closed ? ROAD_PLANNING_LIMITS.closedMinPoints : 2
  if (!Array.isArray(points) || points.length < minCount) {
    throw new Error(closed ? '闭合环路至少需要 3 个不同控制点' : '道路至少需要 2 个不同控制点')
  }
  if (points.length > ROAD_PLANNING_LIMITS.maxPoints) {
    throw new Error('道路控制点数量 ' + points.length + ' 超过上限 ' + ROAD_PLANNING_LIMITS.maxPoints)
  }
  const centers = points.map(stationCenter)
  centers.forEach((center, index) => checkWorldPoint(center, '第 ' + (index + 1) + ' 个控制点', sceneBounds))
  points.forEach((point, index) => {
    const width = stationHalfWidth(point) * 2
    validateWidth(width, '第 ' + (index + 1) + ' 个控制点宽度')
  })
  for (let index = 1; index < centers.length; index += 1) {
    const length = distance2D(centers[index - 1], centers[index])
    if (length < ROAD_PLANNING_LIMITS.minSegmentLengthMeters - 1e-9) {
      throw new Error('第 ' + index + ' 与 ' + (index + 1) + ' 个控制点距离 '
        + round(length, 2) + 'm，小于最小段长 ' + ROAD_PLANNING_LIMITS.minSegmentLengthMeters + 'm，请合并或移开控制点')
    }
  }
  if (closed) {
    const closing = distance2D(centers[centers.length - 1], centers[0])
    if (closing < ROAD_PLANNING_LIMITS.minSegmentLengthMeters - 1e-9) {
      throw new Error('闭合环路首尾控制点（第 ' + centers.length + ' 与第 1 个）距离 '
        + round(closing, 2) + 'm，小于最小段长 ' + ROAD_PLANNING_LIMITS.minSegmentLengthMeters + 'm')
    }
  }
  const totalLength = pointsTotalLength(centers, closed)
  if (totalLength > ROAD_PLANNING_LIMITS.maxLengthMeters) {
    throw new Error('道路总长度约 ' + Math.round(totalLength) + 'm 超过上限 ' + ROAD_PLANNING_LIMITS.maxLengthMeters + 'm，请分段创建')
  }
  const hit = findCenterlineSelfIntersection(centers, closed)
  if (hit) {
    throw new Error('道路中心线自交（第 ' + hit.a + ' 段与第 ' + hit.b + ' 段相交），请调整控制点')
  }
  return { totalLength, centers }
}

function resolveSmoothOptions(params) {
  const rawSmooth = params.smooth ?? params.resample ?? params.smoothCurve
  const rawSpacing = params.resampleSpacing ?? params.smoothSpacing ?? params.resampleStep
  let enabled = false
  let spacing = null
  if (rawSmooth === true) enabled = true
  else if (typeof rawSmooth === 'number') {
    if (!Number.isFinite(rawSmooth) || rawSmooth <= 0) throw new Error('smooth 必须是布尔值或正数间距')
    enabled = true
    spacing = rawSmooth
  } else if (rawSmooth !== undefined && rawSmooth !== false) {
    throw new Error('smooth 必须是布尔值或正数间距')
  }
  if (rawSpacing !== undefined) {
    if (rawSmooth === false) throw new Error('smooth=false 时不能设置 resampleSpacing')
    const value = requireRange(rawSpacing, 'resampleSpacing', ROAD_PLANNING_LIMITS.minSmoothSpacing, ROAD_PLANNING_LIMITS.maxSmoothSpacing)
    enabled = true
    spacing = value
  }
  if (!enabled) return { enabled: false, spacing: null }
  return { enabled: true, spacing: spacing ?? ROAD_PLANNING_LIMITS.defaultSmoothSpacing }
}

function resolveSnapSettings(params, defaultEnabled) {
  const enabled = params.snapToRoadEnds === undefined ? defaultEnabled : params.snapToRoadEnds !== false
  let radius = ROAD_PLANNING_LIMITS.defaultSnapRadius
  if (params.snapRadius !== undefined) {
    radius = requireRange(params.snapRadius, 'snapRadius', ROAD_PLANNING_LIMITS.minSnapRadius, ROAD_PLANNING_LIMITS.maxSnapRadius)
  }
  return { enabled, radius }
}

// ---- 平滑重采样（Catmull-Rom / 非均匀三次 Hermite） ----
function chainTangents(points, closed, lengths, key) {
  const count = points.length
  const tangents = []
  for (let index = 0; index < count; index += 1) {
    if (closed) {
      const prevIndex = (index - 1 + count) % count
      const nextIndex = (index + 1) % count
      const hPrev = lengths[prevIndex]
      const hNext = lengths[index]
      const slopePrev = hPrev > 1e-6 ? (points[index][key] - points[prevIndex][key]) / hPrev : 0
      const slopeNext = hNext > 1e-6 ? (points[nextIndex][key] - points[index][key]) / hNext : 0
      const weight = hPrev + hNext
      tangents.push(weight > 1e-6 ? (slopePrev * hNext + slopeNext * hPrev) / weight : 0)
      continue
    }
    if (index === 0) {
      tangents.push(lengths[0] > 1e-6 ? (points[1][key] - points[0][key]) / lengths[0] : 0)
    } else if (index === count - 1) {
      tangents.push(lengths[count - 2] > 1e-6 ? (points[count - 1][key] - points[count - 2][key]) / lengths[count - 2] : 0)
    } else {
      const hPrev = lengths[index - 1]
      const hNext = lengths[index]
      const slopePrev = hPrev > 1e-6 ? (points[index][key] - points[index - 1][key]) / hPrev : 0
      const slopeNext = hNext > 1e-6 ? (points[index + 1][key] - points[index][key]) / hNext : 0
      const weight = hPrev + hNext
      tangents.push(weight > 1e-6 ? (slopePrev * hNext + slopeNext * hPrev) / weight : 0)
    }
  }
  return tangents
}

function sampleHermiteChain(points, closed, subdivisions) {
  const count = points.length
  const segmentCount = closed ? count : count - 1
  const lengths = []
  for (let index = 0; index < segmentCount; index += 1) {
    lengths.push(distance2D(points[index], points[(index + 1) % count]))
  }
  const tangentX = chainTangents(points, closed, lengths, 'x')
  const tangentZ = chainTangents(points, closed, lengths, 'z')
  const samples = []
  for (let index = 0; index < segmentCount; index += 1) {
    const nextIndex = (index + 1) % count
    const current = points[index]
    const next = points[nextIndex]
    const h = lengths[index] > 1e-6 ? lengths[index] : 1
    const m0x = tangentX[index] * h
    const m0z = tangentZ[index] * h
    const m1x = tangentX[nextIndex] * h
    const m1z = tangentZ[nextIndex] * h
    const steps = subdivisions[index]
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps
      const t2 = t * t
      const t3 = t2 * t
      const h00 = 2 * t3 - 3 * t2 + 1
      const h10 = t3 - 2 * t2 + t
      const h01 = -2 * t3 + 3 * t2
      const h11 = t3 - t2
      samples.push({
        x: h00 * current.x + h10 * m0x + h01 * next.x + h11 * m1x,
        z: h00 * current.z + h10 * m0z + h01 * next.z + h11 * m1z,
      })
    }
  }
  if (closed) samples.push({ x: points[0].x, z: points[0].z })
  else samples.push({ x: points[count - 1].x, z: points[count - 1].z })
  return samples
}

function computeSubdivisions(centers, closed, spacing) {
  const count = centers.length
  const segmentCount = closed ? count : count - 1
  const subdivisions = []
  let totalSamples = closed ? 0 : 1
  for (let index = 0; index < segmentCount; index += 1) {
    const length = distance2D(centers[index], centers[(index + 1) % count])
    const steps = Math.max(1, Math.ceil(length / spacing - 1e-9))
    subdivisions.push(steps)
    totalSamples += steps
  }
  if (totalSamples > ROAD_PLANNING_LIMITS.maxPoints) {
    throw new Error('平滑重采样后预计 ' + totalSamples + ' 个控制点，超过上限 ' + ROAD_PLANNING_LIMITS.maxPoints
      + '，请增大 resampleSpacing 或减少控制点')
  }
  return subdivisions
}

function pruneResampledPoints(points, closed) {
  const minDist = ROAD_PLANNING_LIMITS.minSegmentLengthMeters
  if (closed) {
    let list = points.slice()
    let guard = 0
    while (list.length > 2 && guard <= points.length + 2) {
      guard += 1
      let changed = false
      const next = []
      for (const point of list) {
        const previous = next[next.length - 1]
        if (previous && distance2D(stationCenter(previous), stationCenter(point)) < minDist) {
          changed = true
          continue
        }
        next.push(point)
      }
      list = next
      if (list.length >= 2 && distance2D(stationCenter(list[list.length - 1]), stationCenter(list[0])) < minDist) {
        list.pop()
        changed = true
      }
      if (!changed) break
    }
    if (list.length < ROAD_PLANNING_LIMITS.closedMinPoints) {
      throw new Error('平滑后闭合环路有效控制点不足 3 个，请增大 resampleSpacing 或减少控制点')
    }
    return list
  }
  if (points.length <= 2) return points
  const first = points[0]
  const last = points[points.length - 1]
  if (distance2D(stationCenter(first), stationCenter(last)) < minDist) {
    throw new Error('平滑后道路首尾过近（小于 ' + minDist + 'm），请调整控制点或改用 closed 闭合环路')
  }
  const middle = []
  for (let index = 1; index < points.length - 1; index += 1) {
    const point = points[index]
    const previous = middle.length ? middle[middle.length - 1] : first
    if (distance2D(stationCenter(previous), stationCenter(point)) >= minDist
      && distance2D(stationCenter(point), stationCenter(last)) >= minDist) {
      middle.push(point)
    }
  }
  return [first, ...middle, last]
}

function resampleRoadPoints(points, { format, closed, spacing }) {
  const count = points.length
  const centers = points.map(stationCenter)
  const subdivisions = computeSubdivisions(centers, closed, spacing)
  if (format === 'edge') {
    const left = sampleHermiteChain(points.map(point => ({ x: point.lx, z: point.lz })), closed, subdivisions)
    const right = sampleHermiteChain(points.map(point => ({ x: point.rx, z: point.rz })), closed, subdivisions)
    const result = left.map((point, index) => ({
      lx: point.x,
      lz: point.z,
      rx: right[index].x,
      rz: right[index].z,
    }))
    if (closed) result.pop()
    const pruned = pruneResampledPoints(result, closed)
    pruned.forEach((point, index) => {
      validateWidth(stationHalfWidth(point) * 2, '平滑后第 ' + (index + 1) + ' 个控制点路宽')
    })
    return pruned
  }
  const sampled = sampleHermiteChain(centers, closed, subdivisions)
  const widths = []
  const segmentCount = closed ? count : count - 1
  for (let index = 0; index < segmentCount; index += 1) {
    const nextIndex = (index + 1) % count
    const startHalf = Number(points[index].hw)
    const endHalf = Number(points[nextIndex].hw)
    const steps = subdivisions[index]
    for (let step = 0; step < steps; step += 1) {
      const t = step / steps
      widths.push(startHalf + (endHalf - startHalf) * t)
    }
  }
  widths.push(closed ? Number(points[0].hw) : Number(points[count - 1].hw))
  const result = sampled.map((center, index) => ({ x: center.x, z: center.z, hw: widths[index] }))
  if (closed) result.pop()
  return pruneResampledPoints(result, closed)
}

// ---- 端点吸附 ----
export function collectRoadEndpoints({ sceneObjects = [], engine = null, excludeIds = [] } = {}) {
  const exclude = new Set((Array.isArray(excludeIds) ? excludeIds : []).map(String))
  const candidates = []
  const seen = new Set()
  const endpointKey = (roadId, end, x, z) => roadId
    ? (roadId + ':' + (end || 'end'))
    : (Math.round(x * 100) + ',' + Math.round(z * 100))
  const add = (x, z, roadId, roadName, end) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return
    if (Math.abs(x) > 10000 || Math.abs(z) > 10000) return
    const key = endpointKey(roadId, end, x, z)
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({ x, z, roadId: String(roadId || ''), roadName: String(roadName || ''), end })
  }
  if (engine && typeof engine.getSandboxModels === 'function' && typeof engine.getSandboxModel === 'function') {
    for (const entry of engine.getSandboxModels() || []) {
      const id = String(entry?.id ?? '')
      if (!id || exclude.has(id)) continue
      const model = engine.getSandboxModel(id)
      if (!model || !isAnyStretchableRoadModel(model)) continue
      if (model.userData?.proceduralRoad?.closed === true) continue
      let stations
      try {
        stations = getRoadStations(model)
      } catch {
        continue
      }
      if (!Array.isArray(stations) || stations.length < 2) continue
      const name = String(model.name || entry?.name || id)
      add(stations[0].x, stations[0].z, id, name, 'start')
      add(stations[stations.length - 1].x, stations[stations.length - 1].z, id, name, 'end')
    }
  }
  for (const item of Array.isArray(sceneObjects) ? sceneObjects : []) {
    if (!item || item.category !== 'road') continue
    const id = String(item.id || '')
    if (id && exclude.has(id)) continue
    if (item.path?.closed === true) continue
    const points = item.path?.points
    if (!Array.isArray(points) || points.length < 2) continue
    const first = points[0]
    const last = points[points.length - 1]
    const name = String(item.name || id)
    add(Number(first?.x), Number(first?.z), id, name, 'start')
    add(Number(last?.x), Number(last?.z), id, name, 'end')
  }
  return candidates
}

function shiftPoint(point, dx, dz) {
  if (Number.isFinite(Number(point.lx))) {
    point.lx = Number(point.lx) + dx
    point.lz = Number(point.lz) + dz
    point.rx = Number(point.rx) + dx
    point.rz = Number(point.rz) + dz
  } else {
    point.x = Number(point.x) + dx
    point.z = Number(point.z) + dz
  }
}

export function snapRoadPlanEndpoints(points, { closed = false, candidates = [], radius = ROAD_PLANNING_LIMITS.defaultSnapRadius } = {}) {
  const outcome = {
    points: points.map(point => ({ ...point })),
    snapped: { start: false, end: false },
    targets: {},
    skipped: [],
  }
  if (closed || !Array.isArray(points) || points.length < 2) return outcome
  if (!Array.isArray(candidates) || !candidates.length || !(radius > 0)) return outcome
  const snapOne = (index, neighborIndex, label) => {
    const center = stationCenter(outcome.points[index])
    let best = null
    let bestDistance = Infinity
    for (const candidate of candidates) {
      if (!Number.isFinite(Number(candidate?.x)) || !Number.isFinite(Number(candidate?.z))) continue
      const distance = Math.hypot(Number(candidate.x) - center.x, Number(candidate.z) - center.z)
      if (distance <= radius + 1e-9 && distance < bestDistance) {
        best = candidate
        bestDistance = distance
      }
    }
    if (!best) return
    const neighbor = stationCenter(outcome.points[neighborIndex])
    const afterDistance = Math.hypot(Number(best.x) - neighbor.x, Number(best.z) - neighbor.z)
    if (afterDistance < ROAD_PLANNING_LIMITS.minSegmentLengthMeters - 1e-9) {
      outcome.skipped.push({
        end: label,
        roadName: String(best.roadName || best.roadId || ''),
        reason: '吸附后会与相邻控制点近于 ' + ROAD_PLANNING_LIMITS.minSegmentLengthMeters + 'm',
      })
      return
    }
    const dx = Number(best.x) - center.x
    const dz = Number(best.z) - center.z
    if (Math.abs(dx) > 1e-9 || Math.abs(dz) > 1e-9) shiftPoint(outcome.points[index], dx, dz)
    outcome.snapped[label] = true
    outcome.targets[label] = {
      x: round(Number(best.x), 2),
      z: round(Number(best.z), 2),
      roadId: String(best.roadId || ''),
      roadName: String(best.roadName || ''),
      end: String(best.end || ''),
    }
  }
  snapOne(0, 1, 'start')
  snapOne(outcome.points.length - 1, outcome.points.length - 2, 'end')
  return outcome
}

// ---- 与现有对象关系检查（警告不阻止） ----
function stationsFromPlanPoints(format, points, closed) {
  if (format === 'edge') {
    return points.map(point => ({
      left: { x: point.lx, z: point.lz },
      right: { x: point.rx, z: point.rz },
    }))
  }
  const centers = points.map(point => ({ ...stationCenter(point), hw: Number(point.hw) }))
  const normals = getRoadStationNormals(centers, closed)
  return centers.map((center, index) => ({
    left: { x: center.x + normals[index].x * center.hw, z: center.z + normals[index].z * center.hw },
    right: { x: center.x - normals[index].x * center.hw, z: center.z - normals[index].z * center.hw },
  }))
}

function lerpPoint2D(a, b, t) {
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }
}

function buildConflictSamples(format, points, closed) {
  const stations = stationsFromPlanPoints(format, points, closed)
  const count = stations.length
  const segmentCount = closed ? count : count - 1
  let totalLength = 0
  const segmentLengths = []
  for (let index = 0; index < segmentCount; index += 1) {
    const a = stations[index]
    const b = stations[(index + 1) % count]
    const ac = { x: (a.left.x + a.right.x) / 2, z: (a.left.z + a.right.z) / 2 }
    const bc = { x: (b.left.x + b.right.x) / 2, z: (b.left.z + b.right.z) / 2 }
    const length = distance2D(ac, bc)
    segmentLengths.push(length)
    totalLength += length
  }
  const step = Math.max(
    ROAD_PLANNING_LIMITS.conflictSampleSpacing,
    totalLength / ROAD_PLANNING_LIMITS.maxConflictSamples,
  )
  const samples = []
  for (let index = 0; index < segmentCount; index += 1) {
    const a = stations[index]
    const b = stations[(index + 1) % count]
    const length = segmentLengths[index]
    if (length < 1e-6) continue
    const steps = Math.max(1, Math.ceil(length / step))
    for (let sub = 0; sub < steps; sub += 1) {
      const t = sub / steps
      const left = lerpPoint2D(a.left, b.left, t)
      const right = lerpPoint2D(a.right, b.right, t)
      samples.push({
        center: { x: (left.x + right.x) / 2, z: (left.z + right.z) / 2 },
        left,
        right,
        hw: Math.hypot(right.x - left.x, right.z - left.z) / 2,
      })
    }
  }
  if (!closed && stations.length) {
    const last = stations[stations.length - 1]
    samples.push({
      center: { x: (last.left.x + last.right.x) / 2, z: (last.left.z + last.right.z) / 2 },
      left: { ...last.left },
      right: { ...last.right },
      hw: Math.hypot(last.right.x - last.left.x, last.right.z - last.left.z) / 2,
    })
  }
  return { samples, totalLength }
}

function pointInBounds(x, z, bounds, margin = 0) {
  return x >= bounds.minX - margin && x <= bounds.maxX + margin
    && z >= bounds.minZ - margin && z <= bounds.maxZ + margin
}

function pointInPolygon(x, z, polygon) {
  let inside = false
  for (let index = 0, prev = polygon.length - 1; index < polygon.length; prev = index, index += 1) {
    const a = polygon[index]
    const b = polygon[prev]
    const cross = (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x)
    if (Math.abs(cross) <= 1e-7 && pointInBounds(x, z, {
      minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
      minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z),
    })) return true
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside
  }
  return inside
}

function readScenePolygon(item) {
  if (!Array.isArray(item?.polygon) || item.polygon.length < 3) return null
  const points = []
  for (const point of item.polygon) {
    const x = finiteNumber(point?.x)
    const z = finiteNumber(point?.z)
    if (x === null || z === null) return null
    points.push({ x, z })
  }
  return points.length >= 3 ? points : null
}

function normalizeScenePathPoints(path) {
  if (!path || !Array.isArray(path.points) || path.points.length < 2) return null
  const points = []
  for (const point of path.points) {
    const x = finiteNumber(point?.x)
    const z = finiteNumber(point?.z)
    if (x === null || z === null) return null
    points.push({ x, z })
  }
  return points.length >= 2 ? points : null
}

function pointToPolylineDistance(point, points, closed) {
  let best = Infinity
  const count = points.length
  const segmentCount = closed ? count : count - 1
  for (let index = 0; index < segmentCount; index += 1) {
    const a = points[index]
    const b = points[(index + 1) % count]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const lengthSq = dx * dx + dz * dz
    let t = lengthSq > 1e-9 ? ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq : 0
    t = Math.max(0, Math.min(1, t))
    const distance = Math.hypot(point.x - (a.x + dx * t), point.z - (a.z + dz * t))
    if (distance < best) best = distance
  }
  return best
}

function isWaterObject(item) {
  if (!item || item.category === 'building' || item.isGate || item.category === 'road' || item.category === 'tree') return false
  if (['water', 'lake', 'river', 'pond', 'water-volume'].includes(String(item.category || '').toLowerCase())) return true
  const text = [item.name, item.typeLabel, item.objectType].filter(Boolean).join(' ')
  return /水体|湖泊|河流|池塘|水面|water|river|lake|pond/i.test(text) && item.category !== 'green' && item.category !== 'sports'
}

export function analyzeRoadConflicts({
  format = 'center',
  points = [],
  closed = false,
  sceneBounds = null,
  sceneObjects = [],
  excludeIds = [],
} = {}) {
  const warnings = []
  if (!Array.isArray(points) || points.length < 2) return warnings
  const exclude = new Set((Array.isArray(excludeIds) ? excludeIds : []).map(String))
  const { samples, totalLength } = buildConflictSamples(format, points, closed)
  if (!samples.length) return warnings

  const bounds = readBounds(sceneBounds)
  if (bounds) {
    let outsideCount = 0
    let maxOutside = 0
    for (const sample of samples) {
      for (const point of [sample.center, sample.left, sample.right]) {
        const dx = Math.max(bounds.minX - point.x, 0, point.x - bounds.maxX)
        const dz = Math.max(bounds.minZ - point.z, 0, point.z - bounds.maxZ)
        const out = Math.hypot(dx, dz)
        if (out > 0.5) {
          outsideCount += 1
          maxOutside = Math.max(maxOutside, out)
        }
      }
    }
    if (outsideCount > 0) {
      warnings.push('道路有 ' + outsideCount + ' 个路面采样点超出校园内容边界约 ' + Math.max(1, Math.round(maxOutside)) + 'm，请确认是否在预期范围内')
    }
  }

  const list = Array.isArray(sceneObjects) ? sceneObjects : []
  const buildingHits = []
  const gateHits = []
  const waterHits = []
  const roadHits = []
  const sampleHits = (predicate) => samples.some(sample => (
    predicate(sample.center) || predicate(sample.left) || predicate(sample.right)
  ))

  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const id = String(item.id || '')
    if (id && exclude.has(id)) continue
    if (item.isGate === true) {
      const itemBounds = readBounds(item.bounds)
      if (itemBounds && sampleHits(point => pointInBounds(point.x, point.z, itemBounds))) {
        gateHits.push(String(item.name || id || '校门'))
      }
      continue
    }
    if (item.category === 'building') {
      const itemBounds = readBounds(item.bounds)
      if (itemBounds && sampleHits(point => pointInBounds(point.x, point.z, itemBounds))) {
        buildingHits.push(String(item.name || id || '建筑'))
      }
      continue
    }
    if (isWaterObject(item)) {
      const polygon = readScenePolygon(item)
      const itemBounds = readBounds(item.bounds)
      let hit = false
      if (polygon) hit = sampleHits(point => pointInPolygon(point.x, point.z, polygon))
      if (!hit && itemBounds) hit = sampleHits(point => pointInBounds(point.x, point.z, itemBounds))
      if (hit) waterHits.push(String(item.name || id || '水体'))
      continue
    }
    if (item.category === 'road') {
      const otherPoints = normalizeScenePathPoints(item.path)
      if (!otherPoints) continue
      const otherWidth = Number(item.path?.width ?? item.width)
      const halfWidth = Math.max(0.5, (Number.isFinite(otherWidth) && otherWidth > 0 ? otherWidth : 4) / 2)
      const otherClosed = item.path?.closed === true
      let overlapCount = 0
      for (const sample of samples) {
        if (pointToPolylineDistance(sample.center, otherPoints, otherClosed) <= halfWidth * 0.85) overlapCount += 1
      }
      if (!overlapCount) continue
      const overlapLength = totalLength * (overlapCount / samples.length)
      if (overlapLength >= Math.max(ROAD_PLANNING_LIMITS.roadOverlapWarningMeters, totalLength * ROAD_PLANNING_LIMITS.roadOverlapWarningRatio)) {
        roadHits.push({ name: String(item.name || id || '已有道路'), overlapLength })
      }
    }
  }

  if (buildingHits.length) {
    warnings.push('新道路与 ' + buildingHits.length + ' 个建筑重叠/穿越（' + buildingHits.slice(0, 3).join('、')
      + (buildingHits.length > 3 ? ' 等' : '') + '），请调整路线避让，或确认允许穿越')
  }
  if (gateHits.length) {
    warnings.push('新道路经过 ' + gateHits.length + ' 个校门/出入口（' + gateHits.slice(0, 3).join('、')
      + (gateHits.length > 3 ? ' 等' : '') + '），请确认是否需要留出通行缺口')
  }
  if (waterHits.length) {
    warnings.push('新道路与 ' + waterHits.length + ' 处水体重叠/穿越（' + waterHits.slice(0, 3).join('、')
      + (waterHits.length > 3 ? ' 等' : '') + '），若为绕湖道路请保持在水体轮廓外至少半条路宽')
  }
  if (roadHits.length) {
    roadHits.sort((a, b) => b.overlapLength - a.overlapLength)
    warnings.push('新道路与已有道路大段重叠（' + roadHits.slice(0, 3).map(item => '「' + item.name + '」约 '
      + Math.max(1, Math.round(item.overlapLength)) + 'm').join('、')
      + '），可能重叠闪烁；接上已有道路通常只需端点相接或垂直相交（路口自动重建）')
  }
  return warnings
}

function collectWidthJumpWarnings(points, closed) {
  const warnings = []
  const widths = points.map(point => stationHalfWidth(point) * 2)
  const count = widths.length
  const pairCount = closed ? count : count - 1
  for (let index = 0; index < pairCount; index += 1) {
    const a = widths[index]
    const b = widths[(index + 1) % count]
    const max = Math.max(a, b)
    const min = Math.min(a, b)
    if (min <= 0) continue
    if (max - min > ROAD_PLANNING_LIMITS.widthJumpDiffWarning
      && max / min > ROAD_PLANNING_LIMITS.widthJumpRatioWarning) {
      warnings.push('第 ' + (index + 1) + ' 与 ' + ((index + 1) % count + 1) + ' 个控制点宽度突变较大（'
        + round(a, 1) + 'm → ' + round(b, 1) + 'm），请确认是否为预期的逐点变宽/收窄')
      if (warnings.length >= 3) break
    }
  }
  return warnings
}

function summarizeRoadPlan(format, points, closed) {
  const centers = points.map(stationCenter)
  const widths = points.map(point => stationHalfWidth(point) * 2)
  return {
    controlPoints: points.length,
    totalLength: round(pointsTotalLength(centers, closed), 2),
    widthRange: {
      min: round(widths.length ? Math.min(...widths) : 0, 2),
      max: round(widths.length ? Math.max(...widths) : 0, 2),
    },
    closed: closed === true,
  }
}

function runPlanPipeline({
  format,
  points,
  closed,
  roadType,
  name,
  y,
  smooth,
  snap,
  sceneBounds,
  sceneObjects,
  excludeIds,
  warnings,
}) {
  validatePlanPoints(format, points, { closed, sceneBounds })
  let currentPoints = points
  let snapped = { start: false, end: false }
  let snapTargets = {}
  if (snap.enabled && !closed) {
    const candidates = collectRoadEndpoints({ sceneObjects, engine: snap.engine || null, excludeIds })
    const outcome = snapRoadPlanEndpoints(currentPoints, { closed, candidates, radius: snap.radius })
    currentPoints = outcome.points
    snapped = outcome.snapped
    snapTargets = outcome.targets
    for (const skipped of outcome.skipped) {
      warnings.push((skipped.end === 'start' ? '起点' : '终点') + '接近已有道路端点'
        + (skipped.roadName ? '「' + skipped.roadName + '」' : '') + '但' + skipped.reason + '，已跳过吸附')
    }
    if (snapped.start || snapped.end) validatePlanPoints(format, currentPoints, { closed, sceneBounds })
  }
  if (smooth.enabled) {
    currentPoints = resampleRoadPoints(currentPoints, { format, closed, spacing: smooth.spacing })
    validatePlanPoints(format, currentPoints, { closed, sceneBounds })
  }
  warnings.push(...collectWidthJumpWarnings(currentPoints, closed))
  warnings.push(...analyzeRoadConflicts({
    format,
    points: currentPoints,
    closed,
    sceneBounds,
    sceneObjects,
    excludeIds,
  }))
  const summary = summarizeRoadPlan(format, currentPoints, closed)
  return {
    spec: {
      roadType,
      name,
      y,
      closed: closed === true,
      format,
      points: currentPoints,
      width: summary.widthRange.max,
    },
    summary,
    snapped,
    snapTargets,
    smooth,
    warnings,
  }
}

/** create_road：解析参数 → 规范化校验 → 端点吸附 → 可选平滑重采样 → 冲突警告。 */
export function buildCreateRoadPlan(paramsInput, { sceneObjects = [], sceneBounds = null, engine = null } = {}) {
  const params = isPlainObject(paramsInput) ? paramsInput : {}
  const roadType = normalizeRoadType(params.roadType ?? params.type ?? params.objectType, { fallback: 'asphalt-road' })
  const closed = params.closed === true
  const name = cleanString(params.name, 100) || ('新建' + roadTypeLabel(roadType))
  const y = params.y === undefined ? 0 : requireRange(params.y, 'y', -200, 1000)
  const warnings = []
  const parsed = parseRoadPoints(params, {
    defaultWidth: DEFINITION_BY_TYPE[roadType].width,
    sceneBounds,
  })
  let points = cleanupPlanPoints(parsed.format, parsed.points, { closed, warnings })
  if (closed && points.length < ROAD_PLANNING_LIMITS.closedMinPoints) {
    throw new Error('闭合环路至少需要 3 个不同控制点')
  }
  const smooth = resolveSmoothOptions(params)
  const snapSettings = resolveSnapSettings(params, true)
  const result = runPlanPipeline({
    format: parsed.format,
    points,
    closed,
    roadType,
    name,
    y,
    smooth: smooth.enabled ? { enabled: true, spacing: smooth.spacing } : { enabled: false, spacing: null },
    snap: { ...snapSettings, engine },
    sceneBounds,
    sceneObjects,
    excludeIds: [],
    warnings,
  })
  return result
}

/** 读取引擎里现有道路模型的状态（世界坐标边缘点，用于 update_road 与撤销快照）。 */
export function readRoadModelState(model) {
  if (!model || !isAnyStretchableRoadModel(model)) {
    throw new Error('目标不是可编辑的折线/直线道路模型')
  }
  const road = model.userData?.proceduralRoad || {}
  const ref = model.userData?.builtinAssetRef || {}
  const roadType = normalizeRoadType(road.objectType || ref.objectType, { fallback: 'asphalt-road' })
  const edgeStations = getRoadEdgeStations(model)
  const points = edgeStations.map(station => ({
    lx: station.left.x,
    lz: station.left.z,
    rx: station.right.x,
    rz: station.right.z,
  }))
  const widths = points.map(point => stationHalfWidth(point) * 2)
  return {
    id: String(model.userData?.sandboxModelId || ''),
    name: String(model.name || ''),
    roadType,
    closed: road.closed === true,
    width: round(widths.length ? Math.max(...widths) : (Number(road.width) || 2), 3),
    y: Number.isFinite(Number(model.position?.y)) ? Number(model.position.y) : 0,
    points,
  }
}

/** update_road：基于现有道路状态与局部参数生成新的道路规范。 */
export function buildUpdateRoadPlan({
  params: paramsInput,
  current,
  sceneObjects = [],
  sceneBounds = null,
  engine = null,
} = {}) {
  if (!current || !Array.isArray(current.points) || current.points.length < 2) {
    throw new Error('缺少要修改的道路状态')
  }
  const params = isPlainObject(paramsInput) ? paramsInput : {}
  const hasGeometryInput = ['points', 'width', 'widths', 'closed', 'roadType', 'type', 'objectType', 'smooth', 'resample', 'resampleSpacing', 'smoothSpacing'].some(
    key => params[key] !== undefined,
  )
  if (!hasGeometryInput) {
    throw new Error('update_road 至少需要 points/width/widths/closed/roadType/smooth 之一')
  }
  const roadTypeChanged = params.roadType !== undefined || params.type !== undefined || params.objectType !== undefined
  const roadType = roadTypeChanged
    ? normalizeRoadType(params.roadType ?? params.type ?? params.objectType)
    : normalizeRoadType(current.roadType, { fallback: 'asphalt-road' })
  const name = params.name !== undefined ? (cleanString(params.name, 100) || current.name || '道路') : String(current.name || '道路')
  const y = params.y === undefined ? (Number.isFinite(Number(current.y)) ? Number(current.y) : 0) : requireRange(params.y, 'y', -200, 1000)
  let closedExplicit
  if (params.closed !== undefined) {
    if (typeof params.closed !== 'boolean') throw new Error('closed 必须是布尔值')
    closedExplicit = params.closed
  }
  let closed = closedExplicit === undefined ? current.closed === true : closedExplicit
  const warnings = []
  let format
  let points
  if (params.points !== undefined) {
    const parsed = parseRoadPoints(params, {
      defaultWidth: Number(current.width) > 0 ? Number(current.width) : DEFINITION_BY_TYPE[roadType].width,
      sceneBounds,
    })
    format = parsed.format
    let cleaned
    try {
      cleaned = cleanupPlanPoints(format, parsed.points, { closed, warnings })
    } catch (error) {
      if (closed && closedExplicit === undefined && parsed.points.length <= 2) {
        closed = false
        cleaned = cleanupPlanPoints(format, parsed.points, { closed: false, warnings })
        warnings.push('新控制点少于 3 个，原闭合环路已改为开放道路')
      } else {
        throw error
      }
    }
    points = cleaned
  } else {
    const basePoints = current.points.map(point => ({ ...point }))
    if (params.widths !== undefined) {
      if (!Array.isArray(params.widths)) throw new Error('道路 widths 必须是宽度数组')
      if (params.widths.length !== basePoints.length) {
        throw new Error('widths 长度（' + params.widths.length + '）必须与当前道路控制点数量（' + basePoints.length
          + '）一致；如需同时改变控制点请提供 points')
      }
      const widths = params.widths.map((value, index) => validateWidth(requireFinite(value, 'widths[' + index + ']'), '第 ' + (index + 1) + ' 个控制点宽度'))
      const centers = basePoints.map(stationCenter)
      format = 'center'
      points = centers.map((center, index) => ({ x: center.x, z: center.z, hw: widths[index] / 2 }))
    } else if (params.width !== undefined) {
      const width = validateWidth(requireFinite(params.width, '道路宽度 width'), '道路宽度 width')
      const centers = basePoints.map(stationCenter)
      format = 'center'
      points = centers.map(center => ({ x: center.x, z: center.z, hw: width / 2 }))
    } else {
      format = 'edge'
      points = basePoints
    }
    points = cleanupPlanPoints(format, points, { closed, warnings })
  }
  const smooth = resolveSmoothOptions(params)
  const snapSettings = resolveSnapSettings(params, false)
  return runPlanPipeline({
    format,
    points,
    closed,
    roadType,
    name,
    y,
    smooth: smooth.enabled ? { enabled: true, spacing: smooth.spacing } : { enabled: false, spacing: null },
    snap: { ...snapSettings, engine },
    sceneBounds,
    sceneObjects,
    excludeIds: current.id ? [String(current.id)] : [],
    warnings,
  })
}

/** 用规范生成折线道路模型（世界坐标控制点，根节点位于原点）。 */
export function buildRoadModelFromSpec(spec) {
  if (!spec || !isPlainObject(spec)) throw new Error('缺少道路生成参数')
  return createPolylineRoadModel(THREE, {
    objectType: spec.roadType,
    width: Number(spec.width),
    points: spec.points,
    ...(spec.closed === true ? { closed: true } : {}),
  })
}

/** 执行后自检：确认生成的是合法折线道路（v4 / builtinAssetRef road / 几何非空 / 手柄可编辑 / 宽度点数正确）。 */
export function validateRoadModel(model, { spec = null } = {}) {
  if (!model?.isObject3D) throw new Error('道路模型生成失败：不是有效 3D 模型')
  if (!isPolylineRoadModel(model)) {
    throw new Error('道路模型生成失败：不是合法折线道路（需要 proceduralRoad version 4 与 builtinAssetRef category=road）')
  }
  const road = model.userData.proceduralRoad
  const ref = model.userData.builtinAssetRef
  if (road.version !== 4) throw new Error('道路模型生成失败：proceduralRoad.version 不是 4')
  if (ref?.category !== 'road' || ref.objectType !== road.objectType) {
    throw new Error('道路模型生成失败：builtinAssetRef 与 proceduralRoad.objectType 不一致')
  }
  if (!ROAD_TYPE_NAMES.includes(road.objectType)) throw new Error('道路模型生成失败：未知的 objectType')
  if (!Array.isArray(road.points) || road.points.length < (road.closed === true ? 3 : 2)) {
    throw new Error('道路模型生成失败：控制点数量不足')
  }
  if (!road.points.every(point => Number.isFinite(Number(point.lx)) && Number.isFinite(Number(point.lz))
    && Number.isFinite(Number(point.rx)) && Number.isFinite(Number(point.rz)))) {
    throw new Error('道路模型生成失败：控制点边缘坐标包含非有限数值')
  }
  if (!(Number(road.width) > 0) || !Number.isFinite(Number(road.width))) {
    throw new Error('道路模型生成失败：道路宽度无效')
  }

  model.updateMatrixWorld(true)
  let meshCount = 0
  let vertexCount = 0
  model.traverse(object => {
    if (!object.isMesh) return
    const position = object.geometry?.getAttribute?.('position')
    if (!position || position.count < 3) return
    meshCount += 1
    vertexCount += position.count
  })
  if (!meshCount || !vertexCount) throw new Error('道路模型生成失败：几何为空')
  const box = new THREE.Box3().setFromObject(model)
  if (box.isEmpty()) throw new Error('道路模型生成失败：包围盒为空')
  const size = box.getSize(new THREE.Vector3())
  if (![size.x, size.y, size.z].every(Number.isFinite)) throw new Error('道路模型生成失败：几何尺寸包含非有限数值')
  if (size.x <= 0 && size.z <= 0) throw new Error('道路模型生成失败：几何尺寸为 0')

  const stations = getRoadStations(model)
  const edgeStations = getRoadEdgeStations(model)
  if (stations.length !== road.points.length || edgeStations.length !== road.points.length) {
    throw new Error('道路模型生成失败：道路端点数学读出的控制点数量不一致')
  }
  if (!stations.every(station => Number.isFinite(station.x) && Number.isFinite(station.z) && Number.isFinite(station.hw))) {
    throw new Error('道路模型生成失败：控制点坐标包含非有限数值')
  }
  const widths = edgeStations.map(station => Math.hypot(
    station.right.x - station.left.x,
    station.right.z - station.left.z,
  ))
  widths.forEach((width, index) => {
    if (!Number.isFinite(width)) throw new Error('道路模型生成失败：第 ' + (index + 1) + ' 个控制点宽度非有限')
    if (width < ROAD_PLANNING_LIMITS.minWidthMeters - 1e-3 || width > ROAD_PLANNING_LIMITS.maxWidthMeters + 1e-3) {
      throw new Error('道路模型生成失败：第 ' + (index + 1) + ' 个控制点宽度 ' + round(width, 2) + 'm 越界')
    }
  })
  const closed = road.closed === true
  const centerEdgePoints = edgeStations.map(station => ({
    lx: station.left.x, lz: station.left.z, rx: station.right.x, rz: station.right.z,
  }))
  if (!areRoadPointsValid(centerEdgePoints, closed)) {
    throw new Error('道路模型生成失败：控制点/段长无效')
  }
  const handles = getRoadEdgeHandles(model)
  if (handles.length !== road.points.length * 2) {
    throw new Error('道路模型生成失败：路缘手柄数量不正确（无法继续用道路端点编辑）')
  }
  const centers = stations.map(station => ({ x: station.x, z: station.z }))
  const totalLength = pointsTotalLength(centers, closed)
  if (!(totalLength > 0) || !Number.isFinite(totalLength)) throw new Error('道路模型生成失败：道路长度无效')
  const summary = {
    roadType: road.objectType,
    closed,
    controlPoints: road.points.length,
    totalLength: round(totalLength, 2),
    widthRange: {
      min: round(Math.min(...widths), 2),
      max: round(Math.max(...widths), 2),
    },
    bounds: {
      minX: round(box.min.x, 2),
      maxX: round(box.max.x, 2),
      minZ: round(box.min.z, 2),
      maxZ: round(box.max.z, 2),
    },
    meshCount,
    vertexCount,
  }
  if (spec) {
    if (spec.roadType && road.objectType !== spec.roadType) {
      throw new Error('道路模型生成失败：道路类型与计划不一致')
    }
    if (Boolean(road.closed) !== Boolean(spec.closed)) {
      throw new Error('道路模型生成失败：闭合状态与计划不一致')
    }
    if (Array.isArray(spec.points) && road.points.length !== spec.points.length) {
      throw new Error('道路模型生成失败：控制点数量与计划不一致')
    }
  }
  return summary
}
