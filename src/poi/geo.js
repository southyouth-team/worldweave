/**
 * 高德 POI 坐标链（与 WorldWeave 主项目配准约定一致）：
 *
 *   GCJ-02 (高德)
 *     → WGS84（迭代反算，误差 < 1e-7°）
 *     → UTM 50N / EPSG:32650
 *     → campus-local 局部米制：减去固定原点 WGS84(115.755, 28.610)，
 *       x = 东向米，y = 南向米（x 向右、y 向下，符合 campus-local 约定）
 *
 * UTM 换算直接复用 demos/nanchang-campus/src/data/coordinates.js 的 wgs84ToUtm50 / wgs84ToLocal，
 * 保证与既有 GIS 工具使用的是同一套投影和原点。
 *
 * 注意：campus-local 是局部平面米制坐标，不是 EPSG:4326；配准参数见
 * src/data/registered-campus-v1/registration-2026-handdrawn.json。
 */
import {
  wgs84ToLocal,
  DEFAULT_ORIGIN,
} from '../../demos/nanchang-campus/src/data/coordinates.js';

/** 与 demos/nanchang-campus/src/data/coordinates.js 一致的工程原点。 */
export const LOCAL_ORIGIN = Object.freeze({
  longitude: DEFAULT_ORIGIN.longitude,
  latitude: DEFAULT_ORIGIN.latitude,
});

export const CAMPUS_CENTER_GCJ02 = Object.freeze({ lng: 115.760117, lat: 28.610344 });
export const SEARCH_RADIUS_M = 1300;

const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// GCJ-02 → WGS84（迭代反算）
// ---------------------------------------------------------------------------
const GCJ_A = 6378245.0;
const GCJ_EE = 0.00669342162296594323;

function transformLat(x, y) {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  r += ((20 * Math.sin(y * Math.PI) + 40 * Math.sin((y / 3) * Math.PI)) * 2) / 3;
  r += ((160 * Math.sin((y / 12) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30)) * 2) / 3;
  return r;
}
function transformLng(x, y) {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  r += ((20 * Math.sin(x * Math.PI) + 40 * Math.sin((x / 3) * Math.PI)) * 2) / 3;
  r += ((150 * Math.sin((x / 12) * Math.PI) + 300 * Math.sin((x / 30) * Math.PI)) * 2) / 3;
  return r;
}
function gcjDelta(lng, lat) {
  let dLat = transformLat(lng - 105, lat - 35);
  let dLng = transformLng(lng - 105, lat - 35);
  const radLat = (lat / 180) * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - GCJ_EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / (((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic)) * Math.PI);
  dLng = (dLng * 180) / ((GCJ_A / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return [dLng, dLat];
}

/** GCJ-02 → WGS84（迭代反算）。 */
export function gcj02ToWgs84(lng, lat) {
  let wLng = lng;
  let wLat = lat;
  for (let i = 0; i < 10; i++) {
    const [dLng, dLat] = gcjDelta(wLng, wLat);
    wLng = lng - dLng;
    wLat = lat - dLat;
  }
  return [wLng, wLat];
}

/**
 * GCJ-02 → campus-local 局部米制坐标。
 * @returns {{x:number, y:number, wgs84:[number,number]}} x=east metres, y=south metres relative to LOCAL_ORIGIN
 */
export function gcj02ToLocalMetric(lng, lat) {
  const wgs84 = gcj02ToWgs84(lng, lat);
  const [x, y] = wgs84ToLocal(wgs84, DEFAULT_ORIGIN);
  return { x, y, wgs84 };
}

export function haversineMeters(lngA, latA, lngB, latB) {
  const dx = (lngB - lngA) * 111320 * Math.cos(((latA + latB) / 2) * DEG);
  const dy = (latB - latA) * 111132;
  return Math.hypot(dx, dy);
}

/** 去掉「南昌工学院」前缀/校区后缀与括号补充，便于名称匹配。 */
export function normalizePoiName(name) {
  return String(name || '')
    .replace(/[（(][^（）()]*[)）]$/g, '')
    .replace(/^南昌工学院[-·]?/, '')
    .replace(/^工学院/, '')
    .replace(/[（(]南昌工学院[)）]$/, '')
    .replace(/\s+/g, '')
    .trim();
}

/** 2D 点在多边形环内（射线法；ring 为 [[x,y],...] 可闭合）。 */
export function pointInPolygon(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function distPointSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

/** 点到多边形边界的最小距离（米，使用 campus-local 坐标）。 */
export function distanceToPolygon(x, y, ring) {
  let best = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const d = distPointSegment(x, y, ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]);
    if (d < best) best = d;
  }
  return best;
}
