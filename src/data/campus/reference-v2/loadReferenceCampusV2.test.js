import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadReferenceCampusV2, resetReferenceCampusV2LoaderCache } from './loadReferenceCampusV2.js'
import {
  getReferenceCampusV2FeatureCollection,
  hasActiveReferenceCampusV2FeatureCollection,
  resetReferenceCampusV2ActiveCollection,
} from './referenceCampusV2.js'
import { createReferenceCampusV2TestCollection } from './referenceCampusV2.fixture.js'

const API_BASE = 'http://api.test/api/v1'
const ENDPOINT = API_BASE + '/campus-reference/v2'

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => body,
  }
}

describe('loadReferenceCampusV2', () => {
  let warnSpy
  let infoSpy

  beforeEach(() => {
    resetReferenceCampusV2LoaderCache()
    resetReferenceCampusV2ActiveCollection()
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterEach(() => {
    warnSpy.mockRestore()
    infoSpy.mockRestore()
    resetReferenceCampusV2LoaderCache()
    resetReferenceCampusV2ActiveCollection()
  })

  it('从 ${API_BASE}/campus-reference/v2 拉取 dataset 并写入运行时激活数据', async () => {
    const dataset = createReferenceCampusV2TestCollection()
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({
      id: 'reference-campus-v2',
      dataset,
      updatedAt: '2026-01-02T03:04:05.000Z',
    }))

    const result = await loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl })

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledWith(ENDPOINT, expect.objectContaining({
      method: 'GET',
      headers: { Accept: 'application/json' },
    }))
    expect(result).toMatchObject({ source: 'api', isFallback: false, url: ENDPOINT, error: null })
    expect(result.dataset).toBe(dataset)
    expect(hasActiveReferenceCampusV2FeatureCollection()).toBe(true)
    expect(getReferenceCampusV2FeatureCollection()).toBe(dataset)
    expect(warnSpy).not.toHaveBeenCalled()
  })

  it('对同一 apiBase 使用内存缓存，后续调用不再发请求', async () => {
    const dataset = createReferenceCampusV2TestCollection()
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ dataset }))

    const first = await loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl })
    const second = await loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl })

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(second).toBe(first)
    expect(second.dataset).toBe(dataset)
  })

  it('接口返回 dataset: null 时回退到内置最小示例数据并在 console 明确提示', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({
      id: 'reference-campus-v2',
      dataset: null,
      version: null,
      checksum: null,
      updatedAt: null,
    }))

    const result = await loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl })

    expect(result.source).toBe('example')
    expect(result.isFallback).toBe(true)
    expect(result.dataset.metadata.isExampleData).toBe(true)
    expect(result.dataset.features.length).toBeGreaterThan(0)
    expect(result.error).toContain('空数据')
    expect(getReferenceCampusV2FeatureCollection()).toBe(result.dataset)
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy.mock.calls[0][0]).toContain('示例')
    expect(warnSpy.mock.calls[0][0]).toContain('降级')
  })

  it('接口 HTTP 错误或网络异常时回退到示例数据且不抛错', async () => {
    const httpErrorFetch = vi.fn().mockResolvedValue(jsonResponse({ message: 'boom' }, { ok: false, status: 503 }))
    const httpResult = await loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl: httpErrorFetch })
    expect(httpResult.isFallback).toBe(true)
    expect(httpResult.error).toContain('HTTP 503')
    expect(warnSpy).toHaveBeenCalledTimes(1)

    resetReferenceCampusV2LoaderCache()
    warnSpy.mockClear()
    const networkFetch = vi.fn().mockRejectedValue(new Error('network down'))
    const networkResult = await loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl: networkFetch })
    expect(networkResult.isFallback).toBe(true)
    expect(networkResult.dataset.metadata.isExampleData).toBe(true)
    expect(networkResult.error).toContain('network down')
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it('接口返回结构非法的 dataset 时也回退到示例数据', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({
      dataset: { type: 'Feature', features: [] },
    }))
    const result = await loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl })
    expect(result.isFallback).toBe(true)
    expect(result.dataset.metadata.isExampleData).toBe(true)
    expect(result.error).toContain('FeatureCollection')
  })

  it('兼容直接返回 FeatureCollection 的响应体，force 可绕过缓存重新请求', async () => {
    const firstDataset = createReferenceCampusV2TestCollection()
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse(firstDataset))
      .mockResolvedValueOnce(jsonResponse({ dataset: null }))

    const first = await loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl })
    expect(first.source).toBe('api')
    expect(first.dataset).toBe(firstDataset)

    const forced = await loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl, force: true })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(forced.source).toBe('example')
    expect(forced.isFallback).toBe(true)
  })

  it('并发调用复用同一个进行中的请求', async () => {
    const dataset = createReferenceCampusV2TestCollection()
    let resolveFetch
    const fetchImpl = vi.fn().mockImplementation(() => new Promise(resolve => {
      resolveFetch = () => resolve(jsonResponse({ dataset }))
    }))

    const firstPromise = loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl })
    const secondPromise = loadReferenceCampusV2({ apiBase: API_BASE, fetchImpl })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    resolveFetch()
    const [first, second] = await Promise.all([firstPromise, secondPromise])
    expect(second).toBe(first)
    expect(first.dataset).toBe(dataset)
  })
})
