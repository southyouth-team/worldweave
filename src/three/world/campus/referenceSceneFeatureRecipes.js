/**
 * 参考校园非建筑要素 -> 程序化模型配方（纯数据，供引擎批量预转换与轻量恢复重建）。
 * 几何坐标统一转为「以要素世界中心为原点」的局部坐标，默认参数下与底景原 Mesh/实例外观位置尺寸一致；
 * 颜色统一取自 referenceCampusPalette（校园 Demo 配色），与参考底景 createCampusScene 同步。
 */
import * as THREE from 'three'
import { smoothRoadEdgeStations } from '../../sandbox/roadEndpointMath.js'
import {
  REFERENCE_CAMPUS_PALETTE,
  referenceGreenColor, referencePlazaColor, referenceRoadColors, referenceSportsColors,
  referenceTreeColors, referenceTreeIndexFromFeatureId,
} from './referenceCampusPalette.js'

function round(value, digits = 3) {
  const factor = 10 ** digits
  return Math.round(Number(value) * factor) / factor
}

function cleanRing(ring) {
  if (!Array.isArray(ring)) return []
  const points = ring.map(point => (
    Array.isArray(point)
      ? { x: Number(point[0]), z: Number(point[1]) }
      : { x: Number(point?.x), z: Number(point?.z) }
  )).filter(point => Number.isFinite(point.x) && Number.isFinite(point.z))
  if (points.length > 2) {
    const first = points[0]
    const last = points[points.length - 1]
    if (Math.abs(first.x - last.x) < 1e-6 && Math.abs(first.z - last.z) < 1e-6) points.pop()
  }
  return points
}

function localRing(worldRing, center) {
  return worldRing.map(point => ({
    x: round(point.x - center.x, 3),
    z: round(point.z - center.z, 3),
  }))
}

function roadObjectType(widthM, isBridge) {
  if (isBridge) return widthM >= 4 ? 'concrete-road' : 'stone-path'
  if (widthM >= 8) return 'asphalt-road'
  if (widthM >= 3.5) return 'concrete-road'
  if (widthM >= 2) return 'brick-walkway'
  return 'stone-path'
}

function samplesToFootprint(samples, halfWidth) {
  if (!Array.isArray(samples) || samples.length < 2) return []
  const lefts = []
  const rights = []
  for (let index = 0; index < samples.length; index += 1) {
    const prev = samples[Math.max(0, index - 1)]
    const next = samples[Math.min(samples.length - 1, index + 1)]
    let tx = next.x - prev.x
    let tz = next.z - prev.z
    const length = Math.hypot(tx, tz) || 1
    tx /= length
    tz /= length
    const nx = -tz
    const nz = tx
    const half = Array.isArray(halfWidth)
      ? (Number.isFinite(halfWidth[index]) ? halfWidth[index] : halfWidth[0])
      : halfWidth
    lefts.push({ x: samples[index].x + nx * half, z: samples[index].z + nz * half })
    rights.push({ x: samples[index].x - nx * half, z: samples[index].z - nz * half })
  }
  return [...lefts, ...rights.reverse()]
}

// 闭合环路首尾边缘点重合时，把采样点局部还原为逐点宽度（用于重建 footprint）。
function smoothSampleWidths(stationWidths, sampleCount, subdivisions) {
  if (!Array.isArray(stationWidths) || stationWidths.length < 2 || subdivisions < 1) return null
  const widths = []
  for (let index = 0; index < sampleCount; index += 1) {
    const station = index / subdivisions
    const left = Math.min(stationWidths.length - 1, Math.floor(station))
    const right = Math.min(stationWidths.length - 1, left + 1)
    const t = station - left
    widths.push(stationWidths[left] + (stationWidths[right] - stationWidths[left]) * t)
  }
  return widths
}

export function buildReferenceRoadRecipe(feature, info, { transform, center } = {}) {
  const props = feature?.properties || {}
  const coordinates = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
  const worldPoints = coordinates
    .filter(point => Array.isArray(point) && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])))
    .map(([px, py]) => transform.pixelToWorld(px, py))
  if (worldPoints.length < 2) throw new Error('参考道路缺少有效中心线：' + feature?.id)
  const origin = center || { x: 0, z: 0 }
  const curve = new THREE.CatmullRomCurve3(worldPoints.map(point => new THREE.Vector3(point.x, 0, point.z)))
  const segments = Math.max(16, (worldPoints.length - 1) * 5)
  const sampled = curve.getPoints(segments)
  const samples = sampled.map(point => ({ x: round(point.x - origin.x, 3), z: round(point.z - origin.z, 3) }))
  const controlPoints = worldPoints.map(point => ({ x: round(point.x - origin.x, 3), z: round(point.z - origin.z, 3) }))
  const rawWidth = Number(props.width_m)
  const widthM = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 6
  const isBridge = props.isBridge === true || props.category === 'bridge'
  const objectType = roadObjectType(widthM, isBridge)
  const roadKind = props.originalKind || props.kind || props.category || 'road'
  // 校园 Demo 配色：按道路 kind/surface 映射 ROAD_MATS，桥面 #bfae8b / 桥缘 #9c8c6f，普通路缘 #cfc5ae。
  const roadColors = referenceRoadColors({ kind: roadKind, surface: props.surface, isBridge })
  const recipe = {
    kind: 'road',
    featureId: String(feature.id),
    name: String(info?.name || props.name || feature.id),
    isBridge,
    widthM,
    objectType,
    samples,
    controlPoints,
    footprint: samplesToFootprint(samples, widthM / 2),
    surfaceColor: roadColors.surface,
    curbColor: roadColors.curb,
    typeLabel: isBridge ? '道路（桥）' : '道路',
  }
  // 校园 Demo：arterial 主干道中央绿化带 #6f9a5f（宽度 = 路宽 16%，上限 0.56 场景单位 ≈ 4.31 m）。
  if (!isBridge && roadKind === 'arterial') {
    recipe.medianColor = REFERENCE_CAMPUS_PALETTE.roads.median
    recipe.medianWidthM = round(Math.min(widthM * 0.16, 0.56 / 0.13), 3)
  }
  return recipe
}

export function buildReferenceAreaRecipe(feature, info, { transform, center } = {}) {
  const props = feature?.properties || {}
  const rings = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : []
  const outerWorld = cleanRing((rings[0] || []).map(([px, py]) => transform.pixelToWorld(Number(px), Number(py))))
  if (outerWorld.length < 3) throw new Error('参考区域缺少有效轮廓：' + feature?.id)
  const holesWorld = rings.slice(1).map(ring => cleanRing(ring.map(([px, py]) => transform.pixelToWorld(Number(px), Number(py))))).filter(ring => ring.length >= 3)
  const xs = outerWorld.map(point => point.x)
  const zs = outerWorld.map(point => point.z)
  const origin = center || { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 }
  const polygon = localRing(outerWorld, origin)
  const holes = holesWorld.map(ring => localRing(ring, origin))
  const featureType = info?.featureType || props.featureType
  const areaType = featureType === 'water' ? 'water'
    : featureType === 'sports' ? 'sports'
      : featureType === 'plaza' ? 'plaza' : 'green'
  const width = Math.max(...xs) - Math.min(...xs)
  const depth = Math.max(...zs) - Math.min(...zs)
  const recipe = {
    kind: 'area',
    areaType,
    featureId: String(feature.id),
    name: String(info?.name || props.name || feature.id),
    polygon,
    holes,
    width: round(width, 2),
    depth: round(depth, 2),
    typeLabel: info?.typeLabel || areaType,
  }
  if (areaType === 'water') {
    const size = Math.max(1, Math.min(4, Math.max(width, depth) * 0.08))
    recipe.waterColor = REFERENCE_CAMPUS_PALETTE.water.surface
    recipe.bedColor = REFERENCE_CAMPUS_PALETTE.water.shore
    recipe.rippleColor = REFERENCE_CAMPUS_PALETTE.water.ripple
    recipe.ripples = [
      { x: round(-size * 1.4, 2), z: round(-size * 0.5, 2), width: round(2.8 * size, 2), depth: round(0.45 * size, 2) },
      { x: round(size * 1.1, 2), z: round(size * 0.65, 2), width: round(2.8 * size * 0.75, 2), depth: round(0.45 * size * 0.75, 2) },
    ]
  } else if (areaType === 'plaza') {
    recipe.surfaceColor = referencePlazaColor(props)
  } else if (areaType === 'sports') {
    const sportsColors = referenceSportsColors(props)
    recipe.surfaceColor = sportsColors.surface
    recipe.borderColor = sportsColors.inset
    recipe.fieldColor = sportsColors.field
    recipe.markColor = sportsColors.line
    recipe.rect = { width: round(width, 2), depth: round(depth, 2) }
  } else {
    recipe.surfaceColor = referenceGreenColor(props.originalKind || props.kind || info?.kind)
  }
  return recipe
}

export function buildReferenceTreeRecipe(feature, info, { transform, index = 0 } = {}) {
  const props = feature?.properties || {}
  const coordinate = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [0, 0]
  const point = transform.pixelToWorld(Number(coordinate[0]) || 0, Number(coordinate[1]) || 0)
  const crownRadiusM = Number(props.crownRadiusM) > 0 ? Number(props.crownRadiusM) : Number(info?.metrics?.crownRadiusM) || 3
  const heightM = Number(props.heightM) > 0
    ? Number(props.heightM)
    : Number(info?.metrics?.treeHeightM) || Math.max(6, crownRadiusM * 2.2)
  // 与参考底景 InstancedMesh 同一套校园 Demo 树色：索引取自 tree-0001 格式的 feature id，
  // 树型 treeType（b/e/f）与分组 treeGroup 参与 Demo 的 hashString 取色。
  const treeColors = referenceTreeColors({
    index: referenceTreeIndexFromFeatureId(feature?.id, index),
    group: props.treeGroup ?? props.group ?? null,
    type: props.treeType ?? null,
  })
  return {
    kind: 'tree',
    featureId: String(feature.id),
    name: String(info?.name || props.name || '树木'),
    crownRadiusM: round(crownRadiusM, 2),
    heightM: round(heightM, 2),
    variant: Math.abs(Math.floor(Number(index) || 0)) % 2,
    treeType: props.treeType || null,
    treeTypeName: props.treeTypeName || info?.name || '树木',
    trunkColor: treeColors.trunk,
    crownDarkColor: treeColors.crown,
    crownColor: treeColors.crown,
    crownLightColor: treeColors.crown,
    position: { x: round(point.x, 4), z: round(point.z, 4) },
  }
}

export function buildReferenceSceneFeatureRecipe(feature, info, options = {}) {
  const featureType = info?.featureType || feature?.properties?.featureType
  if (featureType === 'road') return buildReferenceRoadRecipe(feature, info, options)
  if (featureType === 'water' || featureType === 'green' || featureType === 'sports' || featureType === 'plaza') {
    return buildReferenceAreaRecipe(feature, info, options)
  }
  if (info?.objectType === 'tree' || feature?.properties?.objectType === 'tree') {
    return buildReferenceTreeRecipe(feature, info, options)
  }
  return null
}

/**
 * 道路端点/断点编辑（或 AI 重做）后，根据当前 proceduralRoad 元数据重建可编辑配方，
 * 使道路继续拥有自包含程序化源码、参数/部件与资产库能力（不改变落位几何）。
 */
export function buildReferenceRoadRecipeFromModel(model, { featureId = '', name = '', isBridge = false, surfaceColor = '', curbColor = '', medianColor = '' } = {}) {
  const road = model?.userData?.proceduralRoad
  const allowed = ['asphalt-road', 'concrete-road', 'brick-walkway', 'stone-path']
  if (!road || !allowed.includes(road.objectType)) return null
  const fallbackWidthM = Number(road.width) > 0 ? Number(road.width) : 4
  let samples = []
  let controlPoints = []
  let stationWidths = null
  let sampleWidths = null
  if ((road.version === 2 || road.version === 3 || road.version === 4) && Array.isArray(road.points) && road.points.length >= 2) {
    // proceduralRoad.points 为模型局部坐标（version 4 为左右边缘点）。
    if (road.version === 4) {
      const stations = road.points.map(point => ({
        left: { x: Number(point.lx), z: Number(point.lz) },
        right: { x: Number(point.rx), z: Number(point.rz) },
      }))
      stationWidths = stations.map(station => Math.hypot(
        station.right.x - station.left.x,
        station.right.z - station.left.z,
      ))
      const smooth = smoothRoadEdgeStations(stations)
      samples = smooth.map(station => ({
        x: round((station.left.x + station.right.x) / 2, 3),
        z: round((station.left.z + station.right.z) / 2, 3),
      }))
      controlPoints = road.points.map(point => ({
        x: round((Number(point.lx) + Number(point.rx)) / 2, 3),
        z: round((Number(point.lz) + Number(point.rz)) / 2, 3),
      }))
      const subdivisions = stations.length > 1
        ? Math.round((smooth.length - 1) / (stations.length - 1))
        : 1
      sampleWidths = smoothSampleWidths(stationWidths, smooth.length, Math.max(1, subdivisions))
    } else {
      samples = road.points.map(point => ({ x: round(Number(point.x), 3), z: round(Number(point.z), 3) }))
      controlPoints = samples.map(point => ({ ...point }))
    }
  } else if (Number(road.length) > 0) {
    // 直线拉伸道路（version 1）：根局部沿 +X 轴向，长度/宽度来自 proceduralRoad。
    const half = Number(road.length) / 2
    samples = [{ x: round(-half, 3), z: 0 }, { x: round(half, 3), z: 0 }]
    controlPoints = samples.map(point => ({ ...point }))
  }
  if (samples.length < 2 || controlPoints.length < 2) return null
  const widthsValid = Array.isArray(stationWidths)
    && stationWidths.every(value => Number.isFinite(value) && value > 0)
  const varied = widthsValid
    && Math.max(...stationWidths) - Math.min(...stationWidths) > 0.02
  const widthM = varied ? round(Math.min(...stationWidths), 3) : fallbackWidthM
  const bridge = isBridge === true || model?.userData?.referenceRoadIsBridge === true
  const featureName = String(name || model.name || model.userData?.referenceFeatureName || '参考道路')
  // 端点/断点编辑后沿用原模型路面/路缘材质色（保留原 kind 的 Demo 道路色），缺失再用 Demo 默认色。
  const defaultColors = referenceRoadColors({ kind: 'road', isBridge: bridge })
  const recipe = {
    kind: 'road',
    featureId: String(featureId || model.userData?.referenceFeatureId || ''),
    name: featureName,
    isBridge: bridge,
    widthM,
    objectType: road.objectType,
    samples,
    controlPoints,
    footprint: samplesToFootprint(
      samples,
      varied && sampleWidths ? sampleWidths.map(value => value / 2) : widthM / 2,
    ),
    surfaceColor: surfaceColor || defaultColors.surface,
    curbColor: curbColor || defaultColors.curb,
    typeLabel: bridge ? '道路（桥）' : '道路',
  }
  if (varied) recipe.widthProfile = stationWidths.map(value => round(value, 3))
  if (!bridge && medianColor) {
    recipe.medianColor = medianColor
    recipe.medianWidthM = round(Math.min(widthM * 0.16, 0.56 / 0.13), 3)
  }
  return recipe
}
