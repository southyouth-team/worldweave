import { CAMPUS_CENTER_GCJ02, SEARCH_RADIUS_M, haversineMeters } from './geo.js';

/**
 * 高德 JS API 2.0 动态加载与 POI 拉取。
 *
 * - key / securityJsCode 从 Vite 环境变量读取（.env.local 的 VITE_AMAP_KEY / VITE_AMAP_SECURITY_CODE），
 *   不写死在源码里。
 * - 该 key 绑定「地图 JS API」服务，只能走浏览器端 JS API + 安全密钥，不能直接 curl Web 服务。
 * - 拉取到的 POI 只在浏览器内存里用于展示，不落盘、不写入仓库。
 */

const CENTER = { lng: CAMPUS_CENTER_GCJ02.lng, lat: CAMPUS_CENTER_GCJ02.lat };
const AMAP_SCRIPT_BASE = 'https://webapi.amap.com/maps';
const PLUGINS = 'AMap.PlaceSearch';
const PAGE_SIZE = 50;
const REQUEST_GAP_MS = 150;
const REQUEST_TIMEOUT_MS = 15000;

// 校园设施类 POI 走分类检索（空关键词检索不会返回科教文化等类型），
// 周边餐饮/生活服务走空关键词的象限检索。
const FACILITY_TYPES = [
  '科教文化服务',
  '体育休闲服务',
  '医疗保健服务',
  '交通设施服务',
  '风景名胜',
  '公共设施',
  '政府机构及社会团体',
];
// 圆覆盖：4 个半径 1000m 的象限圆覆盖以校园中心为圆心、1300m 的检索圆。
const QUADRANT_OFFSET_M = 500;
const QUADRANT_RADIUS_M = 1000;
const MAX_PAGES_PER_QUERY = 4; // pageSize 50 时高德单次检索最多返回约 200 条

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function getAmapConfig() {
  const env = import.meta.env || {};
  return {
    key: String(env.VITE_AMAP_KEY || '').trim(),
    securityCode: String(env.VITE_AMAP_SECURITY_CODE || '').trim(),
  };
}

export function isAmapConfigured() {
  const { key, securityCode } = getAmapConfig();
  return Boolean(key && securityCode);
}

let loadPromise = null;

/** 动态加载高德 JS API。返回 Promise<AMap>。 */
export function loadAMap() {
  if (window.AMap && window.AMap.PlaceSearch) return Promise.resolve(window.AMap);
  if (loadPromise) return loadPromise;

  const { key, securityCode } = getAmapConfig();
  if (!key || !securityCode) {
    const err = new Error('NO_AMAP_KEY');
    err.code = 'NO_AMAP_KEY';
    return Promise.reject(err);
  }

  loadPromise = new Promise((resolve, reject) => {
    const err = new Error('AMAP_LOAD_FAILED');
    const fail = (code, message) => {
      err.code = code;
      if (message) err.message = message;
      reject(err);
    };
    window._AMapSecurityConfig = { securityJsCode: securityCode };
    const script = document.createElement('script');
    script.src = `${AMAP_SCRIPT_BASE}?v=2.0&key=${encodeURIComponent(key)}&plugin=${PLUGINS}`;
    script.async = true;
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      fail('TIMEOUT', '高德 JS API 加载超时');
    }, REQUEST_TIMEOUT_MS);
    script.onload = () => {
      if (settled) return;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (window.AMap && window.AMap.PlaceSearch) resolve(window.AMap);
        else fail('NO_PLUGIN', '高德 JS API 已加载但 PlaceSearch 插件不可用');
      };
      if (window.AMap && window.AMap.PlaceSearch) finish();
      else if (window.AMap && typeof window.AMap.plugin === 'function') {
        window.AMap.plugin(PLUGINS, finish);
      } else finish();
    };
    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fail('SCRIPT_ERROR', '高德 JS API 脚本加载失败（网络或域名白名单问题）');
    };
    document.head.appendChild(script);
  }).catch((e) => {
    loadPromise = null;
    throw e;
  });
  return loadPromise;
}

function searchOnce(AMap, { keyword = '', type, center, radius, pageIndex }) {
  return new Promise((resolve) => {
    const options = {
      city: '南昌',
      citylimit: false,
      pageSize: PAGE_SIZE,
      pageIndex,
      extensions: 'base',
    };
    if (type) options.type = type;
    const ps = new AMap.PlaceSearch(options);
    ps.searchNearBy(keyword, new AMap.LngLat(center.lng, center.lat), radius, (status, result) => {
      resolve({ status, result });
    });
  });
}

/**
 * 拉取校园范围（半径 ~1300m）的高德 POI。
 *
 * @param {object} hooks
 * @param {(pois: object[], meta: object) => void} [hooks.onUpdate] 每阶段结束/象限完成后回调当前全量（已去重）
 * @param {(progress: {phase: string, fetched: number, requests: number}) => void} [hooks.onProgress] 请求级进度
 * @returns {Promise<{pois: object[], failures: {query: string, status: string, info: string}[], requests: number}>}
 */
export async function fetchCampusPois({ onUpdate, onProgress } = {}) {
  const AMap = await loadAMap();
  const mPerLat = 111132;
  const mPerLng = 111320 * Math.cos((CENTER.lat * Math.PI) / 180);
  const byId = new Map();
  const failures = [];
  let requests = 0;
  let lastPhase = 'facilities';

  const inRadius = (lng, lat) => haversineMeters(lng, lat, CENTER.lng, CENTER.lat) <= SEARCH_RADIUS_M + 5;

  const addPois = (pois) => {
    if (!Array.isArray(pois)) return;
    for (const p of pois) {
      if (!p || !p.name || !p.location) continue;
      const lng = Number(p.location.lng);
      const lat = Number(p.location.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      if (!inRadius(lng, lat)) continue;
      if (byId.has(p.id)) continue;
      byId.set(p.id, {
        id: p.id,
        name: p.name,
        type: p.type || '',
        typecode: p.typecode || '',
        address: p.address || '',
        lng,
        lat,
      });
    }
  };

  const emitUpdate = () => {
    if (typeof onUpdate === 'function') {
      onUpdate([...byId.values()], { phase: lastPhase, requests, failures: failures.length });
    }
  };
  const emitProgress = () => {
    if (typeof onProgress === 'function') {
      onProgress({ phase: lastPhase, fetched: byId.size, requests });
    }
  };

  async function requestWithRetry(params, queryLabel) {
    let attempt = 0;
    for (;;) {
      attempt += 1;
      requests += 1;
      const res = await searchOnce(AMap, params);
      if (res.status === 'complete' || res.status === 'no_data') return res;
      const info = (res.result && (res.result.info || res.result.infocode)) || '';
      if (attempt < 2) {
        await sleep(450);
        continue;
      }
      failures.push({ query: queryLabel, status: res.status, info: String(info) });
      return res;
    }
  }

  async function runQuery({ label, type, keyword = '', center, radius }) {
    let count = null;
    for (let page = 1; page <= MAX_PAGES_PER_QUERY; page++) {
      const res = await requestWithRetry({ keyword, type, center, radius, pageIndex: page }, label);
      if (res.status !== 'complete') break; // no_data / error：结束该检索
      const list = res.result && res.result.poiList;
      if (page === 1 && list && typeof list.count === 'number') count = list.count;
      const pois = (list && list.pois) || [];
      addPois(pois);
      emitProgress();
      if (pois.length < PAGE_SIZE) break;
      if (count !== null && page * PAGE_SIZE >= count) break;
      await sleep(REQUEST_GAP_MS);
    }
    await sleep(REQUEST_GAP_MS);
  }

  // 阶段 1：校园设施类（学院 / 场馆 / 医疗 / 交通 / 广场等）
  lastPhase = 'facilities';
  for (const type of FACILITY_TYPES) {
    await runQuery({ label: `type:${type}`, type, center: CENTER, radius: SEARCH_RADIUS_M });
  }
  emitUpdate();

  // 阶段 2：周边餐饮 / 商户（空关键词，四象限覆盖）
  lastPhase = 'nearby';
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const center = {
      lng: CENTER.lng + (dx * QUADRANT_OFFSET_M) / mPerLng,
      lat: CENTER.lat + (dy * QUADRANT_OFFSET_M) / mPerLat,
    };
    await runQuery({ label: `nearby:${dx},${dy}`, keyword: '', center, radius: QUADRANT_RADIUS_M });
    emitUpdate();
  }

  return { pois: [...byId.values()], failures, requests };
}
