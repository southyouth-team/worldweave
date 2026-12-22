#!/usr/bin/env node
/**
 * 参考校园旧快照 -> 「模型资产库 + 场景实例」新格式迁移核心逻辑（纯函数，无数据库/文件依赖）。
 *
 * 该文件同时用于：
 * - server/scripts/migrate-model-assets.cjs（真实迁移 CLI）；
 * - server 单元测试（哈希去重、资产数量、实例转换、旧格式兼容）。
 *
 * 为避免生产 server 容器额外依赖 three，本文件包含与前端引擎等价的纯数据配方推导
 * （建筑/道路/水体/绿地/运动场/广场/树），输出与前端 createReferenceBuildingModel /
 * createReferenceSceneFeatureModel 可重建的 recipe 资产。
 */
'use strict';

const crypto = require('node:crypto');

const ASSET_SCHEMA_VERSION = 1;
const ASSET_ID_PREFIX = 'sma_';
const SNAPSHOT_ASSET_FORMAT_VERSION = 1;
const SNAPSHOT_VERSION = 5;

// ---- 参考校园「校园 Demo」配色（与 src/three/world/campus/referenceCampusPalette.js 同步） ----
const BUILDING_DETAILS = {
  window: '#6f9ca5',
  trim: '#f0ece1',
  door: '#7b6a58',
  stone: '#cfc8b8',
  stoneLight: '#e6e0d3',
};
const PALETTE = {
  environment: {
    sky: '#b9d1d9',
    fog: '#b9d1d9',
    hemisphereSky: '#e7f5ff',
    hemisphereGround: '#71836c',
    hemisphereIntensity: 1.8,
    sunColor: '#fff0d7',
    sunIntensity: 2.85,
    sunDirection: [-42, 78, 36],
    exposure: 1.08,
    fogNearMeters: 1307.7,
    fogFarMeters: 3230.8,
  },
  ground: { campus: '#93ab7d', horizon: '#c6d5d1' },
  green: { woodland: '#4f7e55', island: '#86ad6e', garden: '#7ea767', greenbelt: '#71995d', turf: '#74a862', default: '#84a968' },
  water: { surface: '#2f849f', shore: '#cbbf9c', ripple: '#6fb2c4' },
  roads: { arterial: '#8e8c85', main: '#a7a295', road: '#b6b0a1', path: '#d8cdb2', timber: '#a87f52', curb: '#cfc5ae', median: '#6f9a5f' },
  bridge: { surface: '#bfae8b', curb: '#9c8c6f' },
  building: {
    kindWalls: {
      academic: ['#e7dcc6', '#dcd5c4', '#e3d6c0', '#d6dcd3', '#e2d0b8'],
      dorm: ['#d3dfe1', '#cfd9de', '#dbe2de', '#d7d5c9'],
      dining: ['#e7c9a6', '#e3d2b8', '#e9d4b6'],
      service: ['#d6d1c5', '#cdd8d2', '#dcd3c3'],
      sports: ['#d8d2c1', '#cfd8d6'],
      default: ['#ddd7c8', '#d3dcd7', '#e3ddcf'],
    },
    library: { wall: '#5f8792', roof: '#c9d3d2', wallRoughness: 0.32, wallMetalness: 0.12, roofRoughness: 0.62, roofMetalness: 0.05 },
    culture: { wall: '#d8c9b6', roof: '#5d5248', wallRoughness: 0.8, wallMetalness: 0, roofRoughness: 0.84, roofMetalness: 0 },
    gate: { wall: '#d8c7a7', roof: '#8b6d57', wallRoughness: 0.82, wallMetalness: 0, roofRoughness: 0.82, roofMetalness: 0 },
    defaultRoof: '#e3ded1',
    defaultWallRoughness: 0.82,
    defaultWallMetalness: 0,
    defaultRoofRoughness: 0.84,
    defaultRoofMetalness: 0,
    details: BUILDING_DETAILS,
  },
  plaza: { surface: '#d9cfb8' },
  sports: { trackOuter: '#b56d58', trackField: '#5f8d69', line: '#e4e9d9', fallback: '#d9cfb8' },
  trees: {
    trunk: '#6e5641',
    palette: {
      b: ['#5d8f5a', '#69985f', '#56855a', '#74a063', '#4f7e53', '#62915d'],
      e: ['#3f6f4c', '#37654a', '#456f4a', '#3c6a52', '#2f5d43'],
      f: ['#e7a6b4', '#ecc07e', '#e8d9a8', '#dc94aa', '#f0c9a0'],
    },
  },
};

const BUILDING_TEMPLATES = Object.freeze({
  '街区楼 A': { height: 3.6, floors: 2, windowDensity: 0.85, roofRise: 0.72, roofStyle: 'pitched', wall: 'wallCream', doorWidth: 0.9, windowWidth: 0.52, windowHeight: 0.62 },
  '街区楼 B': { height: 5.2, floors: 4, windowDensity: 1.25, roofRise: 0.2, roofStyle: 'flat', wall: 'wallPeach', doorWidth: 0.9, windowWidth: 0.44, windowHeight: 0.58 },
  '庭院楼': { height: 4.4, floors: 3, windowDensity: 0.95, roofRise: 0.62, roofStyle: 'pitched', wall: 'wallMint', doorWidth: 1.0, windowWidth: 0.5, windowHeight: 0.66 },
  '坡顶楼': { height: 3.9, floors: 2, windowDensity: 0.72, roofRise: 0.95, roofStyle: 'span', wall: 'wallCream', doorWidth: 0.95, windowWidth: 0.58, windowHeight: 0.72 },
  '教学楼': { height: 4.2, floors: 3, windowDensity: 1, roofRise: 0.82, roofStyle: 'pitched', wall: 'wallCream', doorWidth: 0.9, windowWidth: 0.48, windowHeight: 0.62 },
  '宿舍楼': { height: 4.8, floors: 4, windowDensity: 1.45, roofRise: 0.22, roofStyle: 'flat', wall: 'wallPeach', doorWidth: 0.86, windowWidth: 0.42, windowHeight: 0.58 },
  '办公楼': { height: 3.8, floors: 3, windowDensity: 1.15, roofRise: 0.28, roofStyle: 'flat', wall: 'wall', doorWidth: 0.86, windowWidth: 0.58, windowHeight: 0.72 },
  '实验楼': { height: 4.5, floors: 3, windowDensity: 0.9, roofRise: 0.5, roofStyle: 'pitched', wall: 'wallMint', doorWidth: 0.92, windowWidth: 0.52, windowHeight: 0.68 },
  '图书馆': { height: 4.6, floors: 3, windowDensity: 0.7, roofRise: 0.18, roofStyle: 'glass', wall: 'wallCream', doorWidth: 1.2, windowWidth: 0.82, windowHeight: 1.12 },
  '体育馆': { height: 3.2, floors: 1, windowDensity: 0.35, roofRise: 0.95, roofStyle: 'span', wall: 'wallPeach', doorWidth: 1.5, windowWidth: 0.9, windowHeight: 0.42 },
});

const TREE_TYPE_NAMES = { b: '阔叶树', e: '常绿树', f: '花树' };

const FORBIDDEN_METADATA_KEYS = new Set([
  'uploadedby', 'createdby', 'userid', 'requesterid', 'email', 'token', 'secret',
  'password', 'apikey', 'authorization', 'sessiontoken', 'ip',
]);

function round(value, digits = 3) {
  const factor = 10 ** digits;
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(number * factor) / factor;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sortJsonKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortJsonKeysDeep);
  if (!isPlainObject(value)) return value;
  const result = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] === undefined) continue;
    result[key] = sortJsonKeysDeep(value[key]);
  }
  return result;
}

function canonicalJson(value) {
  return JSON.stringify(sortJsonKeysDeep(value ?? null));
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function stripUndefinedDeep(value) {
  if (Array.isArray(value)) return value.filter((item) => item !== undefined).map(stripUndefinedDeep);
  if (!isPlainObject(value)) return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) continue;
    result[key] = stripUndefinedDeep(item);
  }
  return result;
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

// ---- 与 server/src/modules/assets/sandbox-model-asset.util.ts 保持一致的归一化 ----
function stripRecipeInstanceFields(recipe) {
  const cleaned = {};
  for (const [key, value] of Object.entries(recipe || {})) {
    if (key === 'featureId' || key === 'name' || key === 'position' || key === 'createdAt' || key === 'generatedAt') continue;
    if (value === undefined) continue;
    cleaned[key] = value;
  }
  return cleaned;
}

const SERIALIZED_TEXTURE_KEYS = new Set([
  'map', 'alphaMap', 'aoMap', 'bumpMap', 'clearcoatMap', 'clearcoatNormalMap',
  'clearcoatRoughnessMap', 'displacementMap', 'emissiveMap', 'envMap', 'gradientMap',
  'iridescenceMap', 'iridescenceThicknessMap', 'lightMap', 'metalnessMap', 'normalMap',
  'roughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'specularColorMap',
  'specularIntensityMap', 'specularMap', 'thicknessMap', 'transmissionMap',
]);

function collectUuidMap(list, prefix) {
  const map = new Map();
  if (!Array.isArray(list)) return map;
  list.forEach((item, index) => {
    if (isPlainObject(item) && typeof item.uuid === 'string' && item.uuid) map.set(item.uuid, prefix + index);
  });
  return map;
}

function stripNestedUuids(value) {
  if (Array.isArray(value)) return value.map(stripNestedUuids);
  if (!isPlainObject(value)) return value;
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'uuid') continue;
    result[key] = stripNestedUuids(item);
  }
  return result;
}

function stripObjectUserDataTransient(userData) {
  if (!isPlainObject(userData)) return userData;
  const result = {};
  for (const [key, value] of Object.entries(userData)) {
    if (key === 'sandboxModelId' || key === 'isSandboxModel' || key === 'staticBatched'
      || key === 'proceduralModelCapabilityControlDocument') continue;
    result[key] = stripNestedUuids(value);
  }
  return result;
}

function canonicalizeSerializedObject(objectInput) {
  if (!isPlainObject(objectInput)) return objectInput;
  const object = cloneJson(objectInput);
  if (!isPlainObject(object.object)) return object;
  const geometryMap = collectUuidMap(object.geometries, 'geo_');
  const materialMap = collectUuidMap(object.materials, 'mat_');
  const textureMap = collectUuidMap(object.textures, 'tex_');
  const imageMap = collectUuidMap(object.images, 'img_');
  const remap = (value, map) => (typeof value === 'string' && map.has(value) ? map.get(value) : value);
  if (Array.isArray(object.geometries)) {
    for (const geometry of object.geometries) {
      if (isPlainObject(geometry) && typeof geometry.uuid === 'string' && geometryMap.has(geometry.uuid)) {
        geometry.uuid = geometryMap.get(geometry.uuid);
      }
    }
  }
  if (Array.isArray(object.materials)) {
    for (const material of object.materials) {
      if (!isPlainObject(material)) continue;
      if (typeof material.uuid === 'string' && materialMap.has(material.uuid)) {
        material.uuid = materialMap.get(material.uuid);
      }
      for (const key of Object.keys(material)) {
        if (SERIALIZED_TEXTURE_KEYS.has(key)) material[key] = remap(material[key], textureMap);
      }
    }
  }
  if (Array.isArray(object.textures)) {
    for (const texture of object.textures) {
      if (!isPlainObject(texture)) continue;
      if (typeof texture.uuid === 'string' && textureMap.has(texture.uuid)) {
        texture.uuid = textureMap.get(texture.uuid);
      }
      if (texture.image !== undefined) texture.image = remap(texture.image, imageMap);
    }
  }
  if (Array.isArray(object.images)) {
    for (const image of object.images) {
      if (isPlainObject(image) && typeof image.uuid === 'string' && imageMap.has(image.uuid)) {
        image.uuid = imageMap.get(image.uuid);
      }
    }
  }
  const cleanNode = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) cleanNode(item);
      return;
    }
    if (!isPlainObject(node)) return;
    delete node.uuid;
    if (typeof node.geometry === 'string') node.geometry = remap(node.geometry, geometryMap);
    else if (Array.isArray(node.geometry)) node.geometry = node.geometry.map((value) => remap(value, geometryMap));
    if (typeof node.material === 'string') node.material = remap(node.material, materialMap);
    else if (Array.isArray(node.material)) node.material = node.material.map((value) => remap(value, materialMap));
    if (node.userData !== undefined) node.userData = stripObjectUserDataTransient(node.userData);
    if (Array.isArray(node.children)) cleanNode(node.children);
  };
  const root = object.object;
  if (isPlainObject(root)) {
    root.matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    delete root.position;
    delete root.rotation;
    delete root.quaternion;
    delete root.scale;
    cleanNode(root);
  }
  return object;
}

function normalizeAssetPayload(assetType, payloadInput) {
  const payload = cloneJson(payloadInput);
  if (assetType === 'recipe') {
    if (!isPlainObject(payload) || !isPlainObject(payload.recipe)) {
      throw new Error('recipe 资产缺少 recipe 对象');
    }
    return {
      schemaVersion: ASSET_SCHEMA_VERSION,
      recipeKind: String(payload.recipeKind || ''),
      recipe: stripRecipeInstanceFields(payload.recipe),
    };
  }
  if (assetType === 'serialized') {
    if (!isPlainObject(payload) || !isPlainObject(payload.object)) {
      throw new Error('serialized 资产缺少 object 数据');
    }
    const object = normalizeSerializedObject(payload.object);
    return {
      schemaVersion: ASSET_SCHEMA_VERSION,
      object: stripUndefinedDeep(sortJsonKeysDeep(object)),
    };
  }
  if (assetType === 'procedural') {
    return { ...stripUndefinedDeep(payload), schemaVersion: ASSET_SCHEMA_VERSION };
  }
  return { ...stripUndefinedDeep(payload), schemaVersion: ASSET_SCHEMA_VERSION };
}

function sanitizeMetadataValue(value, depth = 0) {
  if (depth > 12) return null;
  if (Array.isArray(value)) return value.slice(0, 4096).map((item) => sanitizeMetadataValue(item, depth + 1));
  if (!isPlainObject(value)) {
    if (typeof value === 'string') return value.slice(0, 12000);
    return value;
  }
  const result = {};
  for (const [key, item] of Object.entries(value)) {
    if (FORBIDDEN_METADATA_KEYS.has(key.toLowerCase())) continue;
    if (item === undefined) continue;
    result[key] = sanitizeMetadataValue(item, depth + 1);
  }
  return result;
}

function buildAssetRecord({ assetType, payload, metadata }) {
  const normalizedPayload = normalizeAssetPayload(assetType, payload);
  const canonical = canonicalJson(normalizedPayload);
  const hash = sha256Hex(canonical);
  const normalizedMetadata = sanitizeMetadataValue(isPlainObject(metadata) ? metadata : {});
  return {
    assetId: ASSET_ID_PREFIX + hash,
    assetType,
    schemaVersion: ASSET_SCHEMA_VERSION,
    version: 1,
    hash,
    byteSize: Buffer.byteLength(canonical, 'utf8'),
    payload: normalizedPayload,
    metadata: normalizedMetadata && typeof normalizedMetadata === 'object' && !Array.isArray(normalizedMetadata) ? normalizedMetadata : {},
  };
}

// ---- 参考校园坐标系与要素信息 ----
function createReferenceTransform(collection) {
  const metadata = collection && collection.metadata ? collection.metadata : {};
  const mapBounds = metadata.bounds || { left: 153, top: 49, right: 844, bottom: 466 };
  const coordinateTransform = metadata.coordinateTransform || {};
  const widthPx = mapBounds.right - mapBounds.left;
  const depthPx = mapBounds.bottom - mapBounds.top;
  const legacyUnitsPerPixel = 150 / (844 - 153);
  const configured = Number(coordinateTransform.worldUnitsPerPixel);
  const worldUnitsPerPixel = Number.isFinite(configured) && configured > 0 ? configured : legacyUnitsPerPixel;
  const configuredPerMeter = Number(coordinateTransform.worldUnitsPerMeter);
  const worldUnitsPerMeter = Number.isFinite(configuredPerMeter) && configuredPerMeter > 0 ? configuredPerMeter : 1;
  const isMetricReference = Math.abs(worldUnitsPerMeter - 1) < 1e-6;
  const centerX = (mapBounds.left + mapBounds.right) / 2;
  const centerY = (mapBounds.top + mapBounds.bottom) / 2;
  const pixelToWorld = (pixelX, pixelY) => ({
    x: (Number(pixelX) - centerX) * worldUnitsPerPixel,
    z: (Number(pixelY) - centerY) * worldUnitsPerPixel,
  });
  const worldWidth = widthPx * worldUnitsPerPixel;
  const worldDepth = depthPx * worldUnitsPerPixel;
  return {
    mapBounds,
    worldUnitsPerPixel,
    worldUnitsPerMeter,
    isMetricReference,
    worldWidth,
    worldDepth,
    worldScale: worldWidth / 150,
    pixelToWorld,
  };
}

function hashString(value) {
  const text = String(value ?? '');
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

function parseHexColor(hex, fallback = '#ffffff') {
  const text = String(hex || '').trim().replace(/^#/, '');
  const normalized = text.length === 3 ? text.split('').map((c) => c + c).join('') : text;
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return parseHexColor(fallback, '#ffffff');
  return [
    Number.parseInt(normalized.slice(0, 2), 16),
    Number.parseInt(normalized.slice(2, 4), 16),
    Number.parseInt(normalized.slice(4, 6), 16),
  ];
}

function srgbToLinear(channel) {
  return channel < 0.04045 ? channel * 0.0773993808 : Math.pow(channel * 0.9478672986 + 0.0521327014, 2.4);
}

function linearToSrgb(channel) {
  return channel < 0.0031308 ? channel * 12.92 : 1.055 * Math.pow(channel, 0.41666) - 0.055;
}

function toHexColor(red, green, blue) {
  const part = (value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0');
  return '#' + part(red) + part(green) + part(blue);
}

function multiplyHexColor(hex, factor = 1) {
  const [red, green, blue] = parseHexColor(hex);
  const scale = Number.isFinite(Number(factor)) ? Number(factor) : 1;
  const channels = [red, green, blue].map((channel) => {
    const linear = srgbToLinear(channel / 255) * scale;
    return Math.min(1, Math.max(0, linearToSrgb(Math.max(0, linear)))) * 255;
  });
  return toHexColor(channels[0], channels[1], channels[2]);
}

function referenceRoofDetailColor(roofColor) {
  return multiplyHexColor(roofColor || PALETTE.building.defaultRoof, 0.82);
}

function referenceBuildingColors(featureId, originalKind) {
  const building = PALETTE.building;
  const kind = String(originalKind || 'building');
  if (kind === 'library' || kind === 'culture' || kind === 'gate') {
    const special = building[kind];
    return {
      kind,
      wall: special.wall,
      roof: special.roof,
      wallRoughness: special.wallRoughness,
      wallMetalness: special.wallMetalness,
      roofRoughness: special.roofRoughness,
      roofMetalness: special.roofMetalness,
    };
  }
  const list = building.kindWalls[kind] || building.kindWalls.default;
  return {
    kind,
    wall: list[hashString(String(featureId ?? '')) % list.length],
    roof: building.defaultRoof,
    wallRoughness: building.defaultWallRoughness,
    wallMetalness: building.defaultWallMetalness,
    roofRoughness: building.defaultRoofRoughness,
    roofMetalness: building.defaultRoofMetalness,
  };
}

function referenceRoadSurfaceKey({ kind = '', surface = '' } = {}) {
  return surface === 'timber' ? 'timber' : String(kind || 'road');
}

function referenceRoadColors({ kind = '', surface = '', isBridge = false } = {}) {
  if (isBridge) return { surface: PALETTE.bridge.surface, curb: PALETTE.bridge.curb };
  const surfaceKey = referenceRoadSurfaceKey({ kind, surface });
  const color = PALETTE.roads[surfaceKey] || PALETTE.roads.road;
  return { surface: color, curb: PALETTE.roads.curb };
}

function referenceGreenColor(kind) {
  return PALETTE.green[kind] || PALETTE.green.default;
}

function referencePlazaColor(properties = {}) {
  return properties?.color || PALETTE.plaza.surface;
}

function referenceSportsColors(properties = {}) {
  const sports = PALETTE.sports;
  if (properties?.surface === 'track') {
    return { track: true, surface: sports.trackOuter, inset: sports.trackField, field: sports.trackField, line: sports.line };
  }
  const surface = properties?.color || sports.fallback;
  return { track: false, surface, inset: surface, field: surface, line: sports.line };
}

function referenceTreeIndexFromFeatureId(featureId, fallbackIndex = 0) {
  const match = /^tree-(\d+)$/.exec(String(featureId ?? ''));
  if (match) return Math.max(0, Number(match[1]) - 1);
  const numeric = Number(fallbackIndex);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : 0;
}

function referenceTreeColors({ index = 0, group = null, type = null } = {}) {
  const trees = PALETTE.trees;
  const palette = trees.palette[type] || trees.palette.b;
  const base = palette[hashString(`${index}-${group}`) % palette.length];
  const brightness = 0.9 + (hashString(`${index}:j`) % 21) / 100;
  return { trunk: trees.trunk, crown: multiplyHexColor(base, brightness), base, brightness };
}

const FEATURE_TYPE_LABELS = {
  building: '建筑', road: '道路', water: '水体', green: '绿地', sports: '运动场',
  plaza: '广场', object: '场景物件', boundary: '校园边界', poi: '参考点位',
};

function finiteNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function cleanText(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text ? text : null;
}

function resolveTypeLabel({ featureType, objectType, isGateStructure, isBridge, treeTypeName }) {
  if (featureType === 'building') return isGateStructure ? '建筑（校门）' : '建筑';
  if (featureType === 'road') return isBridge ? '道路（桥）' : '道路';
  if (featureType === 'green') return '绿地';
  if (featureType === 'water') return '水体';
  if (featureType === 'sports') return '运动场';
  if (featureType === 'plaza') return '广场';
  if (featureType === 'object') return objectType === 'tree' ? (treeTypeName ? '树木 · ' + treeTypeName : '树木') : (objectType || '场景物件');
  return FEATURE_TYPE_LABELS[featureType] || featureType || '底景要素';
}

/** 与前端 createCampusFeatureInfo 等价的精简要素信息（写入实例 info，快照体积可控）。 */
function createCompactFeatureInfo(feature, collectionMetadata = null) {
  const featureId = String(feature?.id ?? feature?.properties?.id ?? '').trim();
  if (!featureId) return null;
  const properties = isPlainObject(feature?.properties) ? feature.properties : {};
  const featureType = cleanText(properties.featureType);
  const objectType = cleanText(properties.objectType) || featureType;
  const isGateStructure = properties.isGateStructure === true || properties.originalKind === 'gate';
  const isBridge = properties.isBridge === true || properties.category === 'bridge';
  const kind = cleanText(properties.originalKind) || cleanText(properties.kind) || cleanText(properties.category)
    || cleanText(properties.areaType) || featureType;
  const treeTypeName = cleanText(properties.treeTypeName);
  const metrics = {};
  const setMetric = (key, value) => {
    const number = finiteNumberOrNull(value);
    if (number !== null) metrics[key] = number;
  };
  setMetric('areaM2', properties.area_m2_approx);
  setMetric('heightM', properties.height_m);
  setMetric('floors', properties.floors);
  setMetric('widthM', properties.width_m);
  setMetric('lengthM', properties.length_m);
  setMetric('crownRadiusM', properties.crownRadiusM);
  setMetric('treeHeightM', properties.heightM);
  const referenceData = properties.referenceData === true || collectionMetadata?.isReferenceData === true;
  const surveyed = properties.surveyed === false ? false : (collectionMetadata?.surveyed === false ? false : null);
  return {
    featureId,
    name: cleanText(properties.name) || featureId,
    featureType,
    objectType,
    kind: kind || null,
    category: cleanText(properties.category),
    typeLabel: resolveTypeLabel({ featureType, objectType, isGateStructure, isBridge, treeTypeName }),
    confidence: cleanText(properties.confidence),
    sourceConfidence: cleanText(properties.sourceConfidence),
    description: cleanText(properties.description) || cleanText(properties.notes) || cleanText(properties.v2_notes),
    referenceData,
    ...(surveyed === null ? {} : { surveyed }),
    pendingConfirmation: properties.pending_confirmation === true,
    ...(Object.keys(metrics).length ? { metrics } : {}),
  };
}

function stripInfoForSnapshot(info) {
  if (!info) return null;
  const compact = {};
  for (const key of [
    'featureId', 'name', 'featureType', 'objectType', 'kind', 'typeLabel',
    'confidence', 'sourceConfidence', 'description', 'pendingConfirmation', 'metrics',
  ]) {
    const value = info[key];
    if (value === null || value === undefined) continue;
    if (key === 'pendingConfirmation' && value !== true) continue;
    if (key === 'description' && typeof value === 'string') {
      compact[key] = value.slice(0, 300);
      continue;
    }
    compact[key] = value;
  }
  return Object.keys(compact).length ? compact : null;
}

function compactInstanceObject(transform) {
  const position = Array.isArray(transform.position) ? transform.position.slice() : [0, 0, 0];
  const rotation = Array.isArray(transform.rotation) ? transform.rotation.slice() : [0, 0, 0];
  const scale = Array.isArray(transform.scale) ? transform.scale.slice() : [1, 1, 1];
  const result = { position };
  if (rotation.some((value) => Math.abs(Number(value)) > 1e-9)) result.rotation = rotation;
  if (scale.some((value) => Math.abs(Number(value) - 1) > 1e-9)) result.scale = scale;
  return result;
}

// ---- 纯几何小工具 ----
function cleanRing(ring) {
  if (!Array.isArray(ring)) return [];
  const points = ring.map((point) => (
    Array.isArray(point)
      ? { x: Number(point[0]), z: Number(point[1]) }
      : { x: Number(point?.x), z: Number(point?.z) }
  )).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z));
  if (points.length > 2) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.abs(first.x - last.x) < 1e-6 && Math.abs(first.z - last.z) < 1e-6) points.pop();
  }
  return points;
}

function localRing(worldRing, center) {
  return worldRing.map((point) => ({ x: round(point.x - center.x, 3), z: round(point.z - center.z, 3) }));
}

function openRing(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  return ring.slice(0, ring.length - (first[0] === last[0] && first[1] === last[1] ? 1 : 0));
}

function samplesToFootprint(samples, halfWidth) {
  if (!Array.isArray(samples) || samples.length < 2) return [];
  const lefts = [];
  const rights = [];
  for (let index = 0; index < samples.length; index += 1) {
    const prev = samples[Math.max(0, index - 1)];
    const next = samples[Math.min(samples.length - 1, index + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const length = Math.hypot(tx, tz) || 1;
    tx /= length;
    tz /= length;
    const nx = -tz;
    const nz = tx;
    lefts.push({ x: samples[index].x + nx * halfWidth, z: samples[index].z + nz * halfWidth });
    rights.push({ x: samples[index].x - nx * halfWidth, z: samples[index].z - nz * halfWidth });
  }
  return [...lefts, ...rights.reverse()];
}

// ---- 精确复刻 THREE.CatmullRomCurve3（centripetal, tension 0.5）采样 ----
function catmullRomGetPoint(points, t) {
  const l = points.length;
  const p = (l - 1) * t;
  let intPoint = Math.floor(p);
  let weight = p - intPoint;
  if (weight === 0 && intPoint === l - 1) {
    intPoint = l - 2;
    weight = 1;
  }
  const p0 = intPoint > 0
    ? points[(intPoint - 1) % l]
    : { x: 2 * points[0].x - points[1].x, y: 0, z: 2 * points[0].z - points[1].z };
  const p1 = points[intPoint % l];
  const p2 = points[(intPoint + 1) % l];
  const p3 = intPoint + 2 < l
    ? points[(intPoint + 2) % l]
    : { x: 2 * points[l - 1].x - points[l - 2].x, y: 0, z: 2 * points[l - 1].z - points[l - 2].z };
  const distSq = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  let dt0 = Math.pow(distSq(p0, p1), 0.25);
  let dt1 = Math.pow(distSq(p1, p2), 0.25);
  let dt2 = Math.pow(distSq(p2, p3), 0.25);
  if (dt1 < 1e-4) dt1 = 1.0;
  if (dt0 < 1e-4) dt0 = dt1;
  if (dt2 < 1e-4) dt2 = dt1;
  const poly = (x0, x1, x2, x3) => {
    let t1 = (x1 - x0) / dt0 - (x2 - x0) / (dt0 + dt1) + (x2 - x1) / dt1;
    let t2 = (x2 - x1) / dt1 - (x3 - x1) / (dt1 + dt2) + (x3 - x2) / dt2;
    t1 *= dt1;
    t2 *= dt1;
    const c0 = x1;
    const c1 = t1;
    const c2 = -3 * x1 + 3 * x2 - 2 * t1 - t2;
    const c3 = 2 * x1 - 2 * x2 + t1 + t2;
    const w2 = weight * weight;
    const w3 = w2 * weight;
    return c0 + c1 * weight + c2 * w2 + c3 * w3;
  };
  return {
    x: poly(p0.x, p1.x, p2.x, p3.x),
    z: poly(p0.z, p1.z, p2.z, p3.z),
  };
}

function sampleCatmullRom(points, divisions) {
  const sampled = [];
  for (let d = 0; d <= divisions; d += 1) {
    sampled.push(catmullRomGetPoint(points, divisions ? d / divisions : 0));
  }
  return sampled;
}

// ---- 建筑配方 ----
function normalizeBuildingParameters(preset = {}, overrides = {}) {
  const read = (key, fallback, min, max) => {
    const value = overrides[key];
    const number = value !== '' && value !== null && value !== undefined ? Number(value) : NaN;
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
  };
  const height = read('height', Number(preset.height) || 4, 1, 200);
  const floors = Math.min(
    Math.max(1, Math.floor(read('floors', Number(preset.floors) || 1, 1, 30))),
    Math.max(1, Math.floor(height / 0.8)),
  );
  const roofStyle = ['flat', 'pitched', 'span', 'glass'].includes(overrides.roofStyle)
    ? overrides.roofStyle
    : (['flat', 'pitched', 'span', 'glass'].includes(preset.roofStyle) ? preset.roofStyle : 'flat');
  return {
    ...preset,
    height,
    floors,
    roofStyle,
    roofRise: read('roofRise', Number(preset.roofRise) || 0, 0, Math.max(0.1, height * 0.6)),
    windowDensity: read('windowDensity', Number(preset.windowDensity) || 1, 0.1, 3),
    windowWidth: read('windowWidth', Number(preset.windowWidth) || 0.48, 0.28, 4),
    windowHeight: read('windowHeight', Number(preset.windowHeight) || 0.6, 0.2, 8),
    doorWidth: read('doorWidth', Number(preset.doorWidth) || 0.9, 0.5, 5),
  };
}

function getBuildingFloorLayout(totalHeight, requestedFloors = 1, windowHeight = 0.6) {
  const height = Number(totalHeight);
  const floors = Math.max(1, Math.min(30, Math.floor(Number(requestedFloors) || 1)));
  if (!Number.isFinite(height) || height <= 0) throw new TypeError('Building height must be > 0');
  const floorHeight = height / floors;
  return {
    floors,
    floorHeight,
    windowHeight: Math.min(Math.max(0.2, Number(windowHeight) || 0.6), floorHeight * 0.42),
    windowCenters: Array.from({ length: floors }, (_, index) => index * floorHeight + floorHeight * 0.56),
    bandHeights: Array.from({ length: Math.max(0, floors - 1) }, (_, index) => (index + 1) * floorHeight),
  };
}

function getGableRoofLayout(points) {
  if (!Array.isArray(points) || points.length !== 4) return null;
  const cross = (a, b, c) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  const turns = points.map((point, index) => cross(point, points[(index + 1) % 4], points[(index + 2) % 4]));
  if (turns.some((value) => Math.abs(value) < 1e-5) || !(turns.every((value) => value > 0) || turns.every((value) => value < 0))) return null;
  let contour = points.slice();
  const lengths = contour.map((point, index) => {
    const next = contour[(index + 1) % 4];
    return Math.hypot(next.x - point.x, next.y - point.y);
  });
  if (lengths[1] + lengths[3] > lengths[0] + lengths[2]) contour = [contour[1], contour[2], contour[3], contour[0]];
  const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  return {
    contour,
    ridgeStart: midpoint(contour[3], contour[0]),
    ridgeEnd: midpoint(contour[1], contour[2]),
  };
}

function cleanOutlinePoints(points) {
  const filtered = [];
  for (const point of points || []) {
    const prev = filtered[filtered.length - 1];
    if (!prev || Math.hypot(point.x - prev.x, point.y - prev.y) > 0.001) filtered.push(point);
  }
  if (filtered.length > 2) {
    const first = filtered[0];
    const last = filtered[filtered.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 0.001) filtered.pop();
  }
  return filtered;
}

function selectBuildingEntranceEdge(edges, requestedIndex) {
  if (!Array.isArray(edges) || !edges.length) return null;
  const hasRequested = requestedIndex !== null && requestedIndex !== undefined && requestedIndex !== '';
  const index = Number(requestedIndex);
  if (hasRequested && Number.isInteger(index) && index >= 0 && index < edges.length) return edges[index];
  return edges.reduce((longest, edge) => (edge.length > longest.length ? edge : longest), edges[0]);
}

function buildBuildingRecipeForFeature(feature, info, { origin = null, index = 0, collectionMetadata = null } = {}) {
  const props = isPlainObject(feature?.properties) ? feature.properties : {};
  const featureId = String(feature?.id ?? '').trim();
  const rawRing = feature?.geometry?.type === 'Polygon' ? openRing(feature.geometry.coordinates?.[0] || []) : [];
  if (rawRing.length < 3) throw new Error('参考建筑缺少有效轮廓：' + featureId);
  const xsPx = rawRing.map((point) => Number(point[0]));
  const ysPx = rawRing.map((point) => Number(point[1]));
  const minPxX = Math.min(...xsPx);
  const maxPxX = Math.max(...xsPx);
  const minPxY = Math.min(...ysPx);
  const maxPxY = Math.max(...ysPx);
  const pxCenterX = (minPxX + maxPxX) / 2;
  const pxCenterY = (minPxY + maxPxY) / 2;

  const transform = createReferenceTransform(collectionMetadata ? { metadata: collectionMetadata } : feature.__referenceCollection || null);
  const center = origin && Number.isFinite(Number(origin.x)) && Number.isFinite(Number(origin.z))
    ? { x: Number(origin.x), z: Number(origin.z) }
    : transform.pixelToWorld(pxCenterX, pxCenterY);
  const units = transform.worldUnitsPerPixel;
  const footprint = rawRing.map(([px, py]) => ({
    x: (Number(px) - pxCenterX) * units,
    y: -(Number(py) - pxCenterY) * units,
  }));
  const width = Math.max(0.01, (maxPxX - minPxX) * units);
  const depth = Math.max(0.01, (maxPxY - minPxY) * units);

  const itemHeight = props.height;
  const itemFloors = props.floors;
  const template = cleanText(props.template) || ['街区楼 A', '街区楼 B', '庭院楼', '坡顶楼'][index % 4];
  const basePreset = BUILDING_TEMPLATES[template] || BUILDING_TEMPLATES['教学楼'];
  const hasNumericOverride = (value) => value !== '' && value !== null && value !== undefined && Number.isFinite(Number(value));
  const featureWindowDensity = Number(props.windowDensity);
  const windowDensityOverride = Number.isFinite(featureWindowDensity) ? featureWindowDensity : undefined;
  const preset = normalizeBuildingParameters(basePreset, {
    height: itemHeight,
    floors: itemFloors,
    windowDensity: windowDensityOverride,
  });
  const buildingHeight = preset.height;
  const basePresetHeight = Math.max(1, Number(basePreset.height) || 4);
  const basePresetFloors = Math.max(1, Number(basePreset.floors) || 1);
  const basePresetFloorHeight = Math.max(0.5, basePresetHeight / basePresetFloors);
  const templateWindowHeight = Math.max(0.2, Number(basePreset.windowHeight) || 0.6);
  const templateWindowWidth = Math.max(0.2, Number(basePreset.windowWidth) || 0.48);
  const requestedFloors = hasNumericOverride(itemFloors) ? Number(itemFloors) : preset.floors;
  const clampedRequestedFloors = Math.max(1, Math.min(30, Math.floor(requestedFloors) || 1));
  const metricFloorHeight = buildingHeight / clampedRequestedFloors;
  const metricWindowHeightRatio = Math.max(0.12, Math.min(0.62, templateWindowHeight / basePresetFloorHeight));
  const floorCount = clampedRequestedFloors;
  const floorLayout = getBuildingFloorLayout(buildingHeight, floorCount, metricFloorHeight * metricWindowHeightRatio);
  const windowHeight = floorLayout.windowHeight;
  const windowWidthRatio = templateWindowWidth / templateWindowHeight;
  const metricRoofRise = Math.max(0.1, Math.min(buildingHeight * 0.35, buildingHeight * ((Number(basePreset.roofRise) || 0) / basePresetHeight)));
  const roofRise = metricRoofRise;

  const outline = cleanOutlinePoints(footprint);
  const contour = outline;
  const gableStyle = preset.roofStyle === 'pitched' || preset.roofStyle === 'span';
  const gableValid = gableStyle && Boolean(getGableRoofLayout(contour));
  const roofStyle = gableValid
    ? (preset.roofStyle === 'span' ? 'gable-span' : 'gable')
    : (preset.roofStyle === 'glass' ? 'glass' : 'flat');
  const roofGlass = roofStyle === 'glass';

  const edges = outline.map((point, edgeIndex) => {
    const next = outline[(edgeIndex + 1) % outline.length];
    const dx = next.x - point.x;
    const dy = next.y - point.y;
    return { point, next, dx, dy, length: Math.hypot(dx, dy), index: edgeIndex };
  });
  const wallEntrance = selectBuildingEntranceEdge(edges, null);
  const wallDoorWidth = Math.min(Math.max(Number(preset.doorWidth || 0.9), 1.35), Math.max(0.5, (wallEntrance?.length || 0) * 0.42));
  const wallArea = outline.reduce((sum, point, edgeIndex) => {
    const next = outline[(edgeIndex + 1) % outline.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0) / 2;
  let entranceEdgeIndex = null;
  let indoorEntrance = null;
  if (wallEntrance && wallEntrance.length >= wallDoorWidth * 1.6) {
    entranceEdgeIndex = wallEntrance.index;
    const midpoint = {
      x: (wallEntrance.point.x + wallEntrance.next.x) / 2,
      y: (wallEntrance.point.y + wallEntrance.next.y) / 2,
    };
    const normalX = wallArea >= 0 ? wallEntrance.dy / wallEntrance.length : -wallEntrance.dy / wallEntrance.length;
    const normalZ = wallArea >= 0 ? wallEntrance.dx / wallEntrance.length : -wallEntrance.dx / wallEntrance.length;
    indoorEntrance = {
      x: round(midpoint.x + normalX * 1.5, 4),
      z: round(-midpoint.y + normalZ * 1.5, 4),
      radius: 2.25,
      edgeIndex: wallEntrance.index,
    };
  }

  const buildingColors = referenceBuildingColors(featureId, props.originalKind || props.kind || 'building');
  const roofColor = buildingColors.roof;
  const recipe = {
    version: 1,
    featureId,
    name: String(info?.name || props.name || featureId || '参考校园建筑'),
    template,
    footprint,
    hasFootprintShape: true,
    width,
    depth,
    height: buildingHeight,
    floors: floorCount,
    roofStyle,
    roofRise,
    roofGlass,
    wallRoughness: buildingColors.wallRoughness,
    wallMetalness: buildingColors.wallMetalness,
    roofRoughness: buildingColors.roofRoughness,
    roofMetalness: buildingColors.roofMetalness,
    windowDensity: preset.windowDensity,
    windowWidthRatio,
    metricWindowHeightRatio,
    doorWidth: preset.doorWidth,
    entranceEdgeIndex,
    buildingBaseY: 0.16,
    foundationY: 0.08,
    colors: {
      wall: buildingColors.wall,
      roof: roofColor,
      window: BUILDING_DETAILS.window,
      trim: BUILDING_DETAILS.trim,
      door: BUILDING_DETAILS.door,
      roofDark: referenceRoofDetailColor(roofColor),
      stone: BUILDING_DETAILS.stone,
      stoneLight: BUILDING_DETAILS.stoneLight,
    },
  };
  const featureGeometry = {
    footprintLocal: footprint.map((point) => ({ x: point.x, z: -point.y })),
    center: { x: center.x, y: 0, z: center.z },
    rotationY: 0,
    size: {
      width,
      depth,
      height: buildingHeight + roofRise + 0.08,
      wallHeight: buildingHeight,
      floors: floorCount,
    },
  };
  return {
    recipeKind: 'building',
    recipe,
    origin: center,
    transform: { position: [round(center.x, 4), 0, round(center.z, 4)], rotation: [0, 0, 0], scale: [1, 1, 1] },
    featureGeometry,
    indoorEntrance,
    metadata: {
      recipeKind: 'building',
      template,
      typeLabel: info?.typeLabel || '建筑',
      featureType: 'building',
      objectType: 'building',
      featureGeometry,
      ...(indoorEntrance ? { indoorEntrance } : {}),
    },
  };
}

// ---- 道路/区域/树配方（与 referenceSceneFeatureRecipes.js 等价） ----
function roadObjectType(widthM, isBridge) {
  if (isBridge) return widthM >= 4 ? 'concrete-road' : 'stone-path';
  if (widthM >= 8) return 'asphalt-road';
  if (widthM >= 3.5) return 'concrete-road';
  if (widthM >= 2) return 'brick-walkway';
  return 'stone-path';
}

function buildRoadRecipeForFeature(feature, info, { origin = null, transform } = {}) {
  const props = isPlainObject(feature?.properties) ? feature.properties : {};
  const featureId = String(feature?.id ?? '').trim();
  const coordinates = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [];
  const worldPoints = coordinates
    .filter((point) => Array.isArray(point) && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1])))
    .map(([px, py]) => transform.pixelToWorld(px, py));
  if (worldPoints.length < 2) throw new Error('参考道路缺少有效中心线：' + featureId);
  const curve = worldPoints.map((point) => ({ x: point.x, z: point.z }));
  const segments = Math.max(16, (worldPoints.length - 1) * 5);
  const sampled = sampleCatmullRom(curve, segments);
  const computedOrigin = origin && Number.isFinite(Number(origin.x)) && Number.isFinite(Number(origin.z))
    ? { x: Number(origin.x), z: Number(origin.z) }
    : { x: (Math.min(...sampled.map((p) => p.x)) + Math.max(...sampled.map((p) => p.x))) / 2, z: (Math.min(...sampled.map((p) => p.z)) + Math.max(...sampled.map((p) => p.z))) / 2 };
  const center = computedOrigin;
  const samples = sampled.map((point) => ({ x: round(point.x - center.x, 3), z: round(point.z - center.z, 3) }));
  const controlPoints = worldPoints.map((point) => ({ x: round(point.x - center.x, 3), z: round(point.z - center.z, 3) }));
  const rawWidth = Number(props.width_m);
  const widthM = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 6;
  const isBridge = props.isBridge === true || props.category === 'bridge';
  const objectType = roadObjectType(widthM, isBridge);
  const roadKind = props.originalKind || props.kind || props.category || 'road';
  const roadColors = referenceRoadColors({ kind: roadKind, surface: props.surface, isBridge });
  const recipe = {
    kind: 'road',
    featureId,
    name: String(info?.name || props.name || featureId),
    isBridge,
    widthM,
    objectType,
    samples,
    controlPoints,
    footprint: samplesToFootprint(samples, widthM / 2),
    surfaceColor: roadColors.surface,
    curbColor: roadColors.curb,
    typeLabel: isBridge ? '道路（桥）' : '道路',
  };
  if (!isBridge && roadKind === 'arterial') {
    recipe.medianColor = PALETTE.roads.median;
    recipe.medianWidthM = round(Math.min(widthM * 0.16, 0.56 / 0.13), 3);
  }
  const fp = recipe.footprint;
  const fx = fp.map((p) => p.x);
  const fz = fp.map((p) => p.z);
  const featureGeometry = {
    footprintLocal: fp.map((point) => ({ x: point.x, z: point.z })),
    center: { x: center.x, y: 0, z: center.z },
    rotationY: 0,
    size: { width: Math.max(0.01, Math.max(...fx) - Math.min(...fx)), depth: Math.max(0.01, Math.max(...fz) - Math.min(...fz)), height: 0.3, wallHeight: 0.3, floors: 1 },
  };
  return {
    recipeKind: 'road',
    recipe,
    origin: center,
    transform: { position: [round(center.x, 4), 0, round(center.z, 4)], rotation: [0, 0, 0], scale: [1, 1, 1] },
    featureGeometry,
    metadata: {
      recipeKind: 'road',
      objectType,
      isBridge,
      typeLabel: recipe.typeLabel,
      featureType: 'road',
      featureGeometry,
    },
  };
}

function buildAreaRecipeForFeature(feature, info, { origin = null, transform } = {}) {
  const props = isPlainObject(feature?.properties) ? feature.properties : {};
  const featureId = String(feature?.id ?? '').trim();
  const rings = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [];
  const outerWorld = cleanRing((rings[0] || []).map(([px, py]) => transform.pixelToWorld(Number(px), Number(py))));
  if (outerWorld.length < 3) throw new Error('参考区域缺少有效轮廓：' + featureId);
  const holesWorld = rings.slice(1)
    .map((ring) => cleanRing(ring.map(([px, py]) => transform.pixelToWorld(Number(px), Number(py)))))
    .filter((ring) => ring.length >= 3);
  const xs = outerWorld.map((point) => point.x);
  const zs = outerWorld.map((point) => point.z);
  const computedOrigin = origin && Number.isFinite(Number(origin.x)) && Number.isFinite(Number(origin.z))
    ? { x: Number(origin.x), z: Number(origin.z) }
    : { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
  const center = computedOrigin;
  const polygon = localRing(outerWorld, center);
  const holes = holesWorld.map((ring) => localRing(ring, center));
  const featureType = info?.featureType || props.featureType;
  const areaType = featureType === 'water' ? 'water'
    : featureType === 'sports' ? 'sports'
      : featureType === 'plaza' ? 'plaza' : 'green';
  const width = Math.max(...xs) - Math.min(...xs);
  const depth = Math.max(...zs) - Math.min(...zs);
  const recipe = {
    kind: 'area',
    areaType,
    featureId,
    name: String(info?.name || props.name || featureId),
    polygon,
    holes,
    width: round(width, 2),
    depth: round(depth, 2),
    typeLabel: info?.typeLabel || areaType,
  };
  if (areaType === 'water') {
    const size = Math.max(1, Math.min(4, Math.max(width, depth) * 0.08));
    recipe.waterColor = PALETTE.water.surface;
    recipe.bedColor = PALETTE.water.shore;
    recipe.rippleColor = PALETTE.water.ripple;
    recipe.ripples = [
      { x: round(-size * 1.4, 2), z: round(-size * 0.5, 2), width: round(2.8 * size, 2), depth: round(0.45 * size, 2) },
      { x: round(size * 1.1, 2), z: round(size * 0.65, 2), width: round(2.8 * size * 0.75, 2), depth: round(0.45 * size * 0.75, 2) },
    ];
  } else if (areaType === 'plaza') {
    recipe.surfaceColor = referencePlazaColor(props);
  } else if (areaType === 'sports') {
    const sportsColors = referenceSportsColors(props);
    recipe.surfaceColor = sportsColors.surface;
    recipe.borderColor = sportsColors.inset;
    recipe.fieldColor = sportsColors.field;
    recipe.markColor = sportsColors.line;
    recipe.rect = { width: round(width, 2), depth: round(depth, 2) };
  } else {
    recipe.surfaceColor = referenceGreenColor(props.originalKind || props.kind || info?.kind);
  }
  const px = polygon.map((p) => p.x);
  const pz = polygon.map((p) => p.z);
  const featureGeometry = {
    footprintLocal: polygon.map((point) => ({ x: point.x, z: point.z })),
    center: { x: center.x, y: 0, z: center.z },
    rotationY: 0,
    size: { width: Math.max(0.01, Math.max(...px) - Math.min(...px)), depth: Math.max(0.01, Math.max(...pz) - Math.min(...pz)), height: 0.2, wallHeight: 0.2, floors: 1 },
  };
  return {
    recipeKind: 'area',
    recipe,
    origin: center,
    transform: { position: [round(center.x, 4), 0, round(center.z, 4)], rotation: [0, 0, 0], scale: [1, 1, 1] },
    featureGeometry,
    metadata: {
      recipeKind: 'area',
      areaType,
      typeLabel: recipe.typeLabel,
      featureType,
      objectType: featureType,
      featureGeometry,
    },
  };
}

function buildTreeRecipeForFeature(feature, info, { origin = null, index = 0, transform } = {}) {
  const props = isPlainObject(feature?.properties) ? feature.properties : {};
  const featureId = String(feature?.id ?? '').trim();
  const coordinate = Array.isArray(feature?.geometry?.coordinates) ? feature.geometry.coordinates : [0, 0];
  const point = origin && Number.isFinite(Number(origin.x)) && Number.isFinite(Number(origin.z))
    ? { x: Number(origin.x), z: Number(origin.z) }
    : transform.pixelToWorld(Number(coordinate[0]) || 0, Number(coordinate[1]) || 0);
  const crownRadiusM = Number(props.crownRadiusM) > 0 ? Number(props.crownRadiusM) : Number(info?.metrics?.crownRadiusM) || 3;
  const heightM = Number(props.heightM) > 0
    ? Number(props.heightM)
    : Number(info?.metrics?.treeHeightM) || Math.max(6, crownRadiusM * 2.2);
  const treeColors = referenceTreeColors({
    index: referenceTreeIndexFromFeatureId(feature?.id, index),
    group: props.treeGroup ?? props.group ?? null,
    type: props.treeType ?? null,
  });
  const variant = Math.abs(Math.floor(Number(index) || 0)) % 2;
  const treeType = props.treeType || null;
  const treeTypeName = cleanText(props.treeTypeName) || TREE_TYPE_NAMES[treeType] || '树木';
  const palette = PALETTE.trees.palette[treeType] || PALETTE.trees.palette.b;
  const canonicalColor = palette[0];
  const recipe = {
    kind: 'tree',
    featureId,
    name: String(info?.name || props.name || '树木'),
    // 资产使用规范化 1×1 基准几何，实例通过 transform.scale = [冠幅, 树高, 冠幅] 还原真实尺寸。
    crownRadiusM: 1,
    heightM: 1,
    variant,
    treeType,
    treeTypeName,
    trunkColor: PALETTE.trees.trunk,
    crownDarkColor: canonicalColor,
    crownColor: canonicalColor,
    crownLightColor: canonicalColor,
  };
  const featureGeometry = {
    footprintLocal: [
      { x: -crownRadiusM, z: -crownRadiusM },
      { x: crownRadiusM, z: -crownRadiusM },
      { x: crownRadiusM, z: crownRadiusM },
      { x: -crownRadiusM, z: crownRadiusM },
    ],
    center: { x: point.x, y: 0, z: point.z },
    rotationY: 0,
    size: { width: crownRadiusM * 2, depth: crownRadiusM * 2, height: heightM, wallHeight: heightM, floors: 1 },
  };
  return {
    recipeKind: 'tree',
    recipe,
    origin: point,
    transform: {
      position: [round(point.x, 4), 0, round(point.z, 4)],
      rotation: [0, 0, 0],
      scale: [round(crownRadiusM, 4), round(heightM, 4), round(crownRadiusM, 4)],
    },
    appearance: { crownColor: treeColors.crown },
    treeDimensions: { crownRadiusM: round(crownRadiusM, 4), heightM: round(heightM, 4) },
    featureGeometry,
    metadata: {
      recipeKind: 'tree',
      variant,
      treeType,
      treeTypeName,
      typeLabel: '树木 · ' + treeTypeName,
      featureType: 'object',
      objectType: 'tree',
    },
  };
}

function buildRecipeForFeature(feature, info, options = {}) {
  const featureType = info?.featureType || feature?.properties?.featureType;
  if (featureType === 'building') {
    return buildBuildingRecipeForFeature(feature, info, {
      ...options,
      collectionMetadata: options.collectionMetadata || feature.__referenceCollection?.metadata || null,
    });
  }
  if (featureType === 'road') return buildRoadRecipeForFeature(feature, info, options);
  if (featureType === 'water' || featureType === 'green' || featureType === 'sports' || featureType === 'plaza') {
    return buildAreaRecipeForFeature(feature, info, options);
  }
  if (info?.objectType === 'tree' || feature?.properties?.objectType === 'tree') {
    return buildTreeRecipeForFeature(feature, info, options);
  }
  return null;
}

// ---- 旧快照全量模型 -> serialized 资产 ----
function decomposeMatrix4(m) {
  // 列主序 4x4（three Matrix4.elements）
  const m11 = m[0], m12 = m[4], m13 = m[8];
  const m21 = m[1], m22 = m[5], m23 = m[9];
  const m31 = m[2], m32 = m[6], m33 = m[10];
  const sx = Math.hypot(m11, m21, m31);
  const sy = Math.hypot(m12, m22, m32);
  const sz = Math.hypot(m13, m23, m33);
  const determinant = m11 * (m22 * m33 - m23 * m32) - m12 * (m21 * m33 - m23 * m31) + m13 * (m21 * m32 - m22 * m31);
  const sign = determinant < 0 ? -1 : 1;
  const invSx = sx > 1e-9 ? 1 / sx : 1;
  const invSy = sy > 1e-9 ? 1 / sy : 1;
  const invSz = sz > 1e-9 ? 1 / sz : 1;
  const r11 = m11 * invSx, r21 = m21 * invSx, r31 = m31 * invSx;
  const r12 = m12 * invSy, r22 = m22 * invSy, r32 = m32 * invSy;
  const r13 = m13 * invSz, r23 = m23 * invSz, r33 = m33 * invSz;
  // 四元数（与 three Quaternion.setFromRotationMatrix 等价）
  const trace = r11 + r22 + r33;
  let x = 0, y = 0, z = 0, w = 1;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1.0);
    w = 0.25 / s;
    x = (r32 - r23) * s;
    y = (r13 - r31) * s;
    z = (r21 - r12) * s;
  } else if (r11 > r22 && r11 > r33) {
    const s = 2.0 * Math.sqrt(1.0 + r11 - r22 - r33);
    w = (r32 - r23) / s;
    x = 0.25 * s;
    y = (r12 + r21) / s;
    z = (r13 + r31) / s;
  } else if (r22 > r33) {
    const s = 2.0 * Math.sqrt(1.0 + r22 - r11 - r33);
    w = (r13 - r31) / s;
    x = (r12 + r21) / s;
    y = 0.25 * s;
    z = (r23 + r32) / s;
  } else {
    const s = 2.0 * Math.sqrt(1.0 + r33 - r11 - r22);
    w = (r21 - r12) / s;
    x = (r13 + r31) / s;
    y = (r23 + r32) / s;
    z = 0.25 * s;
  }
  // 四元数 -> Euler XYZ（与 three Euler.setFromQuaternion 默认顺序一致）
  const qx = x, qy = y, qz = z, qw = w;
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  const m11e = 1 - (yy + zz), m12e = xy - wz, m13e = xz + wy;
  const m22e = 1 - (xx + zz), m23e = yz - wx, m33e = 1 - (xx + yy);
  const m21e = xy + wz, m31e = xz - wy, m32e = yz + wx;
  const ey = Math.asin(clamp(m13e, -1, 1));
  let ex, ez;
  if (Math.abs(m13e) < 0.9999999) {
    ex = Math.atan2(-m23e, m33e);
    ez = Math.atan2(-m12e, m11e);
  } else {
    ex = Math.atan2(m32e, m22e);
    ez = 0;
  }
  return {
    position: [round(m[12], 6), round(m[13], 6), round(m[14], 6)],
    rotation: [round(ex, 6), round(ey, 6), round(ez, 6)],
    scale: [round(sx, 6), round(sy, 6), round(sz, 6)],
  };
}

function readVector(value, fallback) {
  if (Array.isArray(value) && value.length >= 3) {
    return [0, 1, 2].map((i) => (Number.isFinite(Number(value[i])) ? Number(value[i]) : fallback[i]));
  }
  if (isPlainObject(value)) {
    return ['x', 'y', 'z'].map((axis, i) => (Number.isFinite(Number(value[axis])) ? Number(value[axis]) : fallback[i]));
  }
  return fallback.slice();
}

function extractSnapshotEntryTransform(entry) {
  const object = entry?.object;
  const root = object && isPlainObject(object)
    ? (isPlainObject(object.object) ? object.object : object)
    : {};
  if (Array.isArray(root.matrix) && root.matrix.length >= 16) {
    const decomposed = decomposeMatrix4(root.matrix);
    // 兼容矩阵未携带旋转/缩放但 position 字段存在的情况。
    if (root.position !== undefined) {
      const p = readVector(root.position, decomposed.position);
      if (p.some((v, i) => Math.abs(v - decomposed.position[i]) > 1e-3)) decomposed.position = p;
    }
    return decomposed;
  }
  return {
    position: readVector(root.position ?? entry?.position, [0, 0, 0]),
    rotation: readVector(root.rotation ?? entry?.rotation, [0, 0, 0]),
    scale: readVector(root.scale ?? entry?.scale, [1, 1, 1]),
  };
}

function normalizeSerializedObject(objectInput) {
  const object = canonicalizeSerializedObject(objectInput);
  return stripUndefinedDeep(sortJsonKeysDeep(object));
}

function extractSerializedFeatureId(entry) {
  const object = entry?.object;
  const root = isPlainObject(object) && isPlainObject(object.object) ? object.object : (isPlainObject(object) ? object : {});
  const userData = isPlainObject(root.userData) ? root.userData : {};
  const candidate = userData.referenceFeatureId || userData.sourceFeatureId || null;
  return candidate ? String(candidate) : null;
}

function readEntryPosition(entry) {
  const object = entry?.object;
  if (isPlainObject(object)) {
    if (Array.isArray(object.position)) return readVector(object.position, [0, 0, 0]);
    const root = isPlainObject(object.object) ? object.object : object;
    if (Array.isArray(root.position)) return readVector(root.position, [0, 0, 0]);
    if (Array.isArray(root.matrix) && root.matrix.length >= 16) {
      return [Number(root.matrix[12]) || 0, Number(root.matrix[13]) || 0, Number(root.matrix[14]) || 0];
    }
  }
  if (Array.isArray(entry?.position)) return readVector(entry.position, [0, 0, 0]);
  return [0, 0, 0];
}

function extractSandboxGlbRef(entry) {
  if (!isPlainObject(entry)) return null;
  if (isPlainObject(entry.sandboxGlb) && entry.sandboxGlb.assetId) return entry.sandboxGlb;
  return null;
}

// ---- 场景元数据（bounds/spawn）与参考世界地块 ----
function computeReferenceSceneMeta(collection, worldInput = null) {
  const transform = createReferenceTransform(collection);
  const features = Array.isArray(collection?.features) ? collection.features : [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const includeWorldPoint = (point) => {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) return;
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  };
  const includePixels = (value) => {
    if (!Array.isArray(value)) return;
    if (value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
      includeWorldPoint(transform.pixelToWorld(Number(value[0]), Number(value[1])));
      return;
    }
    value.forEach(includePixels);
  };
  let maxRoadHalfWidth = 0;
  for (const feature of features) {
    const properties = feature?.properties || {};
    const featureType = properties.featureType;
    const geometry = feature?.geometry || {};
    const isArea = ['area', 'green', 'water', 'sports', 'plaza', 'parking'].includes(featureType);
    const isBuilding = featureType === 'building';
    const isRoad = featureType === 'road';
    const isBoundary = featureType === 'boundary';
    const isObject = geometry.type === 'Point' && !['gate', 'poi'].includes(featureType);
    if (isArea || isBuilding || isBoundary) includePixels(geometry.coordinates);
    else if (isRoad) {
      includePixels(geometry.coordinates);
      const metricWidth = Number(properties.width_m);
      const widthWorld = transform.isMetricReference && Number.isFinite(metricWidth) && metricWidth > 0
        ? metricWidth * (transform.worldUnitsPerMeter || 1)
        : Number(properties.width || 12) * transform.worldUnitsPerPixel * (transform.isMetricReference ? 1 : 0.95);
      maxRoadHalfWidth = Math.max(maxRoadHalfWidth, widthWorld * 0.7);
    } else if (isObject) includePixels(geometry.coordinates);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minZ)) {
    const bounds = worldInput?.bounds || { minX: -800, maxX: 800, minZ: -505, maxZ: 505 };
    minX = Number(bounds.minX); maxX = Number(bounds.maxX);
    minZ = Number(bounds.minZ); maxZ = Number(bounds.maxZ);
  }
  const contentBounds = { minX, maxX, minZ, maxZ };
  const contentMargin = Math.max(2.5, maxRoadHalfWidth + 1.25);
  const walkableBounds = {
    minX: minX - contentMargin,
    maxX: maxX + contentMargin,
    minZ: minZ - contentMargin,
    maxZ: maxZ + contentMargin,
  };
  let spawn = null;
  if (Array.isArray(collection?.metadata?.spawnPixel) && collection.metadata.spawnPixel.length >= 2) {
    spawn = transform.pixelToWorld(Number(collection.metadata.spawnPixel[0]), Number(collection.metadata.spawnPixel[1]));
  } else if (isPlainObject(collection?.metadata?.spawnWorld)) {
    spawn = { x: Number(collection.metadata.spawnWorld.x), z: Number(collection.metadata.spawnWorld.z) };
  }
  if (!spawn || !Number.isFinite(spawn.x) || !Number.isFinite(spawn.z)) {
    spawn = { x: -305, z: -193 };
  }
  return {
    contentBounds,
    walkableBounds,
    spawn: { x: spawn.x, z: spawn.z },
    worldUnitsPerPixel: transform.worldUnitsPerPixel,
    worldUnitsPerMeter: transform.worldUnitsPerMeter,
    isMetricReference: transform.isMetricReference,
    worldScale: transform.worldScale,
    worldWidth: transform.worldWidth,
    worldDepth: transform.worldDepth,
    mapBounds: transform.mapBounds,
    environment: PALETTE.environment,
    ground: PALETTE.ground,
  };
}

function createReferenceWorldState(contentBounds) {
  const rawWidth = Number(contentBounds?.maxX) - Number(contentBounds?.minX);
  const rawDepth = Number(contentBounds?.maxZ) - Number(contentBounds?.minZ);
  const width = Math.max(20, Math.round(Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : 1600));
  const depth = Math.max(20, Math.round(Number.isFinite(rawDepth) && rawDepth > 0 ? rawDepth : 1010));
  const chunkWidth = Math.max(20, Math.round(width / 5));
  const chunkDepth = Math.max(20, Math.round(depth / 3));
  const minX = Number(contentBounds?.minX);
  const maxX = Number(contentBounds?.maxX);
  const minZ = Number(contentBounds?.minZ);
  const maxZ = Number(contentBounds?.maxZ);
  const minChunkX = Math.floor((minX + chunkWidth / 2) / chunkWidth);
  const maxChunkX = Math.floor((maxX + chunkWidth / 2 - 1e-6) / chunkWidth);
  const minChunkZ = Math.floor((minZ + chunkDepth / 2) / chunkDepth);
  const maxChunkZ = Math.floor((maxZ + chunkDepth / 2 - 1e-6) / chunkDepth);
  const chunks = [];
  for (let z = minChunkZ; z <= maxChunkZ; z += 1) {
    for (let x = minChunkX; x <= maxChunkX; x += 1) chunks.push({ x, z });
  }
  if (!chunks.some((chunk) => chunk.x === 0 && chunk.z === 0)) chunks.push({ x: 0, z: 0 });
  return {
    version: 1,
    sceneType: 'campus-reference',
    chunkSize: { width: chunkWidth, depth: chunkDepth },
    chunks,
    bounds: { minX, maxX, minZ, maxZ },
  };
}

// ---- 快照转换 ----
function normalizeLegacySnapshotAssets(snapshot) {
  const models = Array.isArray(snapshot?.models) ? snapshot.models : [];
  const assetRefs = models.some((model) => isPlainObject(model?.assetRef));
  if (Number(snapshot?.assetFormatVersion) === SNAPSHOT_ASSET_FORMAT_VERSION || assetRefs) {
    return { alreadyMigrated: true, snapshot };
  }
  return { alreadyMigrated: false, snapshot };
}

function buildFeatureIndexForMigration(collection) {
  const transform = createReferenceTransform(collection);
  const features = Array.isArray(collection?.features) ? collection.features : [];
  const metadata = collection?.metadata || null;
  const byId = new Map();
  const treeOrder = new Map();
  let objectIndex = 0;
  let buildingIndex = 0;
  for (const feature of features) {
    if (!feature || feature.id === undefined || feature.id === null) continue;
    const id = String(feature.id);
    const props = feature.properties || {};
    const geometryType = feature.geometry?.type;
    const featureType = props.featureType;
    const isObject = geometryType === 'Point' && !['gate', 'poi'].includes(featureType);
    let index = objectIndex;
    if (isObject) {
      // 树/物件索引取自增前的原位次（与前端 spatialLayers.objects 下标一致，决定树形变体与取色）。
      index = objectIndex;
      treeOrder.set(id, objectIndex);
      objectIndex += 1;
    } else if (featureType === 'building') {
      index = buildingIndex;
      buildingIndex += 1;
    }
    const info = createCompactFeatureInfo(feature, metadata);
    if (!info) continue;
    byId.set(id, { feature, info, index, buildingIndex: featureType === 'building' ? index : undefined });
  }
  return { byId, transform, metadata };
}

function isEditableReferenceInfo(info) {
  if (!info?.featureId) return false;
  if (info.featureType === 'building' || info.objectType === 'building' || String(info.typeLabel || '').startsWith('建筑')) return true;
  if (info.objectType === 'tree' || info.featureType === 'tree') return true;
  return ['road', 'water', 'green', 'sports', 'plaza'].includes(info.featureType);
}

function buildSnapshotAssetRef(assetRecord) {
  return { assetId: assetRecord.assetId, hash: assetRecord.hash, version: assetRecord.version };
}

/**
 * 把旧格式参考校园发布快照转换为「资产引用 + 场景实例」新格式快照。
 * - 轻量 referenceModel 条目：从参考数据集纯数据推导 recipe 资产（树按规范化 1×1 树形 + 实例 scale/颜色覆盖去重）；
 * - 完整 Object3D 模型条目：归一化为 serialized 资产（去 uuid/根节点变换），实例保留 transform；
 * - GLB 条目原样保留；
 * - 相同内容资产只生成一份（按 assetId/hash 去重），快照只带冻结资产清单。
 */
function migrateSnapshotToModelAssets({
  referenceDataset,
  snapshot,
  datasetMetadata = null,
}) {
  if (!referenceDataset || !Array.isArray(referenceDataset.features)) {
    throw new Error('缺少参考校园数据集（FeatureCollection）');
  }
  if (!snapshot || !Array.isArray(snapshot.models)) {
    throw new Error('缺少可迁移的发布快照（需包含 models 数组）');
  }
  const existing = normalizeLegacySnapshotAssets(snapshot);
  if (existing.alreadyMigrated) {
    const models = snapshot.models || [];
    const refs = Array.isArray(snapshot.assets) ? snapshot.assets : [];
    return {
      alreadyMigrated: true,
      snapshot,
      assets: [],
      assetRefs: refs,
      stats: {
        alreadyMigrated: true,
        instanceCount: models.length,
        assetCount: refs.length,
        snapshotBytesBefore: Buffer.byteLength(JSON.stringify(snapshot), 'utf8'),
        snapshotBytesAfter: Buffer.byteLength(JSON.stringify(snapshot), 'utf8'),
      },
      warnings: [],
    };
  }

  const collection = {
    ...referenceDataset,
    metadata: {
      ...(referenceDataset.metadata || {}),
      ...(datasetMetadata || {}),
    },
  };
  for (const feature of collection.features) {
    // 让配方构建函数能拿到数据集 metadata（worldUnitsPerPixel/coordinateTransform）。
    Object.defineProperty(feature, '__referenceCollection', {
      value: collection,
      enumerable: false,
      configurable: true,
    });
  }
  const { byId, transform } = buildFeatureIndexForMigration(collection);
  const sceneMeta = computeReferenceSceneMeta(collection, snapshot.world);
  const warnings = [];
  const assets = new Map();
  const assetsByHash = new Map();
  const instanceCounts = {};
  let lightweightCount = 0;
  let fullCount = 0;
  let glbCount = 0;
  let missingFeatureCount = 0;
  let treeAssetCount = 0;

  function registerAsset(assignments) {
    const record = buildAssetRecord(assignments);
    if (!assetsByHash.has(record.hash)) {
      assetsByHash.set(record.hash, record.assetId);
      assets.set(record.assetId, record);
    }
    return assets.get(record.assetId);
  }

  const models = [];
  const featureIndex = new Map();
  for (const [id, entry] of byId.entries()) featureIndex.set(id, entry);
  const oldOverrides = new Map();
  for (const override of Array.isArray(snapshot.referenceFeatureOverrides) ? snapshot.referenceFeatureOverrides : []) {
    if (override?.featureId && override?.modelId) oldOverrides.set(String(override.modelId), override);
  }

  for (const item of snapshot.models) {
    if (!item || item.id === undefined || item.id === null) continue;
    const entryId = String(item.id);
    const name = String(item.name || '');
    const overrideEntry = oldOverrides.get(entryId) || null;
    if (item.referenceModel?.featureId) {
      lightweightCount += 1;
      const featureId = String(item.referenceModel.featureId);
      const featureEntry = featureIndex.get(featureId);
      if (!featureEntry || !isEditableReferenceInfo(featureEntry.info)) {
        missingFeatureCount += 1;
        warnings.push('快照条目 ' + entryId + ' 引用的参考要素不在数据集中：' + featureId);
        // 无法从数据集重建的条目保留旧轻量描述，避免静默丢实例（引擎会跳过并给出警告）。
        models.push(item);
        continue;
      }
      const pos = readEntryPosition(item);
      const recipeResult = buildRecipeForFeature(featureEntry.feature, featureEntry.info, {
        origin: { x: pos[0], z: pos[2] },
        index: featureEntry.index,
        transform,
        collectionMetadata: collection.metadata,
      });
      if (!recipeResult) {
        missingFeatureCount += 1;
        warnings.push('快照条目 ' + entryId + ' 的要素类型暂不支持资产化：' + featureId);
        models.push(item);
        continue;
      }
      const assetRecord = registerAsset({
        assetType: 'recipe',
        payload: { recipeKind: recipeResult.recipeKind, recipe: recipeResult.recipe },
        metadata: {
          ...recipeResult.metadata,
          ...(recipeResult.metadata.recipeKind === 'tree' ? { treeDimensions: recipeResult.treeDimensions } : {}),
        },
      });
      if (recipeResult.recipeKind === 'tree') treeAssetCount += 1;
      const info = { ...featureEntry.info };
      if (overrideEntry?.mode === 'ai' || item.referenceModel.mode === 'ai') info.mode = 'ai';
      else if (overrideEntry?.mode) info.mode = overrideEntry.mode;
      if (overrideEntry?.name && !name) info.name = overrideEntry.name;
      const instance = {
        id: entryId,
        name: name || recipeResult.recipe.name || featureEntry.info.name || entryId,
        assetRef: buildSnapshotAssetRef(assetRecord),
        object: compactInstanceObject(recipeResult.transform),
        info: stripInfoForSnapshot(info),
        ...(recipeResult.appearance ? { overrides: { appearance: recipeResult.appearance } } : {}),
      };
      models.push(instance);
      const key = recipeResult.recipeKind;
      instanceCounts[key] = (instanceCounts[key] || 0) + 1;
      continue;
    }
    if (extractSandboxGlbRef(item)) {
      glbCount += 1;
      models.push(item);
      instanceCounts.glb = (instanceCounts.glb || 0) + 1;
      continue;
    }
    if (item.object) {
      fullCount += 1;
      const transformValue = extractSnapshotEntryTransform(item);
      const normalizedObject = normalizeSerializedObject(item.object);
      const featureId = extractSerializedFeatureId(item) || (overrideEntry?.featureId ? String(overrideEntry.featureId) : null);
      const featureEntry = featureId ? featureIndex.get(featureId) : null;
      const assetRecord = registerAsset({
        assetType: 'serialized',
        payload: { object: normalizedObject },
        metadata: {
          recipeKind: 'serialized',
          typeLabel: featureEntry?.info?.typeLabel || '完整模型',
          ...(featureId ? { featureId } : {}),
          ...(featureEntry?.info?.featureType ? { featureType: featureEntry.info.featureType } : {}),
          ...(featureEntry?.info?.objectType ? { objectType: featureEntry.info.objectType } : {}),
        },
      });
      const info = featureEntry?.info
        ? { ...featureEntry.info }
        : (featureId ? {
          featureId,
          name: name || featureId,
          featureType: 'object',
          objectType: 'model',
          typeLabel: '模型',
        } : null);
      if (info && overrideEntry?.mode) info.mode = overrideEntry.mode;
      const instance = {
        id: entryId,
        name: name || featureEntry?.info?.name || entryId,
        assetRef: buildSnapshotAssetRef(assetRecord),
        object: compactInstanceObject(transformValue),
        ...(info ? { info: stripInfoForSnapshot(info) } : {}),
      };
      models.push(instance);
      instanceCounts.serialized = (instanceCounts.serialized || 0) + 1;
      continue;
    }
    // 无可恢复内容的条目原样保留（兼容未来字段）。
    models.push(item);
  }

  // 统计树资产数量（只统计被树实例引用的资产）。
  const treeAssetIds = new Set();
  for (const model of models) {
    if (!model?.assetRef) continue;
    const asset = assets.get(model.assetRef.assetId);
    if (asset?.assetType === 'recipe' && asset.metadata?.recipeKind === 'tree') treeAssetIds.add(asset.assetId);
  }
  treeAssetCount = treeAssetIds.size;

  const assetList = Array.from(assets.values()).sort((a, b) => a.assetId.localeCompare(b.assetId));
  const assetManifest = assetList.map((asset) => ({
    assetId: asset.assetId,
    hash: asset.hash,
    version: asset.version,
    assetType: asset.assetType,
  }));
  const world = snapshot.world && typeof snapshot.world === 'object'
    ? cloneJson(snapshot.world)
    : createReferenceWorldState(sceneMeta.contentBounds);
  const newSnapshot = {
    ...snapshot,
    version: SNAPSHOT_VERSION,
    sceneType: snapshot.sceneType || 'campus-reference',
    world,
    assetFormatVersion: SNAPSHOT_ASSET_FORMAT_VERSION,
    assets: assetManifest,
    campusScene: sceneMeta,
    models,
  };
  delete newSnapshot.referenceCampusEditableBuildings;
  delete newSnapshot.referenceFeatureOverrides;

  const bytesBefore = Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
  const bytesAfter = Buffer.byteLength(JSON.stringify(newSnapshot), 'utf8');
  const stats = {
    alreadyMigrated: false,
    modelCountBefore: snapshot.models.length,
    instanceCount: models.length,
    lightweightReferenceInstances: lightweightCount,
    fullModelInstances: fullCount,
    glbInstances: glbCount,
    missingFeatureInstances: missingFeatureCount,
    assetCount: assetList.length,
    assetCountByType: assetList.reduce((acc, asset) => {
      acc[asset.assetType] = (acc[asset.assetType] || 0) + 1;
      return acc;
    }, {}),
    assetCountByRecipeKind: assetList.reduce((acc, asset) => {
      if (asset.assetType === 'recipe') {
        const kind = String(asset.metadata?.recipeKind || 'unknown');
        acc[kind] = (acc[kind] || 0) + 1;
      }
      return acc;
    }, {}),
    treeInstances: instanceCounts.tree || 0,
    treeAssetCount: treeAssetIds.size,
    treeDedupeRatio: instanceCounts.tree ? round((instanceCounts.tree) / Math.max(1, treeAssetIds.size), 2) : 0,
    instanceCounts,
    assetContentBytes: assetList.reduce((sum, asset) => sum + asset.byteSize, 0),
    snapshotBytesBefore: bytesBefore,
    snapshotBytesAfter: bytesAfter,
    snapshotSizeReduction: bytesBefore > 0 ? round(bytesAfter / bytesBefore, 4) : 0,
  };
  return { alreadyMigrated: false, snapshot: newSnapshot, assets: assetList, assetRefs: assetManifest, stats, warnings };
}

// 与 server/src/modules/publish-requests/publish-snapshot.ts 一致的内容哈希。
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== 'object') return value;
  const result = {};
  for (const key of Object.keys(value).sort()) result[key] = sortKeys(value[key]);
  return result;
}

function canonicalPublishSnapshotJson(snapshot) {
  const cloned = snapshot === undefined || snapshot === null ? snapshot : JSON.parse(JSON.stringify(snapshot));
  if (!cloned || typeof cloned !== 'object' || Array.isArray(cloned)) return JSON.stringify(cloned ?? null);
  delete cloned.savedAt;
  delete cloned.selectedModelId;
  delete cloned.publishedAt;
  if (Array.isArray(cloned.models)) {
    cloned.models = cloned.models
      .map((model) => sortKeys(model))
      .sort((a, b) => String(a?.id ?? '').localeCompare(String(b?.id ?? '')));
  }
  return JSON.stringify(sortKeys(cloned));
}

function hashPublishSnapshot(snapshot) {
  return sha256Hex(canonicalPublishSnapshotJson(snapshot));
}

module.exports = {
  ASSET_SCHEMA_VERSION,
  ASSET_ID_PREFIX,
  SNAPSHOT_ASSET_FORMAT_VERSION,
  SNAPSHOT_VERSION,
  PALETTE,
  BUILDING_TEMPLATES,
  TREE_TYPE_NAMES,
  canonicalJson,
  sha256Hex,
  normalizeAssetPayload,
  buildAssetRecord,
  createReferenceTransform,
  createCompactFeatureInfo,
  stripInfoForSnapshot,
  buildRecipeForFeature,
  buildBuildingRecipeForFeature,
  buildRoadRecipeForFeature,
  buildAreaRecipeForFeature,
  buildTreeRecipeForFeature,
  sampleCatmullRom,
  decomposeMatrix4,
  extractSnapshotEntryTransform,
  normalizeSerializedObject,
  computeReferenceSceneMeta,
  createReferenceWorldState,
  migrateSnapshotToModelAssets,
  hashPublishSnapshot,
  canonicalPublishSnapshotJson,
  referenceTreeColors,
  referenceBuildingColors,
};
