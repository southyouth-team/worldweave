#!/usr/bin/env node
/**
 * 校园道路「重铺规整」纯逻辑库（无数据库 / 无文件 / 无 three 依赖）。
 *
 * 目标：把现有发布的 recipe 折线道路（单一 widthM、采样中心线）规整为：
 * - 清理重复/极近点、重采样且保持原走向的折线道路（输出 v4 道路 recipe：逐控制点 widthProfile）；
 * - 端点吸附/平滑延伸到邻近道路边缘，补合理断点；保留合法尽端；
 * - 环岛/环湖步道沿水体轮廓外侧偏移闭合为完整环路（首尾相接、无自交、不穿越水体/建筑）；
 * - 路口（交叉、T 型接入、端点吸附、桥头）附近按道路等级平滑加宽（15%–25%，上限 1.35×，
 *   桥面不加宽），过渡段 8–15m；
 * - 生成新的不可变 recipe 资产（内容哈希去重）与新版发布快照（保留实例 id/名称/info/object.position，
 *   仅更新道路资产引用与 info.metrics.lengthM），并输出可核对的报告与校验结果。
 *
 * 坐标约定：输入 recipe 的 samples/controlPoints 是「相对实例 object.position 的局部坐标」；
 * 本库内部在「世界坐标（局部 + 实例平移）」中做几何计算，输出时再转回局部坐标并四舍五入到 3 位小数。
 * 线上道路实例没有旋转/缩放；若检测到非默认旋转/缩放只记录警告（不尝试换算）。
 */
'use strict';

const migrationLib = require('./model-assets-migration-lib.cjs');

const ROAD_RELAYOUT_VERSION = 1;
const SNAPSHOT_VERSION = migrationLib.SNAPSHOT_VERSION;
const SNAPSHOT_ASSET_FORMAT_VERSION = migrationLib.SNAPSHOT_ASSET_FORMAT_VERSION;

const DEFAULT_OPTIONS = Object.freeze({
  // 采样点/控制点清洗
  duplicateMergeM: 0.08,
  minControlSpacingM: 1.1, // 实际合并阈值（留余量，保证输出相邻控制点 ≥ 1m）
  maxSampleSpacingM: 2.0, // 输出 samples 沿长直线的最大加密间距
  // 端点吸附
  snapMaxGapM: 20,
  pathSnapMaxGapM: 22,
  bridgeSnapMaxGapM: 40,
  snapToleranceM: 0.75,
  tinySnapMaxGapM: 1.2,
  parallelAngleDeg: 30,
  minSnapAheadDot: -0.2,
  extensionTension: 0.65,
  extensionAnchorSpacingM: 3.5,
  // 路口加宽
  widthBoostByKind: Object.freeze({ arterial: 0.15, main: 0.2, road: 0.25, path: 0.15 }),
  pathObjectTypes: Object.freeze(['brick-walkway', 'stone-path']),
  maxWidthMultiplier: 1.35,
  transitionMinM: 8,
  transitionMaxM: 15,
  transitionWidthFactor: 0.5,
  // 路口识别
  contactToleranceM: 0.75,
  junctionMergeM: 2.0,
  // 环岛/环湖步道闭合
  loopClosure: Object.freeze({
    enabled: true,
    featureIds: Object.freeze(['path-island-loop']),
    namePattern: '环岛|环湖',
    offsetM: 9,
    connectorTension: 0.6,
    smoothingPasses: 2,
    anchorSpacingM: 4.5,
    minGapM: 50,
    maxWaterDistanceM: 160,
  }),
});

function normalizeOptions(input = {}) {
  const nestedLoop = { ...DEFAULT_OPTIONS.loopClosure, ...(input.loopClosure || {}) };
  const options = {
    ...DEFAULT_OPTIONS,
    ...input,
    widthBoostByKind: { ...DEFAULT_OPTIONS.widthBoostByKind, ...(input.widthBoostByKind || {}) },
    pathObjectTypes: input.pathObjectTypes || DEFAULT_OPTIONS.pathObjectTypes,
    loopClosure: nestedLoop,
  };
  options.loopClosure.featureIds = Array.isArray(nestedLoop.featureIds)
    ? nestedLoop.featureIds.slice()
    : DEFAULT_OPTIONS.loopClosure.featureIds.slice();
  return options;
}

// ---------------------------------------------------------------------------
// 基础数学 / 几何工具
// ---------------------------------------------------------------------------

function round(value, digits = 3) {
  const factor = 10 ** digits;
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(number * factor) / factor;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isFinitePoint(point) {
  return Boolean(point) && Number.isFinite(point.x) && Number.isFinite(point.z);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function copyPoint(point) {
  return { x: Number(point.x), z: Number(point.z) };
}

function samePoint(a, b, tolerance = 1e-6) {
  return Math.hypot(a.x - b.x, a.z - b.z) <= tolerance;
}

function distanceBetween(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function normalizeVector(x, z) {
  const length = Math.hypot(x, z);
  if (!(length > 1e-9)) return { x: 1, z: 0 };
  return { x: x / length, z: z / length };
}

function cumulativeLengths(points) {
  const cumulative = [0];
  for (let index = 1; index < points.length; index += 1) {
    cumulative.push(cumulative[index - 1] + distanceBetween(points[index - 1], points[index]));
  }
  return cumulative;
}

function polylineLength(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  return cumulativeLengths(points)[points.length - 1];
}

function isClosedPointArray(points, tolerance = 1e-3) {
  return Array.isArray(points) && points.length > 3 && samePoint(points[0], points[points.length - 1], tolerance);
}

function cleanConsecutivePoints(points, minDistance) {
  if (!Array.isArray(points) || !points.length) return [];
  const closed = isClosedPointArray(points);
  const cleaned = [copyPoint(points[0])];
  for (let index = 1; index < points.length; index += 1) {
    const candidate = points[index];
    const last = cleaned[cleaned.length - 1];
    if (distanceBetween(last, candidate) < minDistance) {
      if (index === points.length - 1 && !closed) cleaned[cleaned.length - 1] = copyPoint(candidate);
      continue;
    }
    cleaned.push(copyPoint(candidate));
  }
  if (closed) {
    if (cleaned.length < 4) return cleaned;
    cleaned[cleaned.length - 1] = copyPoint(cleaned[0]);
  }
  return cleaned;
}

/** 保留原顶点，只把过长线段按 maxSpacing 均匀加密（不改形状、不丢弯道细节）。 */
function densifyPolyline(points, maxSpacing) {
  if (!Array.isArray(points) || points.length < 2) return Array.isArray(points) ? points.map(copyPoint) : [];
  const spacing = Number(maxSpacing) > 0 ? Number(maxSpacing) : 2;
  const result = [];
  const push = point => {
    if (!result.length || !samePoint(result[result.length - 1], point, 1e-9)) result.push(copyPoint(point));
  };
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    push(start);
    const length = distanceBetween(start, end);
    const pieces = Math.max(1, Math.ceil(length / spacing - 1e-9));
    if (pieces > 1) {
      for (let step = 1; step < pieces; step += 1) {
        const t = step / pieces;
        push({ x: start.x + (end.x - start.x) * t, z: start.z + (end.z - start.z) * t });
      }
    }
    push(end);
  }
  if (isClosedPointArray(points) && result.length > 1) result[result.length - 1] = copyPoint(result[0]);
  return result;
}

function pointAtStation(points, cumulative, station) {
  const total = cumulative[cumulative.length - 1];
  if (total <= 0) return copyPoint(points[0]);
  const target = clamp(station, 0, total);
  if (target >= total - 1e-9) return copyPoint(points[points.length - 1]);
  let low = 0;
  let high = cumulative.length - 1;
  while (low + 1 < high) {
    const mid = (low + high) >> 1;
    if (cumulative[mid] <= target) low = mid;
    else high = mid;
  }
  const start = points[low];
  const end = points[low + 1];
  const segment = cumulative[low + 1] - cumulative[low];
  const t = segment > 1e-9 ? (target - cumulative[low]) / segment : 0;
  return { x: start.x + (end.x - start.x) * t, z: start.z + (end.z - start.z) * t };
}

function projectPointOnPolyline(point, points, cumulative = null) {
  const cum = cumulative || cumulativeLengths(points);
  let best = {
    distance: Infinity,
    station: 0,
    point: copyPoint(points[0]),
    segmentIndex: 0,
    t: 0,
  };
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const lengthSquared = dx * dx + dz * dz;
    let t = lengthSquared > 1e-12
      ? ((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared
      : 0;
    t = clamp(t, 0, 1);
    const projected = { x: start.x + dx * t, z: start.z + dz * t };
    const distance = Math.hypot(point.x - projected.x, point.z - projected.z);
    if (distance < best.distance - 1e-12) {
      const segmentLength = Math.sqrt(lengthSquared);
      best = {
        distance,
        station: cum[index - 1] + segmentLength * t,
        point: projected,
        segmentIndex: index - 1,
        t,
      };
    }
  }
  return best;
}

function distancePointToPolyline(point, points) {
  return projectPointOnPolyline(point, points).distance;
}

function pointInPolygon(point, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].x;
    const zi = polygon[i].z;
    const xj = polygon[j].x;
    const zj = polygon[j].z;
    const intersect = ((zi > point.z) !== (zj > point.z))
      && (point.x < ((xj - xi) * (point.z - zi)) / (zj - zi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function projectPointOnSegment(point, start, end) {
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared > 1e-12
    ? clamp(((point.x - start.x) * dx + (point.z - start.z) * dz) / lengthSquared, 0, 1)
    : 0;
  const projected = { x: start.x + dx * t, z: start.z + dz * t };
  return { point: projected, t, distance: Math.hypot(point.x - projected.x, point.z - projected.z) };
}

function nearestPointOnPolygonBoundary(point, polygon) {
  let best = { distance: Infinity, point: null, edgeIndex: -1, t: 0 };
  for (let index = 0; index < polygon.length; index += 1) {
    const start = polygon[index];
    const end = polygon[(index + 1) % polygon.length];
    const projected = projectPointOnSegment(point, start, end);
    if (projected.distance < best.distance) {
      best = { distance: projected.distance, point: projected.point, edgeIndex: index, t: projected.t };
    }
  }
  return best;
}

/** 线段交点；默认允许端点接触（includeEnds=true）。返回 t/u 为在线段上的参数。 */
function segmentIntersection(a, b, c, d, { includeEnds = true, eps = 1e-9 } = {}) {
  const rx = b.x - a.x;
  const rz = b.z - a.z;
  const sx = d.x - c.x;
  const sz = d.z - c.z;
  const denominator = rx * sz - rz * sx;
  if (Math.abs(denominator) < 1e-12) return null;
  const qx = c.x - a.x;
  const qz = c.z - a.z;
  const t = (qx * sz - qz * sx) / denominator;
  const u = (qx * rz - qz * rx) / denominator;
  const min = includeEnds ? -eps : eps;
  const max = includeEnds ? 1 + eps : 1 - eps;
  if (t < min || t > max || u < min || u > max) return null;
  const tc = clamp(t, 0, 1);
  const uc = clamp(u, 0, 1);
  return { x: a.x + rx * tc, z: a.z + rz * tc, t: tc, u: uc };
}

function properSegmentIntersection(a, b, c, d) {
  return segmentIntersection(a, b, c, d, { includeEnds: false, eps: 1e-6 });
}

/** 折线自交检查（>1 段间隔；闭合环跳过首尾相邻段）。 */
function findPolylineSelfIntersections(points, { closed = false } = {}) {
  const hits = [];
  if (!Array.isArray(points) || points.length < 4) return hits;
  const segmentCount = points.length - 1;
  for (let first = 0; first < segmentCount - 1; first += 1) {
    for (let second = first + 2; second < segmentCount; second += 1) {
      if (closed && first === 0 && second === segmentCount - 1) continue;
      const intersection = segmentIntersection(
        points[first], points[first + 1],
        points[second], points[second + 1],
      );
      if (intersection) hits.push({ first, second, point: intersection });
    }
  }
  return hits;
}

function polylineCrossesPolygon(points, polygon, { includeVerticesInside = true } = {}) {
  if (!Array.isArray(points) || points.length < 2 || !Array.isArray(polygon) || polygon.length < 3) return false;
  if (includeVerticesInside) {
    for (const point of points) {
      if (pointInPolygon(point, polygon)) return true;
    }
  }
  for (let index = 1; index < points.length; index += 1) {
    for (let edge = 0; edge < polygon.length; edge += 1) {
      const intersection = segmentIntersection(
        points[index - 1], points[index],
        polygon[edge], polygon[(edge + 1) % polygon.length],
      );
      if (intersection) return true;
    }
  }
  return false;
}

function polylineIntersectsPolyline(first, second, { ignoreNear = [] } = {}) {
  const hits = [];
  for (let i = 1; i < first.length; i += 1) {
    for (let j = 1; j < second.length; j += 1) {
      const intersection = segmentIntersection(first[i - 1], first[i], second[j - 1], second[j]);
      if (!intersection) continue;
      if (ignoreNear.some(point => samePoint(intersection, point, 0.15))) continue;
      hits.push(intersection);
    }
  }
  return hits;
}

function bboxOfPoints(points) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.z < minZ) minZ = point.z;
    if (point.z > maxZ) maxZ = point.z;
  }
  return { minX, maxX, minZ, maxZ };
}

function bboxesOverlap(a, b, margin = 0) {
  return a.minX <= b.maxX + margin && a.maxX >= b.minX - margin
    && a.minZ <= b.maxZ + margin && a.maxZ >= b.minZ - margin;
}

// ---------------------------------------------------------------------------
// 道路占地 / 路缘计算
// ---------------------------------------------------------------------------

function stationNormals(points, closed) {
  const normals = [];
  if (closed) {
    const uniqueCount = points.length - 1;
    for (let index = 0; index < uniqueCount; index += 1) {
      const prev = points[(index - 1 + uniqueCount) % uniqueCount];
      const next = points[(index + 1) % uniqueCount];
      const tangent = normalizeVector(next.x - prev.x, next.z - prev.z);
      normals.push({ x: -tangent.z, z: tangent.x });
    }
    return normals;
  }
  for (let index = 0; index < points.length; index += 1) {
    const prev = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    const tangent = normalizeVector(next.x - prev.x, next.z - prev.z);
    normals.push({ x: -tangent.z, z: tangent.x });
  }
  return normals;
}

function footprintFromCenterline(points, halfWidthsOrScalar) {
  const scalar = typeof halfWidthsOrScalar === 'number' ? halfWidthsOrScalar : null;
  const closed = isClosedPointArray(points);
  const uniqueCount = closed ? points.length - 1 : points.length;
  const normals = stationNormals(points, closed);
  const left = [];
  const right = [];
  for (let index = 0; index < uniqueCount; index += 1) {
    const half = scalar !== null ? scalar : Number(halfWidthsOrScalar?.[index]) || 0;
    left.push({ x: points[index].x + normals[index].x * half, z: points[index].z + normals[index].z * half });
    right.push({ x: points[index].x - normals[index].x * half, z: points[index].z - normals[index].z * half });
  }
  if (!closed) {
    const polygon = [
      ...left.map(copyPoint),
      ...right.slice().reverse().map(copyPoint),
    ];
    return { left, right, polygon, closed: false };
  }
  return {
    left,
    right,
    polygon: [...left.map(copyPoint), ...right.slice().reverse().map(copyPoint)],
    closed: true,
    outerLeft: left,
    outerRight: right,
  };
}

function nearestPointOnRoadSurface(point, footprint) {
  if (!footprint) return null;
  if (!footprint.closed) {
    const inside = pointInPolygon(point, footprint.polygon);
    if (inside) return { point: copyPoint(point), distance: 0, inside: true };
    const nearest = nearestPointOnPolygonBoundary(point, footprint.polygon);
    return { ...nearest, inside: false };
  }
  // 闭合环步道：左右两条闭合路缘链分别找最近点（多边形自接触不适合做内外判定）。
  let best = { distance: Infinity, point: null };
  for (const chain of [footprint.outerLeft, footprint.outerRight]) {
    for (let index = 0; index < chain.length; index += 1) {
      const projected = projectPointOnSegment(point, chain[index], chain[(index + 1) % chain.length]);
      if (projected.distance < best.distance) best = { distance: projected.distance, point: projected.point };
    }
  }
  return { point: best.point, distance: best.distance, inside: false };
}

/** 判断点是否在道路（基础宽度）路面内或距其边缘 <= tolerance。 */
function pointTouchesRoad(point, centerline, halfWidth, tolerance) {
  const distance = distancePointToPolyline(point, centerline);
  return distance <= halfWidth + tolerance;
}

// ---------------------------------------------------------------------------
// 曲线构造：Hermite / 平滑 / 外偏移
// ---------------------------------------------------------------------------

function sampleCubicHermite({ from, to, startTangent, endTangent, tensionStart = 0.65, tensionEnd = 0.65, spacing = 1.5 }) {
  const chord = distanceBetween(from, to);
  if (!(chord > 1e-6)) return [{ ...to }];
  const t0 = normalizeVector(startTangent?.x ?? 0, startTangent?.z ?? 0);
  const t1 = normalizeVector(endTangent?.x ?? 0, endTangent?.z ?? 0);
  const m0 = { x: t0.x * chord * tensionStart, z: t0.z * chord * tensionStart };
  const m1 = { x: t1.x * chord * tensionEnd, z: t1.z * chord * tensionEnd };
  const steps = Math.max(2, Math.ceil(chord / Math.max(0.5, spacing)));
  const points = [];
  for (let step = 1; step <= steps; step += 1) {
    const t = step / steps;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    points.push({
      x: h00 * from.x + h10 * m0.x + h01 * to.x + h11 * m1.x,
      z: h00 * from.z + h10 * m0.z + h01 * to.z + h11 * m1.z,
    });
  }
  points[points.length - 1] = copyPoint(to);
  return points;
}

function smoothPolylinePoints(points, passes = 2, { pinEnds = true } = {}) {
  let current = points.map(copyPoint);
  const count = Math.max(0, Math.floor(Number(passes) || 0));
  for (let pass = 0; pass < count; pass += 1) {
    if (current.length < 3) break;
    const next = current.map(copyPoint);
    for (let index = 1; index < current.length - 1; index += 1) {
      next[index] = {
        x: (current[index - 1].x + current[index].x * 2 + current[index + 1].x) / 4,
        z: (current[index - 1].z + current[index].z * 2 + current[index + 1].z) / 4,
      };
    }
    if (!pinEnds) {
      const first = current[0];
      const last = current[current.length - 1];
      next[0] = {
        x: (first.x * 2 + current[1].x) / 3,
        z: (first.z * 2 + current[1].z) / 3,
      };
      next[next.length - 1] = {
        x: (last.x * 2 + current[current.length - 2].x) / 3,
        z: (last.z * 2 + current[current.length - 2].z) / 3,
      };
    }
    current = next;
  }
  return current;
}

/**
 * 把多边形轮廓沿「外侧」偏移给定距离（用于湖岸外侧步道闭合）。
 * 每个顶点用相邻边切线的法线；用 0.5m 探针点判断内侧/外侧，避免依赖环的方向。
 */
function buildOuterOffsetPolyline(polygon, offsetM) {
  const points = [];
  const count = polygon.length;
  for (let index = 0; index < count; index += 1) {
    const prev = polygon[(index - 1 + count) % count];
    const next = polygon[(index + 1) % count];
    const tangent = normalizeVector(next.x - prev.x, next.z - prev.z);
    let nx = -tangent.z;
    let nz = tangent.x;
    const probe = { x: polygon[index].x + nx * 0.5, z: polygon[index].z + nz * 0.5 };
    if (pointInPolygon(probe, polygon)) {
      nx = -nx;
      nz = -nz;
    }
    points.push({ x: polygon[index].x + nx * offsetM, z: polygon[index].z + nz * offsetM });
  }
  return points;
}

// ---------------------------------------------------------------------------
// 输入状态与障碍物
// ---------------------------------------------------------------------------

function readInstancePosition(model) {
  const position = model?.object?.position;
  if (Array.isArray(position)) {
    return { x: Number(position[0]) || 0, y: Number(position[1]) || 0, z: Number(position[2]) || 0 };
  }
  if (position && typeof position === 'object') {
    return { x: Number(position.x) || 0, y: Number(position.y) || 0, z: Number(position.z) || 0 };
  }
  return { x: 0, y: 0, z: 0 };
}

function instanceHasNonDefaultTransform(model) {
  const object = model?.object || {};
  const rotation = object.rotation;
  if (Array.isArray(rotation) && rotation.some(value => Math.abs(Number(value) || 0) > 1e-6)) return true;
  if (rotation && typeof rotation === 'object' && ['x', 'y', 'z'].some(key => Math.abs(Number(rotation[key]) || 0) > 1e-6)) return true;
  const scale = object.scale;
  if (Array.isArray(scale) && (Math.abs((Number(scale[0]) || 1) - 1) > 1e-6 || Math.abs((Number(scale[2]) || 1) - 1) > 1e-6)) return true;
  if (scale && typeof scale === 'object' && (Math.abs((Number(scale.x) || 1) - 1) > 1e-6 || Math.abs((Number(scale.z) || 1) - 1) > 1e-6)) return true;
  return false;
}

function applyInstanceTransform2D(point, model) {
  const object = model?.object || {};
  const position = readInstancePosition(model);
  const rotation = object.rotation;
  const rotY = Array.isArray(rotation) ? Number(rotation[1]) || 0 : Number(rotation?.y) || 0;
  const scale = object.scale;
  const scaleX = Array.isArray(scale) ? (Number(scale[0]) || 1) : (Number(scale?.x) || 1);
  const scaleZ = Array.isArray(scale) ? (Number(scale[2]) || 1) : (Number(scale?.z) || 1);
  const sx = Number(point.x) * scaleX;
  const sz = Number(point.z) * scaleZ;
  if (Math.abs(rotY) > 1e-9) {
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    return {
      x: position.x + sx * cos + sz * sin,
      z: position.z - sx * sin + sz * cos,
    };
  }
  return { x: position.x + sx, z: position.z + sz };
}

function toAssetMap(assetsById) {
  if (assetsById instanceof Map) return assetsById;
  if (Array.isArray(assetsById)) return new Map(assetsById.map(asset => [String(asset.assetId), asset]));
  const map = new Map();
  for (const [key, asset] of Object.entries(assetsById || {})) {
    if (asset) map.set(String(asset.assetId || key), asset);
  }
  return map;
}

function isRoadRecipeAsset(asset) {
  return asset?.payload?.recipeKind === 'road'
    && asset?.payload?.recipe?.kind === 'road'
    && Array.isArray(asset?.payload?.recipe?.samples);
}

function collectPolygonsFromSnapshot(snapshot, assetMap, featureTypes, { requireAreaType = null, includeBuildings = false } = {}) {
  const polygons = [];
  for (const model of Array.isArray(snapshot?.models) ? snapshot.models : []) {
    if (!model?.assetRef?.assetId) continue;
    const featureType = model.info?.featureType;
    if (includeBuildings) {
      if (featureType !== 'building') continue;
      const asset = assetMap.get(model.assetRef.assetId);
      const local = asset?.metadata?.featureGeometry?.footprintLocal;
      if (Array.isArray(local) && local.length >= 3) {
        const world = local
          .filter(point => Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.z)))
          .map(point => applyInstanceTransform2D(point, model));
        if (world.length >= 3) {
          polygons.push({ id: String(model.id || ''), name: String(model.name || model.info?.name || ''), polygon: world });
        }
      }
      continue;
    }
    if (!featureTypes.includes(featureType)) continue;
    const asset = assetMap.get(model.assetRef.assetId);
    const recipe = asset?.payload?.recipe;
    if (!recipe || recipe.kind !== 'area') continue;
    if (requireAreaType && recipe.areaType !== requireAreaType) continue;
    const local = Array.isArray(recipe.polygon) ? recipe.polygon : [];
    if (local.length < 3) continue;
    const world = local
      .filter(point => Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.z)))
      .map(point => applyInstanceTransform2D(point, model));
    if (world.length >= 3) {
      polygons.push({ id: String(model.id || ''), name: String(model.name || model.info?.name || ''), polygon: world });
    }
  }
  return polygons;
}

function collectObstacles(snapshot, assetMap) {
  return {
    water: collectPolygonsFromSnapshot(snapshot, assetMap, ['water'], { requireAreaType: 'water' }),
    green: collectPolygonsFromSnapshot(snapshot, assetMap, ['green']),
    buildings: collectPolygonsFromSnapshot(snapshot, assetMap, ['building'], { includeBuildings: true }),
  };
}

function buildRoadState(model, asset, options) {
  const recipe = asset.payload.recipe;
  const position = readInstancePosition(model);
  const samplesLocal = recipe.samples
    .filter(point => isFinitePoint(point))
    .map(point => ({ x: Number(point.x), z: Number(point.z) }));
  const controlLocalRaw = Array.isArray(recipe.controlPoints) && recipe.controlPoints.length >= 2
    ? recipe.controlPoints
    : samplesLocal;
  const controlLocal = controlLocalRaw
    .filter(point => isFinitePoint(point))
    .map(point => ({ x: Number(point.x), z: Number(point.z) }));
  if (samplesLocal.length < 2 || controlLocal.length < 2) {
    throw new Error('道路资产缺少有效中心线：' + String(model.id || model.info?.featureId || asset.assetId));
  }
  const toWorld = point => ({ x: point.x + position.x, z: point.z + position.z });
  const rawWorldSamples = samplesLocal.map(toWorld);
  const closedAtStart = isClosedPointArray(rawWorldSamples);
  const cleanedWorldSamples = cleanConsecutivePoints(rawWorldSamples, options.duplicateMergeM);
  const state = {
    model,
    asset,
    recipe,
    info: model.info || {},
    id: String(model.id || ''),
    featureId: String(model.info?.featureId || recipe.featureId || ''),
    name: String(model.name || model.info?.name || recipe.name || model.id || ''),
    kind: String(model.info?.kind || 'road'),
    objectType: String(recipe.objectType || 'concrete-road'),
    isBridge: recipe.isBridge === true || String(model.info?.kind || '').includes('bridge'),
    widthM: Number(recipe.widthM) > 0 ? Number(recipe.widthM) : 6,
    position,
    samples: cleanedWorldSamples, // 世界坐标；后续原地追加/微调
    anchors: controlLocal.map(toWorld), // 世界坐标控制点锚点（最终会投影到最终中心线）
    originalSamplesWorld: rawWorldSamples.map(copyPoint),
    originalControlWorld: controlLocal.map(toWorld),
    rawSampleCount: samplesLocal.length,
    removedDuplicateSamples: samplesLocal.length - cleanedWorldSamples.length,
    closedLoop: closedAtStart,
    closure: null,
    snapEvents: [],
    junctions: [],
    warnings: [],
  };
  if (closedAtStart) state.closedLoop = true;
  if (instanceHasNonDefaultTransform(model)) {
    state.warnings.push('道路实例存在旋转/缩放，重铺只按平移处理：' + state.id);
  }
  return state;
}

function stateFootprint(state) {
  return footprintFromCenterline(state.samples, state.widthM / 2);
}

function endpointOutwardTangent(state, end) {
  const points = state.samples;
  const count = points.length;
  const window = Math.min(4, count - 1);
  if (end === 'start') {
    const endpoint = points[0];
    const inward = points[window];
    const tangent = normalizeVector(endpoint.x - inward.x, endpoint.z - inward.z);
    return { point: endpoint, outward: tangent, station: 0, index: 0 };
  }
  const endpoint = points[count - 1];
  const inward = points[count - 1 - window];
  const tangent = normalizeVector(endpoint.x - inward.x, endpoint.z - inward.z);
  return { point: endpoint, outward: tangent, station: polylineLength(points), index: count - 1 };
}

function endpointKey(state, end) {
  return state.id + ':' + end;
}

// ---------------------------------------------------------------------------
// 环岛/环湖步道闭合
// ---------------------------------------------------------------------------

function shouldCloseLoop(state, options) {
  if (!options.loopClosure.enabled || state.closedLoop || state.isBridge) return false;
  const featureIds = options.loopClosure.featureIds || [];
  if (featureIds.includes(state.featureId) || featureIds.includes(state.id)) return true;
  let pattern = null;
  try {
    pattern = new RegExp(options.loopClosure.namePattern);
  } catch {
    pattern = null;
  }
  if (pattern && pattern.test(state.name)) return true;
  return false;
}

function chooseNearestWaterPolygon(state, waterPolygons, maxDistance) {
  const start = state.samples[0];
  const end = state.samples[state.samples.length - 1];
  let best = null;
  for (const water of waterPolygons) {
    const distanceStart = distancePointToPolyline(start, [...water.polygon, water.polygon[0]]);
    const distanceEnd = distancePointToPolyline(end, [...water.polygon, water.polygon[0]]);
    const score = Math.min(distanceStart, distanceEnd);
    if (!best || score < best.score) {
      best = { water, score, distanceStart, distanceEnd };
    }
  }
  if (!best || (Number.isFinite(maxDistance) && best.score > maxDistance)) return null;
  return best;
}

function ringWalk(ring, fromIndex, toIndex, direction) {
  const points = [];
  const count = ring.length;
  let index = fromIndex;
  for (let guard = 0; guard <= count; guard += 1) {
    points.push(copyPoint(ring[index]));
    if (index === toIndex) break;
    index = (index + direction + count) % count;
  }
  return points;
}

function nearestRingIndex(point, ring) {
  let bestIndex = 0;
  let bestDistance = Infinity;
  for (let index = 0; index < ring.length; index += 1) {
    const distance = distanceBetween(point, ring[index]);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  }
  return { index: bestIndex, distance: bestDistance };
}

function polylineHitsObstacles(points, obstacles) {
  for (const polygon of obstacles) {
    if (polylineCrossesPolygon(points, polygon)) return polygon;
  }
  return null;
}

/**
 * 沿湖岸外偏移轮廓闭合环岛/环湖步道：
 * - 以水体多边形外侧偏移 offsetM 生成候选岸线路径（两个方向各一条）；
 * - 用 Hermite 曲线把原首尾端点与岸线路径平滑连接（终点切向与原环起点切向一致）；
 * - 校验不穿越水体/绿地/建筑、不与原步道自交；优先选择更短的合法闭合路径。
 */
function planAndApplyLoopClosure(state, obstacles, options) {
  const loopOptions = options.loopClosure;
  const loop = state.samples;
  const endpointA = loop[0];
  const endpointB = loop[loop.length - 1];
  const gap = distanceBetween(endpointA, endpointB);
  const length = polylineLength(loop);
  if (gap < loopOptions.minGapM || length < gap * 1.1) return null;

  const waterChoice = chooseNearestWaterPolygon(state, obstacles.water, loopOptions.maxWaterDistanceM);
  if (!waterChoice) {
    state.warnings.push('环岛步道闭合失败：附近找不到可用水体轮廓');
    return null;
  }
  const water = waterChoice.water;
  const closedWaterRing = [...water.polygon, water.polygon[0]];
  const offsetRing = buildOuterOffsetPolyline(water.polygon, loopOptions.offsetM);
  const nearestB = nearestRingIndex(endpointB, offsetRing);
  const nearestA = nearestRingIndex(endpointA, offsetRing);

  const loopStartTangent = normalizeVector(
    loop[Math.min(5, loop.length - 1)].x - endpointA.x,
    loop[Math.min(5, loop.length - 1)].z - endpointA.z,
  );
  const loopEndTangent = normalizeVector(
    endpointB.x - loop[Math.max(0, loop.length - 6)].x,
    endpointB.z - loop[Math.max(0, loop.length - 6)].z,
  );
  const forbiddenGreens = obstacles.green.map(item => item.polygon);
  const forbiddenWater = obstacles.water.map(item => item.polygon);
  const forbiddenBuildings = obstacles.buildings.map(item => item.polygon);

  const candidates = [];
  // 在岸线路径首尾各允许裁掉少量点，选择与步道原端点切向最顺的衔接点，避免端点处出现小钩。
  const pickTrim = (arc, endpointPoint, endpointTangent, fromEnd, maxTrim = 8) => {
    let bestIndex = 0;
    let bestScore = -Infinity;
    const count = Math.min(maxTrim, arc.length - 3);
    for (let step = 0; step <= count; step += 1) {
      const point = fromEnd ? arc[arc.length - 1 - step] : arc[step];
      const vx = fromEnd ? endpointPoint.x - point.x : point.x - endpointPoint.x;
      const vz = fromEnd ? endpointPoint.z - point.z : point.z - endpointPoint.z;
      const distance = Math.hypot(vx, vz);
      if (distance < 1) continue;
      const alignment = (vx * endpointTangent.x + vz * endpointTangent.z) / distance;
      const score = alignment - 0.003 * distance;
      if (score > bestScore) {
        bestScore = score;
        bestIndex = step;
      }
    }
    return bestIndex;
  };

  for (const direction of [1, -1]) {
    const rawArc = ringWalk(offsetRing, nearestB.index, nearestA.index, direction);
    if (rawArc.length < 4) continue;
    const smoothedArc = smoothPolylinePoints(rawArc, loopOptions.smoothingPasses, { pinEnds: true });
    const startTrim = pickTrim(smoothedArc, endpointB, loopEndTangent, false);
    const endTrim = pickTrim(smoothedArc, endpointA, loopStartTangent, true);
    const arc = smoothedArc.slice(startTrim, smoothedArc.length - endTrim);
    if (arc.length < 2) continue;
    const arcStartTangent = normalizeVector(arc[1].x - arc[0].x, arc[1].z - arc[0].z);
    const arcEndTangent = normalizeVector(arc[arc.length - 1].x - arc[arc.length - 2].x, arc[arc.length - 1].z - arc[arc.length - 2].z);
    const startConnector = sampleCubicHermite({
      from: endpointB,
      to: arc[0],
      startTangent: loopEndTangent,
      endTangent: arcStartTangent,
      tensionStart: loopOptions.connectorTension,
      tensionEnd: loopOptions.connectorTension,
      spacing: 1.5,
    });
    const endConnector = sampleCubicHermite({
      from: arc[arc.length - 1],
      to: endpointA,
      startTangent: arcEndTangent,
      endTangent: loopStartTangent,
      tensionStart: loopOptions.connectorTension,
      tensionEnd: loopOptions.connectorTension,
      spacing: 1.5,
    });
    const rawClosure = [
      ...startConnector,
      ...arc.slice(1),
      ...endConnector.slice(1),
    ];
    // 轻量平滑连接处折角，同时把端点固定回 B / A。
    const smoothedClosure = smoothPolylinePoints(
      [endpointB, ...rawClosure],
      loopOptions.smoothingPasses,
      { pinEnds: true },
    ).slice(1);
    smoothedClosure[smoothedClosure.length - 1] = copyPoint(endpointA);
    const closurePolyline = [copyPoint(endpointB), ...smoothedClosure];
    const closureLength = polylineLength(closurePolyline);

    const waterHit = polylineHitsObstacles(closurePolyline, forbiddenWater);
    if (waterHit) continue;
    const greenHit = polylineHitsObstacles(closurePolyline, forbiddenGreens);
    if (greenHit) continue;
    const buildingHit = polylineHitsObstacles(closurePolyline, forbiddenBuildings);
    if (buildingHit) continue;
    const selfHits = findPolylineSelfIntersections(closurePolyline, { closed: false });
    if (selfHits.length) continue;
    const loopCrossings = polylineIntersectsPolyline(closurePolyline, loop, { ignoreNear: [endpointA, endpointB] });
    if (loopCrossings.length) continue;
    // 岸线路径与水体边界距离校验（防止平滑后贴水）。
    let minWaterDistance = Infinity;
    for (const point of closurePolyline) {
      minWaterDistance = Math.min(minWaterDistance, distancePointToPolyline(point, closedWaterRing));
    }
    if (minWaterDistance < Math.min(3, loopOptions.offsetM * 0.35)) continue;

    candidates.push({
      direction,
      closurePolyline,
      closureLength,
      minWaterDistance,
      arcPointCount: arc.length,
    });
  }

  if (!candidates.length) {
    state.warnings.push('环岛步道闭合失败：沿水体轮廓未找到合法（不穿越水体/绿地/建筑且无自交）的闭合路径');
    return null;
  }
  candidates.sort((a, b) => a.closureLength - b.closureLength);
  const chosen = candidates[0];
  const closurePointsToAppend = chosen.closurePolyline.slice(1); // 不含重复的 B，包含 A
  state.samples = [...loop, ...closurePointsToAppend];
  state.samples[state.samples.length - 1] = copyPoint(endpointA);
  state.closedLoop = true;

  // 闭合段按约 4.5m 间隔补充控制点锚点（沿闭合段取点）。
  const cumulative = cumulativeLengths(chosen.closurePolyline);
  const total = cumulative[cumulative.length - 1];
  const step = loopOptions.anchorSpacingM;
  for (let station = step; station < total - 1.5; station += step) {
    state.anchors.push(pointAtStation(chosen.closurePolyline, cumulative, station));
  }
  state.anchors.push(copyPoint(endpointA));
  state.closure = {
    method: 'water-outer-offset',
    waterId: water.id,
    waterName: water.name,
    offsetM: loopOptions.offsetM,
    direction: chosen.direction,
    closureLengthM: round(chosen.closureLength, 1),
    totalLengthM: round(polylineLength(state.samples), 1),
    minWaterDistanceM: round(chosen.minWaterDistance, 1),
    waterCrossings: 0,
    greenCrossings: 0,
    buildingCrossings: 0,
    selfIntersections: 0,
  };
  return state.closure;
}

// ---------------------------------------------------------------------------
// 端点吸附 / 补断点
// ---------------------------------------------------------------------------

function maxSnapGapForState(state, options) {
  if (state.isBridge) return options.bridgeSnapMaxGapM;
  const isPath = state.kind === 'path' || options.pathObjectTypes.includes(state.objectType) || state.widthM <= 4;
  return isPath ? options.pathSnapMaxGapM : options.snapMaxGapM;
}

function findEndpointBestConnection(state, endpoint, states, options) {
  const point = endpoint.point;
  const maxGap = maxSnapGapForState(state, options);
  const cosThreshold = Math.cos((options.parallelAngleDeg * Math.PI) / 180);
  let connected = null;
  const gapCandidates = [];
  for (const other of states) {
    if (other === state || other.id === state.id) continue;
    const otherHalf = other.widthM / 2;
    // 1) 端点已经落在目标道路路面内（基础宽度）。
    const distanceToCenter = distancePointToPolyline(point, other.samples);
    if (distanceToCenter <= otherHalf + 1e-3) {
      if (!connected) {
        connected = {
          other,
          gap: 0,
          connected: true,
          reason: 'inside-target-road',
          targetPoint: copyPoint(point),
          targetCenterPoint: projectPointOnPolyline(point, other.samples).point,
        };
      }
      continue;
    }
    // 2) 目标道路的端点已经落在本路路面内（如宽路与窄步道端头重叠），视为已连通。
    if (!other.closedLoop) {
      let matchedOtherEnd = null;
      let matchedOtherPoint = null;
      for (const otherEnd of ['start', 'end']) {
        const otherPoint = otherEnd === 'start' ? other.samples[0] : other.samples[other.samples.length - 1];
        if (distanceBetween(point, otherPoint) > maxGap + 12) continue;
        const otherDistance = distancePointToPolyline(otherPoint, state.samples);
        if (otherDistance <= state.widthM / 2 + options.snapToleranceM) {
          matchedOtherEnd = otherEnd;
          matchedOtherPoint = otherPoint;
          break;
        }
      }
      if (matchedOtherEnd) {
        if (!connected) {
          connected = {
            other,
            gap: 0,
            connected: true,
            reason: 'other-endpoint-touches-road',
            targetPoint: copyPoint(matchedOtherPoint),
            targetCenterPoint: projectPointOnPolyline(matchedOtherPoint, other.samples).point,
            otherEnd: matchedOtherEnd,
          };
        }
        continue;
      }
    }
    // 3) 边缘间距候选：计算目标道路路缘边界最近点（含端头封口边），并做语义过滤。
    const footprint = other.footprint || stateFootprint(other);
    const nearest = nearestPointOnRoadSurface(point, footprint);
    if (!nearest) continue;
    const gap = nearest.distance;
    if (gap > maxGap + 1e-6) continue;
    const projection = projectPointOnPolyline(nearest.point, other.samples);
    const targetGeometry = describeTargetGeometry(other, projection.point, projection);
    const sourceOutward = endpoint.outward;
    // 平行并排（如大道东西幅、并行步道）不横跨连接。
    const parallel = targetGeometry.outward
      ? sourceOutward.x * targetGeometry.outward.x + sourceOutward.z * targetGeometry.outward.z > cosThreshold
      : Math.abs(sourceOutward.x * targetGeometry.forward.x + sourceOutward.z * targetGeometry.forward.z) > cosThreshold;
    let blockedReason = null;
    if (parallel) {
      blockedReason = 'parallel-alongside';
    } else {
      // 目标方向应大致位于端点末端方向前方（避免把端点向后 hook 回已经走过的路段）。
      const toTarget = normalizeVector(nearest.point.x - point.x, nearest.point.z - point.z);
      const aheadDot = sourceOutward.x * toTarget.x + sourceOutward.z * toTarget.z;
      if (Math.hypot(nearest.point.x - point.x, nearest.point.z - point.z) > 1e-6 && aheadDot < options.minSnapAheadDot) {
        blockedReason = 'target-behind';
      }
    }
    let targetEndpointKey = null;
    if (!other.closedLoop) {
      if (targetGeometry.atEnd === 'start') targetEndpointKey = endpointKey(other, 'start');
      else if (targetGeometry.atEnd === 'end') targetEndpointKey = endpointKey(other, 'end');
    }
    gapCandidates.push({
      other,
      gap,
      connected: false,
      reason: 'edge-gap',
      blockedReason,
      targetPoint: copyPoint(nearest.point),
      targetCenterPoint: projection.point,
      targetStation: projection.station,
      targetProjection: projection,
      targetEndpointKey,
      nearest,
    });
  }
  if (connected) return connected;
  gapCandidates.sort((a, b) => a.gap - b.gap);
  const valid = gapCandidates.find(candidate => !candidate.blockedReason);
  if (valid) return valid;
  const nearest = gapCandidates[0] || null;
  if (!nearest) return null;
  // 4) 最近候选被判定为「并排 / 目标在端点后方」时，检查本路路身是否其实已经横穿目标道路
  //    （例如桥头起点在环岛步道内侧横穿步道、风雨长廊起点穿过公园北路）：若已相交则视为已连通，
  //    不制造回头小尾巴，也不误判另一个真正需要补断点的目标。
  const other = nearest.other;
  const otherHalf = other.widthM / 2;
  const source = state.samples;
  const forward = endpoint.end === 'start';
  const scanLimit = Math.min(maxGap + 10, state.isBridge ? 45 : 30);
  let scanned = 0;
  for (let index = 0; index < source.length; index += 1) {
    const sampleIndex = forward ? index : source.length - 1 - index;
    const sample = source[sampleIndex];
    if (index > 0) {
      scanned += distanceBetween(sample, source[forward ? sampleIndex - 1 : sampleIndex + 1]);
    }
    if (scanned > scanLimit) break;
    const sampleDistance = distancePointToPolyline(sample, other.samples);
    if (sampleDistance <= otherHalf + 0.25) {
      return {
        ...nearest,
        connected: true,
        reason: 'road-body-overlaps-target',
        gapBeforeM: nearest.gap,
        gap: 0,
        blockedReason: null,
        targetPoint: copyPoint(sample),
        targetCenterPoint: projectPointOnPolyline(sample, other.samples).point,
      };
    }
  }
  return nearest;
}

function describeTargetGeometry(other, targetCenterPoint, projection) {
  const curve = other.samples;
  const cumulative = cumulativeLengths(curve);
  const total = cumulative[cumulative.length - 1];
  const station = projection ? projection.station : projectPointOnPolyline(targetCenterPoint, curve, cumulative).station;
  const before = pointAtStation(curve, cumulative, Math.max(0, station - 2));
  const after = pointAtStation(curve, cumulative, Math.min(total, station + 2));
  const forward = normalizeVector(after.x - before.x, after.z - before.z);
  let atEnd = null;
  if (!other.closedLoop) {
    if (station <= 1.0) atEnd = 'start';
    else if (station >= total - 1.0) atEnd = 'end';
  }
  let outward = null;
  if (atEnd === 'start') {
    const inward = curve[Math.min(4, curve.length - 1)];
    outward = normalizeVector(curve[0].x - inward.x, curve[0].z - inward.z);
  } else if (atEnd === 'end') {
    const inward = curve[Math.max(0, curve.length - 5)];
    outward = normalizeVector(curve[curve.length - 1].x - inward.x, curve[curve.length - 1].z - inward.z);
  }
  return { station, forward, atEnd, outward, total };
}

function validateExtensionCurve(points, obstacles, options) {
  if (points.length < 2) return null;
  const badWater = polylineHitsObstacles(points, obstacles.water.map(item => item.polygon));
  if (badWater) return { type: 'water', obstacle: badWater };
  const badBuilding = polylineHitsObstacles(points, obstacles.buildings.map(item => item.polygon));
  if (badBuilding) return { type: 'building', obstacle: badBuilding };
  return null;
}

function applyEndpointExtension(state, sourceEnd, endpointInfo, candidate, obstacles, options, statesById) {
  const target = candidate.other;
  const point = endpointInfo.point;
  const targetPoint = candidate.targetPoint;
  const targetCenterPoint = candidate.targetCenterPoint;
  const gap = candidate.gap;
  const event = {
    roadId: state.id,
    roadName: state.name,
    end: sourceEnd,
    targetRoadId: target.id,
    targetRoadName: target.name,
    gapM: round(gap, 2),
    gapBeforeM: round(gap, 2),
    mode: null,
    targetPoint: { x: round(targetPoint.x, 3), z: round(targetPoint.z, 3) },
    warning: null,
  };

  if (candidate.connected) {
    event.mode = 'already-connected';
    event.reason = candidate.reason;
    state.snapEvents.push(event);
    return event;
  }

  const targetGeometry = describeTargetGeometry(target, targetCenterPoint, candidate.targetProjection);
  const sourceOutward = endpointInfo.outward;
  const cosThreshold = Math.cos((options.parallelAngleDeg * Math.PI) / 180);
  // 平行并排（如南门大道东西幅两条车行道）不横跨连接：
  // 目标最近点是端点时，若双方端点都朝同一方向延伸（并排），跳过；
  // 目标是路段中部时，若本路末端方向与目标走向几乎平行，也跳过。
  if (targetGeometry.outward) {
    const dot = sourceOutward.x * targetGeometry.outward.x + sourceOutward.z * targetGeometry.outward.z;
    if (dot > cosThreshold) {
      event.mode = 'skipped';
      event.warning = 'parallel-alongside';
      state.snapEvents.push(event);
      return event;
    }
  } else {
    const dot = Math.abs(sourceOutward.x * targetGeometry.forward.x + sourceOutward.z * targetGeometry.forward.z);
    if (dot > cosThreshold) {
      event.mode = 'skipped';
      event.warning = 'parallel-to-target-road';
      state.snapEvents.push(event);
      return event;
    }
  }

  // 目标端切向：指向目标中心线（进入目标路面方向），避免连接线尾端生硬。
  let endTangent = normalizeVector(targetCenterPoint.x - targetPoint.x, targetCenterPoint.z - targetPoint.z);
  if (Math.hypot(targetCenterPoint.x - targetPoint.x, targetCenterPoint.z - targetPoint.z) < 0.05) {
    endTangent = targetGeometry.forward;
  }

  if (gap <= options.tinySnapMaxGapM) {
    // 极短间隙：直接把端点移到目标路缘（避免产生 <1m 的碎控制点）。
    const lastSegmentCheck = sourceEnd === 'start'
      ? [targetPoint, state.samples[Math.min(1, state.samples.length - 1)]]
      : [state.samples[Math.max(0, state.samples.length - 2)], targetPoint];
    const conflict = validateExtensionCurve(lastSegmentCheck, obstacles, options);
    if (conflict) {
      event.mode = 'skipped';
      event.warning = 'conflict-' + conflict.type;
      state.snapEvents.push(event);
      return event;
    }
    if (sourceEnd === 'start') state.samples[0] = copyPoint(targetPoint);
    else state.samples[state.samples.length - 1] = copyPoint(targetPoint);
    state.anchors.push(copyPoint(targetPoint));
    event.mode = 'nudged';
    state.snapEvents.push(event);
    return event;
  }

  // 平滑延伸：Hermite 曲线（起点切向=原末端方向，终点切向=进入目标路面方向）。
  let connector = sampleCubicHermite({
    from: point,
    to: targetPoint,
    startTangent: sourceOutward,
    endTangent,
    tensionStart: options.extensionTension,
    tensionEnd: options.extensionTension,
    spacing: 1.5,
  });
  let conflict = validateExtensionCurve([point, ...connector], obstacles, options);
  if (conflict) {
    // 退化尝试：直线连接，仍冲突则记录警告不强行连接。
    const straight = densifyPolyline([point, targetPoint], 2);
    const straightConflict = validateExtensionCurve(straight, obstacles, options);
    if (straightConflict) {
      event.mode = 'skipped';
      event.warning = 'conflict-' + straightConflict.type;
      state.snapEvents.push(event);
      return event;
    }
    connector = straight.slice(1);
  }

  if (sourceEnd === 'start') {
    // 起点延伸：connector 是 E -> T 的采样点（含 T），反转后 T 在前、接回原起点 E。
    const extensionPoints = connector.slice().reverse();
    state.samples = [...extensionPoints, ...state.samples];
    // 锚点：按约 3.5m 间隔补在被延伸的起始段。
    const chain = [targetPoint, ...connector.slice(0, -1).reverse()];
    const chainCumulative = cumulativeLengths(chain);
    const total = chainCumulative[chainCumulative.length - 1];
    for (let station = options.extensionAnchorSpacingM; station < total - 1; station += options.extensionAnchorSpacingM) {
      state.anchors.push(pointAtStation(chain, chainCumulative, station));
    }
    state.anchors.push(copyPoint(targetPoint));
  } else {
    state.samples = [...state.samples, ...connector];
    const chain = [point, ...connector];
    const chainCumulative = cumulativeLengths(chain);
    const total = chainCumulative[chainCumulative.length - 1];
    for (let station = options.extensionAnchorSpacingM; station < total - 1; station += options.extensionAnchorSpacingM) {
      state.anchors.push(pointAtStation(chain, chainCumulative, station));
    }
    state.anchors.push(copyPoint(targetPoint));
  }
  event.mode = 'extended';
  event.addedLengthM = round(polylineLength([point, ...connector]) - gap, 2);
  event.extensionLengthM = round(polylineLength([point, ...connector]), 2);
  event.targetAtEnd = targetGeometry.atEnd;
  state.snapEvents.push(event);
  // 记录目标路口的投影位置，供后续路口识别/报告使用。
  if (statesById) {
    const targetState = statesById.get(target.id);
    if (targetState) {
      targetState.snapEvents.push({
        roadId: targetState.id,
        roadName: targetState.name,
        end: targetGeometry.atEnd || 'side',
        targetRoadId: state.id,
        targetRoadName: state.name,
        gapM: 0,
        gapBeforeM: round(Number.isFinite(candidate.gapBeforeM) ? candidate.gapBeforeM : candidate.gap, 2),
        mode: 'connected-by-peer',
        targetPoint: { x: round(targetCenterPoint.x, 3), z: round(targetCenterPoint.z, 3) },
        warning: null,
      });
    }
  }
  return event;
}

function planAndApplyEndpointSnapping(states, obstacles, options) {
  const statesById = new Map(states.map(state => [state.id, state]));
  // 记录当前路缘（闭合环使用闭合后的几何；闭合环端点不再参与吸附）。
  for (const state of states) {
    state.footprint = stateFootprint(state);
  }
  const endpoints = [];
  for (const state of states) {
    if (state.closedLoop) continue;
    for (const end of ['start', 'end']) {
      endpoints.push({
        state,
        end,
        info: endpointOutwardTangent(state, end),
        key: endpointKey(state, end),
      });
    }
  }
  // 对每个端点找最近可连接道路。
  for (const endpoint of endpoints) {
    endpoint.best = findEndpointBestConnection(endpoint.state, { ...endpoint.info, end: endpoint.end }, states, options);
    if (endpoint.best && endpoint.best.blockedReason) {
      endpoint.state.snapEvents.push({
        roadId: endpoint.state.id,
        roadName: endpoint.state.name,
        end: endpoint.end,
        targetRoadId: endpoint.best.other.id,
        targetRoadName: endpoint.best.other.name,
        gapM: round(endpoint.best.gap, 2),
        gapBeforeM: round(endpoint.best.gap, 2),
        mode: 'skipped',
        warning: endpoint.best.blockedReason,
        targetPoint: { x: round(endpoint.best.targetPoint.x, 3), z: round(endpoint.best.targetPoint.z, 3) },
      });
      endpoint.best = null;
      continue;
    }
    if (endpoint.best && endpoint.best.connected) {
      const other = endpoint.best.other;
      const targetGeometry = endpoint.best.otherEnd
        ? { atEnd: endpoint.best.otherEnd }
        : describeTargetGeometry(other, endpoint.best.targetCenterPoint, null);
      // 记录 peer 端点 key（若目标接触点是目标端点）。
      if (endpoint.best.otherEnd) {
        endpoint.best.targetEndpointKey = endpointKey(other, endpoint.best.otherEnd);
      } else if (targetGeometry.atEnd && endpoint.best.targetProjection) {
        endpoint.best.targetEndpointKey = endpointKey(other, targetGeometry.atEnd);
      }
      // 已连通事件直接记录到本路状态。
      endpoint.state.snapEvents.push({
        roadId: endpoint.state.id,
        roadName: endpoint.state.name,
        end: endpoint.end,
        targetRoadId: other.id,
        targetRoadName: other.name,
        gapM: 0,
        gapBeforeM: round(Number.isFinite(endpoint.best.gapBeforeM) ? endpoint.best.gapBeforeM : 0, 2),
        mode: 'already-connected',
        reason: endpoint.best.reason,
        targetPoint: { x: round(endpoint.best.targetPoint.x, 3), z: round(endpoint.best.targetPoint.z, 3) },
        warning: null,
      });
    }
  }

  // 互相把对方端点当作最近目标（如剧院东步道起点 ↔ 南门大道西幅北端）：只延伸 gap 较小的一侧。
  const endpointByKey = new Map(endpoints.map(endpoint => [endpoint.key, endpoint]));
  const resolved = new Set();
  const toExtend = [];
  for (const endpoint of endpoints) {
    if (resolved.has(endpoint.key)) continue;
    const best = endpoint.best;
    if (!best || best.connected) continue;
    const peerKey = best.targetEndpointKey;
    const peer = peerKey ? endpointByKey.get(peerKey) : null;
    if (peer && peer.best && !peer.best.connected && peer.best.targetEndpointKey === endpoint.key) {
      // 互相指向：选择延伸代价更小的一侧；相等时优先非桥/步道。
      let chosen = endpoint;
      let other = peer;
      const gapA = endpoint.best.gap;
      const gapB = peer.best.gap;
      if (gapB < gapA - 1e-6) {
        chosen = peer;
        other = endpoint;
      } else if (Math.abs(gapB - gapA) <= 1e-6) {
        if (chosen.state.isBridge && !other.state.isBridge) {
          chosen = peer;
          other = endpoint;
        }
      }
      resolved.add(chosen.key);
      resolved.add(other.key);
      toExtend.push(chosen);
      // 对端道路的 connected-by-peer 事件由 applyEndpointExtension 在延伸成功时记录，
      // 避免延伸因冲突被跳过时误报为已连通。
      continue;
    }
    resolved.add(endpoint.key);
    toExtend.push(endpoint);
  }

  toExtend.sort((a, b) => a.best.gap - b.best.gap);
  for (const endpoint of toExtend) {
    if (!endpoint.best) continue;
    applyEndpointExtension(endpoint.state, endpoint.end, endpoint.info, endpoint.best, obstacles, options, statesById);
  }
}

// ---------------------------------------------------------------------------
// 路口识别与逐点宽度
// ---------------------------------------------------------------------------

function roadBoostForState(state, options) {
  if (state.isBridge) return { boost: 0, transitionM: 0 };
  let boost = options.widthBoostByKind[state.kind];
  if (!Number.isFinite(boost)) {
    boost = state.widthM >= 8 ? 0.15 : state.widthM >= 3.5 ? 0.2 : 0.15;
  }
  boost = clamp(boost, 0, options.maxWidthMultiplier - 1);
  const transitionM = clamp(state.widthM * options.transitionWidthFactor, options.transitionMinM, options.transitionMaxM);
  return { boost, transitionM };
}

function addJunctionEntry(entries, station, roadId, type, position) {
  entries.push({ station, roadId, type, position: copyPoint(position) });
}

function isNearCurveEndpoint(point, curve, tolerance = 0.05) {
  return distanceBetween(point, curve[0]) <= tolerance
    || distanceBetween(point, curve[curve.length - 1]) <= tolerance;
}

function detectJunctions(states, options) {
  for (const state of states) {
    state.curve = densifyPolyline(state.samples, options.maxSampleSpacingM);
    state.curveCumulative = cumulativeLengths(state.curve);
    state.curveLength = state.curveCumulative[state.curveCumulative.length - 1];
    state.bbox = bboxOfPoints(state.curve);
    state.rawJunctions = [];
  }
  const stateById = new Map(states.map(state => [state.id, state]));

  // 1) 中心线交叉（十字 / T 型穿过路身）
  for (let firstIndex = 0; firstIndex < states.length; firstIndex += 1) {
    for (let secondIndex = firstIndex + 1; secondIndex < states.length; secondIndex += 1) {
      const first = states[firstIndex];
      const second = states[secondIndex];
      if (!bboxesOverlap(first.bbox, second.bbox, 1)) continue;
      for (let i = 1; i < first.curve.length; i += 1) {
        const a = first.curve[i - 1];
        const b = first.curve[i];
        const segBbox = {
          minX: Math.min(a.x, b.x),
          maxX: Math.max(a.x, b.x),
          minZ: Math.min(a.z, b.z),
          maxZ: Math.max(a.z, b.z),
        };
        if (!bboxesOverlap(segBbox, second.bbox, 0)) continue;
        for (let j = 1; j < second.curve.length; j += 1) {
          const c = second.curve[j - 1];
          const d = second.curve[j];
          if (Math.min(c.x, d.x) > segBbox.maxX || Math.max(c.x, d.x) < segBbox.minX) continue;
          if (Math.min(c.z, d.z) > segBbox.maxZ || Math.max(c.z, d.z) < segBbox.minZ) continue;
          // 允许交点在采样顶点上（加密后交点常恰好落在顶点）；端点接触交给后面的端点识别。
          const intersection = segmentIntersection(a, b, c, d);
          if (!intersection) continue;
          if (isNearCurveEndpoint(intersection, first.curve) || isNearCurveEndpoint(intersection, second.curve)) continue;
          const firstSegLen = distanceBetween(a, b);
          const secondSegLen = distanceBetween(c, d);
          const firstStation = first.curveCumulative[i - 1] + firstSegLen * intersection.t;
          const secondStation = second.curveCumulative[j - 1] + secondSegLen * intersection.u;
          addJunctionEntry(first.rawJunctions, firstStation, second.id, 'crossing', intersection);
          addJunctionEntry(second.rawJunctions, secondStation, first.id, 'crossing', intersection);
        }
      }
    }
  }

  // 2) 端点接触（端点落在另一条路的基础宽度路面内或距路缘 <= contactToleranceM）
  for (const state of states) {
    if (state.closedLoop) continue;
    const endpointStations = [
      { end: 'start', station: 0, point: state.curve[0] },
      { end: 'end', station: state.curveLength, point: state.curve[state.curve.length - 1] },
    ];
    for (const endpoint of endpointStations) {
      for (const other of states) {
        if (other.id === state.id) continue;
        const distanceToOther = distancePointToPolyline(endpoint.point, other.curve);
        if (distanceToOther > other.widthM / 2 + options.contactToleranceM) continue;
        const projection = projectPointOnPolyline(endpoint.point, other.curve, other.curveCumulative);
        addJunctionEntry(other.rawJunctions, projection.station, state.id, 'endpoint', endpoint.point);
        addJunctionEntry(state.rawJunctions, endpoint.station, other.id, 'endpoint', endpoint.point);
      }
    }
  }

  // 3) 聚合每个道路路口（合并 2m 内由多条路带来的同处路口；闭合环首尾相接）
  for (const state of states) {
    const entries = state.rawJunctions.slice().sort((a, b) => a.station - b.station);
    const clusters = [];
    for (const entry of entries) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(entry.station - last.station) <= options.junctionMergeM) {
        last.stations.push(entry.station);
        last.roadIds.add(entry.roadId);
        last.types.add(entry.type);
        last.station = last.stations.reduce((sum, value) => sum + value, 0) / last.stations.length;
      } else {
        clusters.push({
          station: entry.station,
          stations: [entry.station],
          roadIds: new Set([entry.roadId]),
          types: new Set([entry.type]),
          position: entry.position,
        });
      }
    }
    // 闭合环：首尾两端（0 与 total 附近）视为同一路口。
    if (state.closedLoop && clusters.length > 1) {
      const first = clusters[0];
      const last = clusters[clusters.length - 1];
      const wrapDistance = first.station + (state.curveLength - last.station);
      if (wrapDistance <= options.junctionMergeM * 2) {
        first.roadIds = new Set([...first.roadIds, ...last.roadIds]);
        first.types = new Set([...first.types, ...last.types]);
        first.stations = [...first.stations, ...last.stations];
        if (first.station > state.curveLength / 2) first.station -= state.curveLength;
        first.station = 0;
        clusters.pop();
      }
    }
    state.junctions = clusters.map(cluster => ({
      // 只有闭合环路才把首尾接缝处的 station 归一到 [0, total)；开放道路端点不能取模，
      // 否则落在终点的路口（station == total）会被错误折回起点。
      station: state.closedLoop
        ? ((cluster.station % state.curveLength) + state.curveLength) % state.curveLength
        : clamp(cluster.station, 0, state.curveLength),
      roadIds: Array.from(cluster.roadIds).sort(),
      types: Array.from(cluster.types).sort(),
      position: cluster.position,
      withNames: Array.from(cluster.roadIds).sort().map(id => stateById.get(id)?.name || id),
    }));
  }
}

function widthBoostFactorAt(state, station, junctions, boost, transitionM, options) {
  if (!(boost > 0) || !junctions.length || !(transitionM > 0)) return 1;
  const total = state.curveLength;
  let factor = 1;
  for (const junction of junctions) {
    let delta = Math.abs(station - junction.station);
    if (state.closedLoop) delta = Math.min(delta, Math.abs(total - delta));
    if (delta >= transitionM) continue;
    const t = delta / transitionM;
    const smooth = t * t * (3 - 2 * t);
    const candidate = 1 + boost * (1 - smooth);
    if (candidate > factor) factor = candidate;
  }
  return Math.min(factor, options.maxWidthMultiplier);
}

function computeControlStations(state, junctionInfo, profile, options) {
  const total = state.curveLength;
  const closed = state.closedLoop;
  const candidates = [];
  const push = (station, priority, kind) => {
    if (!Number.isFinite(station)) return;
    candidates.push({ station, priority, kind });
  };
  push(0, 1000, 'start');
  push(total, 1000, 'end');
  for (const anchor of state.anchors) {
    if (!isFinitePoint(anchor)) continue;
    const projection = projectPointOnPolyline(anchor, state.curve, state.curveCumulative);
    let station = projection.station;
    if (closed) station = ((station % total) + total) % total;
    push(station, 100, 'anchor');
  }
  const { boost, transitionM } = profile;
  if (boost > 0 && transitionM > 0) {
    for (const junction of state.junctions) {
      const base = junction.station;
      const offsets = [
        [0, 400, 'junction'],
        [-transitionM / 2, 300, 'transition'],
        [transitionM / 2, 300, 'transition'],
        [-transitionM, 200, 'transition'],
        [transitionM, 200, 'transition'],
      ];
      for (const [offset, priority, kind] of offsets) {
        let station = base + offset;
        if (closed) {
          station = ((station % total) + total) % total;
          // 靠近接缝的过渡点并入接缝（由接缝处统一取宽度，闭合后两侧对称）。
          if (station > total - options.minControlSpacingM * 0.5 || station <= options.minControlSpacingM * 0.5 - 1e-9) {
            if (kind === 'junction' && Math.abs(offset) < 1e-6 && Math.abs(base) < 1e-6) station = 0;
            else if (Math.abs(base) < 1e-6 || Math.abs(base - total) < 1e-6) station = offset < 0 ? total : 0;
            else continue;
          }
        } else {
          station = clamp(station, 0, total);
        }
        push(station, priority, kind);
      }
    }
  }
  candidates.sort((a, b) => b.priority - a.priority || a.station - b.station);
  const kept = [];
  const minSpacing = options.minControlSpacingM;
  for (const candidate of candidates) {
    let tooClose = false;
    for (const existing of kept) {
      let delta = Math.abs(existing.station - candidate.station);
      if (closed) {
        const bothSeams = (existing.kind === 'start' || existing.kind === 'end')
          && (candidate.kind === 'start' || candidate.kind === 'end');
        if (bothSeams) continue;
        delta = Math.min(delta, total - delta);
      }
      if (delta < minSpacing - 1e-9) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) kept.push(candidate);
  }
  kept.sort((a, b) => a.station - b.station);
  if (!kept.some(item => item.station === 0)) kept.unshift({ station: 0, priority: 1000, kind: 'start' });
  if (!kept.some(item => item.station === total)) kept.push({ station: total, priority: 1000, kind: 'end' });
  kept.sort((a, b) => a.station - b.station);
  return kept;
}

function buildWidthProfileForState(state, options) {
  const { boost, transitionM } = roadBoostForState(state, options);
  return {
    boost,
    transitionM,
    factorAt(station) {
      return widthBoostFactorAt(state, station, state.junctions, boost, transitionM, options);
    },
    expectedMaxWidthM: round(state.widthM * Math.min(1 + boost, options.maxWidthMultiplier), 3),
  };
}

// ---------------------------------------------------------------------------
// 结果组装与校验
// ---------------------------------------------------------------------------

function recipeHasRelayoutMarker(recipe) {
  return Number(recipe?.relayoutVersion) === ROAD_RELAYOUT_VERSION;
}

function updateInstanceInfoLength(info, newLength) {
  const nextInfo = info ? cloneJson(info) : info;
  if (nextInfo && nextInfo.metrics && typeof nextInfo.metrics === 'object') {
    nextInfo.metrics.lengthM = round(newLength, 1);
  }
  return nextInfo;
}

function buildRoadRecipe(state, controlLocal, samplesLocal, widthProfile, footprintLocal) {
  const recipe = cloneJson(state.recipe);
  delete recipe.featureId;
  delete recipe.name;
  delete recipe.position;
  delete recipe.widthProfile;
  recipe.kind = 'road';
  recipe.objectType = state.objectType;
  recipe.isBridge = state.isBridge;
  recipe.widthM = state.widthM;
  recipe.samples = samplesLocal;
  recipe.controlPoints = controlLocal;
  recipe.widthProfile = widthProfile;
  recipe.footprint = footprintLocal;
  recipe.relayoutVersion = ROAD_RELAYOUT_VERSION;
  return recipe;
}

function computeFootprintLocal(state, samplesWorld, sampleHalfWidths, position) {
  const footprint = footprintFromCenterline(samplesWorld, sampleHalfWidths);
  return footprint.polygon.map(point => ({
    x: round(point.x - position.x, 3),
    z: round(point.z - position.z, 3),
  }));
}

function buildFeatureGeometry(footprintLocal, position) {
  const xs = footprintLocal.map(point => point.x);
  const zs = footprintLocal.map(point => point.z);
  return {
    footprintLocal,
    center: { x: round(position.x, 4), y: 0, z: round(position.z, 4) },
    rotationY: 0,
    size: {
      width: Math.max(0.01, round(Math.max(...xs) - Math.min(...xs), 3)),
      depth: Math.max(0.01, round(Math.max(...zs) - Math.min(...zs), 3)),
      height: 0.3,
      wallHeight: 0.3,
      floors: 1,
    },
  };
}

function countConnectedEndpoints(states, options, { original = false } = {}) {
  let connected = 0;
  let total = 0;
  for (const state of states) {
    if (state.closedLoop && !original) continue;
    if (state.closure && original) {
      // 要闭合的环岛步道端点不计入「改善前」连通率（其闭合单独统计）。
      continue;
    }
    const points = original ? state.originalSamplesWorld : state.samples;
    const widthM = state.widthM;
    for (const end of ['start', 'end']) {
      const point = end === 'start' ? points[0] : points[points.length - 1];
      total += 1;
      let touching = false;
      for (const other of states) {
        if (other.id === state.id) continue;
        const otherPoints = original ? other.originalSamplesWorld : other.samples;
        const distance = distancePointToPolyline(point, otherPoints);
        if (distance <= other.widthM / 2 + options.contactToleranceM) {
          touching = true;
          break;
        }
      }
      if (touching) connected += 1;
    }
  }
  return { connected, total };
}

function collectDeadEnds(states, options) {
  const deadEnds = [];
  for (const state of states) {
    if (state.closedLoop) continue;
    for (const end of ['start', 'end']) {
      const point = end === 'start' ? state.curve[0] : state.curve[state.curve.length - 1];
      const handledEvent = state.snapEvents.find(event => event.roadId === state.id
        && event.end === end
        && ['extended', 'nudged', 'connected-by-peer', 'already-connected'].includes(event.mode));
      if (handledEvent) continue;
      const endpointStation = end === 'start' ? 0 : state.curveLength;
      const junctionAtEnd = state.junctions.some(junction => {
        let delta = Math.abs(junction.station - endpointStation);
        if (state.closedLoop) delta = Math.min(delta, Math.abs(state.curveLength - delta));
        return delta <= Math.max(options.junctionMergeM, 2.5);
      });
      if (junctionAtEnd) continue;
      let nearest = null;
      for (const other of states) {
        if (other.id === state.id) continue;
        const distance = distancePointToPolyline(point, other.curve);
        const gap = Math.max(0, distance - other.widthM / 2);
        if (!nearest || gap < nearest.gap) {
          nearest = { other, gap };
        }
      }
      const connected = nearest && distancePointToPolyline(point, nearest.other.curve) <= nearest.other.widthM / 2 + options.contactToleranceM;
      if (connected) continue;
      const snapEvent = state.snapEvents.find(event => event.end === end);
      deadEnds.push({
        roadId: state.id,
        roadName: state.name,
        end,
        point: { x: round(point.x, 1), z: round(point.z, 1) },
        nearestRoadId: nearest?.other.id || null,
        nearestRoadName: nearest?.other.name || null,
        nearestEdgeGapM: nearest ? round(nearest.gap, 1) : null,
        reason: snapEvent?.mode === 'skipped'
          ? (snapEvent.warning || 'skipped')
          : (nearest && nearest.gap <= maxSnapGapForState(state, options) ? 'within-threshold-but-not-snapped' : 'gap-beyond-threshold'),
      });
    }
  }
  return deadEnds;
}

function findRoadModels(snapshot, assetMap) {
  const result = [];
  const models = Array.isArray(snapshot?.models) ? snapshot.models : [];
  for (const model of models) {
    if (!model || typeof model !== 'object') continue;
    const assetId = model.assetRef?.assetId ? String(model.assetRef.assetId) : null;
    if (!assetId) continue;
    const asset = assetMap.get(assetId);
    if (!asset) {
      if (model.info?.featureType === 'road') {
        throw new Error('道路实例引用的资产不在输入资产数据中：' + String(model.id || '') + ' -> ' + assetId);
      }
      continue;
    }
    if (isRoadRecipeAsset(asset) || model.info?.featureType === 'road') {
      if (!isRoadRecipeAsset(asset)) {
        throw new Error('道路实例引用的不是有效 recipe 道路资产：' + String(model.id || '') + ' -> ' + assetId);
      }
      result.push({ model, asset });
    }
  }
  return result;
}

function buildAssetsManifest(models, newAssetsById, assetMap, oldManifest) {
  const byId = new Map();
  const oldById = new Map((Array.isArray(oldManifest) ? oldManifest : []).map(entry => [String(entry.assetId), entry]));
  for (const model of models) {
    const ref = model?.assetRef;
    if (!ref?.assetId) continue;
    const assetId = String(ref.assetId);
    const hash = String(ref.hash || '');
    const version = Number.isFinite(Number(ref.version)) && Number(ref.version) > 0 ? Math.floor(Number(ref.version)) : 1;
    const existing = byId.get(assetId);
    if (existing) {
      if (existing.hash !== hash) throw new Error('资产引用哈希不一致：' + assetId);
      continue;
    }
    const assetType = newAssetsById.get(assetId)?.assetType
      || assetMap.get(assetId)?.assetType
      || oldById.get(assetId)?.assetType
      || undefined;
    byId.set(assetId, { assetId, hash, version, ...(assetType ? { assetType } : {}) });
  }
  return Array.from(byId.values()).sort((a, b) => a.assetId.localeCompare(b.assetId));
}

function buildRoadReport(state, context) {
  const {
    baseWidthM, widthProfile, controlPointsLocal, samplesLocal, worldSamples, oldLength, newLength,
    newAsset, oldAssetId, junctions, profile, deadEnds, connectivity,
  } = context;
  const widthMin = Math.min(...widthProfile);
  const widthMax = Math.max(...widthProfile);
  const oldControlCount = state.originalControlWorld.length;
  return {
    id: state.id,
    featureId: state.featureId,
    name: state.name,
    kind: state.kind,
    objectType: state.objectType,
    isBridge: state.isBridge,
    oldAssetId,
    newAssetId: newAsset.assetId,
    newAssetHash: newAsset.hash,
    baseWidthM,
    widthRangeM: [round(widthMin, 3), round(widthMax, 3)],
    maxWidthMultiplier: round(widthMax / baseWidthM, 3),
    widthBoost: round(profile.boost, 3),
    transitionLengthM: round(profile.transitionM, 2),
    oldLengthM: round(oldLength, 1),
    newLengthM: round(newLength, 1),
    lengthDeltaM: round(newLength - oldLength, 1),
    oldControlPointCount: oldControlCount,
    newControlPointCount: controlPointsLocal.length,
    oldSampleCount: state.rawSampleCount,
    newSampleCount: samplesLocal.length,
    removedDuplicateSamples: state.removedDuplicateSamples,
    closedLoop: state.closedLoop,
    closure: state.closure,
    junctions: junctions.map(junction => ({
      stationM: round(junction.station, 1),
      roadIds: junction.roadIds,
      roadNames: junction.withNames,
      types: junction.types,
      widenedToM: profile.boost > 0
        ? round(baseWidthM * Math.min(1 + profile.boost, context.options.maxWidthMultiplier), 3)
        : round(baseWidthM, 3),
    })),
    snappedEndpoints: state.snapEvents,
    deadEnds: deadEnds.filter(item => item.roadId === state.id),
    connectivity,
    warnings: state.warnings,
    worldLengthM: round(polylineLength(worldSamples), 2),
  };
}

/**
 * 纯函数：对快照中的道路实例做重铺规整，返回新快照、新资产、报告与校验结果。
 * 不改入参对象。
 */
function relayoutSnapshotRoads({ snapshot, assetsById, options: rawOptions = {} } = {}) {
  const options = normalizeOptions(rawOptions);
  if (!snapshot || !Array.isArray(snapshot.models)) throw new Error('缺少有效的发布快照（需包含 models 数组）');
  const assetMap = toAssetMap(assetsById);
  const roadEntries = findRoadModels(snapshot, assetMap);
  const bytesBefore = Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
  if (!roadEntries.length) {
    return {
      alreadyRelayout: true,
      snapshot,
      assets: [],
      plan: { roads: [], warnings: [], keptDeadEnds: [], closedLoops: [], snappedEndpoints: [] },
      stats: {
        alreadyRelayout: true,
        roadInstanceCount: 0,
        assetCount: 0,
        snapshotBytesBefore: bytesBefore,
        snapshotBytesAfter: bytesBefore,
      },
      validation: { ok: true, errors: [], warnings: [] },
      warnings: [],
    };
  }
  const marked = roadEntries.filter(entry => recipeHasRelayoutMarker(entry.asset.payload.recipe));
  if (marked.length === roadEntries.length) {
    return {
      alreadyRelayout: true,
      snapshot,
      assets: [],
      plan: { roads: [], warnings: [], keptDeadEnds: [], closedLoops: [], snappedEndpoints: [] },
      stats: {
        alreadyRelayout: true,
        roadInstanceCount: roadEntries.length,
        assetCount: 0,
        snapshotBytesBefore: bytesBefore,
        snapshotBytesAfter: bytesBefore,
      },
      validation: { ok: true, errors: [], warnings: [] },
      warnings: [],
    };
  }
  if (marked.length > 0) {
    throw new Error(
      '道路资产处于混合重铺状态（部分已重铺 ' + marked.length + ' / 共 ' + roadEntries.length + '），请先核对快照与资产数据后再执行',
    );
  }

  const states = roadEntries.map(({ model, asset }) => buildRoadState(model, asset, options));
  const statesById = new Map(states.map(state => [state.id, state]));
  const obstacles = collectObstacles(snapshot, assetMap);
  const warnings = [];

  // 1) 环岛/环湖步道闭合
  for (const state of states) {
    if (!shouldCloseLoop(state, options)) continue;
    try {
      const closure = planAndApplyLoopClosure(state, obstacles, options);
      if (!closure) warnings.push(state.id + '：' + (state.warnings[state.warnings.length - 1] || '环岛步道未能闭合'));
    } catch (error) {
      state.warnings.push('环岛步道闭合异常：' + (error?.message || error));
      warnings.push(state.id + '：' + state.warnings[state.warnings.length - 1]);
    }
  }

  // 2) 端点吸附 / 补断点（闭合环端点不参与）
  planAndApplyEndpointSnapping(states, obstacles, options);

  // 3) 最终中心线加密、路口识别
  detectJunctions(states, options);

  // 4) 逐道路生成控制点宽度、新 recipe、资产与新实例
  const newAssets = new Map();
  const reports = [];
  const newModels = [];
  const roadStateById = new Map(states.map(state => [state.id, state]));
  for (const model of snapshot.models) {
    const state = roadStateById.get(String(model.id || ''));
    if (!state) {
      newModels.push(model);
      continue;
    }
    const profile = buildWidthProfileForState(state, options);
    const stations = computeControlStations(state, { boost: profile.boost, transitionM: profile.transitionM }, profile, options);
    const controlWorld = [];
    const widthProfile = [];
    for (const item of stations) {
      const point = pointAtStation(state.curve, state.curveCumulative, item.station);
      controlWorld.push(point);
      // 路口中心若因距端点/已有控制点过近被合并进当前控制点，当前控制点取路口峰值宽度，
      // 保证 widthProfile 峰值与规则一致（近路口处实际加宽比例不打折）。
      let widthValue = state.widthM * profile.factorAt(item.station);
      if (profile.boost > 0) {
        for (const junction of state.junctions) {
          let delta = Math.abs(item.station - junction.station);
          if (state.closedLoop) delta = Math.min(delta, state.curveLength - delta);
          if (delta < options.minControlSpacingM - 1e-9) {
            widthValue = Math.max(widthValue, state.widthM * profile.factorAt(junction.station));
          }
        }
      }
      widthProfile.push(round(widthValue, 3));
    }
    if (state.closedLoop) {
      controlWorld[controlWorld.length - 1] = copyPoint(controlWorld[0]);
      widthProfile[widthProfile.length - 1] = widthProfile[0];
    }
    // 保证控制点相邻间距 >= 1m（校验后再生成局部坐标）。
    for (let index = 1; index < controlWorld.length; index += 1) {
      const spacing = distanceBetween(controlWorld[index - 1], controlWorld[index]);
      if (spacing < 0.999) {
        state.warnings.push('控制点间距不足 1m（' + round(spacing, 3) + 'm），已保留并记录警告');
      }
    }
    const sampleHalfWidths = state.curveCumulative.map(station => (
      state.widthM * profile.factorAt(station) / 2
    ));
    const footprintLocal = computeFootprintLocal(state, state.curve, sampleHalfWidths, state.position);
    const controlLocal = controlWorld.map(point => ({
      x: round(point.x - state.position.x, 3),
      z: round(point.z - state.position.z, 3),
    }));
    const samplesLocal = state.curve.map(point => ({
      x: round(point.x - state.position.x, 3),
      z: round(point.z - state.position.z, 3),
    }));
    if (state.closedLoop) {
      controlLocal[controlLocal.length - 1] = { ...controlLocal[0] };
      samplesLocal[samplesLocal.length - 1] = { ...samplesLocal[0] };
    }
    const recipe = buildRoadRecipe(state, controlLocal, samplesLocal, widthProfile, footprintLocal);
    const metadata = {
      ...cloneJson(state.asset.metadata || {}),
      recipeKind: 'road',
      objectType: state.objectType,
      isBridge: state.isBridge,
      typeLabel: state.recipe.typeLabel || (state.isBridge ? '道路（桥）' : '道路'),
      featureType: 'road',
      featureGeometry: buildFeatureGeometry(footprintLocal, state.position),
      roadRelayout: {
        version: ROAD_RELAYOUT_VERSION,
        baseWidthM: state.widthM,
        widthRangeM: [Math.min(...widthProfile), Math.max(...widthProfile)],
        maxWidthMultiplier: round(Math.max(...widthProfile) / state.widthM, 3),
        junctionCount: state.junctions.length,
        closedLoop: state.closedLoop,
      },
    };
    const assetRecord = migrationLib.buildAssetRecord({
      assetType: 'recipe',
      payload: { recipeKind: 'road', recipe },
      metadata,
    });
    const existingRecord = newAssets.get(assetRecord.assetId);
    if (existingRecord && existingRecord.hash !== assetRecord.hash) {
      throw new Error('同一道路资产 ID 出现不一致哈希：' + assetRecord.assetId);
    }
    if (!existingRecord) newAssets.set(assetRecord.assetId, assetRecord);

    const newModel = cloneJson(model);
    newModel.assetRef = { assetId: assetRecord.assetId, hash: assetRecord.hash, version: assetRecord.version };
    newModel.info = updateInstanceInfoLength(model.info, polylineLength(state.curve));
    newModels.push(newModel);

    state.profileName = 'widthProfile';
    state.newAsset = assetRecord;
    state.widthProfile = widthProfile;
    state.controlLocal = controlLocal;
    state.samplesLocal = samplesLocal;
    state.footprintLocal = footprintLocal;
    state.profile = profile;
  }

  const deadEnds = collectDeadEnds(states, options);
  const connectivityBefore = countConnectedEndpoints(states, options, { original: true });
  const connectivityAfter = countConnectedEndpoints(states, options, { original: false });
  const reportsByState = new Map();
  for (const state of states) {
    const oldPoints = state.originalSamplesWorld;
    const oldLength = polylineLength(oldPoints);
    const newLength = polylineLength(state.curve);
    const connectivity = { beforeConnected: connectivityBefore.connected, beforeTotal: connectivityBefore.total, afterConnected: connectivityAfter.connected, afterTotal: connectivityAfter.total };
    reportsByState.set(state.id, buildRoadReport(state, {
      baseWidthM: state.widthM,
      widthProfile: state.widthProfile,
      controlPointsLocal: state.controlLocal,
      samplesLocal: state.samplesLocal,
      worldSamples: state.curve,
      oldLength,
      newLength,
      newAsset: state.newAsset,
      oldAssetId: state.asset.assetId,
      junctions: state.junctions,
      profile: state.profile,
      deadEnds,
      connectivity,
      options,
    }));
  }
  for (const model of snapshot.models) {
    if (model && roadStateById.has(String(model.id || ''))) reports.push(reportsByState.get(String(model.id)));
  }

  const newAssetsById = new Map(Array.from(newAssets.values()).map(asset => [asset.assetId, asset]));
  const manifest = buildAssetsManifest(newModels, newAssetsById, assetMap, snapshot.assets);
  const newSnapshot = {
    ...cloneJson(snapshot),
    version: SNAPSHOT_VERSION,
    assetFormatVersion: SNAPSHOT_ASSET_FORMAT_VERSION,
    models: newModels,
    assets: manifest,
  };
  const bytesAfter = Buffer.byteLength(JSON.stringify(newSnapshot), 'utf8');
  if (bytesAfter > 25 * 1024 * 1024) throw new Error('重铺后快照超过 25 MB 上限：' + bytesAfter);

  const snappedEndpoints = states.flatMap(state => state.snapEvents);
  const keptDeadEnds = deadEnds;
  const closedLoops = states.filter(state => state.closure).map(state => ({
    id: state.id,
    name: state.name,
    closure: state.closure,
  }));
  const allWarnings = [
    ...warnings,
    ...states.flatMap(state => state.warnings.map(message => state.id + '：' + message)),
  ];
  const totalOldLength = states.reduce((sum, state) => sum + polylineLength(state.originalSamplesWorld), 0);
  const totalNewLength = states.reduce((sum, state) => sum + polylineLength(state.curve), 0);
  const widthMin = Math.min(...reports.map(item => item.widthRangeM[0]));
  const widthMax = Math.max(...reports.map(item => item.widthRangeM[1]));
  const maxMultiplier = Math.max(...reports.map(item => item.maxWidthMultiplier));
  const newAssetsList = Array.from(newAssets.values()).sort((a, b) => a.assetId.localeCompare(b.assetId));
  const stats = {
    alreadyRelayout: false,
    roadInstanceCount: states.length,
    assetCount: newAssetsList.length,
    oldAssetCount: new Set(states.map(state => state.asset.assetId)).size,
    totalOldLengthM: round(totalOldLength, 1),
    totalNewLengthM: round(totalNewLength, 1),
    totalLengthDeltaM: round(totalNewLength - totalOldLength, 1),
    closedLoopCount: closedLoops.length,
    // 实际发生几何变化的端点数（延伸 + 微调）；connected-by-peer 是目标道路侧的配对记录。
    snappedEndpointCount: snappedEndpoints.filter(event => event.mode === 'extended' || event.mode === 'nudged').length,
    extendedEndpointCount: snappedEndpoints.filter(event => event.mode === 'extended').length,
    nudgedEndpointCount: snappedEndpoints.filter(event => event.mode === 'nudged').length,
    alreadyConnectedEndpointCount: snappedEndpoints.filter(event => event.mode === 'already-connected').length,
    peerConnectionCount: snappedEndpoints.filter(event => event.mode === 'connected-by-peer').length,
    skippedEndpointCount: snappedEndpoints.filter(event => event.mode === 'skipped').length,
    keptDeadEndCount: keptDeadEnds.length,
    junctionCount: states.reduce((sum, state) => sum + state.junctions.length, 0),
    widenedRoadCount: states.filter(state => state.profile && state.profile.boost > 0 && state.junctions.length > 0).length,
    widthRangeM: [round(widthMin, 3), round(widthMax, 3)],
    maxWidthMultiplier: round(maxMultiplier, 3),
    connectivityBefore: connectivityBefore.connected + '/' + connectivityBefore.total,
    connectivityAfter: connectivityAfter.connected + '/' + connectivityAfter.total,
    snapshotBytesBefore: bytesBefore,
    snapshotBytesAfter: bytesAfter,
    warnings: allWarnings,
  };
  const plan = {
    roads: reports,
    keptDeadEnds,
    closedLoops,
    snappedEndpoints,
    warnings: allWarnings,
  };
  const result = {
    alreadyRelayout: false,
    snapshot: newSnapshot,
    assets: newAssetsList,
    plan,
    stats,
    warnings: allWarnings,
    validation: { ok: true, errors: [], warnings: [] },
  };
  result.validation = validateRoadRelayoutResult({
    originalSnapshot: snapshot,
    result,
    assetsById: assetMap,
    options,
  });
  return result;
}

/** 校验重铺结果：实例/资产平衡、几何合法、宽度约束、连通性、快照清单。 */
function validateRoadRelayoutResult({ originalSnapshot, result, assetsById = new Map(), options: rawOptions = {} } = {}) {
  const options = normalizeOptions(rawOptions);
  const errors = [];
  const warnings = [];
  if (!result || result.alreadyRelayout) return { ok: true, errors, warnings };
  const snapshot = result.snapshot;
  const assetMap = new Map(toAssetMap(assetsById));
  for (const asset of result.assets || []) assetMap.set(asset.assetId, asset);

  // 快照基础结构
  if (Number(snapshot.version) !== SNAPSHOT_VERSION) errors.push('快照 version 不是 5：' + snapshot.version);
  if (Number(snapshot.assetFormatVersion) !== SNAPSHOT_ASSET_FORMAT_VERSION) errors.push('快照 assetFormatVersion 不是 1');
  if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > 25 * 1024 * 1024) errors.push('快照超过 25 MB');

  const oldModels = Array.isArray(originalSnapshot?.models) ? originalSnapshot.models : [];
  const newModels = Array.isArray(snapshot?.models) ? snapshot.models : [];
  if (oldModels.length !== newModels.length) errors.push('模型实例数量变化：' + oldModels.length + ' -> ' + newModels.length);
  const oldById = new Map(oldModels.map(model => [String(model.id), model]));
  const newById = new Map(newModels.map(model => [String(model.id), model]));
  const reportById = new Map((result.plan?.roads || []).map(item => [item.id, item]));

  // 非道路实例不变；道路实例保留 id/name/info/object
  for (const oldModel of oldModels) {
    const newModel = newById.get(String(oldModel.id));
    if (!newModel) {
      errors.push('实例丢失：' + oldModel.id);
      continue;
    }
    const report = reportById.get(String(oldModel.id));
    if (!report) {
      if (JSON.stringify(oldModel) !== JSON.stringify(newModel)) {
        errors.push('非道路实例被修改：' + oldModel.id);
      }
      continue;
    }
    if (String(newModel.name) !== String(oldModel.name)) errors.push('道路名称被修改：' + oldModel.id);
    if (JSON.stringify(newModel.object || null) !== JSON.stringify(oldModel.object || null)) {
      errors.push('道路实例 object 被修改：' + oldModel.id);
    }
    for (const key of ['featureId', 'featureType', 'objectType', 'kind', 'typeLabel']) {
      if (oldModel.info?.[key] !== newModel.info?.[key]) errors.push('道路 info.' + key + ' 被修改：' + oldModel.id);
    }
    if (JSON.stringify(oldModel.info?.metrics?.widthM) !== JSON.stringify(newModel.info?.metrics?.widthM)) {
      errors.push('道路 info.metrics.widthM 被修改：' + oldModel.id);
    }
  }

  // 新资产记录与哈希
  for (const asset of result.assets || []) {
    try {
      const rebuilt = migrationLib.buildAssetRecord({
        assetType: asset.assetType,
        payload: asset.payload,
        metadata: asset.metadata,
      });
      if (rebuilt.hash !== asset.hash) errors.push('资产哈希不匹配：' + asset.assetId);
      if (rebuilt.assetId !== asset.assetId) errors.push('资产 ID 不匹配：' + asset.assetId);
      if (rebuilt.byteSize !== asset.byteSize) errors.push('资产 byteSize 不匹配：' + asset.assetId);
    } catch (error) {
      errors.push('资产规范化失败：' + asset.assetId + '：' + (error?.message || error));
    }
  }

  // 每条道路 recipe 几何校验
  for (const report of result.plan?.roads || []) {
    const model = newById.get(report.id);
    if (!model) continue;
    const asset = assetMap.get(String(model.assetRef?.assetId));
    if (!asset) {
      errors.push('道路实例引用了不存在的资产：' + report.id);
      continue;
    }
    const recipe = asset.payload?.recipe;
    if (!recipe || recipe.kind !== 'road' || !recipeHasRelayoutMarker(recipe)) {
      errors.push('道路资产缺少重铺 recipe 标记：' + report.id);
      continue;
    }
    const controlPoints = Array.isArray(recipe.controlPoints) ? recipe.controlPoints : [];
    const samples = Array.isArray(recipe.samples) ? recipe.samples : [];
    const widthProfile = Array.isArray(recipe.widthProfile) ? recipe.widthProfile : [];
    if (controlPoints.length < 2) errors.push('控制点不足 2 个：' + report.id);
    if (samples.length < 2) errors.push('采样点不足 2 个：' + report.id);
    if (widthProfile.length !== controlPoints.length) {
      errors.push('widthProfile 长度与控制点不一致：' + report.id);
    }
    if (!controlPoints.every(isFinitePoint) || !samples.every(isFinitePoint)) {
      errors.push('道路坐标包含非有限值：' + report.id);
    }
    if (!widthProfile.every(value => Number.isFinite(value) && value > 0)) {
      errors.push('widthProfile 包含非法宽度：' + report.id);
    }
    // 控制点间距
    for (let index = 1; index < controlPoints.length; index += 1) {
      const spacing = distanceBetween(controlPoints[index - 1], controlPoints[index]);
      if (spacing < 0.999) errors.push('控制点相邻间距 < 1m：' + report.id + ' (' + round(spacing, 3) + 'm)');
    }
    // 宽度约束
    const baseWidth = Number(recipe.widthM);
    if (!(baseWidth > 0) || !Number.isFinite(baseWidth)) errors.push('道路基础宽度非法：' + report.id);
    if (widthProfile.every(value => Number.isFinite(value))) {
      const minWidth = Math.min(...widthProfile);
      const maxWidth = Math.max(...widthProfile);
      if (minWidth < baseWidth - 0.002) errors.push('道路宽度低于基础宽度：' + report.id);
      if (maxWidth > baseWidth * options.maxWidthMultiplier + 0.002) {
        errors.push('道路宽度超过 ' + options.maxWidthMultiplier + '× 上限：' + report.id + ' (' + maxWidth + ')');
      }
      if (report.isBridge && Math.abs(maxWidth - baseWidth) > 0.002) errors.push('桥面不应加宽：' + report.id);
      if (!report.isBridge && report.junctions?.length && report.widthBoost > 0) {
        const expected = round(baseWidth * Math.min(1 + report.widthBoost, options.maxWidthMultiplier), 3);
        if (Math.abs(maxWidth - expected) > 0.02) {
          errors.push('路口加宽峰值与规则不符：' + report.id + ' expected ' + expected + ' got ' + maxWidth);
        }
        if (report.widthBoost < 0.15 - 1e-6 || report.widthBoost > 0.3 + 1e-6) {
          errors.push('路口加宽比例不在 15%–30% 规则内：' + report.id + ' (' + report.widthBoost + ')');
        }
      }
      if ((!report.junctions?.length || report.isBridge) && Math.abs(maxWidth - baseWidth) > 0.002) {
        errors.push('无路口加宽的道路出现宽度变化：' + report.id);
      }
    }
    // 中心线自交（世界坐标）
    const position = readInstancePosition(model);
    const worldSamples = samples.map(point => ({ x: point.x + position.x, z: point.z + position.z }));
    const closed = report.closedLoop === true;
    if (closed) {
      if (!samePoint(worldSamples[0], worldSamples[worldSamples.length - 1], 0.01)) errors.push('闭合环路首尾未相接：' + report.id);
      if (!samePoint(controlPoints[0], controlPoints[controlPoints.length - 1], 1e-6)) errors.push('闭合环路控制点首尾未相接：' + report.id);
      if (widthProfile.length && Math.abs(widthProfile[0] - widthProfile[widthProfile.length - 1]) > 0.002) {
        errors.push('闭合环路首尾宽度不一致：' + report.id);
      }
      if (report.closure && report.closure.waterCrossings !== 0) errors.push('环岛闭合段穿越水体：' + report.id);
    }
    const selfHits = findPolylineSelfIntersections(worldSamples, { closed });
    if (selfHits.length) errors.push('道路中心线存在自交：' + report.id + '（' + selfHits.length + ' 处）');
    const newLength = polylineLength(worldSamples);
    if (newLength < report.oldLengthM - 0.6) {
      errors.push('道路长度异常缩短：' + report.id + '（' + report.oldLengthM + ' -> ' + round(newLength, 1) + '）');
    }
    if (Math.abs(newLength - report.newLengthM) > 1.5) {
      errors.push('道路长度统计与几何不一致：' + report.id);
    }
    if (closed && newLength <= report.oldLengthM + 10) {
      errors.push('环岛步道闭合后长度未合理增加：' + report.id);
    }
  }

  // 资产清单与引用
  const manifest = Array.isArray(snapshot.assets) ? snapshot.assets : [];
  const manifestById = new Map(manifest.map(entry => [String(entry.assetId), entry]));
  if (manifestById.size !== manifest.length) errors.push('快照 assets 清单存在重复资产 ID');
  for (const model of newModels) {
    const ref = model?.assetRef;
    if (!ref?.assetId) continue;
    const entry = manifestById.get(String(ref.assetId));
    if (!entry) {
      errors.push('快照 assets 清单缺少被引用资产：' + ref.assetId);
      continue;
    }
    if (entry.hash !== ref.hash) errors.push('快照资产清单哈希与实例引用不一致：' + ref.assetId);
    const originalModel = oldById.get(String(model.id));
    const refChanged = !originalModel
      || originalModel.assetRef?.assetId !== ref.assetId
      || originalModel.assetRef?.hash !== ref.hash;
    if (refChanged && !assetMap.has(String(ref.assetId))) {
      errors.push('资产数据中缺少被引用资产：' + ref.assetId);
    }
  }
  const referencedIds = new Set(newModels.map(model => model?.assetRef?.assetId).filter(Boolean).map(String));
  for (const entry of manifest) {
    if (!referencedIds.has(String(entry.assetId))) {
      errors.push('快照 assets 清单包含未被引用的资产：' + entry.assetId);
    }
  }
  for (let index = 1; index < manifest.length; index += 1) {
    if (String(manifest[index - 1].assetId).localeCompare(String(manifest[index].assetId)) > 0) {
      errors.push('快照 assets 清单未按 assetId 排序');
      break;
    }
  }

  // 吸附端点落在目标路面内
  for (const event of result.plan?.snappedEndpoints || []) {
    if (event.mode !== 'extended' && event.mode !== 'nudged') continue;
    const sourceModel = newById.get(event.roadId);
    const targetModel = newById.get(event.targetRoadId);
    if (!sourceModel || !targetModel) continue;
    const sourceReport = reportById.get(event.roadId);
    const targetReport = reportById.get(event.targetRoadId);
    if (!sourceReport || !targetReport) continue;
    const sourceAsset = assetMap.get(String(sourceModel.assetRef.assetId));
    const targetAsset = assetMap.get(String(targetModel.assetRef.assetId));
    const sourceRecipe = sourceAsset?.payload?.recipe;
    const targetRecipe = targetAsset?.payload?.recipe;
    if (!sourceRecipe || !targetRecipe) continue;
    const sourcePoints = event.end === 'start' ? sourceRecipe.samples[0] : sourceRecipe.samples[sourceRecipe.samples.length - 1];
    const sourcePos = readInstancePosition(sourceModel);
    const targetPos = readInstancePosition(targetModel);
    const endpointWorld = { x: sourcePoints.x + sourcePos.x, z: sourcePoints.z + sourcePos.z };
    const targetWorldSamples = targetRecipe.samples.map(point => ({ x: point.x + targetPos.x, z: point.z + targetPos.z }));
    const distance = distancePointToPolyline(endpointWorld, targetWorldSamples);
    const tolerance = Number(targetRecipe.widthM) * options.maxWidthMultiplier / 2 + 0.5;
    if (distance > tolerance) {
      errors.push('吸附端点未落到目标道路路面：' + event.roadId + ':' + event.end + ' -> ' + event.targetRoadId + '（距离 ' + round(distance, 2) + 'm）');
    }
  }

  // 连通性不应下降
  const before = result.stats?.connectivityBefore;
  const after = result.stats?.connectivityAfter;
  if (before && after) {
    const [beforeConnected] = before.split('/').map(Number);
    const [afterConnected] = after.split('/').map(Number);
    if (Number.isFinite(beforeConnected) && Number.isFinite(afterConnected) && afterConnected < beforeConnected) {
      errors.push('端点连通数量下降：' + before + ' -> ' + after);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * 离线工具：把多个快照（已发布 + 共享工作区）套用同一批资产数据做重铺规划。
 * 返回两个快照各自的结果以及合并后的新资产列表；供 CLI 与测试复用。
 */
function relayoutSnapshotPair({ publishedSnapshot, workspaceSnapshot, assetsById, options: rawOptions = {} }) {
  const options = normalizeOptions(rawOptions);
  const assetMap = toAssetMap(assetsById);
  const publishedResult = relayoutSnapshotRoads({ snapshot: publishedSnapshot, assetsById: assetMap, options });
  let workspaceResult = publishedResult;
  let workspaceMatchesPublished = true;
  if (workspaceSnapshot && Array.isArray(workspaceSnapshot.models)) {
    workspaceMatchesPublished = migrationLib.hashPublishSnapshot(workspaceSnapshot)
      === migrationLib.hashPublishSnapshot(publishedSnapshot);
    if (!workspaceMatchesPublished) {
      workspaceResult = relayoutSnapshotRoads({ snapshot: workspaceSnapshot, assetsById: assetMap, options });
    }
  }
  const assetsByIdResult = new Map();
  for (const asset of [...(publishedResult.assets || []), ...(workspaceResult.assets || [])]) {
    const existing = assetsByIdResult.get(asset.assetId);
    if (existing && existing.hash !== asset.hash) throw new Error('同一资产 ID 出现不一致哈希：' + asset.assetId);
    if (!existing) assetsByIdResult.set(asset.assetId, asset);
  }
  const assets = Array.from(assetsByIdResult.values()).sort((a, b) => a.assetId.localeCompare(b.assetId));
  return {
    publishedResult,
    workspaceResult,
    workspaceMatchesPublished,
    assets,
    alreadyRelayout: publishedResult.alreadyRelayout && (workspaceMatchesPublished || workspaceResult.alreadyRelayout),
  };
}

module.exports = {
  ROAD_RELAYOUT_VERSION,
  DEFAULT_OPTIONS,
  normalizeOptions,
  // 几何工具（测试/复用）
  round,
  clamp,
  isFinitePoint,
  polylineLength,
  cumulativeLengths,
  cleanConsecutivePoints,
  densifyPolyline,
  pointAtStation,
  projectPointOnPolyline,
  distancePointToPolyline,
  pointInPolygon,
  nearestPointOnPolygonBoundary,
  segmentIntersection,
  properSegmentIntersection,
  findPolylineSelfIntersections,
  polylineCrossesPolygon,
  polylineIntersectsPolyline,
  footprintFromCenterline,
  nearestPointOnRoadSurface,
  sampleCubicHermite,
  smoothPolylinePoints,
  buildOuterOffsetPolyline,
  // 核心流程
  relayoutSnapshotRoads,
  relayoutSnapshotPair,
  validateRoadRelayoutResult,
};
