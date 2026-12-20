#!/usr/bin/env node
/**
 * Project raw Overture WGS84 GeoJSON (from fetch_overture_extract.py) to campus-local
 * metres using the demo's own coordinate chain: WGS84 -> UTM 50N -> campus-local
 * (origin 115.755E, 28.610N; x=east, y=south), via src/data/coordinates.js.
 *
 * Also writes local copies of the Round 6 merged boundary and the hand-drawn
 * context water polygons for comparison. Does not modify any demo/registration/GIS file.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { wgs84ToLocal } from '../../src/data/coordinates.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../../');
const RAW = path.join(__dirname, 'raw');
const RELEASE = '2026-12-16.0';
const ATTRIBUTION = '© Overture Maps Foundation contributors, ODbL 1.0';
const SOURCE = 'Overture Maps ' + RELEASE;
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const writeJson = (p, o) => fs.writeFileSync(p, JSON.stringify(o, null, 1));

function mapCoords(v, fn) {
  if (!Array.isArray(v)) return v;
  if (v.length >= 2 && typeof v[0] === 'number' && typeof v[1] === 'number') return fn(v);
  return v.map((x) => mapCoords(x, fn));
}

for (const [type, outName] of [
  ['building', 'overture-buildings-local-2026-12-20.geojson'],
  ['building_part', 'overture-building-parts-local-2026-12-20.geojson'],
  ['water', 'overture-water-local-2026-12-20.geojson'],
]) {
  const rawPath = path.join(RAW, `overture-${type}-raw-wgs84.geojson`);
  if (!fs.existsSync(rawPath)) {
    console.log('skip missing', rawPath);
    continue;
  }
  const raw = readJson(rawPath);
  const features = raw.features.map((f) => ({
    type: 'Feature',
    id: f.id,
    geometry: f.geometry
      ? { ...f.geometry, coordinates: mapCoords(f.geometry.coordinates, (p) => wgs84ToLocal([p[0], p[1]])) }
      : null,
    properties: {
      ...f.properties,
      overture_feature_type: type,
      overture_release: RELEASE,
      source: SOURCE,
      license: 'ODbL 1.0',
      attribution: ATTRIBUTION,
    },
  }));
  writeJson(path.join(__dirname, outName), {
    type: 'FeatureCollection',
    name: outName.replace(/\.geojson$/, ''),
    overture_release: RELEASE,
    crs: 'campus-local metres (origin WGS84 115.755E, 28.610N; x=east, y=south)',
    license: 'ODbL 1.0',
    attribution: ATTRIBUTION,
    features,
  });
  console.log(outName, features.length, 'features');
}

// Boundary local copy (Round 6 merged candidate; OSM ODbL)
const boundary = readJson(path.join(ROOT, 'demos/nanchang-campus/public/data/gis/candidates/round6-campus-boundary.geojson'));
const boundaryLocal = {
  type: 'FeatureCollection',
  name: 'demo-campus-boundary-local-2026-12-20',
  note: 'Local-coordinate copy of round6-campus-boundary.geojson for analysis/plotting only; not modified.',
  features: boundary.features.map((f) => ({
    type: 'Feature',
    properties: { ...f.properties },
    geometry: { ...f.geometry, coordinates: mapCoords(f.geometry.coordinates, (p) => wgs84ToLocal([p[0], p[1]])) },
  })),
};
writeJson(path.join(__dirname, 'demo-campus-boundary-local-2026-12-20.geojson'), boundaryLocal);
console.log('boundary local copy', boundaryLocal.features.length, 'features');

// Hand-drawn context water local copy (same affine as 2026 registration; for water comparison only)
const reg = readJson(path.join(ROOT, 'src/data/registered-campus-v1/registration-2026-handdrawn.json'));
const mapContext = readJson(path.join(ROOT, 'src/data/registered-campus-v1/map-context-2026.json'));
const P = reg.parameters;
const px2local = ([px, py]) => [P.a * px + P.b * py + P.c, P.d * px + P.e * py + P.f];
const waterFeatures = (mapContext.water || []).map((w) => {
  const ring = w.pixel.map(px2local);
  const a = ring[0], b = ring[ring.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) ring.push([a[0], a[1]]);
  return {
    type: 'Feature',
    properties: { id: w.id, name: w.name, source: 'map-context-2026.json (hand-drawn rough context, affine pixel->local)', note: w.note || null },
    geometry: { type: 'Polygon', coordinates: [ring] },
  };
});
writeJson(path.join(__dirname, 'handdrawn-context-water-local-2026-12-20.geojson'), {
  type: 'FeatureCollection',
  name: 'handdrawn-context-water-local-2026-12-20',
  features: waterFeatures,
});
console.log('handdrawn context water local copy', waterFeatures.length, 'features');
