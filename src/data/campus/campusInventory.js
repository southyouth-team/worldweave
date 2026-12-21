import { CAMPUS_BUILDING_FOOTPRINTS, CAMPUS_ROAD_CENTERLINES } from './campusLayout.js'

/**
 * 示例校园台账（仓库内置最小占位数据，非真实校园数据）。
 * 真实台账已迁移到后端数据库参考校园 dataset payload。
 */
const EXAMPLE_SOURCE = '仓库内置示例校园数据（占位，非真实校园数据）'

export const CAMPUS_BOUNDARY = Object.freeze({
  id: 'campus-boundary-example',
  name: '示例校园边界',
  polygon: [[155, 58], [840, 58], [840, 458], [155, 458]],
  confidence: 'low',
  verificationStatus: 'unverified',
  boundaryStatus: 'reference-outline-not-surveyed',
  source: EXAMPLE_SOURCE,
  sourceUrl: null,
})

export const CAMPUS_GATES = Object.freeze([
  {
    id: 'gate-example-east',
    name: '示例东门',
    position: [655, 121],
    accessModes: ['步行'],
    confidence: 'low',
    verificationStatus: 'unverified',
    positionNote: '示例占位坐标',
    source: EXAMPLE_SOURCE,
    sourceUrl: null,
  },
  {
    id: 'gate-example-south',
    name: '示例南门',
    position: [500, 405],
    accessModes: ['步行'],
    confidence: 'low',
    verificationStatus: 'unverified',
    positionNote: '示例占位坐标',
    source: EXAMPLE_SOURCE,
    sourceUrl: null,
  },
])

export const CAMPUS_SITE_AREAS = Object.freeze([
  { id: 'site-area-example-green', name: '示例绿地区域', category: 'green-space', geometry: null, geometryStatus: 'pending', source: EXAMPLE_SOURCE },
  { id: 'site-area-example-plaza', name: '示例广场区域', category: 'plaza', geometry: null, geometryStatus: 'pending-name-and-location', source: EXAMPLE_SOURCE },
])

export const CAMPUS_POIS = Object.freeze([
  { id: 'poi-example-building', name: '示例建筑', category: 'building', position: null, buildingId: null, nameStatus: 'source-confirmed', locationStatus: 'pending', source: EXAMPLE_SOURCE },
  { id: 'poi-example-water', name: '示例水景', category: 'water', position: null, buildingId: null, nameStatus: 'source-confirmed', locationStatus: 'pending', source: EXAMPLE_SOURCE },
])

export const CAMPUS_BUILDING_METADATA = Object.freeze(Object.fromEntries(
  CAMPUS_BUILDING_FOOTPRINTS.map((building) => [building.id, Object.freeze({
    canonicalName: null,
    buildingNumber: null,
    useType: 'unclassified',
    identityStatus: 'pending',
    footprintStatus: 'approximate',
    source: EXAMPLE_SOURCE,
  })]),
))

/**
 * 从道路中心线自动拆分路段并生成拓扑图。
 */
export function buildCampusRoadGraph(roadFeatures = CAMPUS_ROAD_CENTERLINES.map(road => ({
  id: road.id,
  properties: { width: 12, confidence: road.confidence },
  geometry: { type: 'LineString', coordinates: road.points },
})), gateFeatures = CAMPUS_GATES.map(gate => ({
  id: gate.id,
  properties: { name: gate.name, confidence: gate.confidence },
  geometry: { type: 'Point', coordinates: gate.position },
}))) {
  const segments = []
  for (const feature of roadFeatures) {
    const points = feature.geometry?.coordinates || []
    for (let index = 0; index < points.length - 1; index++) {
      segments.push({
        roadId: feature.id,
        segmentIndex: index,
        a: points[index],
        b: points[index + 1],
        width: feature.properties?.width || 12,
        confidence: feature.properties?.confidence || 'low',
        splits: [0, 1],
      })
    }
  }

  const cross = (a, b) => a[0] * b[1] - a[1] * b[0]
  for (let i = 0; i < segments.length; i++) {
    const first = segments[i]
    const r = [first.b[0] - first.a[0], first.b[1] - first.a[1]]
    for (let j = i + 1; j < segments.length; j++) {
      const second = segments[j]
      if (first.roadId === second.roadId && Math.abs(first.segmentIndex - second.segmentIndex) <= 1) continue
      const q = [second.a[0] - first.a[0], second.a[1] - first.a[1]]
      const s = [second.b[0] - second.a[0], second.b[1] - second.a[1]]
      const denominator = cross(r, s)
      if (Math.abs(denominator) < 1e-8) continue
      const t = cross(q, s) / denominator
      const u = cross(q, r) / denominator
      if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 &&
        (t > 1e-6 && t < 1 - 1e-6 || u > 1e-6 && u < 1 - 1e-6)) {
        first.splits.push(Math.max(0, Math.min(1, t)))
        second.splits.push(Math.max(0, Math.min(1, u)))
      }
    }
  }

  const gateProjections = gateFeatures.map(gate => {
    const point = gate.geometry?.coordinates
    if (!Array.isArray(point) || point.length < 2) return null
    let nearest = null
    for (const segment of segments) {
      const dx = segment.b[0] - segment.a[0]
      const dy = segment.b[1] - segment.a[1]
      const lengthSquared = dx * dx + dy * dy
      const t = lengthSquared > 0
        ? Math.max(0, Math.min(1, ((point[0] - segment.a[0]) * dx + (point[1] - segment.a[1]) * dy) / lengthSquared))
        : 0
      const projected = [segment.a[0] + t * dx, segment.a[1] + t * dy]
      const distance = Math.hypot(point[0] - projected[0], point[1] - projected[1])
      if (!nearest || distance < nearest.distance) nearest = { segment, t, point: projected, distance }
    }
    if (!nearest || nearest.distance > 35) return null
    nearest.segment.splits.push(nearest.t)
    return { gate, gatePoint: point, segment: nearest.segment, t: nearest.t, projectedPoint: nearest.point, distance: nearest.distance }
  }).filter(Boolean)

  const nodes = new Map()
  const edges = []
  const nodeFor = point => {
    const x = Math.round(point[0] * 100) / 100
    const y = Math.round(point[1] * 100) / 100
    const key = `${x},${y}`
    if (!nodes.has(key)) nodes.set(key, { id: `road-node-${nodes.size + 1}`, position: [x, y], confidence: 'low' })
    return nodes.get(key)
  }

  for (const segment of segments) {
    const uniqueSplits = [...new Set(segment.splits.map(value => Math.round(value * 1e8) / 1e8))].sort((a, b) => a - b)
    for (let index = 0; index < uniqueSplits.length - 1; index++) {
      const fromT = uniqueSplits[index], toT = uniqueSplits[index + 1]
      const pointAt = t => [
        segment.a[0] + (segment.b[0] - segment.a[0]) * t,
        segment.a[1] + (segment.b[1] - segment.a[1]) * t,
      ]
      const from = nodeFor(pointAt(fromT)), to = nodeFor(pointAt(toT))
      const length = Math.hypot(to.position[0] - from.position[0], to.position[1] - from.position[1])
      if (length < 1e-6) continue
      edges.push({
        id: `${segment.roadId}-edge-${edges.length + 1}`,
        roadId: segment.roadId,
        from: from.id,
        to: to.id,
        length,
        width: segment.width,
        confidence: segment.confidence,
        direction: 'both',
        topologyStatus: 'derived-from-approximate-centerline',
      })
    }
  }

  const gateLinks = []
  for (const projection of gateProjections) {
    const gateNode = nodeFor(projection.gatePoint)
    const roadNode = nodeFor(projection.projectedPoint)
    const link = {
      id: `${projection.gate.id}-connector`,
      gateId: projection.gate.id,
      roadId: projection.segment.roadId,
      from: gateNode.id,
      to: roadNode.id,
      length: projection.distance,
      type: 'gate-connector',
      confidence: 'low',
      direction: 'both',
      topologyStatus: 'derived-from-approximate-gate-and-road-positions',
    }
    gateLinks.push(link)
    if (projection.distance > 0.01) edges.push(link)
    gateNode.gateId = projection.gate.id
  }
  return {
    nodes: [...nodes.values()],
    edges,
    gateLinks,
    status: 'approximate-needs-field-verification',
  }
}
