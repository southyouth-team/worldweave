import { gcj02ToLocalMetric, CAMPUS_CENTER_GCJ02, haversineMeters } from './geo.js';

/** 过滤规则：名字含「南昌医学院」或「九龙湖校区」的高德 POI 一律剔除。 */
export const EXCLUDED_NAME_RE = /南昌医学院|九龙湖校区/;

export const POI_CATEGORIES = Object.freeze([
  { id: 'academic', label: '教学科研', short: '教学', color: '#e2b563', campus: true },
  { id: 'dining', label: '食堂餐饮', short: '食堂', color: '#e07a5f', campus: true },
  { id: 'sports', label: '体育场馆', short: '体育', color: '#4fa3b8', campus: true },
  { id: 'culture', label: '文化活动', short: '文化', color: '#b08cc9', campus: true },
  { id: 'service', label: '校园生活', short: '生活', color: '#8fae9b', campus: true },
  { id: 'nearby', label: '周边商户', short: '周边', color: '#93a3ad', campus: false },
]);

export const CATEGORY_BY_ID = Object.freeze(
  Object.fromEntries(POI_CATEGORIES.map((c) => [c.id, c]))
);

// 分类规则基于高德返回的 name / type / address 字段（运行时数据，不落盘）。
const OTHER_SCHOOL_RE = /南昌应用技术师范学院|应用技术师范学院|南应师|南昌医学院|九龙湖校区|明月山大道1599号|医学院/;
const OFF_CAMPUS_RE = /江铃时代城|望盛小区|金茂悦|半山半城|上堡|罗家花园|九峯境|新力禧园/;
const DINING_RE = /^(南昌工学院)?(第?[一二三四五1-5]食堂|工学院第3食堂|美食广场|教职工餐厅|田园餐厅)/;
const CULTURE_RE = /天工剧院|少数民族活动中心|工艺美术大师博物馆|博雅广场|薪火广场|学术报告厅|天工·猿鸣园/;
const SPORTS_RE = /体育场|篮球场|网球馆|羽毛球馆|足球运动训练场|足球场|足球俱乐部|健身/;
const SERVICE_RE = /校医院|学生公寓|教师公寓|宿舍楼|29号楼|兰蕙楼|学生服务与素质发展中心|南昌工学院校园网中心|后勤管理处|快递站|菜鸟驿站\(南昌工学院|天工产教园/;
const ACADEMIC_RE = /学院|图书馆|创新楼|综合实训中心|天工蓝学习中心|学术报告厅|研究中心|实习基地|^南昌工学院$/;
const NOISE_RE = /生活垃圾分类投放站|清之风|办事处|直播基地|驾校|分校|考研|新东方|培训/;

/** 对单个高德 POI 分类，返回 POI_CATEGORIES 中的 id。 */
export function classifyPoi(poi) {
  const name = poi.name || '';
  const type = poi.type || '';
  const address = poi.address || '';
  const hay = `${name} ${address}`;
  const otherSchool = OTHER_SCHOOL_RE.test(hay);
  const offCampus = OFF_CAMPUS_RE.test(address);
  const campusName = /南昌工学院|工学院|天工|博雅|薪火/.test(hay);
  const campusAddress = /南昌工学院|狮子山大道998|阁皂山大道998|创业南路998/.test(address);
  const distance = haversineMeters(poi.lng, poi.lat, CAMPUS_CENTER_GCJ02.lng, CAMPUS_CENTER_GCJ02.lat);

  if (DINING_RE.test(name) && !otherSchool) return 'dining';
  if (CULTURE_RE.test(name) && !otherSchool && !offCampus) return 'culture';
  if (
    /^体育休闲服务/.test(type) &&
    SPORTS_RE.test(name) &&
    !otherSchool &&
    !offCampus &&
    !/娱乐场所|休闲场所/.test(type) &&
    (campusName || distance < 500)
  ) {
    return 'sports';
  }
  if (/校医院/.test(name) && !/南昌医学院|九龙湖校区/.test(hay)) return 'service';
  if (!otherSchool && !offCampus && !/^餐饮服务/.test(type) && SERVICE_RE.test(name)) return 'service';
  if (
    /^科教文化服务/.test(type) &&
    !otherSchool &&
    !offCampus &&
    ACADEMIC_RE.test(name) &&
    !NOISE_RE.test(name)
  ) {
    return 'academic';
  }
  return 'nearby';
}

/** 把高德类型字符串（分号分隔）转成可读文本。 */
export function formatPoiType(type) {
  const parts = String(type || '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts.join(' / ') : '未分类';
}

/** 场景标签用的短名称（去掉「南昌工学院」前缀，避免标签过长）。 */
export function shortPoiName(name) {
  if (name === '南昌工学院') return '校园中心';
  return name
    .replace(/^南昌工学院[-·]?/, '')
    .replace(/^工学院/, '')
    .replace(/[（(]南昌工学院[)）]$/, '');
}

/**
 * 原始高德 POI 列表 → 带场景坐标、分类与建筑关联的数据集。
 *
 * 位置：所有 POI 都直接用同一坐标链 GCJ-02 → WGS84 → UTM50 → campus-local 米制 → Three.js 场景，
 * 不再有任何「吸附到手绘锚点」的覆盖。
 * 名称匹配只用于信息卡/列表关联：item.building（对应建筑、置信度、与轮廓的距离）。
 * 高度：仅当 POI 平面坐标实际落在某个建筑 footprint 内时，标记才抬到该建筑屋顶高度（由几何包含关系决定，
 * 与名称匹配无关），保证标记不被建筑体块遮挡。
 *
 * @param {object[]} rawPois 高德 PlaceSearch 原始 POI
 * @param {object} campusData registeredCampus.js 提供的已配准校园数据
 */
export function preparePois(rawPois, campusData) {
  const items = [];
  let excludedCount = 0;
  for (const raw of rawPois) {
    if (!raw || !raw.name) continue;
    if (EXCLUDED_NAME_RE.test(raw.name)) {
      excludedCount += 1;
      continue;
    }
    if (typeof raw.lng !== 'number' || typeof raw.lat !== 'number') continue;
    const category = classifyPoi(raw);
    const local = gcj02ToLocalMetric(raw.lng, raw.lat);
    const [x, z] = campusData.localMetricToScene(local.x, local.y);

    const containing = campusData.findFootprintContainingLocal(local.x, local.y);
    const roofY = containing && !containing.isFlat ? containing.heightScene : 0;

    const match = campusData.matchPoiBuilding(raw.name);
    let building = null;
    if (match) {
      const entry = campusData.footprintById.get(match.buildingId);
      if (entry) {
        const rel = campusData.footprintContainment(entry, local.x, local.y);
        building = {
          id: entry.id,
          name: entry.name,
          matchType: match.matchType,
          confidence: match.confidence,
          note: match.note,
          matchedAlias: match.matchedAlias,
          insideFootprint: rel.inside,
          distanceMeters: Number.isFinite(rel.distanceMeters) ? rel.distanceMeters : null,
          heightMeters: entry.heightMeters,
          confidenceLow: match.confidence === 'low' || match.matchType === 'speculative-alias',
        };
      }
    }

    items.push({
      id: raw.id || `${raw.name}@${raw.lng},${raw.lat}`,
      name: raw.name,
      type: raw.type || '',
      address: raw.address || '',
      lng: raw.lng,
      lat: raw.lat,
      category,
      x,
      y: roofY,
      z,
      local,
      wgs84: local.wgs84,
      placement: 'registered-projection',
      onFootprint: Boolean(containing),
      footprintId: containing ? containing.id : null,
      building,
      shortName: shortPoiName(raw.name),
    });
  }
  const counts = Object.fromEntries(POI_CATEGORIES.map((c) => [c.id, 0]));
  for (const item of items) counts[item.category] += 1;
  counts.all = items.length;
  return { items, counts, excludedCount };
}
