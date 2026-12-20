#!/usr/bin/env node
/**
 * OSM third-party validation of registered-campus-v1 footprints (2026-12-20).
 * Read-only against demo data. Writes validation artifacts next to this script.
 *
 * Data: © OpenStreetMap contributors, ODbL 1.0.
 * Coordinate chain: WGS84 -> UTM 50N (EPSG:32650) -> campus-local metres
 * (origin WGS84 115.755E, 28.610N; x=east, y=south), reusing
 * demos/nanchang-campus/src/data/coordinates.js.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import polygonClipping from 'polygon-clipping';
import { wgs84ToLocal } from '../../src/data/coordinates.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../..');
const OUT = __dirname;

const P = {
  footprints: path.join(ROOT, 'src/data/registered-campus-v1/named-building-footprints-2026.geojson'),
  registration: path.join(ROOT, 'src/data/registered-campus-v1/registration-2026-handdrawn.json'),
  mapContext: path.join(ROOT, 'src/data/registered-campus-v1/map-context-2026.json'),
  boundary: path.join(ROOT, 'demos/nanchang-campus/public/data/gis/candidates/round6-campus-boundary.geojson'),
  candidateBuildings: path.join(ROOT, 'demos/nanchang-campus/public/data/gis/candidates/round6-buildings.geojson'),
  candidateWater: path.join(ROOT, 'demos/nanchang-campus/public/data/gis/candidates/water.geojson'),
  candidateSports: path.join(ROOT, 'demos/nanchang-campus/public/data/gis/candidates/sports.geojson'),
  osmRaw: path.join(OUT, 'osm-raw-2026-12-20.json'),
};

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const toLocal = (lonlat) => wgs84ToLocal([lonlat[0], lonlat[1]]);

// ---------------------------------------------------------------------------
// 2D polygon helpers (campus-local x=east, y=south; planar metres)
// ---------------------------------------------------------------------------
function ensureClosed(ring) {
  const out = ring.map((p) => [p[0], p[1]]);
  if (!out.length) return out;
  const a = out[0], b = out[out.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]);
  return out;
}
function signedRingArea(r) {
  let s = 0;
  for (let i = 0; i < r.length - 1; i++) s += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
  return s / 2;
}
function normalizePolygon(poly) {
  const out = poly.map(ensureClosed);
  if (!out.length) return out;
  if (signedRingArea(out[0]) < 0) out[0].reverse();
  for (let i = 1; i < out.length; i++) if (signedRingArea(out[i]) > 0) out[i].reverse();
  return out;
}
function normalizeMP(mp) {
  return mp.filter((p) => Array.isArray(p) && p.length).map(normalizePolygon);
}
function geometryToMP(geometry) {
  if (geometry.type === 'Polygon') return normalizeMP([geometry.coordinates]);
  if (geometry.type === 'MultiPolygon') return normalizeMP(geometry.coordinates);
  throw new Error(`Unsupported geometry ${geometry.type}`);
}
function ringAreaCentroid(r) {
  const area = signedRingArea(r);
  let cx = 0, cy = 0;
  for (let i = 0; i < r.length - 1; i++) {
    const cross = r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1];
    cx += (r[i][0] + r[i + 1][0]) * cross;
    cy += (r[i][1] + r[i + 1][1]) * cross;
  }
  if (Math.abs(area) > 1e-9) { cx /= 6 * area; cy /= 6 * area; }
  else { cx = r[0][0]; cy = r[0][1]; }
  return { area, cx, cy };
}
function mpArea(mp) {
  let a = 0;
  for (const poly of mp) for (const ring of poly) a += signedRingArea(ring);
  return a;
}
function mpCentroid(mp) {
  let A = 0, Cx = 0, Cy = 0;
  for (const poly of mp) for (const ring of poly) {
    const { area, cx, cy } = ringAreaCentroid(ring);
    A += area; Cx += cx * area; Cy += cy * area;
  }
  return Math.abs(A) > 1e-9 ? [Cx / A, Cy / A] : [0, 0];
}
function mpBBox(mp) {
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (const poly of mp) for (const ring of poly) for (const [x, y] of ring) {
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
  }
  return { minx, maxx, miny, maxy };
}
function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function pointInMP(x, y, mp) {
  for (const poly of mp) {
    if (!poly.length || !pointInRing(x, y, poly[0])) continue;
    let inHole = false;
    for (let i = 1; i < poly.length; i++) if (pointInRing(x, y, poly[i])) { inHole = true; break; }
    if (!inHole) return true;
  }
  return false;
}
function convexHull(points) {
  const pts = [...points].map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length <= 2) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}
function minAreaRect(mp) {
  const pts = [];
  for (const poly of mp) if (poly[0]) for (const p of poly[0]) pts.push(p);
  const hull = convexHull(pts);
  if (hull.length < 3) return null;
  let best = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (len < 1e-9) continue;
    const ux = dx / len, uy = dy / len, vx = -uy, vy = ux;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of hull) {
      const U = p[0] * ux + p[1] * uy, V = p[0] * vx + p[1] * vy;
      if (U < minU) minU = U; if (U > maxU) maxU = U;
      if (V < minV) minV = V; if (V > maxV) maxV = V;
    }
    const w = maxU - minU, h = maxV - minV, area = w * h;
    if (!best || area < best.area) {
      const angleU = Math.atan2(uy, ux);
      const longAngle = w >= h ? angleU : angleU + Math.PI / 2;
      let deg = (longAngle * 180) / Math.PI;
      deg = ((((deg + 90) % 180) + 180) % 180) - 90;
      best = { area, width: Math.max(w, h), height: Math.min(w, h), angleDeg: deg };
    }
  }
  if (!best) return null;
  return {
    long_axis_deg: round(best.angleDeg, 2),
    long_side_m: round(best.width, 2),
    short_side_m: round(best.height, 2),
    rect_area_m2: round(best.area, 1),
    aspect_ratio: round(best.width / Math.max(best.height, 1e-9), 2),
  };
}
function safeIntersection(a, b) {
  try { return normalizeMP(polygonClipping.intersection(a, b)); }
  catch (e) { return null; }
}
function safeUnion(mps) {
  try {
    if (!mps.length) return [];
    if (mps.length === 1) return mps[0];
    return normalizeMP(polygonClipping.union(...mps));
  } catch (e) { return null; }
}
function distPointToSeg(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay, wx = px - ax, wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}
function distPointToMPBoundary(px, py, mp) {
  let best = Infinity;
  for (const poly of mp) for (const ring of poly) {
    for (let i = 0; i < ring.length - 1; i++) {
      const d = distPointToSeg(px, py, ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]);
      if (d < best) best = d;
    }
  }
  return best;
}
function compareMP(a, b) {
  const areaA = mpArea(a), areaB = mpArea(b);
  const interMP = safeIntersection(a, b);
  const inter = interMP ? Math.max(0, mpArea(interMP)) : 0;
  const union = areaA + areaB - inter;
  const ca = mpCentroid(a), cb = mpCentroid(b);
  return {
    areaA, areaB, inter, union,
    iou: union > 0 ? inter / union : null,
    overlap_of_osm: areaA > 0 ? inter / areaA : null,
    overlap_of_reg: areaB > 0 ? inter / areaB : null,
    centroidA: ca, centroidB: cb,
    // first minus second: OSM minus registered/context for every call site in this script
    delta: [ca[0] - cb[0], ca[1] - cb[1]],
    dist: Math.hypot(cb[0] - ca[0], cb[1] - ca[1]),
  };
}
function angleDiff180(a, b) {
  if (a == null || b == null) return null;
  let d = (((a - b) % 180) + 180) % 180;
  if (d > 90) d -= 180;
  return Math.abs(d);
}
function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function quantile(arr, q) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
function mean(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null; }
function rms(arr) { return arr.length ? Math.sqrt(arr.reduce((a, b) => a + b * b, 0) / arr.length) : null; }

// ---------------------------------------------------------------------------
// Load registered footprints
// ---------------------------------------------------------------------------
const regJson = readJson(P.registration);
const footprints = readJson(P.footprints);
const registered = footprints.features.map((f) => {
  const mp = geometryToMP(f.geometry);
  const centroid = mpCentroid(mp);
  const area = mpArea(mp);
  const bbox = mpBBox(mp);
  return {
    id: f.properties.id,
    name: f.properties.name,
    kind: f.properties.kind,
    confidence: f.properties.confidence,
    geometry_accuracy: f.properties.geometry_accuracy,
    mp, bbox,
    centroid,
    area,
    area_property: f.properties.area_m2_approx,
    rect: minAreaRect(mp),
    props: f.properties,
  };
});

// ---------------------------------------------------------------------------
// Load handdrawn context (water / greens etc.) in local metres
// ---------------------------------------------------------------------------
const regParams = regJson.parameters;
const pixelToLocal = ([px, py]) => [regParams.a * px + regParams.b * py + regParams.c, regParams.d * px + regParams.e * py + regParams.f];
const mapContext = readJson(P.mapContext);
const contextWater = mapContext.water.map((w) => {
  const mp = normalizeMP([[pixelToLocalRing(w.pixel)]]);
  return { id: w.id, name: w.name, mp, centroid: mpCentroid(mp), area: mpArea(mp), bbox: mpBBox(mp), rect: minAreaRect(mp) };
});
function pixelToLocalRing(ring) {
  const out = ring.map((p) => pixelToLocal(p));
  return ensureClosed(out);
}

// ---------------------------------------------------------------------------
// Load OSM raw + existing GIS candidates, project to local
// ---------------------------------------------------------------------------
const osmRaw = readJson(P.osmRaw);
const rawElements = osmRaw.elements;
const rawById = new Map(rawElements.map((e) => [`${e.type}/${e.id}`, e]));

function rawWayToLocalMP(el) {
  const localRing = ensureClosed(el.geometry.map((p) => toLocal([p.lon, p.lat])));
  return normalizeMP([[localRing]]);
}
function rawWayToWgsRing(el) {
  return ensureClosed(el.geometry.map((p) => [p.lon, p.lat]));
}

// OSM 南昌医学院九龙湖校区 polygon (way/1023100301), local metres
const nmcEl = rawById.get('way/1023100301');
if (!nmcEl) throw new Error('Missing 南昌医学院 campus polygon way/1023100301 in raw OSM');
const nmcMP = rawWayToLocalMP(nmcEl);
const nmcGeom = { type: 'Polygon', coordinates: [rawWayToWgsRing(nmcEl)] };

// Demo merged campus boundary (OSM candidate already in repo; WGS84 -> local)
const boundaryFc = readJson(P.boundary);
const boundaryMP = normalizeMP([boundaryFc.features[0].geometry.coordinates.map((ring) => ring.map((p) => toLocal(p)))]);
const boundaryWgs = boundaryFc.features[0].geometry.coordinates;

// Existing candidate layers (already clipped to merged boundary)
const candBuildingFc = readJson(P.candidateBuildings);
const candWaterFc = readJson(P.candidateWater);
const candSportsFc = readJson(P.candidateSports);

// All OSM raw elements classified
const osmBuildings = [];
const osmWater = [];
const osmSports = [];
const osmInstitutions = [];
for (const el of rawElements) {
  const tags = el.tags || {};
  if (!el.geometry || el.type !== 'way') continue;
  const mp = rawWayToLocalMP(el);
  const centroid = mpCentroid(mp);
  const area = mpArea(mp);
  const bbox = mpBBox(mp);
  const base = {
    osm_id: `${el.type}/${el.id}`,
    tags,
    name: tags.name || null,
    mp, centroid, area, bbox,
    rect: minAreaRect(mp),
    in_nanchang_medical_college: pointInMP(centroid[0], centroid[1], nmcMP),
    in_demo_campus_boundary: pointInMP(centroid[0], centroid[1], boundaryMP),
  };
  if (tags.building || tags['building:part']) osmBuildings.push({ ...base, category: 'building' });
  if (tags.natural === 'water' || tags.waterway === 'riverbank') osmWater.push({ ...base, category: 'water' });
  if (tags.leisure) osmSports.push({ ...base, category: 'sports' });
  if (tags.amenity === 'university' || tags.landuse === 'education') osmInstitutions.push({ ...base, category: 'institution' });
}

const classifiedBuilding = (b) => {
  if (b.in_nanchang_medical_college) return 'nanchang_medical_college_campus';
  if (b.in_demo_campus_boundary) return 'demo_campus';
  // Also count buildings that overlap boundary without centroid inside
  const inter = safeIntersection(b.mp, boundaryMP);
  if (inter && mpArea(inter) > 0.2 * b.area) return 'demo_campus_partial';
  return 'outside_demo_campus';
};
for (const b of osmBuildings) b.location_class = classifiedBuilding(b);

// Sanity: raw 6 candidate buildings vs repo candidate file
const candidateIds = new Set(candBuildingFc.features.map((f) => f.properties.osm_id));
const candidateMatches = [];
for (const f of candBuildingFc.features) {
  const id = f.properties.osm_id;
  const raw = rawById.get(id);
  if (!raw) { candidateMatches.push({ osm_id: id, raw_found: false }); continue; }
  const rawMP = rawWayToLocalMP(raw);
  const candMP = normalizeMP([f.geometry.coordinates.map((r) => r.map((p) => toLocal(p)))]);
  const cmp = compareMP(rawMP, candMP);
  candidateMatches.push({ osm_id: id, raw_found: true, iou: round(cmp.iou, 6), identical: cmp.iou > 0.9999 });
}

// ---------------------------------------------------------------------------
// Registered footprint basic stats
// ---------------------------------------------------------------------------
const regAreaSum = registered.reduce((a, r) => a + r.area, 0);
const regAreaPropSum = registered.reduce((a, r) => a + r.area_property, 0);

// ---------------------------------------------------------------------------
// Name matching OSM <-> registered (deliberately conservative)
// ---------------------------------------------------------------------------
const normalizeName = (s) => String(s || '').replace(/\s+/g, '').trim();
function nameRelation(osmName, regName) {
  if (!osmName || !regName) return [];
  const a = normalizeName(osmName), b = normalizeName(regName);
  const out = [];
  if (a === b) out.push('exact');
  // Registered names sometimes bundle a parenthetical alias, e.g. 体育馆（学生活动中心）
  const paren = [...b.matchAll(/[（(]([^）)]+)[）)]/g)].map((m) => normalizeName(m[1]));
  if (paren.some((p) => p === a) || b.split(/[／/·、]/).some((p) => normalizeName(p) === a)) out.push('alias-in-registered-name');
  if (!out.length && b.includes(a) && a.length >= 3) out.push('substring');
  return out;
}
const registeredNameMatches = [];
for (const b of osmBuildings) {
  if (!b.name) continue;
  for (const r of registered) {
    const rel = nameRelation(b.name, r.name);
    if (rel.length) {
      const cmp = compareMP(b.mp, r.mp);
      registeredNameMatches.push({
        osm_id: b.osm_id, osm_name: b.name, location_class: b.location_class,
        registered_id: r.id, registered_name: r.name, relation: rel,
        centroid_dist_m: round(cmp.dist, 2),
        iou: round(cmp.iou, 4),
        osm_area_m2: round(b.area, 1), registered_area_m2: round(r.area, 1),
        osm_centroid: b.centroid.map((v) => round(v, 2)),
        registered_centroid: r.centroid.map((v) => round(v, 2)),
      });
    }
  }
}

// ---------------------------------------------------------------------------
// All OSM buildings: nearest registered + top IoU candidates
// ---------------------------------------------------------------------------
for (const b of osmBuildings) {
  const comparisons = registered.map((r) => {
    const cmp = compareMP(b.mp, r.mp);
    return {
      registered_id: r.id, registered_name: r.name,
      dist_m: round(cmp.dist, 2),
      delta_osm_minus_reg_m: cmp.delta.map((v) => round(v, 2)),
      iou: round(cmp.iou, 4),
      overlap_of_osm: round(cmp.overlap_of_osm, 4),
      overlap_of_reg: round(cmp.overlap_of_reg, 4),
      area_ratio_osm_over_reg: round(cmp.areaB > 0 ? b.area / r.area : null, 3),
      intersection_m2: round(cmp.inter, 1),
    };
  });
  b.nearest_by_centroid = [...comparisons].sort((x, y) => x.dist_m - y.dist_m).slice(0, 3);
  b.top_by_iou = [...comparisons].sort((x, y) => y.iou - x.iou).slice(0, 3);
  b.best_iou_candidate = b.top_by_iou[0] || null;
}

// OSM buildings inside demo campus (expected 6 unnamed ways)
const campusBuildings = osmBuildings.filter((b) => b.location_class === 'demo_campus' || b.location_class === 'demo_campus_partial');
// OSM buildings inside 南昌医学院 polygon
const nmcBuildings = osmBuildings.filter((b) => b.in_nanchang_medical_college);

// Named buildings: summary by location class
const schoolNamed = osmBuildings.filter((b) => b.tags.building === 'school');
const schoolBuildings = osmBuildings.filter((b) => b.tags.building === 'school');
const houseBuildings = osmBuildings.filter((b) => b.tags.building === 'house');
const otherNamedOutside = osmBuildings.filter((b) => b.location_class === 'outside_demo_campus' && !b.in_nanchang_medical_college && b.tags.building !== 'house');

// ---------------------------------------------------------------------------
// Matched-pair assessment for OSM buildings inside demo campus
// ---------------------------------------------------------------------------
// Candidate correspondence rule: best IoU > 0.10 OR nearest centroid < 80 m.
// All candidates are reported as "suspected", not established fact.
const campusPairs = [];
for (const b of campusBuildings) {
  const byIou = b.top_by_iou[0];
  const byDist = b.nearest_by_centroid[0];
  const chosen = byIou.iou > 0 ? byIou : (byDist.dist_m <= 80 ? byDist : null);
  if (chosen) {
    const r = registered.find((x) => x.id === chosen.registered_id);
    const cmp = compareMP(b.mp, r.mp);
    const rectDiff = angleDiff180(b.rect?.long_axis_deg, r.rect?.long_axis_deg);
    campusPairs.push({
      osm_id: b.osm_id,
      osm_centroid: b.centroid,
      osm_area: b.area,
      osm_rect: b.rect,
      registered_id: r.id,
      registered_name: r.name,
      registered_centroid: r.centroid,
      registered_area: r.area,
      registered_rect: r.rect,
      selection_rule: byIou.iou > 0 ? 'best_iou>0' : 'nearest_centroid<=80m',
      dist_m: cmp.dist,
      delta_osm_minus_reg: cmp.delta,
      iou: cmp.iou,
      overlap_of_osm: cmp.overlap_of_osm,
      overlap_of_reg: cmp.overlap_of_reg,
      area_ratio_osm_over_reg: b.area / r.area,
      orientation_diff_deg: rectDiff,
      osm_orientation_deg: b.rect?.long_axis_deg ?? null,
      reg_orientation_deg: r.rect?.long_axis_deg ?? null,
    });
  } else {
    campusPairs.push({
      osm_id: b.osm_id, osm_centroid: b.centroid, osm_area: b.area, osm_rect: b.rect,
      matched: false,
      best_iou_candidate: byIou, nearest_by_centroid: byDist,
    });
  }
}

// Group-level comparison for the west strip: our hand-drawn map collapsed several
// OSM slabs into coarse envelopes, so group centroids are more meaningful than
// one-to-one IoU for the 综合实验中心 block.
function compareGroupToRegistered(label, osmIds, regIds) {
  const bs = osmIds.map((id) => osmBuildings.find((b) => b.osm_id === id)).filter(Boolean);
  const rs = regIds.map((id) => registered.find((r) => r.id === id)).filter(Boolean);
  if (!bs.length || !rs.length) return null;
  const osmUnion = safeUnion(bs.map((b) => b.mp));
  const regUnion = safeUnion(rs.map((r) => r.mp));
  const cmp = compareMP(osmUnion, regUnion);
  return {
    label, osm_ids: osmIds, registered_ids: rs.map((r) => r.id), registered_names: rs.map((r) => r.name),
    osm_union_area_m2: round(cmp.areaA, 1),
    osm_union_centroid: cmp.centroidA.map((v) => round(v, 2)),
    registered_union_area_m2: round(cmp.areaB, 1),
    registered_union_centroid: cmp.centroidB.map((v) => round(v, 2)),
    delta_osm_minus_registered: cmp.delta.map((v) => round(v, 2)),
    centroid_dist_m: round(cmp.dist, 2),
    intersection_m2: round(cmp.inter, 1),
    iou: round(cmp.iou, 4),
    overlap_of_osm: round(cmp.overlap_of_osm, 4),
    overlap_of_registered: round(cmp.overlap_of_reg, 4),
    area_ratio_osm_over_registered: round(cmp.areaB > 0 ? cmp.areaA / cmp.areaB : null, 3),
  };
}
const campusGroupAnalysis = [
  compareGroupToRegistered('综合实验中心 vs OSM 4 连排板楼 (1410–1413)', ['way/1391414410', 'way/1391414411', 'way/1391414412', 'way/1391414413'], ['bld-zonghe-lab']),
  compareGroupToRegistered('西5栋 vs OSM 1414', ['way/1391414414'], ['bld-west5']),
  compareGroupToRegistered('西侧 OSM 6 栋 vs 注册 综合实验中心+西5+西6', ['way/1391414409', 'way/1391414410', 'way/1391414411', 'way/1391414412', 'way/1391414413', 'way/1391414414'], ['bld-zonghe-lab', 'bld-west5', 'bld-west6']),
];

// OSM school buildings (23 named + 1 unnamed) inside 南昌医学院: distance to
// our registered footprints and to the demo campus boundary.
const schoolBuildingRows = schoolBuildings.map((b) => {
  const top = b.top_by_iou[0];
  const near = b.nearest_by_centroid[0];
  return {
    osm_id: b.osm_id, name: b.name, building: b.tags.building || null,
    tags: b.tags,
    centroid_local_m: b.centroid.map((v) => round(v, 2)),
    area_m2: round(b.area, 1),
    inside_nanchang_medical_college: b.in_nanchang_medical_college,
    inside_demo_campus_boundary: b.in_demo_campus_boundary,
    nearest_registered_id: near.registered_id,
    nearest_registered_name: near.registered_name,
    nearest_registered_centroid_dist_m: near.dist_m,
    max_intersection_with_any_registered_m2: top.intersection_m2,
    dist_to_demo_boundary_m: round(distPointToMPBoundary(b.centroid[0], b.centroid[1], boundaryMP), 2),
  };
});
const schoolDists = schoolBuildingRows.map((r) => r.nearest_registered_centroid_dist_m);
const schoolBoundaryDists = schoolBuildingRows.map((r) => r.dist_to_demo_boundary_m);
const schoolSummary = {
  count: schoolBuildingRows.length,
  named_count: schoolBuildingRows.filter((r) => r.name).length,
  unnamed_count: schoolBuildingRows.filter((r) => !r.name).length,
  all_inside_nanchang_medical_college: schoolBuildingRows.every((r) => r.inside_nanchang_medical_college),
  inside_demo_campus_boundary: schoolBuildingRows.filter((r) => r.inside_demo_campus_boundary).length,
  overlapping_any_registered_footprint: schoolBuildingRows.filter((r) => r.max_intersection_with_any_registered_m2 > 1).length,
  nearest_registered_centroid_dist_m: {
    min: round(Math.min(...schoolDists), 2), median: round(median(schoolDists), 2), max: round(Math.max(...schoolDists), 2),
  },
  dist_to_demo_boundary_m: {
    min: round(Math.min(...schoolBoundaryDists), 2), median: round(median(schoolBoundaryDists), 2), max: round(Math.max(...schoolBoundaryDists), 2),
  },
};

// Registered footprint containment in the OSM merged campus boundary
const regOutsideBoundary = registered.filter((r) => !pointInMP(r.centroid[0], r.centroid[1], boundaryMP)).map((r) => ({
  id: r.id, name: r.name, kind: r.kind,
  centroid_local_m: r.centroid.map((v) => round(v, 2)),
  dist_outside_boundary_m: round(distPointToMPBoundary(r.centroid[0], r.centroid[1], boundaryMP), 2),
}));
const boundaryContainment = {
  inside_count: registered.length - regOutsideBoundary.length,
  total: registered.length,
  outside: regOutsideBoundary,
};

// Similarity transform fit on reliable matched pairs (weighted/unweighted OLS),
// mapping registered -> OSM (i.e. correction to apply to our data):
//   [x_osm] = [a b][x_reg] + [tx]
//   [y_osm]   [c d][y_reg]   [ty]
// Also report residual after translation-only and after 4-parameter similarity.
function solveLinear(A, b) {
  // Gaussian elimination with partial pivoting; A n x n, b n
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    const div = M[c][c];
    for (let k = c; k <= n; k++) M[c][k] /= div;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row) => row[n]);
}
function fitAffine(pairs) {
  // pairs: [{src:[x,y], dst:[x,y]}]
  if (pairs.length < 3) return null;
  const AtA = Array.from({ length: 3 }, () => Array(3).fill(0));
  const Atx = [0, 0, 0], Aty = [0, 0, 0];
  for (const { src, dst } of pairs) {
    const row = [src[0], src[1], 1];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) AtA[i][j] += row[i] * row[j];
      Atx[i] += row[i] * dst[0];
      Aty[i] += row[i] * dst[1];
    }
  }
  const px = solveLinear(AtA, Atx), py = solveLinear(AtA, Aty);
  if (!px || !py) return null;
  const res = pairs.map(({ src, dst }) => {
    const pxp = px[0] * src[0] + px[1] * src[1] + px[2];
    const pyp = py[0] * src[0] + py[1] * src[1] + py[2];
    return { dx: pxp - dst[0], dy: pyp - dst[1], e: Math.hypot(pxp - dst[0], pyp - dst[1]) };
  });
  const a = px[0], b = px[1], c = py[0], d = py[1];
  const ex = a + d, ey = c - b; // complex a+i*c? For [x';y']=[a b;c d][x;y], scale/rotation
  const scale = Math.sqrt(Math.abs(a * d - b * c));
  const rotationDeg = Math.atan2(c - b, a + d) * 180 / Math.PI;
  return {
    matrix: { a, b, c, d, tx: px[2], ty: py[2] },
    tx: px[2], ty: py[2],
    scale, rotationDeg,
    residuals: res.map((r) => r.e),
    rmse: rms(res.map((r) => r.e)),
    mean: mean(res.map((r) => r.e)),
    max: Math.max(...res.map((r) => r.e)),
  };
}
function fitTranslation(pairs) {
  if (!pairs.length) return null;
  const dx = mean(pairs.map((p) => p.dst[0] - p.src[0]));
  const dy = mean(pairs.map((p) => p.dst[1] - p.src[1]));
  const res = pairs.map(({ src, dst }) => Math.hypot(dx - (dst[0] - src[0]), dy - (dst[1] - src[1])));
  return { dx, dy, magnitude: Math.hypot(dx, dy), residuals: res, rmse: rms(res), mean: mean(res), max: Math.max(...res) };
}
function fitSimilarity(pairs) {
  // Umeyama 2D similarity mapping src->dst.
  if (pairs.length < 2) return null;
  const n = pairs.length;
  const mx = mean(pairs.map((p) => p.src[0])), my = mean(pairs.map((p) => p.src[1]));
  const nx = mean(pairs.map((p) => p.dst[0])), ny = mean(pairs.map((p) => p.dst[1]));
  let sxx = 0, sxy = 0, syx = 0, syy = 0, srcVar = 0;
  for (const { src, dst } of pairs) {
    const x = src[0] - mx, y = src[1] - my, X = dst[0] - nx, Y = dst[1] - ny;
    sxx += x * X; sxy += x * Y; syx += y * X; syy += y * Y;
    srcVar += x * x + y * y;
  }
  const a = (sxx + syy) / srcVar, b = (syx - sxy) / srcVar; // [X;Y] = [a -b; b a][x;y]
  const c = -b, d = a;
  const tx = nx - (a * mx + b * my), ty = ny - (c * mx + d * my);
  const res = pairs.map(({ src, dst }) => {
    const px = a * src[0] + b * src[1] + tx, py = c * src[0] + d * src[1] + ty;
    return Math.hypot(px - dst[0], py - dst[1]);
  });
  return {
    matrix: { a, b, c, d, tx, ty }, tx, ty,
    scale: Math.sqrt(a * a + b * b),
    rotationDeg: Math.atan2(c, a) * 180 / Math.PI,
    residuals: res, rmse: rms(res), mean: mean(res), max: Math.max(...res),
  };
}

const matchedPairsForFit = campusPairs.filter((p) => p.matched !== false && p.registered_id).map((p) => ({
  src: p.registered_centroid, dst: p.osm_centroid, osm_id: p.osm_id, registered_id: p.registered_id,
}));
const translationFit = fitTranslation(matchedPairsForFit);
const similarityFit = fitSimilarity(matchedPairsForFit);
const affineFit = fitAffine(matchedPairsForFit);

// ---------------------------------------------------------------------------
// Water validation: OSM water vs handdrawn-context water
// ---------------------------------------------------------------------------
// Compare every OSM water polygon inside demo campus with every handdrawn water context polygon.
const campusWater = osmWater.filter((w) => w.in_demo_campus_boundary || (safeIntersection(w.mp, boundaryMP) && mpArea(safeIntersection(w.mp, boundaryMP)) > 500));
// Registered footprints intersecting OSM water (should be near zero)
const registeredWaterOverlaps = [];
for (const r of registered) {
  for (const w of campusWater) {
    const inter = safeIntersection(r.mp, w.mp);
    const a = inter ? mpArea(inter) : 0;
    if (a > 1) registeredWaterOverlaps.push({ registered_id: r.id, registered_name: r.name, osm_water_id: w.osm_id, osm_water_name: w.name || null, intersection_m2: round(a, 1) });
  }
}
const waterComparisons = [];
for (const w of campusWater) {
  const row = { osm_id: w.osm_id, osm_name: w.name, osm_tags: w.tags, osm_centroid: w.centroid, osm_area: w.area, candidates: [] };
  for (const c of contextWater) {
    const cmp = compareMP(w.mp, c.mp);
    row.candidates.push({
      context_id: c.id, context_name: c.name,
      context_centroid: c.centroid, context_area: c.area,
      dist_m: round(cmp.dist, 2), delta_osm_minus_context: cmp.delta.map((v) => round(v, 2)),
      iou: round(cmp.iou, 4), overlap_of_osm: round(cmp.overlap_of_osm, 4), overlap_of_reg: round(cmp.overlap_of_reg, 4),
      area_ratio_osm_over_context: round(c.area > 0 ? w.area / c.area : null, 3),
    });
  }
  // Also compare with existing repo water candidates clipped to boundary, if present
  waterComparisons.push(row);
}
// OSM 望月湖 vs existing water candidate way/1282006508 and 317070822 (verify raw vs repo)
const waterCandidateCheck = candWaterFc.features.map((f) => {
  const id = f.properties.osm_id;
  const raw = rawById.get(id);
  if (!raw) return { osm_id: id, raw_found: false };
  const rawMP = rawWayToLocalMP(raw);
  const wgsRing = rawWayToWgsRing(raw);
  const candMP = normalizeMP([f.geometry.coordinates.map((r) => r.map((p) => toLocal(p)))]);
  const cmp = compareMP(rawMP, candMP);
  return {
    osm_id: id, name: f.properties.name || raw.tags?.name || null,
    raw_area_m2: round(mpArea(rawMP), 1), candidate_area_m2: round(mpArea(candMP), 1),
    iou_raw_vs_repo_candidate: round(cmp.iou, 4),
    clip_expected: candMP !== null,
  };
});

// ---------------------------------------------------------------------------
// Sports validation: OSM pitches vs registered sports footprints
// ---------------------------------------------------------------------------
const sportsComparisons = [];
for (const s of osmSports) {
  if (!s.in_demo_campus_boundary && !(safeIntersection(s.mp, boundaryMP) && mpArea(safeIntersection(s.mp, boundaryMP)) > 300)) continue;
  const row = { osm_id: s.osm_id, tags: s.tags, osm_centroid: s.centroid, osm_area: s.area, osm_rect: s.rect, candidates: [] };
  for (const r of registered.filter((x) => ['sports', 'sports-field', 'plaza'].includes(x.kind))) {
    const cmp = compareMP(s.mp, r.mp);
    row.candidates.push({
      registered_id: r.id, registered_name: r.name, registered_kind: r.kind,
      dist_m: round(cmp.dist, 2), delta_osm_minus_reg: cmp.delta.map((v) => round(v, 2)),
      iou: round(cmp.iou, 4), area_ratio_osm_over_reg: round(r.area > 0 ? s.area / r.area : null, 3),
    });
  }
  row.candidates.sort((a, b) => a.dist_m - b.dist_m);
  row.nearest = row.candidates[0] || null;
  row.best_iou = [...row.candidates].sort((a, b) => b.iou - a.iou)[0] || null;
  sportsComparisons.push(row);
}

// ---------------------------------------------------------------------------
// Existing candidate buildings vs registered (exact same six, for traceability)
// ---------------------------------------------------------------------------
// Use raw (identical to candidate file per candidateMatches) so polygons have same local projection.

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------
const summary = {
  generated_at_utc: new Date().toISOString(),
  osm_query_timestamp_osm_base: osmRaw.osm3s?.timestamp_osm_base || null,
  osm_attribution: '© OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)',
  osm_raw_elements: rawElements.length,
  osm_raw_ways_with_geometry: rawElements.filter((e) => e.type === 'way' && e.geometry).length,
  osm_building_count: osmBuildings.length,
  osm_building_counts_by_location_class: countBy(osmBuildings.map((b) => b.location_class)),
  osm_building_counts_by_building_tag: countBy(osmBuildings.map((b) => b.tags.building || 'unknown')),
  osm_school_buildings_total: schoolBuildings.length,
  osm_school_buildings_named: schoolBuildings.filter((b) => b.name).length,
  osm_school_buildings_in_nanchang_medical_college: nmcBuildings.filter((b) => b.tags.building === 'school').length,
  osm_named_school_buildings_with_exact_or_alias_name_match: registeredNameMatches.filter((m) => m.relation.some((x) => x === 'exact' || x === 'alias-in-registered-name')).length,
  osm_buildings_inside_demo_campus: campusBuildings.length,
  osm_buildings_inside_demo_campus_named: campusBuildings.filter((b) => b.name).length,
  osm_buildings_inside_demo_campus_unmatched: campusPairs.filter((p) => p.matched === false || !p.registered_id).length,
  registered_footprints: registered.length,
  registered_total_area_m2_computed: round(regAreaSum, 1),
  registered_total_area_m2_property_sum: round(regAreaPropSum, 1),
  nanchang_medical_college_polygon: {
    osm_id: 'way/1023100301', name: nmcEl.tags?.name || null,
    area_m2: round(mpArea(nmcMP), 1), centroid: mpCentroid(nmcMP).map((v) => round(v, 2)), bbox: mapObj(mpBBox(nmcMP), (v) => round(v, 2)),
  },
  demo_campus_boundary: {
    area_m2: round(mpArea(boundaryMP), 1), centroid: mpCentroid(boundaryMP).map((v) => round(v, 2)), bbox: mapObj(mpBBox(boundaryMP), (v) => round(v, 2)),
  },
  registered_name_matches: registeredNameMatches.length,
  registered_name_matches_inside_demo_campus: registeredNameMatches.filter((m) => m.location_class === 'demo_campus' || m.location_class === 'demo_campus_partial').length,
  registered_centroids_inside_demo_boundary: boundaryContainment.inside_count,
  registered_centroids_outside_demo_boundary: regOutsideBoundary,
  candidate_file_checks: candidateMatches,
  water_candidate_checks: waterCandidateCheck,
};
function countBy(arr) { const o = {}; for (const x of arr) o[x] = (o[x] || 0) + 1; return o; }
function mapObj(o, fn) { const out = {}; for (const k of Object.keys(o)) out[k] = fn(o[k]); return out; }

// Summary stats for pairs
const pairSummary = (() => {
  const ps = campusPairs.filter((p) => p.matched !== false && p.registered_id);
  const dists = ps.map((p) => p.dist_m);
  const ious = ps.map((p) => p.iou);
  const ratios = ps.map((p) => p.area_ratio_osm_over_reg);
  const orient = ps.map((p) => p.orientation_diff_deg).filter((v) => v != null);
  return {
    count: ps.length,
    centroid_offset_m: { median: median(dists), mean: mean(dists), rms: rms(dists), min: Math.min(...dists), max: Math.max(...dists) },
    iou: { median: median(ious), mean: mean(ious), min: Math.min(...ious), max: Math.max(...ious) },
    area_ratio_osm_over_reg: { median: median(ratios), mean: mean(ratios), min: Math.min(...ratios), max: Math.max(...ratios) },
    orientation_diff_deg: orient.length ? { median: median(orient), mean: mean(orient), max: Math.max(...orient) } : null,
  };
})();

// OSM inside campus list with key fields for outputs
const compactOsm = (b) => ({
  osm_id: b.osm_id,
  name: b.name,
  building: b.tags.building || null,
  tags: b.tags,
  location_class: b.location_class,
  in_nanchang_medical_college: b.in_nanchang_medical_college,
  in_demo_campus_boundary: b.in_demo_campus_boundary,
  centroid_local_m: b.centroid.map((v) => round(v, 2)),
  area_m2: round(b.area, 1),
  bbox_local_m: mapObj(b.bbox, (v) => round(v, 2)),
  orientation: b.rect,
  nearest_by_centroid: b.nearest_by_centroid,
  top_by_iou: b.top_by_iou,
});

const result = {
  summary,
  pair_summary: pairSummary,
  fits: {
    note: 'Fit maps registered footprint centroid -> OSM building centroid (x=east, y=south, metres). Use matrix to preview a correction to registered/OSM data; do NOT apply without review.',
    translation_osm_minus_registered: translationFit && {
      dx_east_m: round(translationFit.dx, 2), dy_south_m: round(translationFit.dy, 2), magnitude_m: round(translationFit.magnitude, 2),
      residuals_m: translationFit.residuals.map((v) => round(v, 2)),
      rmse_m: round(translationFit.rmse, 2), mean_m: round(translationFit.mean, 2), max_m: round(translationFit.max, 2),
    },
    similarity_registered_to_osm: similarityFit && {
      rotation_deg: round(similarityFit.rotationDeg, 3), scale: round(similarityFit.scale, 4),
      matrix: mapObj(similarityFit.matrix, (v) => round(v, 5)),
      residuals_m: similarityFit.residuals.map((v) => round(v, 2)),
      rmse_m: round(similarityFit.rmse, 2), mean_m: round(similarityFit.mean, 2), max_m: round(similarityFit.max, 2),
    },
    affine_registered_to_osm: affineFit && {
      matrix: mapObj(affineFit.matrix, (v) => round(v, 5)),
      rotation_deg_equiv: round(affineFit.rotationDeg, 3), scale_equiv: round(affineFit.scale, 4),
      residuals_m: affineFit.residuals.map((v) => round(v, 2)),
      rmse_m: round(affineFit.rmse, 2), mean_m: round(affineFit.mean, 2), max_m: round(affineFit.max, 2),
    },
  },
  campus_group_analysis: campusGroupAnalysis,
  boundary_containment: boundaryContainment,
  registered_water_overlaps: registeredWaterOverlaps,
  school_buildings_in_nanchang_medical_college_summary: schoolSummary,
  school_buildings_in_nanchang_medical_college: schoolBuildingRows,
  campus_building_pairs: campusPairs.map((p) => ({
    ...p,
    osm_centroid: p.osm_centroid?.map((v) => round(v, 2)),
    registered_centroid: p.registered_centroid?.map((v) => round(v, 2)),
    osm_area: round(p.osm_area, 1),
    registered_area: round(p.registered_area, 1),
    dist_m: round(p.dist_m, 2),
    delta_osm_minus_reg: p.delta_osm_minus_reg?.map((v) => round(v, 2)),
    iou: round(p.iou, 4),
    overlap_of_osm: round(p.overlap_of_osm, 4),
    overlap_of_reg: round(p.overlap_of_reg, 4),
    area_ratio_osm_over_reg: round(p.area_ratio_osm_over_reg, 3),
    orientation_diff_deg: round(p.orientation_diff_deg, 2),
  })),
  osm_buildings_all: osmBuildings.map(compactOsm),
  osm_buildings_in_demo_campus: campusBuildings.map(compactOsm),
  osm_buildings_in_nanchang_medical_college: nmcBuildings.map(compactOsm),
  registered_name_matches: registeredNameMatches,
  water_comparisons: waterComparisons.map((w) => ({
    ...w,
    osm_centroid: w.osm_centroid.map((v) => round(v, 2)),
    osm_area: round(w.osm_area, 1),
    candidates: w.candidates.map((c) => ({ ...c, context_centroid: c.context_centroid.map((v) => round(v, 2)), context_area: round(c.context_area, 1) })),
  })),
  sports_comparisons: sportsComparisons.map((s) => ({
    ...s,
    osm_centroid: s.osm_centroid.map((v) => round(v, 2)),
    osm_area: round(s.osm_area, 1),
  })),
  context_water: contextWater.map((c) => ({
    id: c.id, name: c.name, centroid_local_m: c.centroid.map((v) => round(v, 2)), area_m2: round(c.area, 1),
    bbox_local_m: mapObj(c.bbox, (v) => round(v, 2)),
  })),
};

fs.writeFileSync(path.join(OUT, 'osm-validation-results.json'), JSON.stringify(result, null, 2) + '\n');

// ---------------------------------------------------------------------------
// CSV: all OSM buildings with nearest/top candidate summary
// ---------------------------------------------------------------------------
const csvEsc = (v) => {
  if (v == null) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csvRows = [];
csvRows.push(['section', 'osm_id', 'osm_name', 'registered_id', 'registered_name', 'location_class', 'osm_centroid_x', 'osm_centroid_y', 'osm_area_m2', 'registered_centroid_x', 'registered_centroid_y', 'registered_area_m2', 'centroid_dist_m', 'delta_dx_east_m', 'delta_dy_south_m', 'iou', 'overlap_of_osm', 'overlap_of_reg', 'area_ratio_osm_over_reg', 'orientation_diff_deg', 'note']);
for (const b of osmBuildings) {
  const topIou = b.top_by_iou[0];
  const near = b.nearest_by_centroid[0];
  const isDemo = b.location_class === 'demo_campus';
  const hasOverlap = topIou.iou > 0;
  const c = isDemo && hasOverlap ? topIou : near;
  const regRow = registered.find((r) => r.id === c.registered_id);
  const section = isDemo ? (hasOverlap ? 'osm_campus_building_best_iou' : 'osm_campus_building_no_overlap_nearest') : 'osm_building_nearest';
  csvRows.push([
    section,
    b.osm_id, b.name || '', c.registered_id, c.registered_name,
    b.location_class,
    round(b.centroid[0], 2), round(b.centroid[1], 2), round(b.area, 1),
    isDemo ? regRow.centroid[0].toFixed(2) : '',
    isDemo ? regRow.centroid[1].toFixed(2) : '',
    isDemo ? round(regRow.area, 1) : '',
    c.dist_m, c.delta_osm_minus_reg_m[0], c.delta_osm_minus_reg_m[1],
    c.iou, c.overlap_of_osm, c.overlap_of_reg, c.area_ratio_osm_over_reg,
    isDemo && hasOverlap ? round(angleDiff180(b.rect?.long_axis_deg, regRow.rect?.long_axis_deg), 2) : '',
    '',
  ]);
}
for (const m of registeredNameMatches) {
  csvRows.push(['name_match', m.osm_id, m.osm_name, m.registered_id, m.registered_name, m.location_class, m.osm_centroid[0], m.osm_centroid[1], m.osm_area_m2, m.registered_centroid[0], m.registered_centroid[1], m.registered_area_m2, m.centroid_dist_m, '', '', m.iou, '', '', '', '', m.relation.join('+')]);
}
fs.writeFileSync(path.join(OUT, 'building-comparison.csv'), csvRows.map((r) => r.map(csvEsc).join(',')).join('\n') + '\n');

// ---------------------------------------------------------------------------
// Derived GeoJSON: all raw OSM buildings + water + sports, WGS84 and local
// (ODbL attribution/source/license fields on every feature)
// ---------------------------------------------------------------------------
function fc(features, name, crsNote) {
  return {
    type: 'FeatureCollection',
    name,
    crs_note: crsNote,
    attribution: '© OpenStreetMap contributors',
    license: 'ODbL-1.0',
    source: 'OpenStreetMap Overpass API export 2026-12-19T16:08:46Z',
    query_bbox_wgs84: [115.735, 28.598, 115.780, 28.625],
    features,
  };
}
const osmClassById = new Map(osmBuildings.map((b) => [b.osm_id, b]));
const wgsFeatures = [];
const localFeatures = [];
for (const b of osmBuildings) {
  const rawRing = rawWayToWgsRing(rawById.get(b.osm_id));
  wgsFeatures.push({
    type: 'Feature', id: b.osm_id,
    geometry: { type: 'Polygon', coordinates: [rawRing] },
    properties: {
      osm_id: b.osm_id, name: b.name, osm_tags: b.tags, location_class: b.location_class,
      in_nanchang_medical_college: b.in_nanchang_medical_college,
      in_demo_campus_boundary: b.in_demo_campus_boundary,
      source: 'OpenStreetMap (Overpass API)', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors',
      osm_timestamp: osmRaw.osm3s.timestamp_osm_base,
    },
  });
  localFeatures.push({
    type: 'Feature', id: b.osm_id,
    geometry: { type: 'Polygon', coordinates: [ensureClosed(b.mp[0][0].map(([x, y]) => [round(x, 3), round(y, 3)]))] },
    properties: {
      osm_id: b.osm_id, name: b.name, osm_tags: b.tags, location_class: b.location_class,
      centroid_local_m: b.centroid.map((v) => round(v, 2)), area_m2: round(b.area, 1),
      crs_note: 'campus-local metres: x=east, y=south, origin WGS84 115.755E,28.610N; UTM50N relative; NOT EPSG:4326',
      source: 'OpenStreetMap (Overpass API)', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors',
      osm_timestamp: osmRaw.osm3s.timestamp_osm_base,
    },
  });
}
const waterFeaturesWgs = [];
for (const w of osmWater) {
  const rawRing = rawWayToWgsRing(rawById.get(w.osm_id));
  waterFeaturesWgs.push({
    type: 'Feature', id: w.osm_id,
    geometry: { type: 'Polygon', coordinates: [rawRing] },
    properties: {
      osm_id: w.osm_id, name: w.name, osm_tags: w.tags,
      in_demo_campus_boundary: w.in_demo_campus_boundary,
      area_m2_local: round(w.area, 1),
      source: 'OpenStreetMap (Overpass API)', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors',
      osm_timestamp: osmRaw.osm3s.timestamp_osm_base,
    },
  });
}
const sportsFeaturesWgs = [];
const waterFeaturesLocal = [];
const sportsFeaturesLocal = [];
for (const w of osmWater) {
  waterFeaturesLocal.push({
    type: 'Feature', id: w.osm_id,
    geometry: { type: 'Polygon', coordinates: [ensureClosed(w.mp[0][0].map(([x, y]) => [round(x, 3), round(y, 3)]))] },
    properties: {
      osm_id: w.osm_id, name: w.name, osm_tags: w.tags, in_demo_campus_boundary: w.in_demo_campus_boundary,
      area_m2: round(w.area, 1), centroid_local_m: w.centroid.map((v) => round(v, 2)),
      source: 'OpenStreetMap (Overpass API)', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors',
      osm_timestamp: osmRaw.osm3s.timestamp_osm_base,
    },
  });
}
for (const s of osmSports) {
  const rawRing = rawWayToWgsRing(rawById.get(s.osm_id));
  sportsFeaturesWgs.push({
    type: 'Feature', id: s.osm_id,
    geometry: { type: 'Polygon', coordinates: [rawRing] },
    properties: {
      osm_id: s.osm_id, name: s.name, osm_tags: s.tags,
      in_demo_campus_boundary: s.in_demo_campus_boundary,
      area_m2_local: round(s.area, 1),
      source: 'OpenStreetMap (Overpass API)', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors',
      osm_timestamp: osmRaw.osm3s.timestamp_osm_base,
    },
  });
  sportsFeaturesLocal.push({
    type: 'Feature', id: s.osm_id,
    geometry: { type: 'Polygon', coordinates: [ensureClosed(s.mp[0][0].map(([x, y]) => [round(x, 3), round(y, 3)]))] },
    properties: {
      osm_id: s.osm_id, name: s.name, osm_tags: s.tags, in_demo_campus_boundary: s.in_demo_campus_boundary,
      area_m2: round(s.area, 1), centroid_local_m: s.centroid.map((v) => round(v, 2)),
      source: 'OpenStreetMap (Overpass API)', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors',
      osm_timestamp: osmRaw.osm3s.timestamp_osm_base,
    },
  });
}
const institutionFeaturesLocal = [];
for (const el of rawElements) {
  const t = el.tags || {};
  if (el.type !== 'way' || !el.geometry) continue;
  if (!(t.amenity === 'university' || t.landuse === 'education')) continue;
  const mp = rawWayToLocalMP(el);
  institutionFeaturesLocal.push({
    type: 'Feature', id: `${el.type}/${el.id}`,
    geometry: { type: 'Polygon', coordinates: [ensureClosed(mp[0][0].map(([x, y]) => [round(x, 3), round(y, 3)]))] },
    properties: {
      osm_id: `${el.type}/${el.id}`, name: t.name || null, osm_tags: t,
      source: 'OpenStreetMap (Overpass API)', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors',
      osm_timestamp: osmRaw.osm3s.timestamp_osm_base,
    },
  });
}
const boundaryLocal = [{
  type: 'Feature', id: 'demo-campus-boundary',
  geometry: { type: 'Polygon', coordinates: boundaryWgs.map((ring) => ensureClosed(ring.map((p) => toLocal(p))).map(([x, y]) => [round(x, 3), round(y, 3)])) },
  properties: { ...boundaryFc.features[0].properties, attribution: '© OpenStreetMap contributors', license: 'ODbL-1.0' },
}];
const contextWaterLocal = contextWater.map((c) => ({
  type: 'Feature', id: c.id,
  geometry: { type: 'Polygon', coordinates: [ensureClosed(c.mp[0][0].map(([x, y]) => [round(x, 3), round(y, 3)]))] },
  properties: { id: c.id, name: c.name, source: 'map-context-2026.json (2026 handdrawn map, coarse trace)', crs: 'campus-local metres' },
}));
fs.writeFileSync(path.join(OUT, 'osm-buildings-wgs84-2026-12-20.geojson'), JSON.stringify(fc(wgsFeatures, 'osm-buildings-wgs84-2026-12-20', 'WGS84 lon/lat (EPSG:4326), straight from Overpass geometry'), null, 1) + '\n');
fs.writeFileSync(path.join(OUT, 'osm-buildings-local-2026-12-20.geojson'), JSON.stringify(fc(localFeatures, 'osm-buildings-campus-local-2026-12-20', 'campus-local metres: x=east, y=south; same chain as registered-campus-v1'), null, 1) + '\n');
fs.writeFileSync(path.join(OUT, 'osm-water-wgs84-2026-12-20.geojson'), JSON.stringify(fc(waterFeaturesWgs, 'osm-water-wgs84-2026-12-20', 'WGS84 lon/lat (EPSG:4326)'), null, 1) + '\n');
fs.writeFileSync(path.join(OUT, 'osm-water-local-2026-12-20.geojson'), JSON.stringify(fc(waterFeaturesLocal, 'osm-water-campus-local-2026-12-20', 'campus-local metres'), null, 1) + '\n');
fs.writeFileSync(path.join(OUT, 'osm-sports-wgs84-2026-12-20.geojson'), JSON.stringify(fc(sportsFeaturesWgs, 'osm-sports-wgs84-2026-12-20', 'WGS84 lon/lat (EPSG:4326)'), null, 1) + '\n');
fs.writeFileSync(path.join(OUT, 'osm-sports-local-2026-12-20.geojson'), JSON.stringify(fc(sportsFeaturesLocal, 'osm-sports-campus-local-2026-12-20', 'campus-local metres'), null, 1) + '\n');
fs.writeFileSync(path.join(OUT, 'osm-institutions-local-2026-12-20.geojson'), JSON.stringify(fc(institutionFeaturesLocal, 'osm-institutions-campus-local-2026-12-20', 'campus-local metres'), null, 1) + '\n');
fs.writeFileSync(path.join(OUT, 'demo-campus-boundary-local-2026-12-20.geojson'), JSON.stringify(fc(boundaryLocal, 'demo-campus-boundary-local-2026-12-20', 'campus-local metres; OSM merged institution-area candidate, not official boundary'), null, 1) + '\n');
fs.writeFileSync(path.join(OUT, 'handdrawn-context-water-local-2026-12-20.geojson'), JSON.stringify({ type: 'FeatureCollection', name: 'handdrawn-context-water-local', crs_note: 'campus-local metres; from src/data/registered-campus-v1/map-context-2026.json (2026 handdrawn map coarse trace, NOT OSM)', features: contextWaterLocal }, null, 1) + '\n');

// ---------------------------------------------------------------------------
// Console summary
// ---------------------------------------------------------------------------
console.log('=== SUMMARY ===');
console.log(JSON.stringify(summary, null, 2));
console.log('\n=== SCHOOL BUILDINGS SUMMARY ===');
console.log(JSON.stringify(schoolSummary, null, 2));
console.log('\n=== CAMPUS GROUP ANALYSIS ===');
console.log(JSON.stringify(campusGroupAnalysis, null, 2));
console.log('\n=== BOUNDARY CONTAINMENT ===');
console.log(JSON.stringify(boundaryContainment, null, 2));
console.log('\n=== REGISTERED WATER OVERLAPS ===');
console.log(JSON.stringify(registeredWaterOverlaps, null, 2));
console.log('\n=== NAME MATCHES ===');
console.log(JSON.stringify(registeredNameMatches, null, 2));
console.log('\n=== CAMPUS OSM BUILDINGS (6 expected) ===');
for (const b of campusBuildings) {
  console.log(b.osm_id, b.name || '(unnamed)', 'centroid', b.centroid.map((v) => round(v, 1)).join(','), 'area', round(b.area, 1));
  console.log('  by IoU:', b.top_by_iou.map((c) => `${c.registered_id}(${c.registered_name}) iou=${c.iou} dist=${c.dist_m}`).join(' | '));
  console.log('  by dist:', b.nearest_by_centroid.map((c) => `${c.registered_id}(${c.registered_name}) dist=${c.dist_m} iou=${c.iou}`).join(' | '));
}
console.log('\n=== PAIRS ===');
console.log(JSON.stringify(campusPairs, null, 2));
console.log('\n=== PAIR SUMMARY ===');
console.log(JSON.stringify(pairSummary, null, 2));
console.log('\n=== FITS ===');
console.log(JSON.stringify(result.fits, null, 2));
console.log('\n=== WATER ===');
console.log(JSON.stringify(waterComparisons, null, 2));
console.log('\n=== SPORTS ===');
console.log(JSON.stringify(sportsComparisons.map((s) => ({ osm_id: s.osm_id, tags: s.tags, centroid: s.osm_centroid, area: s.osm_area, nearest: s.nearest, best_iou: s.best_iou })), null, 2));
console.log('\n=== CANDIDATES CHECK ===');
console.log(JSON.stringify({ candidateMatches, waterCandidateCheck }, null, 2));
