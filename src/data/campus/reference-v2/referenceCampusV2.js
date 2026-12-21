import { getExampleReferenceCampusV2FeatureCollection } from './exampleReferenceCampusV2.js'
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

let activeCollection = null

/**
 * 设置当前运行时使用的参考校园 FeatureCollection。
 * 由 loadReferenceCampusV2() 在从后端接口加载（或降级）后写入。
 */
export function setReferenceCampusV2FeatureCollection(collection) {
  activeCollection = collection && collection.type === 'FeatureCollection' ? collection : null
}

/**
 * 返回当前参考校园 FeatureCollection。
 * 尚未异步加载时回退到仓库内置的最小示例数据，避免页面崩溃。
 */
export function getReferenceCampusV2FeatureCollection() {
  return activeCollection || getExampleReferenceCampusV2FeatureCollection()
}

export function hasActiveReferenceCampusV2FeatureCollection() {
  return activeCollection !== null
}

/** 测试用：清理运行时激活的数据集。 */
export function resetReferenceCampusV2ActiveCollection() {
  activeCollection = null
}

/** 首页/报告使用的参考数据统计摘要。 */
export function getReferenceCampusV2Summary() {
  return getReferenceCampusV2FeatureCollection().metadata?.counts || {}
}

/** 首页底部状态栏文案（标注参考数据、非测绘）。 */
export function formatReferenceCampusV2StatusText(counts = getReferenceCampusV2Summary()) {
  const source = counts && typeof counts === 'object' ? counts : {}
  const count = key => {
    const value = Number(source[key])
    return Number.isFinite(value) ? value : 0
  }
  return `参考数据（非测绘）：${count('buildings')} 栋建筑 + ${count('gatesAsBuildingBlocks')} 个校门 · ${count('roads')} 条道路 · ${count('bridges')} 座桥 · ${count('waterBodies')} 处水体 · ${count('greens')} 处绿地 · ${count('trees')} 棵树`
}
