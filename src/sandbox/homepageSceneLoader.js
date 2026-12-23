// 首页场景加载编排（与 Vue 解耦，便于单测覆盖加载状态机、进度与并行预取）。
// 关键时序：
//   1. 读取发布版本快照；
//   2. 资产快照在创建/初始化引擎的同时并行预取模型资产（避免串行等待）；
//   3. 引擎 onReady 不关闭加载遮罩；等世界/模型实例全部恢复、设置视角并渲染出完整一帧后才关闭；
//   4. 任何阶段失败都会关闭加载遮罩并回传错误信息。
import * as THREE from 'three'
import { createCampusEngine } from '../three/engine/createCampusEngine.js'
import { loadGlobalPublishedSnapshot } from '../components/sandbox/homepageSnapshot.js'
import { isAssetBackedSnapshot, loadSnapshotAssets } from './modelAssets.js'
import { resolveCampusSceneContext, restoreAssetSnapshotIntoEngine } from './modelAssetRuntime.js'
import { loadReferenceCampusV2 } from '../data/campus/reference-v2/loadReferenceCampusV2.js'
import { formatReferenceCampusV2StatusText } from '../data/campus/reference-v2/referenceCampusV2.js'
import { isReferenceCampusSnapshot } from '../three/world/campus/campusReferenceSandbox.js'
import { applyTextPlates } from '../three/sandbox/textPlateRuntime.js'
import { extractSandboxGlbRef, loadSandboxGlbSnapshotItems } from '../components/sandbox/sandboxGlb.js'
import { WEATHER_MODES } from '../three/engine/weatherRuntime.js'
import { collectSnapshotReferenceFeatureOverrides } from '../three/engine/referenceFeatureEdit.js'

export const HOMEPAGE_LOAD_STAGES = Object.freeze({
  SNAPSHOT: 'snapshot',
  REFERENCE: 'reference',
  ASSETS: 'assets',
  RESTORE: 'restore',
  FINALIZE: 'finalize',
  READY: 'ready',
})

function formatPublishedAt(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

/** 等待浏览器空闲时让出主线程：让加载进度能够重绘，同时避免 rAF 在后台标签页被节流导致卡住。 */
export function defaultYieldToMain() {
  if (typeof globalThis.scheduler?.yield === 'function') {
    return globalThis.scheduler.yield()
  }
  return new Promise(resolve => {
    if (typeof MessageChannel === 'function') {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        channel.port1.close?.()
        resolve()
      }
      channel.port2.postMessage(null)
    } else {
      setTimeout(resolve, 0)
    }
  })
}

/**
 * 等待完整场景真正渲染出一帧：引擎在当前/下一 rAF 渲染完成后再走第二个 rAF 才隐藏遮罩，
 * 避免展示只有地面/地块的半成品画面。后台标签页等极端情况用定时器兜底。
 */
export function defaultWaitForSceneFrame() {
  if (typeof requestAnimationFrame !== 'function') return Promise.resolve()
  return new Promise(resolve => {
    let settled = false
    let fallbackTimer = null
    const done = () => {
      if (settled) return
      settled = true
      if (fallbackTimer !== null && typeof clearTimeout === 'function') clearTimeout(fallbackTimer)
      resolve()
    }
    requestAnimationFrame(() => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(done)
      else done()
    })
    if (typeof setTimeout === 'function') fallbackTimer = setTimeout(done, 1000)
  })
}

// 首页环境：沿用沙盒发布的环境参数（时间、天气、风力、人工照明）
export function applyPublishedSandboxEnvironment(engine, snapshot) {
  if (!engine || !snapshot?.environment) return
  const environment = snapshot.environment
  const weather = String(environment.weather || 'clear')
  const intensity = Number(environment.weatherIntensity)
  const wind = Number(environment.wind)
  engine.setEnvironment?.({
    time: Number.isFinite(Number(environment.time)) ? Number(environment.time) : 14,
    weather: environment.weatherEnabled !== false && weather === 'rain' ? 'rain' : 'clear',
    wind: environment.windEnabled === false ? 0 : (Number.isFinite(wind) ? Math.min(1, Math.max(0, wind / 100)) : 0.2),
    windDirection: environment.windDirection,
    artificialLightingEnabled: environment.artificialLightingEnabled !== false,
  })
  const weatherMode = Object.prototype.hasOwnProperty.call(WEATHER_MODES, weather) ? weather : 'clear'
  engine.setWeatherMode?.(weatherMode, Number.isFinite(intensity) ? Math.min(1, Math.max(0, intensity / 100)) : 0.5)
}

// 首页旧格式发布数据：把沙盒发布快照里的模型恢复到首页场景（只换内容，不动首页交互与相机）
export async function restorePublishedSandboxModels(engine, snapshot, { apiBase = '' } = {}) {
  if (!engine || !Array.isArray(snapshot?.models)) return 0
  const loader = new THREE.ObjectLoader()
  let restored = 0
  const glbItems = []
  for (const item of snapshot.models) {
    try {
      // 未修改的参考要素使用轻量描述（referenceModel），首页参考底景已原生呈现，跳过重建避免 1667 个警告。
      if (item?.referenceModel) continue
      if (extractSandboxGlbRef(item)) {
        // GLB 条目只保存资源引用，稍后按 API base 解析公开 content URL 后异步加载。
        glbItems.push(item)
        continue
      }
      if (!item?.object) continue
      const model = loader.parse(item.object)
      model.name = item.name || model.name || '已发布模型'
      applyTextPlates(THREE, model)
      engine.addSandboxModel(model, {
        name: model.name,
        id: item.id ? String(item.id) : undefined,
        position: { x: model.position.x, y: model.position.y, z: model.position.z },
      })
      restored += 1
    } catch (error) {
      console.warn('[HomepageSnapshot] 恢复发布模型失败', item?.id, error)
    }
  }
  if (glbItems.length) {
    const results = await loadSandboxGlbSnapshotItems(glbItems, { apiBase })
    for (const result of results) {
      if (!result.model || !engine) {
        console.warn('[HomepageSnapshot] GLB 模型加载失败', result.id, result.error)
        continue
      }
      const model = result.model
      try {
        engine.addSandboxModel(model, {
          name: model.name,
          id: result.id || undefined,
          position: { x: model.position.x, y: model.position.y, z: model.position.z },
        })
        restored += 1
      } catch (error) {
        console.warn('[HomepageSnapshot] GLB 模型恢复失败', result.id, error)
      }
    }
  }
  engine?.selectSandboxModel?.(null)
  return restored
}

function restoreProgress(processed, total) {
  const safeTotal = Number(total) > 0 ? Number(total) : 0
  const safeProcessed = Math.max(0, Math.min(safeTotal || Number(processed) || 0, Number(processed) || 0))
  const ratio = safeTotal > 0 ? safeProcessed / safeTotal : 0
  return {
    stage: HOMEPAGE_LOAD_STAGES.RESTORE,
    percent: 18 + Math.round(72 * Math.min(1, Math.max(0, ratio))),
    message: safeTotal > 0 ? `正在构建场景（${safeProcessed} / ${safeTotal}）` : '正在构建场景',
    processed: safeProcessed,
    total: safeTotal,
  }
}

/**
 * 加载首页完整场景。返回 { ok, engine, publishedSnapshot, publishedInfo, ... }，
 * 失败时不抛出异常，而是通过 onError 与返回值报告（与原有 errorMessage 行为一致）。
 */
export async function loadHomepageScene({
  viewport,
  apiBase = '',
  activeMode = 'overview',
  viewMode = '2.5d',
  callbacks = {},
  loadPublishedSnapshot = loadGlobalPublishedSnapshot,
  loadReferenceCampus = loadReferenceCampusV2,
  createEngine = createCampusEngine,
  restoreAssets = restoreAssetSnapshotIntoEngine,
  loadAssets = loadSnapshotAssets,
  restoreLegacyModels = restorePublishedSandboxModels,
  applyEnvironment = applyPublishedSandboxEnvironment,
  isAssetBacked = isAssetBackedSnapshot,
  isReferenceSnapshot = isReferenceCampusSnapshot,
  resolveSceneContext = resolveCampusSceneContext,
  formatReferenceStatus = formatReferenceCampusV2StatusText,
  fetchImpl = typeof fetch !== 'undefined' ? fetch : null,
  waitForSceneFrame = defaultWaitForSceneFrame,
  yieldToMain = defaultYieldToMain,
  yieldIntervalMs = 60,
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  onLoadingChange = () => {},
  onProgress = () => {},
  onError = () => {},
  onEngine = () => {},
  onEngineReady = () => {},
  onPublishedInfo = () => {},
  onReferenceInfo = () => {},
  log = console,
} = {}) {
  let loadingVisible = true
  onLoadingChange(true)
  const setLoading = visible => {
    if (loadingVisible === visible) return
    loadingVisible = visible
    onLoadingChange(visible)
  }
  const setProgress = progress => onProgress(progress)
  const fetchOptions = options => (fetchImpl ? { ...options, fetchImpl } : options)

  let engine = null
  let publishedSnapshot = null
  let assetBackedSnapshot = false
  let referenceFeatureCollection = null
  let referenceLoad = null
  let publishedInfo = null
  let referenceInfo = ''

  try {
    if (!viewport) throw new Error('未找到三维场景容器')

    setProgress({
      stage: HOMEPAGE_LOAD_STAGES.SNAPSHOT,
      percent: 4,
      message: '正在读取发布版本',
    })
    publishedSnapshot = await loadPublishedSnapshot(fetchOptions({ apiBase }))
    const publishedWorld = publishedSnapshot?.world || null
    assetBackedSnapshot = isAssetBacked(publishedSnapshot)
    let publishedReferenceWorld = false

    if (!assetBackedSnapshot) {
      publishedReferenceWorld = Boolean(publishedSnapshot && isReferenceSnapshot(publishedSnapshot))
      const needsReferenceData = !publishedSnapshot || publishedReferenceWorld
      if (needsReferenceData) {
        setProgress({
          stage: HOMEPAGE_LOAD_STAGES.REFERENCE,
          percent: 10,
          message: '正在读取参考校园数据',
        })
        referenceLoad = await loadReferenceCampus(fetchOptions({ apiBase }))
        referenceFeatureCollection = referenceLoad?.dataset || null
      }
    }

    const worldBounds = {
      width: Number(publishedWorld?.chunkSize?.width) > 0 ? Number(publishedWorld.chunkSize.width) : 54,
      depth: Number(publishedWorld?.chunkSize?.depth) > 0 ? Number(publishedWorld.chunkSize.depth) : 42,
    }
    const engineOptions = assetBackedSnapshot
      ? {
          sceneType: 'campus-assets',
          isometricRpg: true,
          viewMode,
          campusScene: resolveSceneContext(publishedSnapshot),
        }
      : referenceFeatureCollection
        ? { sceneType: 'campus-reference', isometricRpg: true, viewMode, featureCollection: referenceFeatureCollection }
        : { sceneType: 'blank-sandbox', isometricRpg: true, viewMode, worldBounds }

    // 资产快照：拿到发布版本后立即与引擎初始化并行预取模型资产，恢复时直接复用已加载资产。
    let assetsPreloadPromise = null
    if (assetBackedSnapshot) {
      setProgress({
        stage: HOMEPAGE_LOAD_STAGES.ASSETS,
        percent: 14,
        message: '正在加载模型资产',
      })
      try {
        assetsPreloadPromise = Promise.resolve(loadAssets(publishedSnapshot, fetchOptions({ apiBase })))
          .then(result => ({ ok: true, result }), error => ({ ok: false, error }))
      } catch (error) {
        assetsPreloadPromise = Promise.resolve({ ok: false, error })
      }
    } else {
      setProgress({
        stage: HOMEPAGE_LOAD_STAGES.ASSETS,
        percent: 16,
        message: '正在初始化场景',
      })
    }

    engine = createEngine(viewport, {
      ...callbacks,
      onReady: () => {
        onEngineReady()
        callbacks.onReady?.()
        // 注意：不在此处关闭 loading；等恢复与首帧渲染完成后由下方统一关闭。
      },
      onError: (error) => {
        callbacks.onError?.(error)
        onError(error, error?.message || '三维场景初始化失败')
        setLoading(false)
      },
    }, engineOptions)
    onEngine(engine)

    await engine.init()

    if (referenceFeatureCollection) {
      referenceInfo = formatReferenceStatus(referenceFeatureCollection.metadata?.counts)
      onReferenceInfo(referenceInfo)
      log.info(
        '[ReferenceCampus] 首页已加载校园参考数据 v2（参考数据，非测绘）',
        referenceFeatureCollection.metadata?.counts,
        referenceLoad?.isFallback ? '（仓库内置示例/降级数据）' : '（来自后端接口）',
      )
    }

    if (assetBackedSnapshot) {
      const preload = assetsPreloadPromise ? await assetsPreloadPromise : null
      if (preload && preload.ok === false) throw preload.error || new Error('模型资产读取失败')
      const preloaded = preload?.ok ? preload.result : null
      const totalModels = Array.isArray(publishedSnapshot?.models) ? publishedSnapshot.models.length : 0
      setProgress(restoreProgress(0, totalModels))
      // 新格式：地面/环境已由 campus-assets 场景创建；世界地块与全部实例从资产库还原。
      const restored = await restoreAssets(engine, publishedSnapshot, {
        assets: preloaded?.assets || null,
        missingAssets: preloaded?.missing || null,
        ...fetchOptions({ apiBase }),
        onProgress: progress => setProgress(restoreProgress(progress?.processed ?? 0, progress?.total ?? totalModels)),
        yieldControl: yieldToMain,
        yieldIntervalMs,
        now,
      })
      if (restored.failures.length) {
        log.warn('[HomepageSnapshot] 部分模型资产实例恢复失败：', restored.failures.slice(0, 5))
      }
      applyEnvironment(engine, publishedSnapshot)
      publishedInfo = {
        chunks: Array.isArray(publishedWorld?.chunks) ? publishedWorld.chunks.length : 1,
        models: restored.restored,
        publishedAtText: formatPublishedAt(publishedSnapshot.publishedAt || publishedSnapshot.savedAt),
      }
      onPublishedInfo(publishedInfo)
      log.info('[HomepageSnapshot] 首页已从模型资产库恢复场景实例，数量：' + restored.restored)
    } else {
      if (publishedWorld) {
        // 参考校园发布快照也恢复世界：重建扩建/回收地块的地面、边框、可行走范围与总览取景；
        // 无效或旧格式 world 返回 false 时保留默认参考校园世界。
        const restoredWorld = engine.restoreSandboxWorld?.(publishedWorld)
        if (!restoredWorld) {
          if (publishedReferenceWorld) log.info('[ReferenceCampus] 已发布快照的世界区块无效或为旧格式，保留默认参考校园世界')
          else log.warn('[HomepageSnapshot] 世界区块恢复失败，保留默认区块')
        }
      }
      if (publishedReferenceWorld) {
        log.info('[ReferenceCampus] 已发布快照基于参考校园底景，首页保留参考校园并叠加发布模型')
      }
      if (publishedSnapshot) {
        setProgress({
          stage: HOMEPAGE_LOAD_STAGES.RESTORE,
          percent: 55,
          message: '正在恢复发布模型',
        })
        const restoredCount = await restoreLegacyModels(engine, publishedSnapshot, fetchOptions({ apiBase }))
        log.info('[HomepageSnapshot] 首页已加载发布内容，模型数：' + restoredCount)
        // 发布快照里被修改/替换过的参考要素（建筑/道路/水体/运动场/树等）带有底景覆盖关系：
        // 恢复发布模型后要隐藏原参考底景（并停用其碰撞），否则底景原件会和发布模型重叠，
        // 例如编辑器里改好的东北体育场跑道会被底景原运动场盖在下面看不见。
        if (referenceFeatureCollection) {
          const overrides = collectSnapshotReferenceFeatureOverrides(publishedSnapshot)
          const applied = engine.restoreReferenceFeatureOverrides?.(overrides) ?? 0
          if (overrides.length) log.info('[HomepageSnapshot] 已应用发布快照的底景覆盖：' + applied + '/' + overrides.length)
        }
        applyEnvironment(engine, publishedSnapshot)
        publishedInfo = {
          chunks: Array.isArray(publishedWorld?.chunks) ? publishedWorld.chunks.length : 1,
          models: restoredCount,
          publishedAtText: formatPublishedAt(publishedSnapshot.publishedAt || publishedSnapshot.savedAt),
        }
        onPublishedInfo(publishedInfo)
      }
    }

    // 发布世界尺寸可能与默认区块不同，恢复后按实际世界范围重新取景。
    engine.setMode(activeMode)
    setProgress({
      stage: HOMEPAGE_LOAD_STAGES.FINALIZE,
      percent: 96,
      message: '即将完成',
    })
    // 等完整场景（含全部模型）真正渲染出一帧后再关闭加载遮罩。
    await waitForSceneFrame()
    setProgress({
      stage: HOMEPAGE_LOAD_STAGES.READY,
      percent: 100,
      message: '加载完成',
    })
    setLoading(false)
    return {
      ok: true,
      engine,
      publishedSnapshot,
      publishedInfo,
      referenceInfo,
      assetBackedSnapshot,
      referenceFeatureCollection,
    }
  } catch (error) {
    const message = error?.message || '三维场景初始化失败'
    onError(error, message)
    setLoading(false)
    return {
      ok: false,
      error,
      engine,
      publishedSnapshot,
      assetBackedSnapshot,
      referenceFeatureCollection,
    }
  }
}
