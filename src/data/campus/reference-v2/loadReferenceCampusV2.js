import { createExampleReferenceCampusV2FeatureCollection } from './exampleReferenceCampusV2.js'
import { setReferenceCampusV2FeatureCollection } from './referenceCampusV2.js'

/**
 * 异步加载参考校园 v2 dataset（来自后端数据库表，由公开只读接口下发）。
 *
 * - 成功后写入 referenceCampusV2 运行时激活数据，并按 apiBase URL 做内存缓存；
 * - 接口失败、返回 `{ dataset: null }` 或结构非法时，回退到仓库内置最小示例数据，
 *   并在 console 明确提示正在使用示例/降级数据；
 * - 所有异常都被吞掉并以降级结果返回，保证页面不会因为参考数据接口失败而崩溃。
 */
export const REFERENCE_CAMPUS_V2_API_PATH = '/campus-reference/v2'

const resolvedCache = new Map()
const inFlightRequests = new Map()

export function getDefaultReferenceCampusApiBase() {
  return import.meta?.env?.VITE_API_BASE_URL || 'http://localhost:3001/api/v1'
}

function buildEndpointUrl(apiBase) {
  const base = String(apiBase || getDefaultReferenceCampusApiBase()).replace(/\/+$/, '')
  return base + REFERENCE_CAMPUS_V2_API_PATH
}

function isValidFeatureCollection(value) {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.type === 'FeatureCollection'
    && Array.isArray(value.features)
    && value.metadata
    && typeof value.metadata === 'object',
  )
}

function createFallbackResult(url, reason) {
  const dataset = createExampleReferenceCampusV2FeatureCollection()
  setReferenceCampusV2FeatureCollection(dataset)
  console.warn(`[ReferenceCampus] 参考校园接口不可用或无数据，已回退到仓库内置的最小示例数据（降级显示）。原因：${reason}（${url}）`)
  return {
    dataset,
    source: 'example',
    isFallback: true,
    url,
    error: reason,
  }
}

/**
 * 加载参考校园 v2 数据集。
 * @param {object} [options]
 * @param {string} [options.apiBase] 后端 API 基址（默认 VITE_API_BASE_URL 或本机 3001）。
 * @param {Function} [options.fetchImpl] 可注入的 fetch 实现（测试用）。
 * @param {boolean} [options.force] 忽略内存缓存强制重新请求。
 * @returns {Promise<{ dataset: object, source: 'api'|'example', isFallback: boolean, url: string, error: string|null }>}
 */
export async function loadReferenceCampusV2(options = {}) {
  const { apiBase, fetchImpl, force = false } = options
  const url = buildEndpointUrl(apiBase)

  if (!force && resolvedCache.has(url)) return resolvedCache.get(url)
  if (!force && inFlightRequests.has(url)) return inFlightRequests.get(url)

  const request = (async () => {
    try {
      const doFetch = fetchImpl || globalThis.fetch
      if (typeof doFetch !== 'function') throw new Error('fetch 不可用')
      const response = await doFetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      })
      if (!response || !response.ok) {
        throw new Error('HTTP ' + (response?.status ?? 'unknown'))
      }
      let body
      try {
        body = await response.json()
      } catch {
        throw new Error('响应不是有效 JSON')
      }
      const hasDatasetField = body && typeof body === 'object' && Object.prototype.hasOwnProperty.call(body, 'dataset')
      const dataset = hasDatasetField ? body.dataset : body
      if (dataset === null || dataset === undefined) {
        return createFallbackResult(url, '接口返回空数据（dataset: null）')
      }
      if (!isValidFeatureCollection(dataset)) {
        throw new Error('接口返回的 dataset 不是有效 FeatureCollection')
      }
      setReferenceCampusV2FeatureCollection(dataset)
      console.info(`[ReferenceCampus] 已从接口加载参考校园数据：${url}（${dataset.features.length} 个要素）`)
      return {
        dataset,
        source: 'api',
        isFallback: false,
        url,
        error: null,
      }
    } catch (error) {
      const reason = error?.message || String(error)
      return createFallbackResult(url, reason)
    }
  })()

  inFlightRequests.set(url, request)
  try {
    const result = await request
    resolvedCache.set(url, result)
    return result
  } finally {
    if (inFlightRequests.get(url) === request) inFlightRequests.delete(url)
  }
}

/** 测试用：清空模块内存缓存。 */
export function resetReferenceCampusV2LoaderCache() {
  resolvedCache.clear()
  inFlightRequests.clear()
}
