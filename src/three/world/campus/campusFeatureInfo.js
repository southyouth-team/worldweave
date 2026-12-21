/**
 * 参考校园底景要素的展示信息索引。
 *
 * 场景树只携带 featureId / featureCategory 等最小元数据；这里从 FeatureCollection 的
 * properties 中提取选中面板需要的名称、类型/kind、置信度、描述与主要指标，避免 UI 直接
 * 依赖源数据文件的完整结构。缺失字段一律为 null，不臆造数据。
 */

const FEATURE_TYPE_LABELS = Object.freeze({
  building: '建筑',
  road: '道路',
  water: '水体',
  green: '绿地',
  sports: '运动场',
  plaza: '广场',
  object: '场景物件',
  boundary: '校园边界',
  poi: '参考点位',
})

function finiteNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function cleanText(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text ? text : null
}

function resolveTypeLabel({ featureType, objectType, isGateStructure, isBridge, treeTypeName }) {
  if (featureType === 'building') return isGateStructure ? '建筑（校门）' : '建筑'
  if (featureType === 'road') return isBridge ? '道路（桥）' : '道路'
  if (featureType === 'green') return '绿地'
  if (featureType === 'water') return '水体'
  if (featureType === 'sports') return '运动场'
  if (featureType === 'plaza') return '广场'
  if (featureType === 'object') {
    if (objectType === 'tree') return treeTypeName ? '树木 · ' + treeTypeName : '树木'
    return objectType || FEATURE_TYPE_LABELS.object
  }
  return FEATURE_TYPE_LABELS[featureType] || featureType || '底景要素'
}

/** 把单个 GeoJSON Feature 转成选中面板使用的只读信息对象。 */
export function createCampusFeatureInfo(feature, collectionMetadata = null) {
  const featureId = String(feature?.id ?? feature?.properties?.id ?? '').trim()
  if (!featureId) return null
  const properties = feature?.properties && typeof feature.properties === 'object' ? feature.properties : {}
  const featureType = cleanText(properties.featureType)
  const objectType = cleanText(properties.objectType) || featureType
  const isGateStructure = properties.isGateStructure === true || properties.originalKind === 'gate'
  const isBridge = properties.isBridge === true || properties.category === 'bridge'
  const kind = cleanText(properties.originalKind)
    || cleanText(properties.kind)
    || cleanText(properties.category)
    || cleanText(properties.areaType)
    || featureType
  const treeTypeName = cleanText(properties.treeTypeName)
  const description = cleanText(properties.description)
    || cleanText(properties.notes)
    || cleanText(properties.v2_notes)
  const confidence = cleanText(properties.confidence)
  const sourceConfidence = cleanText(properties.sourceConfidence)
  const referenceData = properties.referenceData === true || collectionMetadata?.isReferenceData === true
  const surveyed = properties.surveyed === false
    ? false
    : collectionMetadata?.surveyed === false ? false : null

  const metrics = {}
  const areaM2 = finiteNumberOrNull(properties.area_m2_approx)
  if (areaM2 !== null) metrics.areaM2 = areaM2
  const heightM = finiteNumberOrNull(properties.height_m)
  if (heightM !== null) metrics.heightM = heightM
  const floors = finiteNumberOrNull(properties.floors)
  if (floors !== null) metrics.floors = floors
  const widthM = finiteNumberOrNull(properties.width_m)
  if (widthM !== null) metrics.widthM = widthM
  const lengthM = finiteNumberOrNull(properties.length_m)
  if (lengthM !== null) metrics.lengthM = lengthM
  const crownRadiusM = finiteNumberOrNull(properties.crownRadiusM)
  if (crownRadiusM !== null) metrics.crownRadiusM = crownRadiusM
  const treeHeightM = finiteNumberOrNull(properties.heightM)
  if (treeHeightM !== null) metrics.treeHeightM = treeHeightM

  return {
    featureId,
    name: cleanText(properties.name) || featureId,
    featureType,
    objectType,
    kind: kind || null,
    category: cleanText(properties.category),
    typeLabel: resolveTypeLabel({
      featureType,
      objectType,
      isGateStructure,
      isBridge,
      treeTypeName,
    }),
    confidence,
    sourceConfidence,
    description,
    source: cleanText(properties.source),
    referenceData,
    surveyed,
    pendingConfirmation: properties.pending_confirmation === true,
    isBridge,
    isGateStructure,
    metrics: Object.keys(metrics).length ? metrics : null,
  }
}

/** featureId -> 选中信息；供引擎按点击命中的 featureId 取只读展示数据。 */
export function buildCampusFeatureInfoIndex(featureCollection) {
  const index = new Map()
  const features = Array.isArray(featureCollection?.features) ? featureCollection.features : []
  const metadata = featureCollection?.metadata || null
  for (const feature of features) {
    const info = createCampusFeatureInfo(feature, metadata)
    if (info) index.set(info.featureId, info)
  }
  return index
}
