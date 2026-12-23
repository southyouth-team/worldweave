import { describe, expect, it, vi } from 'vitest'
import { HOMEPAGE_LOAD_STAGES, defaultWaitForSceneFrame, loadHomepageScene } from './homepageSceneLoader.js'
import { loadSnapshotAssets } from './modelAssets.js'
import { restoreAssetSnapshotIntoEngine } from './modelAssetRuntime.js'

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

function assetRef(hash = HASH_A, assetId = 'sma_' + hash) {
  return { assetId, hash, version: 1 }
}

function serializedAsset(hash = HASH_A, extraObject = {}) {
  return {
    assetId: 'sma_' + hash,
    assetType: 'serialized',
    schemaVersion: 1,
    version: 1,
    hash,
    payload: {
      schemaVersion: 1,
      object: {
        metadata: { version: 4.7 },
        object: {
          uuid: 'u-' + hash.slice(0, 4),
          type: 'Group',
          name: '测试模型',
          matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          children: [],
          ...extraObject,
        },
      },
    },
    metadata: { typeLabel: '完整模型' },
  }
}

function assetSnapshot({ models, assets = null } = {}) {
  const ref = assetRef(HASH_A)
  const list = models || [
    { id: 'inst-1', name: '实例一', assetRef: ref, object: { position: [1, 0, 2] } },
    { id: 'inst-2', name: '实例二', assetRef: ref, object: { position: [3, 0, 4] } },
  ]
  return {
    version: 5,
    sceneType: 'campus-reference',
    assetFormatVersion: 1,
    world: { version: 1, chunkSize: { width: 320, depth: 337 }, chunks: [{ x: 0, z: 0 }] },
    assets: assets || [{ ...ref, assetType: 'serialized' }],
    models: list,
    environment: { time: 14, weather: 'clear' },
    publishedAt: '2026-12-23T00:00:00.000Z',
  }
}

function createFakeEngine(overrides = {}) {
  const state = { added: new Map(), selected: null, mode: null }
  const engine = {
    init: vi.fn(async () => {}),
    setMode: vi.fn(mode => { state.mode = mode }),
    restoreSandboxWorld: vi.fn(() => true),
    restoreReferenceFeatureOverrides: vi.fn(list => list.length),
    getSandboxModels: vi.fn(() => Array.from(state.added.keys()).map(id => ({ id, name: id }))),
    removeSandboxModel: vi.fn(id => { state.added.delete(String(id)); return true }),
    addSandboxModel: vi.fn((model, options = {}) => {
      const id = String(options.id)
      model.userData = { ...(model.userData || {}), sandboxModelId: id }
      state.added.set(id, model)
      return id
    }),
    getSandboxModel: vi.fn(id => state.added.get(String(id)) || null),
    selectSandboxModel: vi.fn(id => { state.selected = id }),
    rebuildReferenceTreeBatch: vi.fn(),
    rebuildSandboxRoadJunctions: vi.fn(),
    notifySandboxModelsChange: vi.fn(),
    setEnvironment: vi.fn(),
    setWeatherMode: vi.fn(),
    dispose: vi.fn(),
    ...overrides,
  }
  return { engine, state }
}

function quietLog() {
  return { info: vi.fn(), warn: vi.fn() }
}

describe('defaultWaitForSceneFrame', () => {
  it('waits for two animation frames before resolving', async () => {
    const originalRaf = globalThis.requestAnimationFrame
    const callbacks = []
    globalThis.requestAnimationFrame = vi.fn(callback => {
      callbacks.push(callback)
      return callbacks.length
    })
    try {
      let resolved = false
      const pending = defaultWaitForSceneFrame().then(() => { resolved = true })
      await Promise.resolve()
      expect(globalThis.requestAnimationFrame).toHaveBeenCalledTimes(1)
      expect(resolved).toBe(false)
      callbacks.shift()()
      expect(globalThis.requestAnimationFrame).toHaveBeenCalledTimes(2)
      await Promise.resolve()
      expect(resolved).toBe(false)
      callbacks.shift()()
      await pending
      expect(resolved).toBe(true)
    } finally {
      globalThis.requestAnimationFrame = originalRaf
      if (originalRaf === undefined) delete globalThis.requestAnimationFrame
    }
  })
})

describe('loadHomepageScene', () => {
  it('keeps loading until restore, setMode and first full-scene frame complete, with stage progress', async () => {
    const snapshot = assetSnapshot()
    const preloadedAssets = new Map([['sma_' + HASH_A, serializedAsset()]])
    const events = []
    const loadingEvents = []
    const progressEvents = []
    let engineCallbacks = null
    const { engine, state } = createFakeEngine({
      init: vi.fn(async () => {
        engineCallbacks.onReady?.()
        events.push('engine-ready')
      }),
    })
    const restoreSpy = vi.fn(async (targetEngine, snap, options) => {
      events.push('restore-start')
      expect(options.assets).toBe(preloadedAssets)
      expect(loadingEvents).not.toContain(false)
      options.onProgress?.({ phase: 'restore', processed: 1, total: 2 })
      options.onProgress?.({ phase: 'restore', processed: 2, total: 2 })
      events.push('restore-end')
      return { restored: 2, failures: [], missingAssets: [], worldRestored: true }
    })
    const waitForSceneFrame = vi.fn(async () => {
      events.push('wait-frame')
      // 完整场景帧渲染完成之前，遮罩必须仍然可见。
      expect(loadingEvents).not.toContain(false)
    })
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      activeMode: 'overview',
      callbacks: { onReady: () => events.push('caller-ready') },
      loadPublishedSnapshot: vi.fn(async () => snapshot),
      loadAssets: vi.fn(async () => ({ assets: preloadedAssets, refs: [], missing: [] })),
      createEngine: (viewport, callbacks) => {
        engineCallbacks = callbacks
        events.push('engine-created')
        return engine
      },
      restoreAssets: restoreSpy,
      waitForSceneFrame,
      onLoadingChange: visible => {
        loadingEvents.push(visible)
        events.push('loading:' + visible)
      },
      onProgress: progress => progressEvents.push(progress),
      onEngineReady: () => events.push('onEngineReady'),
      onPublishedInfo: info => events.push('published:' + info.models),
      log: quietLog(),
    })

    expect(result.ok).toBe(true)
    expect(result.publishedInfo).toMatchObject({ chunks: 1, models: 2 })
    expect(state.mode).toBe('overview')
    expect(engine.setMode).toHaveBeenCalledWith('overview')
    expect(loadingEvents).toEqual([true, false])
    // onReady 只标记引擎就绪，不能提前关闭 loading。
    expect(events).toContain('engine-ready')
    expect(events).toContain('caller-ready')
    expect(events.indexOf('loading:false')).toBeGreaterThan(events.indexOf('engine-ready'))
    expect(events.indexOf('restore-start')).toBeGreaterThanOrEqual(0)
    expect(events.indexOf('restore-end')).toBeLessThan(events.indexOf('loading:false'))
    expect(events.indexOf('wait-frame')).toBeGreaterThan(events.indexOf('restore-end'))
    expect(events.indexOf('loading:false')).toBeGreaterThan(events.indexOf('wait-frame'))
    expect(events.indexOf('published:2')).toBeLessThan(events.indexOf('loading:false'))
    expect(restoreSpy).toHaveBeenCalledTimes(1)
    expect(engine.setEnvironment).toHaveBeenCalled()
    expect(engine.setWeatherMode).toHaveBeenCalled()

    const stages = progressEvents.map(item => item.stage)
    expect(stages[0]).toBe(HOMEPAGE_LOAD_STAGES.SNAPSHOT)
    expect(stages).toContain(HOMEPAGE_LOAD_STAGES.ASSETS)
    expect(stages).toContain(HOMEPAGE_LOAD_STAGES.RESTORE)
    expect(stages).toContain(HOMEPAGE_LOAD_STAGES.FINALIZE)
    expect(stages[stages.length - 1]).toBe(HOMEPAGE_LOAD_STAGES.READY)
    expect(progressEvents[0].message).toBe('正在读取发布版本')
    expect(progressEvents.find(item => item.stage === HOMEPAGE_LOAD_STAGES.ASSETS)?.message).toBe('正在加载模型资产')
    expect(progressEvents.find(item => item.stage === HOMEPAGE_LOAD_STAGES.RESTORE && item.processed === 1)?.message)
      .toBe('正在构建场景（1 / 2）')
    expect(progressEvents.find(item => item.stage === HOMEPAGE_LOAD_STAGES.RESTORE && item.processed === 2)?.message)
      .toBe('正在构建场景（2 / 2）')
    expect(progressEvents[progressEvents.length - 1]).toMatchObject({ stage: HOMEPAGE_LOAD_STAGES.READY, percent: 100 })
  })

  it('prefetches assets in parallel with engine init and reuses them without duplicate batch requests', async () => {
    const asset = serializedAsset()
    const snapshot = assetSnapshot({
      models: [{ id: 'inst-1', name: '实例一', assetRef: assetRef(), object: { position: [1, 0, 2] } }],
    })
    const fetchImpl = vi.fn(async (url, options) => {
      expect(url).toBe('http://api.local/api/v1/assets/sandbox-model-assets/batch')
      expect(JSON.parse(options.body).ids).toEqual(['sma_' + HASH_A])
      return new Response(JSON.stringify({ assets: [asset], missing: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    const order = []
    let releaseInit
    const initGate = new Promise(resolve => { releaseInit = resolve })
    const { engine } = createFakeEngine({
      init: vi.fn(async () => {
        order.push('init-start')
        await initGate
        order.push('init-end')
      }),
    })
    const loadAssetsSpy = vi.fn((snap, options) => {
      order.push('assets-start')
      return loadSnapshotAssets(snap, { ...options, persistentCache: false }).then(result => {
        order.push('assets-end')
        return result
      })
    })
    let restoreOptions = null
    const restoreSpy = vi.fn((targetEngine, snap, options) => {
      order.push('restore')
      restoreOptions = options
      return restoreAssetSnapshotIntoEngine(targetEngine, snap, { ...options, persistentCache: false })
    })
    const pending = loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      fetchImpl,
      loadPublishedSnapshot: async () => snapshot,
      createEngine: () => engine,
      loadAssets: loadAssetsSpy,
      restoreAssets: restoreSpy,
      waitForSceneFrame: async () => { order.push('wait-frame') },
      yieldToMain: async () => {},
      log: quietLog(),
    })
    // 引擎初始化尚未完成时，资产预取必须已经在进行，而不是等 init 结束后串行请求。
    await vi.waitFor(() => expect(loadAssetsSpy).toHaveBeenCalledTimes(1))
    expect(order).toContain('init-start')
    expect(order).toContain('assets-start')
    expect(restoreSpy).not.toHaveBeenCalled()
    releaseInit()
    const result = await pending
    expect(result.ok).toBe(true)
    expect(restoreSpy).toHaveBeenCalledTimes(1)
    expect(restoreOptions.assets).toBeInstanceOf(Map)
    expect(restoreOptions.assets.get('sma_' + HASH_A)).toEqual(asset)
    // 预取与恢复共用同一批资产，批量接口只请求一次。
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(engine.addSandboxModel).toHaveBeenCalledTimes(1)
    expect(result.publishedInfo.models).toBe(1)
  })

  it('does not refetch assets that were already reported missing during prefetch', async () => {
    const asset = serializedAsset(HASH_A)
    const snapshot = assetSnapshot({
      assets: [{ ...assetRef(HASH_A), assetType: 'serialized' }, { ...assetRef(HASH_B), assetType: 'serialized' }],
      models: [
        { id: 'inst-ok', name: '可用实例', assetRef: assetRef(HASH_A), object: { position: [1, 0, 2] } },
        { id: 'inst-missing', name: '缺失实例', assetRef: assetRef(HASH_B), object: { position: [3, 0, 4] } },
      ],
    })
    const fetchImpl = vi.fn(async (url, options) => {
      const ids = JSON.parse(options.body).ids
      return new Response(JSON.stringify({
        assets: [asset].filter(item => ids.includes(item.assetId)),
        missing: ids.filter(id => id !== asset.assetId),
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const { engine } = createFakeEngine()
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      fetchImpl,
      loadPublishedSnapshot: async () => snapshot,
      createEngine: () => engine,
      loadAssets: (snap, options) => loadSnapshotAssets(snap, { ...options, persistentCache: false }),
      restoreAssets: (targetEngine, snap, options) => restoreAssetSnapshotIntoEngine(targetEngine, snap, { ...options, persistentCache: false }),
      waitForSceneFrame: async () => {},
      yieldToMain: async () => {},
      log: quietLog(),
    })
    expect(result.ok).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(result.publishedInfo.models).toBe(1)
    expect(engine.addSandboxModel).toHaveBeenCalledTimes(1)
  })

  it('closes loading and reports error when snapshot loading fails', async () => {
    const loadingEvents = []
    const errors = []
    const createEngine = vi.fn()
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      loadPublishedSnapshot: vi.fn(async () => { throw new Error('发布数据读取失败') }),
      createEngine,
      onLoadingChange: visible => loadingEvents.push(visible),
      onError: (error, message) => errors.push({ error, message }),
      log: quietLog(),
    })
    expect(result.ok).toBe(false)
    expect(createEngine).not.toHaveBeenCalled()
    expect(loadingEvents).toEqual([true, false])
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toBe('发布数据读取失败')
  })

  it('closes loading and reports error when engine initialization fails', async () => {
    const loadingEvents = []
    const errors = []
    const { engine } = createFakeEngine({
      init: vi.fn(async () => { throw new Error('WebGL 初始化失败') }),
    })
    const onEngine = vi.fn()
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      loadPublishedSnapshot: async () => assetSnapshot(),
      createEngine: () => engine,
      loadAssets: vi.fn(async () => ({ assets: new Map(), refs: [], missing: [] })),
      onLoadingChange: visible => loadingEvents.push(visible),
      onError: (error, message) => errors.push({ error, message }),
      onEngine,
      log: quietLog(),
    })
    expect(result.ok).toBe(false)
    expect(result.engine).toBe(engine)
    expect(onEngine).toHaveBeenCalledWith(engine)
    expect(loadingEvents).toEqual([true, false])
    expect(errors[0].message).toBe('WebGL 初始化失败')
  })

  it('closes loading and reports error when asset prefetch fails before restore', async () => {
    const loadingEvents = []
    const errors = []
    const restoreAssets = vi.fn()
    const waitForSceneFrame = vi.fn()
    const { engine } = createFakeEngine()
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      loadPublishedSnapshot: async () => assetSnapshot(),
      createEngine: () => engine,
      loadAssets: vi.fn(async () => { throw new Error('模型资产读取失败') }),
      restoreAssets,
      waitForSceneFrame,
      onLoadingChange: visible => loadingEvents.push(visible),
      onError: (error, message) => errors.push({ error, message }),
      log: quietLog(),
    })
    expect(result.ok).toBe(false)
    expect(restoreAssets).not.toHaveBeenCalled()
    expect(waitForSceneFrame).not.toHaveBeenCalled()
    expect(loadingEvents).toEqual([true, false])
    expect(errors[0].message).toBe('模型资产读取失败')
  })

  it('closes loading and reports error when instance restore fails', async () => {
    const loadingEvents = []
    const errors = []
    const waitForSceneFrame = vi.fn()
    const { engine } = createFakeEngine()
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      loadPublishedSnapshot: async () => assetSnapshot(),
      createEngine: () => engine,
      loadAssets: vi.fn(async () => ({ assets: new Map(), refs: [], missing: [] })),
      restoreAssets: vi.fn(async () => { throw new Error('实例恢复失败') }),
      waitForSceneFrame,
      onLoadingChange: visible => loadingEvents.push(visible),
      onError: (error, message) => errors.push({ error, message }),
      log: quietLog(),
    })
    expect(result.ok).toBe(false)
    expect(waitForSceneFrame).not.toHaveBeenCalled()
    expect(loadingEvents).toEqual([true, false])
    expect(errors[0].message).toBe('实例恢复失败')
  })

  it('keeps engine onError callback hiding loading and surfacing the error message', async () => {
    const loadingEvents = []
    const errors = []
    let engineCallbacks = null
    const { engine } = createFakeEngine({
      init: vi.fn(async () => {
        engineCallbacks.onError?.(new Error('WebGL 上下文丢失'))
      }),
    })
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      loadPublishedSnapshot: async () => assetSnapshot(),
      createEngine: (viewport, callbacks) => {
        engineCallbacks = callbacks
        return engine
      },
      loadAssets: vi.fn(async () => ({ assets: new Map(), refs: [], missing: [] })),
      restoreAssets: vi.fn(async () => ({ restored: 2, failures: [], missingAssets: [], worldRestored: true })),
      waitForSceneFrame: async () => {},
      onLoadingChange: visible => loadingEvents.push(visible),
      onError: (error, message) => errors.push({ error, message }),
      log: quietLog(),
    })
    expect(result.ok).toBe(true)
    expect(errors.some(item => item.message === 'WebGL 上下文丢失')).toBe(true)
    expect(loadingEvents).toContain(false)
  })

  it('keeps legacy reference snapshot flow working without asset prefetch', async () => {
    const snapshot = {
      version: 4,
      sceneType: 'campus-reference',
      world: { version: 1, chunkSize: { width: 320, depth: 337 }, chunks: [{ x: 0, z: 0 }] },
      environment: { time: 10, weather: 'clear' },
      models: [
        { id: 'legacy-1', name: '旧建筑', referenceModel: { version: 1, featureId: 'bld-a' }, object: { position: [1, 0, 2] } },
      ],
      publishedAt: '2026-12-22T00:00:00.000Z',
    }
    const dataset = { metadata: { counts: { buildings: 1 } }, features: [] }
    const events = []
    const loadingEvents = []
    let capturedOptions = null
    const { engine, state } = createFakeEngine()
    const loadReferenceCampus = vi.fn(async () => ({ dataset, isFallback: true }))
    const loadAssets = vi.fn()
    const restoreLegacyModels = vi.fn(async () => 7)
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      activeMode: 'thirdPerson',
      loadPublishedSnapshot: async () => snapshot,
      loadReferenceCampus,
      isReferenceSnapshot: () => true,
      createEngine: (viewport, callbacks, options) => {
        capturedOptions = options
        events.push('create:' + options.sceneType)
        return engine
      },
      loadAssets,
      restoreLegacyModels,
      formatReferenceStatus: () => '参考校园：1 栋建筑',
      applyEnvironment: vi.fn(),
      waitForSceneFrame: async () => events.push('wait-frame'),
      onLoadingChange: visible => {
        loadingEvents.push(visible)
        events.push('loading:' + visible)
      },
      onProgress: progress => events.push('progress:' + progress.stage),
      onEngineReady: () => events.push('engine-ready'),
      onReferenceInfo: info => events.push('reference-info:' + info),
      onPublishedInfo: info => events.push('published-info:' + info.models),
      log: quietLog(),
    })

    expect(result.ok).toBe(true)
    expect(loadAssets).not.toHaveBeenCalled()
    expect(loadReferenceCampus).toHaveBeenCalledTimes(1)
    expect(capturedOptions.sceneType).toBe('campus-reference')
    expect(capturedOptions.featureCollection).toBe(dataset)
    expect(restoreLegacyModels).toHaveBeenCalledWith(engine, snapshot, expect.objectContaining({ apiBase: 'http://api.local/api/v1' }))
    expect(engine.restoreSandboxWorld).toHaveBeenCalledWith(snapshot.world)
    expect(engine.setMode).toHaveBeenCalledWith('thirdPerson')
    expect(state.mode).toBe('thirdPerson')
    expect(result.referenceInfo).toBe('参考校园：1 栋建筑')
    expect(result.publishedInfo.models).toBe(7)
    expect(events).toContain('reference-info:参考校园：1 栋建筑')
    expect(events).toContain('published-info:7')
    expect(events).toContain('progress:reference')
    expect(events).toContain('progress:restore')
    expect(events.indexOf('wait-frame')).toBeLessThan(events.indexOf('loading:false'))
    expect(loadingEvents).toEqual([true, false])
  })

  it('keeps legacy blank-sandbox snapshot flow working without loading reference dataset', async () => {
    const snapshot = {
      version: 4,
      sceneType: 'blank-sandbox',
      world: { version: 1, chunkSize: { width: 54, depth: 42 }, chunks: [{ x: 0, z: 0 }] },
      models: [{ id: 'blank-1', object: { type: 'Group', children: [] }, position: { x: 1, y: 0, z: 2 } }],
    }
    const dataset = { metadata: {}, features: [] }
    let capturedOptions = null
    const { engine } = createFakeEngine()
    const loadReferenceCampus = vi.fn(async () => ({ dataset }))
    const restoreLegacyModels = vi.fn(async () => 1)
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      loadPublishedSnapshot: async () => snapshot,
      loadReferenceCampus,
      isReferenceSnapshot: () => false,
      createEngine: (viewport, callbacks, options) => {
        capturedOptions = options
        return engine
      },
      restoreLegacyModels,
      waitForSceneFrame: async () => {},
      log: quietLog(),
    })
    expect(result.ok).toBe(true)
    expect(loadReferenceCampus).not.toHaveBeenCalled()
    expect(capturedOptions.sceneType).toBe('blank-sandbox')
    expect(capturedOptions.worldBounds).toEqual({ width: 54, depth: 42 })
    expect(restoreLegacyModels).toHaveBeenCalledTimes(1)
    expect(result.referenceFeatureCollection).toBeNull()
  })

  it('loads reference campus when no published snapshot exists', async () => {
    const dataset = { metadata: { counts: { buildings: 2 } }, features: [] }
    let capturedOptions = null
    const { engine } = createFakeEngine()
    const loadReferenceCampus = vi.fn(async () => ({ dataset }))
    const restoreLegacyModels = vi.fn()
    const result = await loadHomepageScene({
      viewport: {},
      apiBase: 'http://api.local/api/v1',
      loadPublishedSnapshot: async () => null,
      loadReferenceCampus,
      createEngine: (viewport, callbacks, options) => {
        capturedOptions = options
        return engine
      },
      restoreLegacyModels,
      formatReferenceStatus: () => '默认参考校园',
      waitForSceneFrame: async () => {},
      log: quietLog(),
    })
    expect(result.ok).toBe(true)
    expect(capturedOptions.sceneType).toBe('campus-reference')
    expect(capturedOptions.featureCollection).toBe(dataset)
    expect(restoreLegacyModels).not.toHaveBeenCalled()
    expect(result.referenceInfo).toBe('默认参考校园')
    expect(result.publishedInfo).toBeNull()
  })
})
