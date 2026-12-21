import buildingsGeoJSON from './source/named-building-footprints-2026-v2.json'
import mapContext from './source/map-context-2026-v2.json'
import {
  convertReferenceCampusV2,
  createReferenceV2Transform,
  computeReferenceV2MetricBounds,
  normalizeReferenceConfidence,
  REFERENCE_CAMPUS_V2_DATASET_ID,
  REFERENCE_CAMPUS_V2_ACCURACY_NOTE,
} from './convertReferenceCampusV2.js'

export {
  convertReferenceCampusV2,
  createReferenceV2Transform,
  computeReferenceV2MetricBounds,
  normalizeReferenceConfidence,
  REFERENCE_CAMPUS_V2_DATASET_ID,
  REFERENCE_CAMPUS_V2_ACCURACY_NOTE,
}

// 主项目内随仓库保存的 registered-campus-v2 原始快照（只读副本），
// 转换脚本与运行时模块共同读取这一份数据，保证离线可复现。
export const REFERENCE_CAMPUS_V2_SOURCES = Object.freeze({
  buildingsGeoJSON,
  mapContext,
})

let cachedCollection = null

/** 返回转换后的主项目 FeatureCollection（懒加载并缓存）。 */
export function getReferenceCampusV2FeatureCollection() {
  if (!cachedCollection) {
    cachedCollection = convertReferenceCampusV2(REFERENCE_CAMPUS_V2_SOURCES)
  }
  return cachedCollection
}

/** 首页/报告使用的参考数据统计摘要。 */
export function getReferenceCampusV2Summary() {
  return getReferenceCampusV2FeatureCollection().metadata.counts
}

/** 首页底部状态栏文案（标注参考数据、非测绘）。 */
export function formatReferenceCampusV2StatusText(counts = getReferenceCampusV2Summary()) {
  return `参考数据（非测绘）：${counts.buildings} 栋建筑 + ${counts.gatesAsBuildingBlocks} 个校门 · ${counts.roads} 条道路 · ${counts.bridges} 座桥 · ${counts.waterBodies} 处水体 · ${counts.greens} 处绿地 · ${counts.trees} 棵树`
}
