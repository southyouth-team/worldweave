/**
 * 参考校园「校园 Demo」配色表（只读色值来源：E:/workspace/worldweave/src/main.js 的 day 预设与
 * 程序化建筑/场地/树木材质色）。主项目参考底景（createCampusScene / campusAssetLibrary）与沙盒
 * 预转换模型/配方（referenceSceneFeatureRecipes / referenceFeatureEdit 等）共用这一份色值，
 * 保证 5174 首页与 /world-sandbox-mvp 的参考校园配色一致，并逐栋对齐 5180 校园 Demo。
 * 旧校园（非米制参考场景）仍使用 campusAssetLibrary 中原有的像素色板，不受本表影响。
 */
export const REFERENCE_CAMPUS_PALETTE = Object.freeze({
  environment: Object.freeze({
    sky: '#b9d1d9',
    fog: '#b9d1d9',
    hemisphereSky: '#e7f5ff',
    hemisphereGround: '#71836c',
    hemisphereIntensity: 1.8,
    sunColor: '#fff0d7',
    sunIntensity: 2.85,
    sunDirection: Object.freeze([-42, 78, 36]),
    exposure: 1.08,
    // Demo 远景雾 170–420 场景单位（1 m = 0.13 场景单位）换算为米制参考场景距离。
    fogNearMeters: 1307.7,
    fogFarMeters: 3230.8,
  }),
  ground: Object.freeze({
    campus: '#93ab7d',
    horizon: '#c6d5d1',
  }),
  green: Object.freeze({
    woodland: '#4f7e55',
    island: '#86ad6e',
    garden: '#7ea767',
    greenbelt: '#71995d',
    turf: '#74a862',
    default: '#84a968',
  }),
  water: Object.freeze({
    surface: '#2f849f',
    surfaceRoughness: 0.14,
    surfaceMetalness: 0.08,
    shore: '#cbbf9c',
    shoreRoughness: 0.9,
    // Demo 无独立水纹；保持与 #2f849f 同色系的低对比度浅色水纹，底景与预转换模型共用。
    ripple: '#6fb2c4',
    rippleRoughness: 0.38,
  }),
  roads: Object.freeze({
    arterial: '#8e8c85',
    main: '#a7a295',
    road: '#b6b0a1',
    path: '#d8cdb2',
    timber: '#a87f52',
    curb: '#cfc5ae',
    median: '#6f9a5f',
    roughness: 0.9,
    pathRoughness: 0.93,
    curbRoughness: 0.93,
    medianRoughness: 0.93,
  }),
  bridge: Object.freeze({
    surface: '#bfae8b',
    surfaceRoughness: 0.84,
    curb: '#9c8c6f',
    curbRoughness: 0.86,
  }),
  building: Object.freeze({
    // 与 Demo 相同的 kind 墙面色板（admin / building 等未列出的 kind 走 default）。
    kindWalls: Object.freeze({
      academic: Object.freeze(['#e7dcc6', '#dcd5c4', '#e3d6c0', '#d6dcd3', '#e2d0b8']),
      dorm: Object.freeze(['#d3dfe1', '#cfd9de', '#dbe2de', '#d7d5c9']),
      dining: Object.freeze(['#e7c9a6', '#e3d2b8', '#e9d4b6']),
      service: Object.freeze(['#d6d1c5', '#cdd8d2', '#dcd3c3']),
      sports: Object.freeze(['#d8d2c1', '#cfd8d6']),
      default: Object.freeze(['#ddd7c8', '#d3dcd7', '#e3ddcf']),
    }),
    library: Object.freeze({ wall: '#5f8792', roof: '#c9d3d2', wallRoughness: 0.32, wallMetalness: 0.12, roofRoughness: 0.62, roofMetalness: 0.05 }),
    culture: Object.freeze({ wall: '#d8c9b6', roof: '#5d5248', wallRoughness: 0.8, wallMetalness: 0, roofRoughness: 0.84, roofMetalness: 0 }),
    gate: Object.freeze({ wall: '#d8c7a7', roof: '#8b6d57', wallRoughness: 0.82, wallMetalness: 0, roofRoughness: 0.82, roofMetalness: 0 }),
    defaultRoof: '#e3ded1',
    defaultWallRoughness: 0.82,
    defaultWallMetalness: 0,
    defaultRoofRoughness: 0.84,
    defaultRoofMetalness: 0,
    // Demo 建筑只有墙体/屋顶/玻璃/浅色线脚；主项目像素建筑的门窗线脚统一调到 Demo 浅色系。
    details: Object.freeze({
      window: '#6f9ca5',
      windowRoughness: 0.28,
      windowMetalness: 0.12,
      trim: '#f0ece1',
      door: '#7b6a58',
      stone: '#cfc8b8',
      stoneLight: '#e6e0d3',
    }),
  }),
  plaza: Object.freeze({ surface: '#d9cfb8', roughness: 0.9 }),
  sports: Object.freeze({
    trackOuter: '#b56d58',
    trackField: '#5f8d69',
    line: '#e4e9d9',
    lineOpacity: 0.65,
    fallback: '#d9cfb8',
    roughness: 0.9,
  }),
  trees: Object.freeze({
    trunk: '#6e5641',
    trunkRoughness: 0.92,
    crownRoughness: 0.9,
    palette: Object.freeze({
      b: Object.freeze(['#5d8f5a', '#69985f', '#56855a', '#74a063', '#4f7e53', '#62915d']),
      e: Object.freeze(['#3f6f4c', '#37654a', '#456f4a', '#3c6a52', '#2f5d43']),
      f: Object.freeze(['#e7a6b4', '#ecc07e', '#e8d9a8', '#dc94aa', '#f0c9a0']),
    }),
  }),
})

/** Demo 同款字符串哈希（referenceCampusPalette 与 5180 页面逐栋/逐树取色规则一致）。 */
export function hashString(value) {
  const text = String(value ?? '')
  let hash = 0
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) | 0
  }
  return Math.abs(hash)
}

function srgbToLinear(channel) {
  return channel < 0.04045 ? channel * 0.0773993808 : Math.pow(channel * 0.9478672986 + 0.0521327014, 2.4)
}

function linearToSrgb(channel) {
  return channel < 0.0031308 ? channel * 12.92 : 1.055 * Math.pow(channel, 0.41666) - 0.055
}

function parseHexColor(hex, fallback = '#ffffff') {
  const text = String(hex || '').trim().replace(/^#/, '')
  const normalized = text.length === 3 ? text.split('').map(char => char + char).join('') : text
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return parseHexColor(fallback, '#ffffff')
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ]
}

function toHexColor(red, green, blue) {
  const part = value => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')
  return '#' + part(red) + part(green) + part(blue)
}

/**
 * 与 THREE.Color(hex).multiplyScalar(factor).getHexString() 等价的线性空间乘法，
 * 用于复刻校园 Demo 树冠 `col.set(pal).multiplyScalar(...)` 的取色结果。
 */
export function multiplyHexColor(hex, factor = 1) {
  const [red, green, blue] = parseHexColor(hex)
  const scale = Number.isFinite(Number(factor)) ? Number(factor) : 1
  const channels = [red, green, blue].map(channel => {
    const linear = srgbToLinear(channel / 255) * scale
    return Math.min(1, Math.max(0, linearToSrgb(Math.max(0, linear)))) * 255
  })
  return toHexColor(channels[0], channels[1], channels[2])
}

/** 参考建筑墙/屋顶颜色：与校园 Demo 的 wallColorFor + buildExtrudedFootprint 完全一致。 */
export function referenceBuildingColors(featureId, originalKind) {
  const building = REFERENCE_CAMPUS_PALETTE.building
  const kind = String(originalKind || 'building')
  if (kind === 'library' || kind === 'culture' || kind === 'gate') {
    const special = building[kind]
    return {
      kind,
      wall: special.wall,
      roof: special.roof,
      wallRoughness: special.wallRoughness,
      wallMetalness: special.wallMetalness,
      roofRoughness: special.roofRoughness,
      roofMetalness: special.roofMetalness,
    }
  }
  const list = building.kindWalls[kind] || building.kindWalls.default
  return {
    kind,
    wall: list[hashString(String(featureId ?? '')) % list.length],
    roof: building.defaultRoof,
    wallRoughness: building.defaultWallRoughness,
    wallMetalness: building.defaultWallMetalness,
    roofRoughness: building.defaultRoofRoughness,
    roofMetalness: building.defaultRoofMetalness,
  }
}

/** 参考建筑屋脊/雨棚等深色细节：取底景屋顶色的暗化色，保证与屋顶同色系。 */
export function referenceRoofDetailColor(roofColor) {
  return multiplyHexColor(roofColor || REFERENCE_CAMPUS_PALETTE.building.defaultRoof, 0.82)
}

/** 校园 Demo 道路材质键：surface === 'timber' 优先取 timber，否则按道路 kind 取 ROAD_MATS。 */
export function referenceRoadSurfaceKey({ kind = '', surface = '' } = {}) {
  return surface === 'timber' ? 'timber' : String(kind || 'road')
}

/** 参考道路/桥梁配色：与校园 Demo 的 ROAD_MATS / bridgeMat / bridgeCurbMat 规则一致。 */
export function referenceRoadColors({ kind = '', surface = '', isBridge = false } = {}) {
  const palette = REFERENCE_CAMPUS_PALETTE
  if (isBridge) return { surface: palette.bridge.surface, curb: palette.bridge.curb }
  const surfaceKey = referenceRoadSurfaceKey({ kind, surface })
  const color = palette.roads[surfaceKey] || palette.roads.road
  return { surface: color, curb: palette.roads.curb }
}

/** 参考绿地配色：按绿地 kind（woodland/island/garden/greenbelt/turf）取校园 Demo 的 GREEN_MATS。 */
export function referenceGreenColor(kind) {
  const green = REFERENCE_CAMPUS_PALETTE.green
  return green[kind] || green.default
}

/** 参考广场配色：与校园 Demo 一致使用 feature.properties.color，缺失回退 #d9cfb8。 */
export function referencePlazaColor(properties = {}) {
  return properties?.color || REFERENCE_CAMPUS_PALETTE.plaza.surface
}

/**
 * 参考运动场配色：校园 Demo 仅对 surface === 'track' 的场地绘制
 * 外圈 #b56d58 + 内场 #5f8d69 + 白线 #e4e9d9；其它平面运动场使用 feature.properties.color。
 * 主项目运动场有外垫/边线底座/内场三层，非跑道场地三层统一取 surface 色以贴近 Demo 单色场地。
 */
export function referenceSportsColors(properties = {}) {
  const sports = REFERENCE_CAMPUS_PALETTE.sports
  if (properties?.surface === 'track') {
    return {
      track: true,
      surface: sports.trackOuter,
      inset: sports.trackField,
      field: sports.trackField,
      line: sports.line,
      lineOpacity: sports.lineOpacity,
    }
  }
  const surface = properties?.color || sports.fallback
  return {
    track: false,
    surface,
    inset: surface,
    field: surface,
    line: sports.line,
    lineOpacity: sports.lineOpacity,
  }
}

/** 参考树在 Demo mapContext.trees.items 中的 0 基索引（feature id 为 tree-0001 格式）。 */
export function referenceTreeIndexFromFeatureId(featureId, fallbackIndex = 0) {
  const match = /^tree-(\d+)$/.exec(String(featureId ?? ''))
  if (match) return Math.max(0, Number(match[1]) - 1)
  const numeric = Number(fallbackIndex)
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0
}

/**
 * 参考树树冠取色：复刻校园 Demo 的
 * `pal[hashString(`${i}-${group}`) % pal.length]` + `multiplyScalar(0.9 + (hashString(`${i}:j`) % 21) / 100)`。
 */
export function referenceTreeColors({ index = 0, group = null, type = null } = {}) {
  const trees = REFERENCE_CAMPUS_PALETTE.trees
  const palette = trees.palette[type] || trees.palette.b
  const base = palette[hashString(`${index}-${group}`) % palette.length]
  const brightness = 0.9 + (hashString(`${index}:j`) % 21) / 100
  return {
    trunk: trees.trunk,
    crown: multiplyHexColor(base, brightness),
    base,
    brightness,
  }
}
