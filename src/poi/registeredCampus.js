/**
 * 已配准校园数据入口（单一坐标变换模块）。
 *
 * 数据文件位于 src/data/registered-campus-v1/：
 *   - registration-2026-handdrawn.json       2026 手绘底图像素 → campus-local 米制（6 参数仿射，最小二乘）
 *   - registration-2024-campus-map.json      2024 校园图配准（交叉校核）
 *   - registration-cross-map-check.json      两图同名地标配准后位置差异
 *   - scene-base-map-transform.json          campus-local 米制 → Three.js 场景（与配准分开持久化）
 *   - named-building-footprints-2026.geojson  v1 手绘配准 footprint（78 个，保留作来源链/回溯，不再用于渲染）
 *   - map-context-2026.json                  2026 手绘图粗描的道路/水体/绿地/桥梁（同一仿射）
 *
 * 当前渲染使用的建筑/场地数据为 src/data/registered-campus-v2/named-building-footprints-2026-v2.geojson：
 *   在 v1 基础上用 Esri World Imagery z19 卫星影像 + Overture 2026-12-16.0 + OSM + 高德 POI 逐栋对账后生成的
 *   v2 footprint（96 个要素：85 栋建筑 + 4 校门 + 7 平面场地；campus-local 米制 Polygon，无全局平移）。
 *   对账报告见 demos/nanchang-campus/BUILDING_INVENTORY_2026-12-20.md。
 *
 * 唯一事实链：
 *   建筑：影像/Overture/手绘校核后的 campus-local 米制 Polygon（v2，同坐标系） --(baseMapTransform)--> Three.js 场景
 *   高德 POI：GCJ-02 → WGS84 → UTM50 → campus-local 米制 --(baseMapTransform)--> Three.js 场景
 *
 * 所有渲染与信息卡只能通过本模块换算，不允许在 main.js 里手写另一套坐标。
 */
import registration2026 from '../data/registered-campus-v1/registration-2026-handdrawn.json';
import registration2024 from '../data/registered-campus-v1/registration-2024-campus-map.json';
import crossCheck from '../data/registered-campus-v1/registration-cross-map-check.json';
import sceneBaseMapTransform from '../data/registered-campus-v1/scene-base-map-transform.json';
import footprintsRaw from '../data/registered-campus-v2/named-building-footprints-2026-v2.geojson?raw';
import mapContext from '../data/registered-campus-v1/map-context-2026.json';

const footprintsGeoJson = JSON.parse(footprintsRaw);
import {
  normalizePoiName,
  pointInPolygon,
  distanceToPolygon,
} from './geo.js';

function assertRegistration(reg, label) {
  const p = reg && reg.parameters;
  if (!p || ![p.a, p.b, p.c, p.d, p.e, p.f].every(Number.isFinite)) {
    throw new Error(`配准数据 ${label} 缺少有效的六参数仿射系数`);
  }
  const det = p.a * p.e - p.b * p.d;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw new Error(`配准数据 ${label} 仿射矩阵退化（det=${det}）`);
  }
  if (!Array.isArray(reg.controlPoints) || reg.controlPoints.length < 3) {
    throw new Error(`配准数据 ${label} 控制点不足 3 个`);
  }
  return { p, det };
}

const reg26Check = assertRegistration(registration2026, 'registration-2026-handdrawn');
const reg24Check = assertRegistration(registration2024, 'registration-2024-campus-map');

/** 2026 手绘图像素 → campus-local 局部米制 [x(东), y(南)]。 */
export function applyAffinePixelToLocal(px, py, params = registration2026.parameters) {
  return [
    params.a * px + params.b * py + params.c,
    params.d * px + params.e * py + params.f,
  ];
}

/** 2024 图（交叉校核）像素 → campus-local 局部米制。 */
export function pixel2024ToLocal(px, py) {
  return applyAffinePixelToLocal(px, py, registration2024.parameters);
}

/** 2026 手绘图像素 → campus-local 局部米制。 */
export function pixel2026ToLocal(px, py) {
  return applyAffinePixelToLocal(px, py, registration2026.parameters);
}

/** 2026 手绘图像素 → Three.js 场景 [x, z]。 */
export function pixel2026ToScene(px, py) {
  const [lx, ly] = pixel2026ToLocal(px, py);
  return localMetricToScene(lx, ly);
}

const sceneCfg = sceneBaseMapTransform.scene;
export const SCENE_UNITS_PER_METER = sceneCfg.unitsPerMeter;
export const VERTICAL_EXAGGERATION = sceneCfg.verticalExaggeration;
export const SCENE_CENTER_LOCAL = Object.freeze([...sceneCfg.centerLocalMeters]);
export const SCENE_CENTER_WGS84 = Object.freeze([...sceneCfg.centerWgs84]);
export const LOCAL_METRIC_ORIGIN_WGS84 = Object.freeze([...registration2026.targetCoordinateSystem.originWgs84]);

/**
 * campus-local 米制 → Three.js 场景坐标。
 * 场景约定：X=东，Z=南（sceneZ = (localY - centerY) * s；campus-local y 向下/向南直接映射到 +Z），
 * Y 为高度；1 米 = 0.13 场景单位。默认鸟瞰相机位于 +Z（校园南侧）向北看，因此屏幕上方为北。
 */
export function localMetricToScene(x, y) {
  const s = SCENE_UNITS_PER_METER;
  return [(x - SCENE_CENTER_LOCAL[0]) * s, (y - SCENE_CENTER_LOCAL[1]) * s];
}

export function sceneToLocalMetric(sx, sz) {
  const s = SCENE_UNITS_PER_METER;
  return [sx / s + SCENE_CENTER_LOCAL[0], sz / s + SCENE_CENTER_LOCAL[1]];
}

/** 米制高度 → 场景高度（仅展示用的垂直夸张，不影响平面坐标）。 */
export function heightMetersToScene(heightMeters) {
  return Math.max(0, Number(heightMeters) || 0) * SCENE_UNITS_PER_METER * VERTICAL_EXAGGERATION;
}

/** 建筑/场地要素索引。所有几何以 campus-local 米制为准，场景坐标由同一变换派生。 */
function enrichFeature(feature) {
  const props = feature.properties || {};
  const pixelRing = props.source_pixel_geometry || [];
  const rawRing = feature.geometry?.coordinates?.[0] || [];
  const closed = rawRing.length && (rawRing[0][0] !== rawRing[rawRing.length - 1][0] || rawRing[0][1] !== rawRing[rawRing.length - 1][1])
    ? [...rawRing, rawRing[0]]
    : rawRing;
  const localRing = closed.map(([x, y]) => [Number(x), Number(y)]);
  const sceneRing = localRing.map(([x, y]) => localMetricToScene(x, y));
  const centroidLocal = Array.isArray(props.centroid_local_m)
    ? [Number(props.centroid_local_m[0]), Number(props.centroid_local_m[1])]
    : [0, 0];
  const centroidScene = localMetricToScene(centroidLocal[0], centroidLocal[1]);
  const heightMeters = Number(props.height_m) || 0;
  const heightScene = props.is_flat ? 0 : heightMetersToScene(heightMeters);
  const areaM2 = Number(props.area_m2_approx) || Math.abs(polygonArea(localRing));
  return {
    feature,
    id: feature.id || props.id,
    name: props.name || feature.id,
    kind: props.kind || 'building',
    props,
    pixelRing,
    localRing,
    sceneRing,
    centroidLocal,
    centroidScene,
    heightMeters,
    heightScene,
    areaM2,
    isFlat: Boolean(props.is_flat) || heightScene === 0,
    aliases: Array.isArray(props.poi_aliases) ? props.poi_aliases : [],
  };
}

function polygonArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return sum / 2;
}

const footprintIndex = footprintsGeoJson.features.map(enrichFeature);
const footprintById = new Map(footprintIndex.map((f) => [f.id, f]));

/** 名称/别名 → footprint 索引（仅供信息卡关联，不移动 POI 坐标）。 */
const aliasIndex = new Map();
function registerAlias(alias, entry, match) {
  const key = normalizePoiName(alias);
  if (!key) return;
  const list = aliasIndex.get(key) || [];
  list.push({ entry, match });
  aliasIndex.set(key, list);
}
for (const entry of footprintIndex) {
  for (const a of entry.aliases) {
    registerAlias(a.poi_name, entry, {
      matchType: a.match_type || 'alias',
      confidence: a.confidence || 'medium',
      note: a.note || '',
      matchedAlias: a.poi_name,
    });
  }
}
// 建筑主名称作为兜底（优先级低于显式别名）
for (const entry of footprintIndex) {
  registerAlias(entry.name, entry, {
    matchType: 'name',
    confidence: 'medium',
    note: '按建筑名称直接匹配',
    matchedAlias: entry.name,
  });
}

const MATCH_PRIORITY = { exact: 0, alias: 1, name: 2, 'speculative-alias': 3 };
const CONF_PRIORITY = { high: 0, medium: 1, low: 2 };

/** 只做名称匹配（返回对应建筑与置信度）；绝不影响 POI 坐标。 */
export function matchPoiBuilding(poiName) {
  const key = normalizePoiName(poiName);
  if (!key) return null;
  const list = aliasIndex.get(key);
  if (!list || !list.length) return null;
  const sorted = [...list].sort((a, b) => {
    const pa = MATCH_PRIORITY[a.match.matchType] ?? 9;
    const pb = MATCH_PRIORITY[b.match.matchType] ?? 9;
    if (pa !== pb) return pa - pb;
    return (CONF_PRIORITY[a.match.confidence] ?? 9) - (CONF_PRIORITY[b.match.confidence] ?? 9);
  });
  const top = sorted[0];
  return {
    buildingId: top.entry.id,
    buildingName: top.entry.name,
    matchType: top.match.matchType,
    confidence: top.match.confidence,
    note: top.match.note,
    matchedAlias: top.match.matchedAlias,
  };
}

/** 点（campus-local 米制）落在哪个 footprint 内；重叠时取面积较小者。 */
export function findFootprintContainingLocal(localX, localY, { solidOnly = false } = {}) {
  let best = null;
  for (const entry of footprintIndex) {
    if (solidOnly && entry.isFlat) continue;
    if (!pointInPolygon(localX, localY, entry.localRing)) continue;
    if (!best || entry.areaM2 < best.areaM2) best = entry;
  }
  return best;
}

/** 点到指定 footprint 边界的距离（若在内部则为 0）及是否在内部。 */
export function footprintContainment(entry, localX, localY) {
  if (!entry) return { inside: false, distanceMeters: null };
  const inside = pointInPolygon(localX, localY, entry.localRing);
  return {
    inside,
    distanceMeters: inside ? 0 : distanceToPolygon(localX, localY, entry.localRing),
  };
}

/** 最近的实体建筑 footprint（排除广场/运动场等平面要素），用于信息提示。 */
export function findNearestSolidFootprint(localX, localY) {
  let best = null;
  for (const entry of footprintIndex) {
    if (entry.isFlat) continue;
    const inside = pointInPolygon(localX, localY, entry.localRing);
    const distanceMeters = inside ? 0 : distanceToPolygon(localX, localY, entry.localRing);
    if (!best || distanceMeters < best.distanceMeters) {
      best = { entry, inside, distanceMeters };
    }
  }
  return best;
}

/** 场景上下文：用同一 2026 仿射把粗描道路/水体/绿地/桥梁转到场景坐标。 */
function mapContextLayer(items, mapPixels = (pts) => pts.map(([x, y]) => pixel2026ToScene(x, y))) {
  return items.map((item) => {
    if (Array.isArray(item.pixel) && Array.isArray(item.pixel[0])) {
      return { ...item, pixelPoints: item.pixel, scenePoints: mapPixels(item.pixel) };
    }
    return { ...item, scenePoint: pixel2026ToScene(item.pixel[0], item.pixel[1]) };
  });
}
const contextScene = {
  ground: mapContextLayer(mapContext.ground || []),
  water: mapContextLayer(mapContext.water || []),
  greens: mapContextLayer(mapContext.greens || []),
  roads: mapContextLayer(mapContext.roads || []),
  bridges: mapContextLayer(mapContext.bridges || []),
  landmarkOverlays: (mapContext.landmarkOverlays || []).map((item) => ({
    ...item,
    scenePoint: pixel2026ToScene(item.pixel[0], item.pixel[1]),
  })),
};

const stats = Object.freeze({
  registration2026: Object.freeze({
    id: registration2026.id,
    baseMap: registration2026.baseMap,
    parameters: registration2026.parameters,
    diagnostics: registration2026.diagnostics,
    checkpoints: registration2026.checkpoints,
    controlPoints: registration2026.controlPoints,
    quality: registration2026.quality,
  }),
  registration2024: Object.freeze({
    id: registration2024.id,
    baseMap: registration2024.baseMap,
    parameters: registration2024.parameters,
    diagnostics: registration2024.diagnostics,
    checkpoints: registration2024.checkpoints,
  }),
  crossCheck: Object.freeze({
    summary: crossCheck.summary,
    commonPoints: crossCheck.commonPoints,
  }),
  sceneTransform: Object.freeze({
    unitsPerMeter: SCENE_UNITS_PER_METER,
    verticalExaggeration: VERTICAL_EXAGGERATION,
    centerLocalMeters: SCENE_CENTER_LOCAL,
    centerWgs84: SCENE_CENTER_WGS84,
  }),
  footprintCount: footprintIndex.length,
  solidFootprintCount: footprintIndex.filter((f) => !f.isFlat).length,
  unlocatedNamedLandmarks: footprintsGeoJson.unlocatedNamedLandmarks || [],
});

export const campusData = Object.freeze({
  registration2026,
  registration2024,
  crossCheck,
  sceneBaseMapTransform,
  mapContext,
  footprintsGeoJson,
  footprints: footprintIndex,
  footprintById,
  contextScene,
  stats,
  pixel2026ToLocal,
  pixel2026ToScene,
  pixel2024ToLocal,
  localMetricToScene,
  sceneToLocalMetric,
  heightMetersToScene,
  matchPoiBuilding,
  findFootprintContainingLocal,
  footprintContainment,
  findNearestSolidFootprint,
});

export default campusData;
