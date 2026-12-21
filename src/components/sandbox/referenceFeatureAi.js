// 参考底景建筑「AI 优化 / 重做」提示词与错误展示纯逻辑。
// 根据只读要素信息与占地区域生成建模提示；占地区域约束复用现有 footprintPrompt。
import { buildFootprintPromptSuffix } from './footprintPrompt.js'
import { buildReferenceFeatureBasePrompt } from '../../three/world/campus/referenceBuildingPrompt.js'

export { buildReferenceFeatureBasePrompt }

function clean(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** 返回 AI 优化/重做使用的 footprint 约束（局部坐标，建筑中心为原点）。 */
export function buildReferenceFeatureFootprintConstraint(geometry = {}) {
  const points = Array.isArray(geometry?.footprintLocal)
    ? geometry.footprintLocal
      .map(point => ({ x: Number(point?.x), z: Number(point?.z) }))
      .filter(point => Number.isFinite(point.x) && Number.isFinite(point.z))
    : []
  if (points.length < 3) return null
  return { mode: 'area', points }
}

/** 组合最终发送给 generate-procedural-object-stream 的完整提示词。 */
export function buildReferenceFeatureOptimizeRequest(geometry = {}) {
  const prompt = buildReferenceFeatureBasePrompt(geometry)
  const footprint = buildReferenceFeatureFootprintConstraint(geometry)
  const generationPrompt = footprint
    ? prompt + buildFootprintPromptSuffix(footprint.mode, footprint.points)
    : prompt
  return { prompt, generationPrompt, footprint }
}

/** 把常见网络/服务错误转成面向用户的清晰说明，保留后端原始错误信息。 */
export function describeReferenceFeatureAiError(error) {
  const raw = clean(error?.message) || clean(String(error || '')) || '未知错误'
  if (/Failed to fetch|NetworkError|Load failed|ECONNREFUSED|fetch failed/i.test(raw)) {
    return '无法连接 AI 服务（' + raw + '），请确认后端服务与网络连接正常后重试'
  }
  if (/HTTP\s*502|HTTP\s*503|HTTP\s*504/.test(raw)) {
    return 'AI 服务暂时不可用（' + raw + '），请稍后重试'
  }
  return raw
}
