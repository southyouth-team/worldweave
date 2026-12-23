import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { createCampusScene } from '../world/campus/createCampusScene.js'
import { createAssetCampusWorldTransform, createCampusAssetScene } from '../world/campus/createCampusAssetScene.js'
import { applyTreeInstanceColliderManifest } from '../../sandbox/modelAssets.js'
import { buildCampusFeatureInfoIndex } from '../world/campus/campusFeatureInfo.js'
import { ShadowSystem } from './ShadowSystem.js'
import { MotionProbe, extractMotionStalls } from '../diagnostics/MotionProbe.js'
import { advanceFrameTiming } from './FrameTiming.js'
import { createCampusSceneRenderData, auditCampusSceneFeatureCoverage, validateCampusBuildingModels, auditCampusBuildingModelGeometry, createCampusBuildingAssetInventory } from '../world/campus/campusSceneData.js'
import { createReferenceCampusLod } from '../world/campus/campusReferenceLod.js'
import { createRpgSampleScene } from '../world/campus/createRpgSampleScene.js'
import { createBlankSandboxScene } from '../world/campus/createBlankSandboxScene.js'
import {
  addReferenceSandboxChunk,
  createReferenceSandboxWorldState,
  normalizeReferenceSandboxWorldState,
  referenceSandboxChunkAtPoint,
  referenceSandboxChunkExtent,
  removeReferenceSandboxChunk,
} from '../world/campus/campusReferenceSandbox.js'
import { CameraRig } from '../camera/CameraRig.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { InputController } from '../controls/InputController.js'
import { PlayerCharacterRuntime } from '../characters/PlayerCharacterRuntime.js'
import { TransportVisualRuntime } from '../characters/TransportVisualRuntime.js'
import { createPlayerPresetModel, getPlayerPreset } from '../characters/playerPresets.js'
import { snapPlacementCenter } from '../sandbox/placementSnap.js'
import { bakeParametricGeometriesForSerialization } from '../sandbox/geometrySerializationBake.js'
import { CollisionWorld } from '../physics/CollisionWorld.js'
import { PhysicsRuntime } from '../physics/PhysicsRuntime.js'
import { registerCampusSupportSurfaces } from '../physics/campusSupportSurfaces.js'
import { getVirtualSunState } from './solarPosition.js'
import { getSkyVisualState } from './skyVisualState.js'
import { createSkyRuntime } from './skyRuntime.js'
import { createRainFieldRuntime } from './rainFieldRuntime.js'
import {
  createCloudLayerRuntime, createSnowFieldRuntime, getCloudTint, resolveWeatherMode,
} from './weatherRuntime.js'
import { applyEnvironmentBindings, applyWorldStateBindings } from './worldStateRuntime.js'
import { applySandboxLightingState } from './sandboxLightingRuntime.js'
import { refreshModelPhysicsRegistration, refreshModelSpatialRegistration, verifyModelSpatialRegistration } from './modelSpatialRuntime.js'
import {
  collectModelWaterVolumes,
  samplePlayerWaterState,
} from './waterVolumeRuntime.js'
import {
  createModelAnimationRuntime,
  createSandboxEnvironmentSnapshot,
} from './modelAnimationRuntime.js'
import { createSandboxInteractionIndex } from './sandboxInteractionRuntime.js'
import { executeSandboxInteractionAction } from './sandboxActionRuntime.js'
import { resolveSandboxInteriorEntryPoint } from './sandboxInteriorRuntime.js'
import { clonePlacedSandboxModel, disposeSandboxMaterial } from './sandboxModelLifecycle.js'
import { batchStaticModel, explainBatching, resolveStaticBatchPartId, STATIC_BATCH_MARK, STATIC_BATCH_ROOT_NAME } from '../sandbox/staticModelBatcher.js'
import {
  canonicalize,
  captureModelState,
  verifyModelModification,
  verifyModelRestore,
  summarizeVerificationReport,
} from '../sandbox/modelEditVerification.js'
import { createIndoorFloor, getStairTraversalPoints, getStairStepHeight, isAtStairLanding, getIndoorInteractionPrompt, planIndoorFloorRoute } from '../indoor/indoorScene.js'
import { indoorBuildingDefinitions, validateIndoorBuilding, createIndoorBuildingFromFootprint, transformIndoorFootprint } from '../indoor/indoorBuildingDefinitions.js'
import { CAMPUS_PLAYER_SPAWN_PIXEL, mapPixelToWorld, resolveCampusWorldTransform } from '../../data/campus/campusLayout.js'
import { DEFAULT_PLAYER_LOCOMOTION, REFERENCE_PLAYER_LOCOMOTION } from '../world/campus/createCampusPlayer.js'
import { roadNetworkToMultiPolygon } from '../../editor/campusEditorDocument.js'
import { fromCampusFeatureCollection, toCampusFeatureCollection } from '../../editor/campusFeatureCollection.js'
import { mapEditorPointToCalibratedWorld } from '../../editor/campusMapCalibration.js'
import {
  createCampusMaterials, createPixelBuilding,
  createMetricTreeCrownGeometry, createMetricTreeTrunkGeometry, validateBuildingFootprint,
} from '../world/campus/campusAssetLibrary.js'
import { REFERENCE_CAMPUS_PALETTE } from '../world/campus/referenceCampusPalette.js'
import { buildReferenceBuildingProceduralSource, createReferenceBuildingModel } from '../world/campus/referenceBuildingProceduralSource.js'
import { buildReferenceFeatureBasePrompt } from '../world/campus/referenceBuildingPrompt.js'
import { buildReferenceSceneFeaturePolygonColliders } from '../world/campus/referenceSceneFeatureModelCore.js'
import { buildReferenceSceneFeatureProceduralSource, createReferenceSceneFeatureModel } from '../world/campus/referenceSceneFeatureProceduralSource.js'
import {
  buildReferenceAreaRecipe,
  buildReferenceRoadRecipe,
  buildReferenceRoadRecipeFromModel,
  buildReferenceSceneFeatureRecipe,
  buildReferenceTreeRecipe,
} from '../world/campus/referenceSceneFeatureRecipes.js'
import { analyzeModelCollisionCompleteness } from '../sandbox/modelCollisionAnalyzer.js'
import { createCapabilityControlDocument } from '../sandbox/capabilityControl.js'
import {
  alignGeneratedModelToReference,
  collectReferenceBuildingRecipe,
  collectReferenceFeatureGeometry,
  normalizeReferenceFeatureOverrideEntry,
} from './referenceFeatureEdit.js'
import { disposeOwnedGeometry } from '../world/proceduralGeometry.js'
import { createBuiltinSandboxModel } from '../sandbox/builtinAssetAdapter.js'
import {
  ROAD_OBJECT_TYPES,
  areRoadPointsValid,
  getRoadEndpoints,
  getRoadEdgeStations,
  getRoadFootprint,
  getRoadStations,
  insertRoadBreakpointAt,
  insertRoadBreakpoints,
  isAnyStretchableRoadModel,
  isPolylineRoadModel,
  mergeRoadPointSequences,
  pointsTotalLength,
  removeRoadPoint,
  snapRoadPointToExisting,
} from '../sandbox/roadEndpointMath.js'
import { ROAD_DEFINITIONS, createPolylineRoadModel, createProceduralRoadModel, createRoadSurfaceMaterial } from '../sandbox/proceduralRoadGenerator.js'
import { buildRoadJunctionPatches } from '../sandbox/roadJunctionBuilder.js'
import {
  buildFootprintProbes,
  polygonBounds as footprintPolygonBounds,
  polygonCentroid,
  polygonSelfIntersects,
  triangulatePolygon,
} from '../sandbox/footprintPolygon.js'
import { createSandboxRoadEditor } from './sandboxRoadEditor.js'

function getObjectLocalBounds(THREE, root) {
  root.updateWorldMatrix(true, true)
  const inverseRoot = new THREE.Matrix4().copy(root.matrixWorld).invert()
  const bounds = new THREE.Box3()
  let hasGeometry = false
  root.traverse(object => {
    if (!object.isMesh || !object.geometry) return
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox()
    if (!object.geometry.boundingBox) return
    const relativeMatrix = new THREE.Matrix4().multiplyMatrices(inverseRoot, object.matrixWorld)
    const localGeometryBounds = object.geometry.boundingBox.clone().applyMatrix4(relativeMatrix)
    bounds.union(localGeometryBounds)
    hasGeometry = true
  })
  if (!hasGeometry) {
    const worldBounds = new THREE.Box3().setFromObject(root)
    const corners = []
    for (const x of [worldBounds.min.x, worldBounds.max.x]) {
      for (const y of [worldBounds.min.y, worldBounds.max.y]) {
        for (const z of [worldBounds.min.z, worldBounds.max.z]) {
          corners.push(root.worldToLocal(new THREE.Vector3(x, y, z)))
        }
      }
    }
    corners.forEach(point => bounds.expandByPoint(point))
  }
  return bounds
}

export function createCampusEngine(container, callbacks = {}, options = {}) {
  const isBlankSandbox = options.sceneType === 'blank-sandbox'
  // 新架构：场景只保留地面/环境，模型全部来自模型资产库 + 场景实例（不加载参考校园 v2 底景模型）。
  const isAssetCampus = options.sceneType === 'campus-assets'
  // 参考校园场景同时服务首页（仅展示，无 sandboxFeatures）与沙盒页（开放模型/地块/角色覆盖层）。
  const isReferenceCampus = !isBlankSandbox && (options.sceneType === 'campus-reference' || isAssetCampus)
  // 沙盒页也可把校园参考数据 v2 作为固定底景（sceneType='campus-reference' + sandboxFeatures=true）：
  // 底景、碰撞、出生点、相机、雾、阴影、步速沿用首页参考场景，仅额外开放沙盒模型/地块/角色覆盖层能力。
  const isReferenceSandbox = options.sceneType === 'campus-reference' && options.sandboxFeatures === true
  const isAssetSandbox = isAssetCampus && options.sandboxFeatures === true
  const sandboxFeaturesEnabled = isBlankSandbox || isReferenceSandbox || isAssetSandbox
  const isRpgSample = options.sceneType === 'rpg-sample' || isBlankSandbox
  // 参考数据 v2 的场景换算（1 世界单位 = 1 m）由 dataset metadata 声明；旧校园/沙盒回落 150 宽世界。
  // 资产场景沿用同一米制换算（由快照 campusScene 或世界 bounds 推导），保持碰撞/步速/雾距/灯光一致。
  const assetCampusSceneContext = isAssetCampus
    ? (options.campusScene || options.assetScene || {})
    : null
  const datasetWorldTransform = isAssetCampus
    ? createAssetCampusWorldTransform(assetCampusSceneContext)
    : resolveCampusWorldTransform(options.featureCollection || null)
  const isMetricReference = isAssetCampus ? true : datasetWorldTransform.isMetricReference
  // 参考校园（米制参考数据）的晴天光照/背景/后处理向校园 Demo（5180 页面 day 预设）靠拢；
  // 旧校园、RPG 样板与空白沙盒保持原像素色板与 NoToneMapping。
  const referenceEnvironment = isMetricReference ? REFERENCE_CAMPUS_PALETTE.environment : null
  const playerLocomotion = isMetricReference ? REFERENCE_PLAYER_LOCOMOTION : DEFAULT_PLAYER_LOCOMOTION
  const fogDistanceScale = isMetricReference ? datasetWorldTransform.worldScale : 1
  let renderer
  let scene
  let campus
  let lastPlayerX = 0
  let lastPlayerZ = 24
  let lastPlayerY = 0
  let lastPlayerVisibility = null
  let shadowSystem = null
  let cameraRig
  let input
  let collisionWorld
  let physicsRuntime = null
  let outdoorCollisionWorld = null
  let indoorGroup = null
  let indoorBuilding = null
  let indoorOutdoorTarget = null
  let indoorOutdoorBase = null
  let currentIndoorFloor = null
  let stairInteractionActive = false
  let nearIndoorRoom = null
  let nearIndoorExit = false
  let indoorPromptKey = ''
  let activeIndoorRoom = null
  let roomReturnPosition = null
  let pendingRoomTransition = null
  let stairTransition = null
  let outdoorState = null
  let nearOutdoorEntrance = false
  let nearOutdoorBuildingId = null
  let sampleTeachingBuilding = null
  let sampleTeachingEntranceLocal = null
  let sampleTeachingEntranceWorld = null
  let sampleTeachingEntranceRadius = 0
  let nearSandboxModelId = null
  let nearSandboxInteractionTarget = null
  let nearSandboxInteractionKey = null
  // 建筑入口在场景初始化时索引；玩家未移动时不重复遍历整个校园场景树。
  let outdoorEntranceObjects = []
  let lastEntranceCheckPosition = null
  let frameId = 0
  let playerSpriteObject = null
  let playerCharacterRuntime = null
  let transportVisualRuntime = null
  let resizeObserver
  let previousTime = null
  let simulationTimeSeconds = 0
  let lastFrameTiming = null
  let lastPhysicsStepResult = null
  let initialized = false
  let selectedFeatureObject = null
  let selectedFeatureId = null
  let selectedFeatureHighlight = null
  let selectedFeatureInfo = null
  let campusFeatureInfoById = new Map()
  let treeInstanceIndex = new Map()
  let sandboxPointerModelHit = false
  let selectedIndoorObject = null
  let rpgPreviewGroup = null
  // 远景地面跟随当前相机的水平位置，避免低俯仰角下有限平面边缘进入视野。
  let activeHorizonGround = null
  let referenceLod = null
  let renderedFrameCount = 0
  let renderRequestCount = 0
  let engineReadyAtMs = null
  let campusDebugApi = null
  let editorPreviewActive = false
  let loadedBuildingModels = []
  let buildingModelsLoadPromise = null
  let cameraObstacleRoots = []
  let disposed = false
  const outdoorBuildingBaselines = new WeakMap()
  const raycaster = new THREE.Raycaster()
  const pointerNdc = new THREE.Vector2()
  let pointerStart = null
  let generatedAssetsGroup = null
  const generatedAssets = new Map()
  const sandboxModels = new Map()
  // 参考校园底景建筑 -> 沙盒模型覆盖映射（预转换/AI 重做后隐藏原底景并停用其碰撞；随快照持久化）。
  const referenceFeatureOverrides = new Map()
  // 参考沙盒中，底景要素节点默认永久隐藏（由可编辑模型呈现）；删除模型不恢复只读底景。
  const referenceFeatureObstructionIds = new Set()
  let referenceBulkSeeding = false
  let referenceEditableFeaturesInitialized = false
  let referenceEditableFeaturesSummary = null
  const referenceEntranceWorldScratch = new THREE.Vector3()
  // 参考校园全部要素 -> 可编辑模型的数据索引（初始化时从 FeatureCollection / 空间图层建立）。
  let referenceFeatureCollectionById = new Map()
  const referenceObjectIndexById = new Map()
  let referenceSpatialLayersCache = null
  let referenceFeatureTargetsCache = null
  // 1527 棵参考树的 InstancedMesh 代理渲染（逻辑模型仍逐个存在于 sandboxModels，可独立编辑）。
  let referenceTreeProxyGroup = null
  const referenceTreeBatch = {
    group: null,
    meshes: [null, null],
    trunkMesh: null,
    shadowMesh: null,
    variantModelIds: [[], []],
    shadowModelIds: [],
    records: new Map(), // sandboxModelId -> { variant, index, trunkIndex, shadowIndex, active }
  }
  const sandboxInteractionIndex = createSandboxInteractionIndex(THREE)
  const sandboxWaterVolumes = new Map()
  const modelAnimationRuntime = createModelAnimationRuntime({
    onError(error, detail) {
      console.warn('[SandboxModelAnimation] ' + detail.phase + ': ' + detail.modelId, error)
      callbacks.onSandboxModelAnimationError?.(error, detail)
    },
    onActiveChange(active) {
      if (active) requestFrame()
    },
  })
  let lastPlayerWaterStateKey = null
  let sandboxModelSequence = 0
  let activeSandboxInterior = null
  let sandboxSelectedModel = null
  let sandboxSelectionHelper = null
  let sandboxTransform = null
  let sandboxRoadEditor = null
  let sandboxRoadJunctionGroup = null
  const sandboxRoadJunctionMaterials = new Map()
  let placementState = null
  // AI 沙盒模型采用分层选址；与旧 generatedAssets 的 placementState 完全隔离。
  let sandboxPlacementState = null
  let sandboxPlacementFootprint = null
  let sandboxPlacementFootprintOutline = null
  let chunkManagementActive = false
  let chunkManagementPreviousCameraMode = null
  let selectedSandboxChunkKeys = new Set()
  // 参考校园可编辑世界：初始参考地块（按 contentBounds 生成，真实校园 15 块）与扩建地块同规则按占用回收，仅锚点 (0,0) 保留。
  let referenceSandboxWorld = null
  let referenceSandboxGroundGroup = null
  const referenceSandboxGroundChunks = new Map()
  let selectedGeneratedAsset = null
  let generatedAssetSequence = 0
  let navigationVisualGroup = null
  let navigationWasActive = false
  let pendingIndoorFloorTarget = null
  // 同时兼容普通查询参数与 Vue Router Hash 路由中的查询参数。
  // 例如 /?render-debug=1 和 /#/map?render-debug=1 都应启用诊断。
  const renderDebugEnabled = (() => {
    const searchParams = new URLSearchParams(window.location.search)
    const hashQueryIndex = window.location.hash.indexOf('?')
    const hashQuery = hashQueryIndex >= 0 ? window.location.hash.slice(hashQueryIndex + 1) : ''
    const hashParams = new URLSearchParams(hashQuery)
    return searchParams.has('render-debug') || hashParams.has('render-debug')
  })()
  // A/B 诊断模式：保留静态世界阴影，暂时排除动态 ShadowMap 刷新及角色投影成本。
  const staticShadowTestEnabled = (() => {
    const searchParams = new URLSearchParams(window.location.search)
    const hashQueryIndex = window.location.hash.indexOf('?')
    const hashQuery = hashQueryIndex >= 0 ? window.location.hash.slice(hashQueryIndex + 1) : ''
    const hashParams = new URLSearchParams(hashQuery)
    return searchParams.get('shadow-static-test') === '1' || hashParams.get('shadow-static-test') === '1'
  })()
  // 走动平滑度探针：记录每帧渲染锚点位移/物理步数/帧调度，定位 trace 帧时序无法反映的体感卡顿。
  const motionProbeEnabled = (() => {
    const searchParams = new URLSearchParams(window.location.search)
    const hashQueryIndex = window.location.hash.indexOf('?')
    const hashQuery = hashQueryIndex >= 0 ? window.location.hash.slice(hashQueryIndex + 1) : ''
    const hashParams = new URLSearchParams(hashQuery)
    return searchParams.get('motion-probe') === '1' || hashParams.get('motion-probe') === '1'
  })()
  let renderDebugFrame = 0
  let lastRenderCostMs = 0
  const motionProbe = motionProbeEnabled ? new MotionProbe() : null
  let motionProbeLastPlayer = null
  let motionProbeFrameCount = 0
  const framePerformanceSamples = []
  const longTaskSamples = []
  const gpuTimeSamples = []
  const pendingGpuTimeQueries = []
  let frameSequence = 0
  let gpuTimerExtension = null
  let gpuTimerUnavailableReason = 'not-initialized'
  let activeGpuTimeQuery = null
  let longTaskObserver = null
  let longTaskCount = 0
  let longTaskTotalDurationMs = 0
  let longTaskMaxDurationMs = 0
  if (renderDebugEnabled && typeof PerformanceObserver !== 'undefined'
    && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
    longTaskObserver = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        longTaskCount += 1
        longTaskTotalDurationMs += entry.duration
        longTaskMaxDurationMs = Math.max(longTaskMaxDurationMs, entry.duration)
        longTaskSamples.push({
          startTimeMs: Number(entry.startTime.toFixed(2)),
          endTimeMs: Number((entry.startTime + entry.duration).toFixed(2)),
          durationMs: Number(entry.duration.toFixed(2)),
          attribution: Array.from(entry.attribution || []).slice(0, 4).map(item => ({
            name: item.name || null,
            containerType: item.containerType || null,
            containerName: item.containerName || null,
            containerId: item.containerId || null,
          })),
        })
        if (longTaskSamples.length > 30) longTaskSamples.shift()
      }
    })
    longTaskObserver.observe({ type: 'longtask', buffered: true })
  }
  function initializeGpuTimerDiagnostics() {
    if (!renderDebugEnabled || !renderer) return
    const gl = renderer.getContext()
    if (typeof gl.createQuery !== 'function' || typeof gl.beginQuery !== 'function') {
      gpuTimerUnavailableReason = 'webgl2-query-api-unavailable'
      return
    }
    gpuTimerExtension = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    gpuTimerUnavailableReason = gpuTimerExtension ? null : 'EXT_disjoint_timer_query_webgl2-unavailable'
  }

  function collectGpuTimerResults() {
    if (!gpuTimerExtension || !renderer) return
    const gl = renderer.getContext()
    const disjoint = gl.getParameter(gpuTimerExtension.GPU_DISJOINT_EXT)
    if (disjoint) {
      for (const pending of pendingGpuTimeQueries.splice(0)) gl.deleteQuery(pending.query)
      gpuTimeSamples.length = 0
      return
    }
    for (let index = pendingGpuTimeQueries.length - 1; index >= 0; index -= 1) {
      const pending = pendingGpuTimeQueries[index]
      if (!gl.getQueryParameter(pending.query, gl.QUERY_RESULT_AVAILABLE)) continue
      const elapsedNanoseconds = gl.getQueryParameter(pending.query, gl.QUERY_RESULT)
      gl.deleteQuery(pending.query)
      pendingGpuTimeQueries.splice(index, 1)
      if (Number.isFinite(elapsedNanoseconds) && elapsedNanoseconds >= 0) {
        gpuTimeSamples.push({
          frame: pending.frame,
          startedAtMs: pending.startedAtMs,
          completedAtMs: performance.now(),
          durationMs: elapsedNanoseconds / 1e6,
        })
        if (gpuTimeSamples.length > 120) gpuTimeSamples.shift()
      }
    }
  }

  function beginGpuTimeQuery() {
    if (!gpuTimerExtension || !renderer || activeGpuTimeQuery || pendingGpuTimeQueries.length >= 16) return
    const gl = renderer.getContext()
    const query = gl.createQuery()
    if (!query) return
    try {
      gl.beginQuery(gpuTimerExtension.TIME_ELAPSED_EXT, query)
      activeGpuTimeQuery = { query, frame: frameSequence + 1, startedAtMs: performance.now() }
    } catch (error) {
      gl.deleteQuery(query)
      gpuTimerUnavailableReason = 'gpu-timer-query-begin-failed: ' + String(error?.message || error)
      gpuTimerExtension = null
    }
  }

  function endGpuTimeQuery() {
    if (!activeGpuTimeQuery || !renderer || !gpuTimerExtension) return
    const gl = renderer.getContext()
    try {
      gl.endQuery(gpuTimerExtension.TIME_ELAPSED_EXT)
      pendingGpuTimeQueries.push(activeGpuTimeQuery)
      activeGpuTimeQuery = null
    } catch (error) {
      gl.deleteQuery(activeGpuTimeQuery.query)
      activeGpuTimeQuery = null
      gpuTimerUnavailableReason = 'gpu-timer-query-end-failed: ' + String(error?.message || error)
      gpuTimerExtension = null
    }
  }

  function disposeGpuTimerDiagnostics() {
    if (!renderer) return
    const gl = renderer.getContext()
    if (activeGpuTimeQuery) {
      try { gl.endQuery(gpuTimerExtension?.TIME_ELAPSED_EXT) } catch {}
      gl.deleteQuery(activeGpuTimeQuery.query)
      activeGpuTimeQuery = null
    }
    for (const pending of pendingGpuTimeQueries.splice(0)) gl.deleteQuery(pending.query)
    gpuTimeSamples.length = 0
    gpuTimerExtension = null
  }

  function getFramePerformanceDiagnostics() {
    if (!framePerformanceSamples.length) return null
    const summarize = key => {
      const values = framePerformanceSamples.map(sample => sample[key]).sort((a, b) => a - b)
      const percentile = ratio => Number(values[Math.min(values.length - 1, Math.ceil(values.length * ratio) - 1)].toFixed(2))
      const total = values.reduce((sum, value) => sum + value, 0)
      return {
        avg: Number((total / values.length).toFixed(2)),
        p50: percentile(0.5),
        p90: percentile(0.9),
        p95: percentile(0.95),
        p99: percentile(0.99),
        max: Number(values[values.length - 1].toFixed(2)),
      }
    }
    const rafIntervals = framePerformanceSamples.map(sample => sample.rafIntervalMs)
    return {
      sampleCount: framePerformanceSamples.length,
      window: 'last up to 120 rendered frames',
      rafIntervalMs: summarize('rafIntervalMs'),
      rafFramesOver10ms: rafIntervals.filter(value => value > 10).length,
      rafFramesOver12ms: rafIntervals.filter(value => value > 12).length,
      rafFramesOver16_7ms: rafIntervals.filter(value => value > 16.7).length,
      updateCpuMs: summarize('updateCpuMs'),
      renderSubmitCpuMs: summarize('renderSubmitCpuMs'),
      totalFrameCpuMs: summarize('totalFrameCpuMs'),
      gpuTimeMs: gpuTimeSamples.length ? (() => {
        const values = gpuTimeSamples.map(sample => sample.durationMs).sort((a, b) => a - b)
        const percentile = ratio => Number(values[Math.min(values.length - 1, Math.ceil(values.length * ratio) - 1)].toFixed(2))
        return {
          sampleCount: values.length,
          window: 'last up to 120 completed GPU timer queries',
          avg: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)),
          p50: percentile(0.5),
          p90: percentile(0.9),
          p95: percentile(0.95),
          max: Number(values[values.length - 1].toFixed(2)),
          recentSlowSamples: gpuTimeSamples.filter(sample =>
            sample.durationMs >= 8.33
            && sample.startedAtMs >= framePerformanceSamples[0].startedAtMs
            && sample.startedAtMs <= framePerformanceSamples[framePerformanceSamples.length - 1].endedAtMs
          ).slice(-10).map(sample => ({
            frame: sample.frame,
            startedAtMs: Number(sample.startedAtMs.toFixed(2)),
            completedAtMs: Number(sample.completedAtMs.toFixed(2)),
            durationMs: Number(sample.durationMs.toFixed(2)),
          })),
          pendingQueries: pendingGpuTimeQueries.length + (activeGpuTimeQuery ? 1 : 0),
        }
      })() : {
        supported: Boolean(gpuTimerExtension),
        unavailableReason: gpuTimerUnavailableReason,
        sampleCount: 0,
        pendingQueries: pendingGpuTimeQueries.length + (activeGpuTimeQuery ? 1 : 0),
      },
      frameWindow: {
        startedAtMs: Number(framePerformanceSamples[0].startedAtMs.toFixed(2)),
        endedAtMs: Number(framePerformanceSamples[framePerformanceSamples.length - 1].endedAtMs.toFixed(2)),
      },
      frameStalls: framePerformanceSamples.filter(sample =>
        sample.rafIntervalMs > 10 || sample.totalFrameCpuMs > 10 || sample.renderSubmitCpuMs > 8.33
      ).slice(-12).map(sample => ({
        frame: sample.frame,
        startedAtMs: Number(sample.startedAtMs.toFixed(2)),
        endedAtMs: Number(sample.endedAtMs.toFixed(2)),
        rafIntervalMs: Number(sample.rafIntervalMs.toFixed(2)),
        updateCpuMs: Number(sample.updateCpuMs.toFixed(2)),
        renderSubmitCpuMs: Number(sample.renderSubmitCpuMs.toFixed(2)),
        totalFrameCpuMs: Number(sample.totalFrameCpuMs.toFixed(2)),
      })),
      longTasks: {
        supported: Boolean(longTaskObserver),
        countSinceInitialization: longTaskCount,
        totalDurationMs: Number(longTaskTotalDurationMs.toFixed(2)),
        maxDurationMs: Number(longTaskMaxDurationMs.toFixed(2)),
        thresholdMs: 50,
        recent: longTaskSamples.filter(task =>
          task.startTimeMs < framePerformanceSamples[framePerformanceSamples.length - 1].endedAtMs
          && task.endTimeMs > framePerformanceSamples[0].startedAtMs
        ).slice(-12).map(task => ({
          ...task,
          overlappingFrames: framePerformanceSamples.filter(frame =>
            task.startTimeMs < frame.endedAtMs && task.endTimeMs > frame.startedAtMs
          ).map(frame => frame.frame),
        })),
        outsideCurrentFrameWindowCount: longTaskSamples.filter(task =>
          task.endTimeMs <= framePerformanceSamples[0].startedAtMs
          || task.startTimeMs >= framePerformanceSamples[framePerformanceSamples.length - 1].endedAtMs
        ).length,
      },
    }
  }
  let directionalLight = null
  let hemisphereLight = null
  // 平行光/阴影相机取景配置：旧校园保持原 ±100 阴影范围；米制参考场景按校园内容包络整体覆盖。
  let directionalLightRig = {
    centerX: 0,
    centerZ: 0,
    lightDistance: 90,
    shadowHalfExtent: 100,
    shadowFar: 320,
    shadowNear: 0.5,
  }
  let directionalLightDirection = [-55, 90, 45]
  let overviewShadowRig = null
  // 跟随/第一人称阴影相机只需覆盖玩家周边（±160 m，2048 贴图约 0.16 m/texel），
  // 比整座 1600 m 校园覆盖更清晰，也能在阴影 pass 中视锥裁剪掉远处建筑/树。
  const FOLLOW_SHADOW_HALF_EXTENT = 160
  let skyRuntime = null
  let rainField = null
  let cloudLayer = null
  let snowField = null
  let weatherModeName = 'clear'
  let weatherModeIntensity = 0.5
  let playerCharacterPresetId = null
  let playerCharacterTargetHeight = 2.25
  let playerCharacterGender = 'male'
  let windSwayTargets = []
  let environmentConfig = {
    time: 14,
    timeOfDay: 'day',
    weather: 'clear',
    wind: 0,
    windDirection: { x: 1, z: 0 },
    artificialLightingEnabled: true,
  }
  let initializationStage = 'created'

  /**
   * Generated asset definitions stay independent from the sandbox. This group stores
   * only placed instances and their world-space transforms; the campus sample is untouched.
   */
  function getGeneratedAssetBounds(object) {
    object.updateWorldMatrix(true, true)
    return new THREE.Box3().setFromObject(object)
  }

  function updateGeneratedAssetObstacle(instance) {
    if (!collisionWorld || !instance?.userData?.generatedAssetObstacle) return
    const bounds = getGeneratedAssetBounds(instance)
    const obstacle = instance.userData.generatedAssetObstacle
    obstacle.minX = bounds.min.x
    obstacle.maxX = bounds.max.x
    obstacle.minZ = bounds.min.z
    obstacle.maxZ = bounds.max.z
  }

  function beginGeneratedAssetPlacement(model, options = {}) {
    if (sandboxPlacementState) throw new Error('请先完成或取消当前 AI 模型选址')
    if (!isRpgSample || !campus || !generatedAssetsGroup) throw new Error('资产放置仅在沙盒场景中可用')
    if (indoorGroup) throw new Error('请先退出室内空间，再放置资产')
    const existing = options.instanceId ? generatedAssets.get(options.instanceId) : null
    if (!existing && (!model?.isObject3D || model.parent)) throw new TypeError('生成资产必须是未挂载的 THREE.Object3D')
    if (options.instanceId && !existing) throw new Error('待移动的资产实例不存在')
    if (!existing) {
      model.updateMatrixWorld(true)
      const sourceBounds = new THREE.Box3().setFromObject(model)
      const sourceSize = sourceBounds.getSize(new THREE.Vector3())
      if (sourceBounds.isEmpty() || ![sourceSize.x, sourceSize.y, sourceSize.z].every(value => Number.isFinite(value) && value > 0.001)) {
        throw new Error('生成资产几何尺寸无效')
      }
      const width = Number(options.width) || 14.8
      const depth = Number(options.depth) || 8.5
      const height = Number(options.height) || ((Number(options.floors) || 2) * (Number(options.floorHeight) || 4.2))
      const holder = new THREE.Group()
      holder.name = 'generated-asset-instance'
      model.position.x -= (sourceBounds.min.x + sourceBounds.max.x) / 2
      model.position.y -= sourceBounds.min.y
      model.position.z -= (sourceBounds.min.z + sourceBounds.max.z) / 2
      holder.add(model)
      const fitScale = Math.min(width / sourceSize.x, height / sourceSize.y, depth / sourceSize.z)
      if (!Number.isFinite(fitScale) || fitScale <= 0) throw new Error('无法计算资产等比缩放')
      holder.scale.setScalar(fitScale)
      const id = 'asset_' + (++generatedAssetSequence) + '_' + Date.now().toString(36)
      holder.userData.generatedAssetId = id
      holder.userData.assetType = options.assetType || 'building'
      holder.userData.displayName = options.name || 'AI 生成资产'
      holder.userData.assetDefinition = options.spec || null
      holder.userData.floorCount = Number.isInteger(options.floors) ? options.floors : 2
      holder.userData.floorHeight = Number(options.floorHeight) || 4.2
      generatedAssets.set(id, holder)
      generatedAssetsGroup.add(holder)
      placementState = { instance: holder, isNew: true, originalPosition: holder.position.clone(), originalRotation: holder.rotation.clone() }
    } else {
      placementState = { instance: existing, isNew: false, originalPosition: existing.position.clone(), originalRotation: existing.rotation.clone() }
    }
    selectedGeneratedAsset = placementState.instance
    selectedGeneratedAsset.userData.isPlacementPreview = true
    cameraRig?.setMode('overview')
    input?.setMode('overview')
    input?.setMovementEnabled(false)
    callbacks.onGeneratedAssetsChange?.(getGeneratedAssets())
    callbacks.onGeneratedAssetPlacementChange?.({ active: true, asset: serializeGeneratedAsset(selectedGeneratedAsset), isNew: placementState.isNew })
    requestFrame()
    return serializeGeneratedAsset(selectedGeneratedAsset)
  }

  function serializeGeneratedAsset(instance) {
    if (!instance) return null
    return {
      id: instance.userData.generatedAssetId,
      name: instance.userData.displayName,
      position: { x: instance.position.x, y: instance.position.y, z: instance.position.z },
      rotation: { x: instance.rotation.x, y: instance.rotation.y, z: instance.rotation.z },
      scale: { x: instance.scale.x, y: instance.scale.y, z: instance.scale.z },
      dimensions: (() => {
        const b = getGeneratedAssetBounds(instance)
        return { width: b.max.x - b.min.x, depth: b.max.z - b.min.z, height: b.max.y - b.min.y }
      })(),
    }
  }

  function getGeneratedAssets() {
    return Array.from(generatedAssets.values()).map(serializeGeneratedAsset)
  }

  function updatePlacementFromPointer(event) {
    if (!placementState || !renderer || !cameraRig) return
    const rect = renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    pointerNdc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointerNdc, cameraRig.camera)
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.012)
    const point = new THREE.Vector3()
    if (!raycaster.ray.intersectPlane(ground, point)) return
    // 放置边界跟随当前场景范围：空白沙盒 54×42，参考校园为约 1600×1010 m。
    const world = getSandboxPlacementWorldBounds()
    point.x = THREE.MathUtils.clamp(point.x, world.centerX - world.width / 2 + 0.5, world.centerX + world.width / 2 - 0.5)
    point.z = THREE.MathUtils.clamp(point.z, world.centerZ - world.depth / 2 + 0.5, world.centerZ + world.depth / 2 - 0.5)
    placementState.instance.position.set(point.x, 0.012, point.z)
    updateGeneratedAssetObstacle(placementState.instance)
    requestFrame()
  }

  function confirmGeneratedAssetPlacement() {
    if (!placementState) return false
    const instance = placementState.instance
    instance.userData.isPlacementPreview = false
    const bounds = getGeneratedAssetBounds(instance)
    if (!instance.userData.generatedAssetObstacle && collisionWorld) {
      const obstacle = { minX: bounds.min.x, maxX: bounds.max.x, minZ: bounds.min.z, maxZ: bounds.max.z }
      collisionWorld.obstacles.push(obstacle)
      instance.userData.generatedAssetObstacle = obstacle
    } else updateGeneratedAssetObstacle(instance)
    placementState = null
    input?.setMovementEnabled(true)
    cameraRig?.setMode('thirdPerson')
    input?.setMode('thirdPerson')
    callbacks.onGeneratedAssetPlacementChange?.({ active: false, asset: serializeGeneratedAsset(instance) })
    callbacks.onGeneratedAssetsChange?.(getGeneratedAssets())
    requestFrame()
    return true
  }

  function cancelGeneratedAssetPlacement() {
    if (!placementState) return false
    const { instance, isNew, originalPosition, originalRotation } = placementState
    if (isNew) {
      generatedAssets.delete(instance.userData.generatedAssetId)
      instance.parent?.remove(instance)
      disposeObjectGroup(instance)
    } else {
      instance.position.copy(originalPosition)
      instance.rotation.copy(originalRotation)
      updateGeneratedAssetObstacle(instance)
    }
    placementState = null
    selectedGeneratedAsset = null
    input?.setMovementEnabled(true)
    cameraRig?.setMode('thirdPerson')
    input?.setMode('thirdPerson')
    callbacks.onGeneratedAssetPlacementChange?.({ active: false, cancelled: true })
    callbacks.onGeneratedAssetsChange?.(getGeneratedAssets())
    requestFrame()
    return true
  }

  function moveGeneratedAsset(id) {
    const instance = generatedAssets.get(String(id))
    if (!instance) return false
    return Boolean(beginGeneratedAssetPlacement(null, { instanceId: String(id) }))
  }

  function rotateGeneratedAsset(id, radians = Math.PI / 12) {
    const instance = generatedAssets.get(String(id))
    if (!instance) return false
    instance.rotation.y += Number(radians) || Math.PI / 12
    updateGeneratedAssetObstacle(instance)
    callbacks.onGeneratedAssetsChange?.(getGeneratedAssets())
    requestFrame()
    return true
  }

  function removeGeneratedAsset(id) {
    const instance = generatedAssets.get(String(id))
    if (!instance) return false
    if (placementState?.instance === instance) placementState = null
    if (instance.userData.generatedAssetObstacle && collisionWorld) {
      const index = collisionWorld.obstacles.indexOf(instance.userData.generatedAssetObstacle)
      if (index >= 0) collisionWorld.obstacles.splice(index, 1)
    }
    generatedAssets.delete(String(id))
    instance.parent?.remove(instance)
    disposeObjectGroup(instance)
    if (selectedGeneratedAsset === instance) selectedGeneratedAsset = null
    callbacks.onGeneratedAssetsChange?.(getGeneratedAssets())
    requestFrame()
    return true
  }

  function selectGeneratedAsset(instance) {
    if (!instance?.userData?.generatedAssetId) return false
    selectedGeneratedAsset = instance
    callbacks.onGeneratedAssetSelected?.(serializeGeneratedAsset(instance))
    callbacks.onGeneratedAssetsChange?.(getGeneratedAssets())
    return true
  }

  function getSandboxPlacementWorldBounds() {
    const bounds = campus?.userData?.sampleBounds || campus?.userData?.contentBounds || {}
    const width = Math.max(20, Number(bounds.width) || 54)
    const depth = Math.max(20, Number(bounds.depth) || 42)
    return {
      width,
      depth,
      centerX: Number.isFinite(bounds.centerX) ? bounds.centerX : 0,
      centerZ: Number.isFinite(bounds.centerZ) ? bounds.centerZ : 0,
    }
  }

  function cloneSandboxWorldState(state) {
    if (!state || typeof state !== 'object') return null
    return {
      version: state.version,
      ...(state.sceneType ? { sceneType: state.sceneType } : {}),
      chunkSize: { ...(state.chunkSize || {}) },
      chunks: (Array.isArray(state.chunks) ? state.chunks : []).map(chunk => ({
        x: Number(chunk.x),
        z: Number(chunk.z),
      })),
      bounds: { ...(state.bounds || {}) },
    }
  }

  function getSandboxWorldState() {
    if (isBlankSandbox) return campus?.userData?.getWorldState?.() || null
    if (isReferenceCampus) {
      if (!referenceSandboxWorld) {
        // 首页参考场景在未恢复发布世界前没有地块世界状态；沙盒仍初始化默认参考世界。
        if (!isReferenceSandbox && !isAssetCampus) return null
        referenceSandboxWorld = createReferenceSandboxWorldState(campus?.userData?.contentBounds || null)
      }
      return cloneSandboxWorldState(referenceSandboxWorld)
    }
    return null
  }

  function getPhysicsDiagnostics() {
    const characterState = physicsRuntime?.getKinematicCharacterState?.(input?.physicsCharacterId)
    return {
      active: Boolean(physicsRuntime && !physicsRuntime.disposed),
      bodyCount: physicsRuntime?.bodies?.size || 0,
      fixedTimeStep: physicsRuntime?.fixedTimeStep || null,
      accumulator: physicsRuntime?.accumulator || 0,
      stepCount: physicsRuntime?.stepCount || 0,
      droppedTime: physicsRuntime?.droppedTime || 0,
      movement: {
        enabled: input?.movementEnabled === true,
        mode: input?.mode || null,
        keys: input ? Array.from(input.keys) : [],
        requested: input?.hasMovementInput?.() === true,
        grounded: characterState?.grounded ?? input?.grounded ?? null,
        commandedVelocity: characterState?.commandedVelocity || characterState?.velocity || null,
        actualVelocity: characterState?.actualVelocity || null,
        lastStepMovement: characterState?.lastStepMovement || null,
        physicsPosition: characterState?.translation || null,
        physicsStepCount: characterState?.stepCount ?? null,
        position: cameraRig?.player ? {
          x: cameraRig.player.x, y: cameraRig.player.y, z: cameraRig.player.z,
        } : null,
      },
    }
  }

  function getPlayerWaterState() {
    const volumes = Array.from(sandboxWaterVolumes.values()).flat()
    return samplePlayerWaterState(THREE, volumes, cameraRig?.player, input?.playerEyeHeight)
  }

  // 首页参考场景只有在恢复发布世界后才按 sampleBounds 取景；默认参考校园仍沿用原 contentBounds 首次构图。
  function hasReferenceWorldOverview() {
    return isReferenceCampus && Boolean(referenceSandboxWorld)
  }

  function focusSandboxOverview() {
    if (!cameraRig || !(sandboxFeaturesEnabled || hasReferenceWorldOverview())) return false
    const bounds = isBlankSandbox || isReferenceCampus
      ? campus?.userData?.sampleBounds || campus?.userData?.contentBounds
      : campus?.userData?.contentBounds
    if (!bounds) return false
    const width = Math.max(20, Number(bounds.width) || 54)
    const depth = Math.max(20, Number(bounds.depth) || 42)
    const centerX = Number.isFinite(bounds.centerX) ? bounds.centerX : 0
    const centerZ = Number.isFinite(bounds.centerZ) ? bounds.centerZ : 0
    cameraRig.focusBounds(width, depth, centerX, centerZ, { immediate: true })
    // 沙盒自由总览沿用可近距离观察的轨道限制；首页普通总览交给 CameraRig 按总览跨度自适应。
    if (sandboxFeaturesEnabled && cameraRig.orbit) {
      cameraRig.orbit.minDistance = 4
      cameraRig.orbit.maxDistance = Math.max(1200, Math.max(width, depth) * 4)
    }
    return true
  }

  // 左侧场景资源点选后尽量把相机聚焦到该模型；只调整观察相机，不改动任何物理或数据。
  function focusSandboxModel(id) {
    if (!sandboxFeaturesEnabled || !cameraRig) return false
    const model = sandboxModels.get(String(id ?? ''))
    if (!model) return false
    const target = model.userData?.referenceTreeProxy
      ? model.getObjectByName('reference-tree-selection-marker') || model
      : model
    target.updateWorldMatrix(true, true)
    const box = new THREE.Box3().setFromObject(target)
    if (box.isEmpty()) return false
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const spanWidth = Math.max(size.x, size.z, 12) * 1.7
    const spanDepth = Math.max(size.z, size.x, 12) * 1.7
    setMode('overview')
    cameraRig.focusBounds(spanWidth, spanDepth, center.x, center.z)
    requestFrame()
    return true
  }

  // ---- 地块管理：每个地块四邻空缺处一个「+」单块扩建标记（平铺地面） ----
  let sandboxExpandMarkers = null

  // 「+」标记轮廓：白色细实线完整网格。相邻空缺地块之间的共享边也要画，
  // 用无向边去重保证每条边只画一次（不重叠加粗），所有可扩建格连成一片；
  // 每格中心一个细线加号。
  function buildExpandOutline(positions, specs, chunkWidth, chunkDepth, centerY) {
    const halfW = chunkWidth / 2
    const halfD = chunkDepth / 2
    const plus = Math.min(chunkWidth, chunkDepth) * 0.14
    const edgeSeen = new Set()
    for (const spec of specs) {
      const corners = [
        [spec.x - halfW, spec.z - halfD],
        [spec.x + halfW, spec.z - halfD],
        [spec.x + halfW, spec.z + halfD],
        [spec.x - halfW, spec.z + halfD],
      ]
      const edges = [[0, 1], [1, 2], [2, 3], [3, 0]]
      for (const [a, b] of edges) {
        const [ax, az] = corners[a]
        const [bx, bz] = corners[b]
        const key = (ax < bx || (ax === bx && az <= bz))
          ? `${ax},${az}|${bx},${bz}`
          : `${bx},${bz}|${ax},${az}`
        if (edgeSeen.has(key)) continue
        edgeSeen.add(key)
        positions.push(ax, centerY, az, bx, centerY, bz)
      }
      positions.push(spec.x - plus, centerY, spec.z, spec.x + plus, centerY, spec.z)
      positions.push(spec.x, centerY, spec.z - plus, spec.x, centerY, spec.z + plus)
    }
  }

  function clearSandboxExpandMarkers() {
    if (!sandboxExpandMarkers) return
    scene?.remove(sandboxExpandMarkers)
    sandboxExpandMarkers.traverse(object => {
      object.geometry?.dispose?.()
      object.material?.map?.dispose?.()
      object.material?.dispose?.()
    })
    sandboxExpandMarkers = null
  }

  function createReferenceSandboxGroundChunk(chunkX, chunkZ, chunkWidth, chunkDepth) {
    if (!referenceSandboxGroundGroup) return
    const key = chunkX + ':' + chunkZ
    if (referenceSandboxGroundChunks.has(key)) return
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(chunkWidth, chunkDepth),
      new THREE.MeshStandardMaterial({ color: '#93ab7d', roughness: 0.96, metalness: 0 }),
    )
    ground.name = 'sandbox-reference-ground-chunk-' + key
    ground.rotation.x = -Math.PI / 2
    ground.position.set(chunkX * chunkWidth, 0.02, chunkZ * chunkDepth)
    ground.receiveShadow = true
    ground.userData.worldChunk = { x: chunkX, z: chunkZ, width: chunkWidth, depth: chunkDepth }
    ground.userData.supportsStanding = true
    ground.userData.walkable = true
    ground.userData.supportSurfaceId = 'sandbox-reference-chunk:' + key
    ground.userData.referenceSandboxChunk = { x: chunkX, z: chunkZ }
    referenceSandboxGroundGroup.add(ground)
    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(chunkWidth, chunkDepth)),
      new THREE.LineBasicMaterial({ color: '#6f8f63', transparent: true, opacity: 0.85 }),
    )
    border.name = 'sandbox-reference-ground-border-' + key
    border.rotation.x = -Math.PI / 2
    border.position.set(chunkX * chunkWidth, 0.035, chunkZ * chunkDepth)
    border.raycast = () => {}
    referenceSandboxGroundGroup.add(border)
    const ownerId = 'sandbox-reference-ground:' + key
    referenceSandboxGroundChunks.set(key, { ground, border, ownerId })
    collisionWorld?.addSupportSurface?.({
      ownerId,
      surfaceId: 'sandbox-reference-chunk:' + key,
      supportsStanding: true,
      walkable: true,
      meshes: [ground],
    })
  }

  function disposeReferenceSandboxGroundChunk(key) {
    const entry = referenceSandboxGroundChunks.get(key)
    if (!entry) return
    referenceSandboxGroundGroup?.remove(entry.ground, entry.border)
    entry.ground.geometry?.dispose?.()
    entry.ground.material?.dispose?.()
    entry.border.geometry?.dispose?.()
    entry.border.material?.dispose?.()
    collisionWorld?.removeSupportSurfacesByOwner?.(entry.ownerId)
    referenceSandboxGroundChunks.delete(key)
  }

  // 若恢复/回收后玩家不再位于任何现存地块（或超出收缩后的可走边界），就近移到仍可走的地块内。
  function keepReferencePlayerInsideWorld(regions, walkableBounds) {
    const player = cameraRig?.player
    if (!player || !walkableBounds) return false
    const inBounds = player.x >= walkableBounds.minX && player.x <= walkableBounds.maxX
      && player.z >= walkableBounds.minZ && player.z <= walkableBounds.maxZ
    if (inBounds && (!collisionWorld || collisionWorld.isInsideWalkableRegions?.(player.x, player.z) !== false)) return false
    const radius = Number(collisionWorld?.radius) || 0.62
    let best = null
    let bestDistance = Infinity
    const consider = region => {
      const minX = Math.max(region.minX, walkableBounds.minX) + radius
      const maxX = Math.min(region.maxX, walkableBounds.maxX) - radius
      const minZ = Math.max(region.minZ, walkableBounds.minZ) + radius
      const maxZ = Math.min(region.maxZ, walkableBounds.maxZ) - radius
      if (maxX < minX || maxZ < minZ) return
      const x = Math.max(minX, Math.min(maxX, player.x))
      const z = Math.max(minZ, Math.min(maxZ, player.z))
      if (collisionWorld?.isInsideWalkableRegions && !collisionWorld.isInsideWalkableRegions(x, z)) return
      const distance = Math.hypot(x - player.x, z - player.z)
      if (distance < bestDistance) {
        bestDistance = distance
        best = { x, z }
      }
    }
    for (const region of regions) consider(region)
    if (!best) {
      const spawn = campus?.userData?.playerSpawn
      if (spawn && Number.isFinite(Number(spawn.x)) && Number.isFinite(Number(spawn.z))) {
        best = { x: Number(spawn.x), z: Number(spawn.z) }
      }
    }
    if (!best) return false
    player.x = best.x
    player.z = best.z
    if (cameraRig?.mode === 'thirdPerson') cameraRig.updateThirdPersonDesired?.()
    else if (cameraRig?.mode === 'firstPerson') cameraRig.updateFirstPersonDesired?.()
    return true
  }

  function ensureReferenceSandboxGroundGroup() {
    if (referenceSandboxGroundGroup) return referenceSandboxGroundGroup
    if (!campus) return null
    referenceSandboxGroundGroup = new THREE.Group()
    referenceSandboxGroundGroup.name = 'sandbox-reference-ground-chunks'
    campus.add(referenceSandboxGroundGroup)
    return referenceSandboxGroundGroup
  }

  // 参考地块世界启用后地面由各现存地块独立提供：隐藏整块参考底图与底板（回收后露出远景地面形成空洞），
  // 远景地面仅作背景呈现，不再登记为可站立面。
  function hideReferenceBaseGroundForChunkWorld() {
    if (!campus) return
    const plainGround = campus.getObjectByName('campus-ground-plain')
    if (plainGround) plainGround.visible = false
    const soilGround = campus.getObjectByName('campus-ground-soil')
    if (soilGround) soilGround.visible = false
    const horizonGround = campus.getObjectByName('campus-horizon-ground')
    if (horizonGround?.userData) {
      horizonGround.userData.supportsStanding = false
      horizonGround.userData.walkable = false
    }
  }

  // 参考校园世界同步：新增地块生成可见地面/可站立面/支持面，回收地块移除地面；
  // 同时重算世界边界（总览相机与选址范围）、可行走边界与按地块的可行走区域。
  function syncReferenceSandboxWorldScene() {
    if (!isReferenceCampus || !referenceSandboxWorld) return
    if (!ensureReferenceSandboxGroundGroup()) return
    const state = referenceSandboxWorld
    const chunkWidth = Number(state.chunkSize?.width)
    const chunkDepth = Number(state.chunkSize?.depth)
    if (!(chunkWidth > 0) || !(chunkDepth > 0)) return
    const currentKeys = new Set()
    for (const chunk of state.chunks) {
      const x = Number(chunk.x)
      const z = Number(chunk.z)
      const key = x + ':' + z
      currentKeys.add(key)
      // 初始底景地块与扩建地块一致：每个现存地块都有独立地面/可站立面/边框。
      if (!referenceSandboxGroundChunks.has(key)) createReferenceSandboxGroundChunk(x, z, chunkWidth, chunkDepth)
    }
    for (const key of Array.from(referenceSandboxGroundChunks.keys())) {
      if (!currentKeys.has(key)) disposeReferenceSandboxGroundChunk(key)
    }
    // 相机总览/选址世界范围：直接取按现存地块重算的世界 bounds（回收后随之收缩）。
    const regions = []
    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (const chunk of state.chunks) {
      const extent = referenceSandboxChunkExtent(chunk, state.chunkSize)
      if (!extent) continue
      regions.push(extent)
      minX = Math.min(minX, extent.minX)
      maxX = Math.max(maxX, extent.maxX)
      minZ = Math.min(minZ, extent.minZ)
      maxZ = Math.max(maxZ, extent.maxZ)
    }
    const stateBounds = {
      minX: Number(state.bounds?.minX), maxX: Number(state.bounds?.maxX),
      minZ: Number(state.bounds?.minZ), maxZ: Number(state.bounds?.maxZ),
    }
    const hasStateBounds = [stateBounds.minX, stateBounds.maxX, stateBounds.minZ, stateBounds.maxZ].every(Number.isFinite)
      && stateBounds.maxX > stateBounds.minX && stateBounds.maxZ > stateBounds.minZ
    const worldBounds = hasStateBounds
      ? stateBounds
      : { minX, maxX, minZ, maxZ }
    if (campus?.userData && [worldBounds.minX, worldBounds.maxX, worldBounds.minZ, worldBounds.maxZ].every(Number.isFinite)) {
      campus.userData.sampleBounds = {
        width: worldBounds.maxX - worldBounds.minX,
        depth: worldBounds.maxZ - worldBounds.minZ,
        centerX: (worldBounds.minX + worldBounds.maxX) / 2,
        centerZ: (worldBounds.minZ + worldBounds.maxZ) / 2,
      }
    }
    const walkable = campus?.userData?.walkableBounds
    if (!walkable || !regions.length) return
    // 可行走范围与区域只包含现存地块；回收任何地块（含初始块）后立即收缩并保留空洞边界。
    walkable.minX = minX
    walkable.maxX = maxX
    walkable.minZ = minZ
    walkable.maxZ = maxZ
    collisionWorld?.setWalkableRegions?.(regions)
    keepReferencePlayerInsideWorld(regions, walkable)
  }

  function initializeReferenceSandboxWorld() {
    const contentBounds = campus?.userData?.contentBounds || null
    referenceSandboxWorld = createReferenceSandboxWorldState(contentBounds)
    ensureReferenceSandboxGroundGroup()
    syncReferenceSandboxWorldScene()
  }

  // 参考校园：地块管理绘制粗粒度地块网格（约 5×3 = 15 块）与选中覆盖层，
  // 并在现存地块四邻空缺处显示与空白沙盒一致的「+」单块扩建标记。
  function buildReferenceChunkOverlay(state) {
    const chunkWidth = Number(state?.chunkSize?.width)
    const chunkDepth = Number(state?.chunkSize?.depth)
    const chunks = state?.chunks
    if (!(chunkWidth > 0) || !(chunkDepth > 0) || !Array.isArray(chunks) || !chunks.length) return
    sandboxExpandMarkers = new THREE.Group()
    sandboxExpandMarkers.name = 'sandbox-reference-chunk-overlay'
    const halfWidth = chunkWidth / 2
    const halfDepth = chunkDepth / 2
    const edgeSeen = new Set()
    const positions = []
    for (const chunk of chunks) {
      const chunkX = Number(chunk.x) * chunkWidth
      const chunkZ = Number(chunk.z) * chunkDepth
      const corners = [
        [chunkX - halfWidth, chunkZ - halfDepth],
        [chunkX + halfWidth, chunkZ - halfDepth],
        [chunkX + halfWidth, chunkZ + halfDepth],
        [chunkX - halfWidth, chunkZ + halfDepth],
      ]
      const edges = [[0, 1], [1, 2], [2, 3], [3, 0]]
      for (const [a, b] of edges) {
        const [ax, az] = corners[a]
        const [bx, bz] = corners[b]
        const key = (ax < bx || (ax === bx && az <= bz))
          ? `${ax},${az}|${bx},${bz}`
          : `${bx},${bz}|${ax},${az}`
        if (edgeSeen.has(key)) continue
        edgeSeen.add(key)
        positions.push(ax, 0.09, az, bx, 0.09, bz)
      }
      const key = chunk.x + ':' + chunk.z
      if (!selectedSandboxChunkKeys.has(key)) continue
      const fill = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.max(1, chunkWidth - 0.16), Math.max(1, chunkDepth - 0.16)),
        new THREE.MeshBasicMaterial({
          color: '#9bd8a6',
          transparent: true,
          opacity: 0.26,
          depthWrite: false,
          depthTest: false,
          side: THREE.DoubleSide,
        }),
      )
      fill.name = 'sandbox-reference-chunk-fill-' + key
      fill.rotation.x = -Math.PI / 2
      fill.position.set(chunkX, 0.065, chunkZ)
      fill.renderOrder = 899
      fill.raycast = () => {}
      sandboxExpandMarkers.add(fill)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    const outline = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.92, depthTest: false }),
    )
    outline.name = 'sandbox-reference-chunk-outline'
    outline.renderOrder = 900
    outline.raycast = () => {}
    sandboxExpandMarkers.add(outline)
    // 四邻空缺的「+」扩建标记：与空白沙盒一致的透明命中面 + 白色细线网格/中心加号。
    const existing = new Set(chunks.map(chunk => Number(chunk.x) + ':' + Number(chunk.z)))
    const specs = []
    const seen = new Set()
    const neighbors = [
      [1, 0, 'east'], [-1, 0, 'west'], [0, 1, 'south'], [0, -1, 'north'],
    ]
    for (const chunk of chunks) {
      for (const [dx, dz, direction] of neighbors) {
        const chunkX = Number(chunk.x) + dx
        const chunkZ = Number(chunk.z) + dz
        const key = chunkX + ':' + chunkZ
        if (existing.has(key) || seen.has(key)) continue
        if (Math.abs(chunkX) > 50 || Math.abs(chunkZ) > 50) continue
        seen.add(key)
        specs.push({ chunkX, chunkZ, direction, x: chunkX * chunkWidth, z: chunkZ * chunkDepth })
      }
    }
    const centerY = 0.12
    for (const spec of specs) {
      const hitPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(chunkWidth, chunkDepth),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
      )
      hitPlane.name = 'sandbox-expand-hit-' + spec.chunkX + '-' + spec.chunkZ
      hitPlane.rotation.x = -Math.PI / 2
      hitPlane.position.set(spec.x, centerY, spec.z)
      hitPlane.userData.expandDirection = spec.direction
      hitPlane.userData.expandChunk = { x: spec.chunkX, z: spec.chunkZ }
      sandboxExpandMarkers.add(hitPlane)
    }
    if (specs.length) {
      const expandPositions = []
      buildExpandOutline(expandPositions, specs, chunkWidth, chunkDepth, centerY)
      const expandGeometry = new THREE.BufferGeometry()
      expandGeometry.setAttribute('position', new THREE.Float32BufferAttribute(expandPositions, 3))
      const expandOutline = new THREE.LineSegments(
        expandGeometry,
        new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95, depthTest: false }),
      )
      expandOutline.name = 'sandbox-reference-expand-outline'
      expandOutline.frustumCulled = false
      expandOutline.renderOrder = 901
      expandOutline.raycast = () => {}
      sandboxExpandMarkers.add(expandOutline)
    }
    scene.add(sandboxExpandMarkers)
    requestFrame()
  }

  function refreshSandboxExpandMarkers() {
    clearSandboxExpandMarkers()
    if (!chunkManagementActive || !scene || !sandboxFeaturesEnabled) return
    const state = getSandboxWorldState()
    const chunkWidth = Number(state?.chunkSize?.width)
    const chunkDepth = Number(state?.chunkSize?.depth)
    const chunks = state?.chunks
    if (!(chunkWidth > 0) || !(chunkDepth > 0) || !Array.isArray(chunks)) return
    if (isReferenceSandbox || isAssetCampus) {
      buildReferenceChunkOverlay(state)
      return
    }
    const existing = new Set(chunks.map(chunk => chunk.x + ':' + chunk.z))
    // 每个已有地块的四邻空缺各生成一个「+」；同一空缺只保留一个标记
    const specs = []
    const seen = new Set()
    const neighbors = [
      [1, 0, 'east'], [-1, 0, 'west'], [0, 1, 'south'], [0, -1, 'north'],
    ]
    for (const chunk of chunks) {
      for (const [dx, dz, direction] of neighbors) {
        const chunkX = chunk.x + dx
        const chunkZ = chunk.z + dz
        const key = chunkX + ':' + chunkZ
        if (existing.has(key) || seen.has(key)) continue
        if (Math.abs(chunkX) > 50 || Math.abs(chunkZ) > 50) continue
        seen.add(key)
        specs.push({ chunkX, chunkZ, direction, x: chunkX * chunkWidth, z: chunkZ * chunkDepth })
      }
    }
    if (!specs.length) return
    sandboxExpandMarkers = new THREE.Group()
    sandboxExpandMarkers.name = 'sandbox-expand-markers'
    const centerY = 0.12
    // 每个空缺块一个透明点击平面（覆盖整块，raycast 命中用）
    for (const spec of specs) {
      const hitPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(chunkWidth, chunkDepth),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }),
      )
      hitPlane.name = 'sandbox-expand-hit-' + spec.chunkX + '-' + spec.chunkZ
      hitPlane.rotation.x = -Math.PI / 2
      hitPlane.position.set(spec.x, centerY, spec.z)
      hitPlane.userData.expandDirection = spec.direction
      hitPlane.userData.expandChunk = { x: spec.chunkX, z: spec.chunkZ }
      sandboxExpandMarkers.add(hitPlane)
    }
    // 合并成一个 LineSegments：完整网格 + 每格中心加号
    const positions = []
    buildExpandOutline(positions, specs, chunkWidth, chunkDepth, centerY)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    const outline = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.95 }),
    )
    outline.name = 'sandbox-expand-outline'
    outline.frustumCulled = false
    sandboxExpandMarkers.add(outline)
    scene.add(sandboxExpandMarkers)
    requestFrame()
  }

  function tryExpandFromMarker(event) {
    if (!sandboxExpandMarkers || !renderer || !cameraRig) return false
    const rect = renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return false
    pointerNdc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointerNdc, cameraRig.camera)
    const hits = raycaster.intersectObjects(sandboxExpandMarkers.children, false)
    const hit = hits.find(item => item.object?.userData?.expandChunk)
    if (!hit) return false
    const marker = hit.object
    const target = marker.userData.expandChunk
    if (!target || !addSandboxWorldChunk(target.x, target.z)) return false
    callbacks.onSandboxChunkSelectionChange?.({
      active: chunkManagementActive,
      chunks: Array.from(selectedSandboxChunkKeys, key => {
        const [x, z] = key.split(':').map(Number)
        return { x, z }
      }),
      expanded: marker.userData.expandDirection,
      addedChunk: { x: target.x, z: target.z },
    })
    return true
  }

  function setSandboxChunkManagement(enabled) {
    if (!sandboxFeaturesEnabled) return false
    const nextEnabled = Boolean(enabled)
    if (nextEnabled && !chunkManagementActive) {
      chunkManagementPreviousCameraMode = cameraRig?.mode || 'thirdPerson'
      cameraRig?.setMode('overview')
      input?.setMode('overview')
    }
    chunkManagementActive = nextEnabled
    if (nextEnabled) updateShadowRigForView()
    if (!chunkManagementActive) selectedSandboxChunkKeys.clear()
    if (chunkManagementActive) {
      input?.setMovementEnabled(false)
      sandboxTransform?.detach()
      cameraRig?.setOrbitInteractionEnabled?.(true)
      // 地块管理始终先展示当前全部地块；随后用户可自由平移、旋转和缩放。
      focusSandboxOverview()
    } else {
      const restoreMode = chunkManagementPreviousCameraMode || 'thirdPerson'
      if (cameraRig?.mode !== restoreMode) cameraRig?.setMode(restoreMode)
      input?.setMode(restoreMode)
      input?.setMovementEnabled(restoreMode !== 'overview' || sandboxFeaturesEnabled)
      chunkManagementPreviousCameraMode = null
      updateShadowRigForView()
    }
    campus?.userData?.setChunkManagementState?.(chunkManagementActive, Array.from(selectedSandboxChunkKeys))
    refreshSandboxExpandMarkers()
    callbacks.onSandboxChunkSelectionChange?.({
      chunks: Array.from(selectedSandboxChunkKeys, key => {
        const [x, z] = key.split(':').map(Number)
        return { x, z }
      }),
      active: chunkManagementActive,
    })
    requestFrame()
    return true
  }

  function setSandboxChunkSelection(chunks) {
    if (!sandboxFeaturesEnabled) return false
    selectedSandboxChunkKeys = new Set((Array.isArray(chunks) ? chunks : []).map(item => {
      if (typeof item === 'string') return item
      return Number.isInteger(Number(item?.x)) && Number.isInteger(Number(item?.z)) ? Number(item.x) + ':' + Number(item.z) : ''
    }).filter(Boolean))
    if (isReferenceSandbox || isAssetCampus) {
      // 参考校园只允许选择网格内真实存在的粗粒度地块。
      const state = getSandboxWorldState()
      const existing = new Set((state?.chunks || []).map(chunk => chunk.x + ':' + chunk.z))
      selectedSandboxChunkKeys = new Set(Array.from(selectedSandboxChunkKeys).filter(key => existing.has(key)))
      refreshSandboxExpandMarkers()
    }
    campus?.userData?.setChunkManagementState?.(chunkManagementActive, Array.from(selectedSandboxChunkKeys))
    requestFrame()
    return true
  }

  function selectSandboxChunkFromPointer(event) {
    const state = getSandboxWorldState()
    const width = Number(state?.chunkSize?.width)
    const depth = Number(state?.chunkSize?.depth)
    if (!(width > 0) || !(depth > 0) || !renderer || !cameraRig) return false
    // 优先命中四边「+」扩建标记：点它直接扩一格，不参与地块选择
    if (tryExpandFromMarker(event)) return true
    const rect = renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return false
    pointerNdc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointerNdc, cameraRig.camera)
    const point = raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3())
    if (!point) return false
    if (isReferenceSandbox || isAssetCampus) {
      const chunk = referenceSandboxChunkAtPoint({ x: point.x, z: point.z }, state)
      const key = chunk ? chunk.x + ':' + chunk.z : ''
      if (!chunk) {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey) selectedSandboxChunkKeys.clear()
      } else if (event.ctrlKey || event.metaKey || event.shiftKey) {
        if (selectedSandboxChunkKeys.has(key)) selectedSandboxChunkKeys.delete(key)
        else selectedSandboxChunkKeys.add(key)
      } else {
        selectedSandboxChunkKeys = new Set([key])
      }
      refreshSandboxExpandMarkers()
      callbacks.onSandboxChunkSelectionChange?.({
        active: true,
        chunks: Array.from(selectedSandboxChunkKeys, item => {
          const [chunkX, chunkZ] = item.split(':').map(Number)
          return { x: chunkX, z: chunkZ }
        }),
        ...(chunk ? { primary: { ...chunk } } : {}),
      })
      requestFrame()
      return true
    }
    const x = Math.round(point.x / width)
    const z = Math.round(point.z / depth)
    const key = x + ':' + z
    if (!(state.chunks || []).some(chunk => chunk.x === x && chunk.z === z)) {
      if (!event.ctrlKey && !event.metaKey && !event.shiftKey) selectedSandboxChunkKeys.clear()
    } else if (event.ctrlKey || event.metaKey || event.shiftKey) {
      if (selectedSandboxChunkKeys.has(key)) selectedSandboxChunkKeys.delete(key)
      else selectedSandboxChunkKeys.add(key)
    } else {
      selectedSandboxChunkKeys = new Set([key])
    }
    campus?.userData?.setChunkManagementState?.(true, Array.from(selectedSandboxChunkKeys))
    callbacks.onSandboxChunkSelectionChange?.({
      active: true,
      chunks: Array.from(selectedSandboxChunkKeys, item => {
        const [chunkX, chunkZ] = item.split(':').map(Number)
        return { x: chunkX, z: chunkZ }
      }),
      primary: { x, z },
    })
    requestFrame()
    return true
  }

  // 世界地块变化后的统一收尾：同步可走范围/碰撞边界（walkableBounds 在被就地修改，
  // CollisionWorld 与 InputController 持有同一对象引用）、相机最远距离、地块网格与回调。
  function syncSandboxBoundsAfterWorldChange({ focusOverview = false } = {}) {
    syncSandboxWalkableChunks()
    // walkableBounds is mutated in place, so CollisionWorld and InputController retain
    // the same authoritative bounds object without replacing their references.
    if (collisionWorld) collisionWorld.bounds = campus.userData.walkableBounds
    if (input) {
      input.bounds = campus.userData.walkableBounds
      if (input.collisionWorld) input.collisionWorld.bounds = campus.userData.walkableBounds
    }
    const world = getSandboxPlacementWorldBounds()
    if (cameraRig?.orbit) cameraRig.orbit.maxDistance = Math.max(1200, Math.max(world.width, world.depth) * 4)
    if (focusOverview && cameraRig?.mode === 'overview') focusSandboxOverview()
    refreshSandboxExpandMarkers()
    callbacks.onSandboxWorldChange?.(getSandboxWorldState())
    requestFrame()
  }

  function expandSandboxWorld(direction, count = 1) {
    if (!isBlankSandbox || !campus?.userData?.expandWorld) return false
    const expanded = campus.userData.expandWorld(direction, count)
    if (!expanded) return false
    syncSandboxBoundsAfterWorldChange({ focusOverview: true })
    return true
  }

  function syncSandboxPhysicsWorld() {
    if (!isBlankSandbox || !physicsRuntime || !campus?.userData?.walkableBounds) return false
    const ownerId = 'sandbox:world-ground'
    physicsRuntime.removeOwner(ownerId)
    const state = getSandboxWorldState()
    const chunkWidth = Number(state?.chunkSize?.width)
    const chunkDepth = Number(state?.chunkSize?.depth)
    const bounds = campus.userData.walkableBounds
    if (!(chunkWidth > 0) || !(chunkDepth > 0) || !Array.isArray(state?.chunks)) return false
    try {
      for (const chunk of state.chunks) {
        const x = Number(chunk.x), z = Number(chunk.z)
        if (!Number.isInteger(x) || !Number.isInteger(z)) continue
        physicsRuntime.createStaticBox({
          id: ownerId + ':floor:' + x + ':' + z,
          ownerId,
          translation: { x: x * chunkWidth, y: -0.12, z: z * chunkDepth },
          halfExtents: { x: chunkWidth / 2, y: 0.12, z: chunkDepth / 2 },
          friction: 0.9,
        })
      }
      const minX = Number(bounds.minX), maxX = Number(bounds.maxX)
      const minZ = Number(bounds.minZ), maxZ = Number(bounds.maxZ)
      if (![minX, maxX, minZ, maxZ].every(Number.isFinite) || maxX <= minX || maxZ <= minZ) {
        throw new TypeError('Sandbox world bounds are invalid')
      }
      const centerX = (minX + maxX) / 2
      const centerZ = (minZ + maxZ) / 2
      const width = maxX - minX
      const depth = maxZ - minZ
      const wallHeight = 12
      const wallThickness = 0.5
      const wall = (id, translation, halfExtents) => physicsRuntime.createStaticBox({
        id: ownerId + ':boundary:' + id,
        ownerId,
        translation,
        halfExtents,
        friction: 0.8,
      })
      wall('west', { x: minX - wallThickness / 2, y: wallHeight / 2, z: centerZ }, { x: wallThickness / 2, y: wallHeight / 2, z: depth / 2 + wallThickness })
      wall('east', { x: maxX + wallThickness / 2, y: wallHeight / 2, z: centerZ }, { x: wallThickness / 2, y: wallHeight / 2, z: depth / 2 + wallThickness })
      wall('north', { x: centerX, y: wallHeight / 2, z: minZ - wallThickness / 2 }, { x: width / 2, y: wallHeight / 2, z: wallThickness / 2 })
      wall('south', { x: centerX, y: wallHeight / 2, z: maxZ + wallThickness / 2 }, { x: width / 2, y: wallHeight / 2, z: wallThickness / 2 })
    } catch (error) {
      physicsRuntime.removeOwner(ownerId)
      throw error
    }
    return true
  }

  function syncSandboxWalkableChunks() {
    if (!isBlankSandbox || !collisionWorld) return
    const state = getSandboxWorldState()
    const width = Number(state?.chunkSize?.width)
    const depth = Number(state?.chunkSize?.depth)
    if (!(width > 0) || !(depth > 0)) return
    collisionWorld.setWalkableRegions((state.chunks || []).map(chunk => ({
      minX: chunk.x * width - width / 2,
      maxX: chunk.x * width + width / 2,
      minZ: chunk.z * depth - depth / 2,
      maxZ: chunk.z * depth + depth / 2,
    })))
    syncSandboxPhysicsWorld()
  }

  // 单块扩建：只添加指定相邻地块（与四邻「+」标记对应），不整行/整列扩展。
  function addSandboxWorldChunk(chunkX, chunkZ) {
    if (isReferenceSandbox || isAssetCampus) {
      const nextState = addReferenceSandboxChunk(
        referenceSandboxWorld || getSandboxWorldState(),
        chunkX,
        chunkZ,
        campus?.userData?.contentBounds || null,
      )
      if (!nextState) return false
      referenceSandboxWorld = nextState
      syncReferenceSandboxWorldScene()
      syncSandboxBoundsAfterWorldChange()
      return true
    }
    if (!isBlankSandbox || !campus?.userData?.addWorldChunk) return false
    if (!campus.userData.addWorldChunk(chunkX, chunkZ)) return false
    syncSandboxBoundsAfterWorldChange()
    return true
  }

  // 对象自身或祖先被隐藏/停用（如参考底景被可编辑模型覆盖后的原节点）：不应再算作实际占用。
  function isSandboxObjectHidden(object) {
    for (let current = object; current; current = current.parent) {
      if (current.visible === false) return true
      if (current.userData?.referenceFeatureDisabled === true) return true
    }
    return false
  }

  // 地块占用检测：玩家、沙盒模型、碰撞障碍与可站立面。
  // 底景/环境自身（远景地面、地块地面、参考底图、已隐藏原底景）不参与占用判断。
  function collectSandboxChunkOccupancyBlockers(x, z, worldState, options = {}) {
    const width = Number(worldState?.chunkSize?.width)
    const depth = Number(worldState?.chunkSize?.depth)
    const minWorldX = x * width - width / 2
    const maxWorldX = x * width + width / 2
    const minWorldZ = z * depth - depth / 2
    const maxWorldZ = z * depth + depth / 2
    const blockers = []
    const player = getPlayerPosition()
    const playerRadius = Number(collisionWorld?.radius) || 0.62
    if (player && player.x + playerRadius > minWorldX && player.x - playerRadius < maxWorldX
      && player.z + playerRadius > minWorldZ && player.z - playerRadius < maxWorldZ) blockers.push('玩家当前位置')
    for (const [id, model] of sandboxModels) {
      if (!model.visible) continue
      model.updateWorldMatrix(true, true)
      const modelBounds = new THREE.Box3().setFromObject(model)
      if (!modelBounds.isEmpty() && modelBounds.min.x < maxWorldX && modelBounds.max.x > minWorldX
        && modelBounds.min.z < maxWorldZ && modelBounds.max.z > minWorldZ) blockers.push(model.name || id)
    }
    for (const obstacle of collisionWorld?.obstacles || []) {
      if (obstacle.disabled === true) continue
      if (obstacle.sourceObject && isSandboxObjectHidden(obstacle.sourceObject)) continue
      // 参考沙盒中未归属任何对象/模型的底景静态障碍（如被整校转换接管前的静态碰撞）不再参与判断。
      if (isReferenceSandbox && obstacle.staticCampus && !obstacle.sourceObject) continue
      const owner = obstacle.ownerId ? sandboxModels.get(String(obstacle.ownerId)) : null
      if (owner && owner.visible === false) continue
      if (obstacle.maxX > minWorldX && obstacle.minX < maxWorldX
        && obstacle.maxZ > minWorldZ && obstacle.minZ < maxWorldZ) {
        blockers.push(owner?.name || '已登记的碰撞区域')
      }
    }
    const ignoredOwners = new Set(options.ignoreSupportSurfaceOwners || [])
    const ignoredSurfaceIds = new Set(options.ignoreSupportSurfaceIds || [])
    for (const surface of collisionWorld?.supportSurfaces || []) {
      if (surface.enabled === false) continue
      if (ignoredOwners.has(String(surface.ownerId || ''))) continue
      const owner = sandboxModels.get(String(surface.ownerId))
      if (owner && owner.visible === false) continue
      for (const mesh of surface.meshes || []) {
        const meshSurfaceId = String(mesh?.userData?.supportSurfaceId || '')
        if (ignoredSurfaceIds.has(meshSurfaceId)) continue
        if (isReferenceSandbox && isSandboxObjectHidden(mesh)) continue
        mesh.updateWorldMatrix?.(true, true)
        const surfaceBounds = new THREE.Box3().setFromObject(mesh)
        if (!surfaceBounds.isEmpty() && surfaceBounds.min.x < maxWorldX && surfaceBounds.max.x > minWorldX
          && surfaceBounds.min.z < maxWorldZ && surfaceBounds.max.z > minWorldZ) {
          blockers.push(owner?.name || '已登记的可站立表面')
          break
        }
      }
    }
    return [...new Set(blockers)]
  }

  function removeReferenceSandboxWorldChunk(chunkX, chunkZ) {
    const x = Number(chunkX)
    const z = Number(chunkZ)
    if (!Number.isInteger(x) || !Number.isInteger(z)) return { ok: false, reason: 'invalid-chunk' }
    const state = getSandboxWorldState()
    if (!state) return { ok: false, reason: 'unsupported-world' }
    if (x === 0 && z === 0) return { ok: false, reason: 'origin-anchor', blockers: ['参考校园整校地块受保护'] }
    if (!state.chunks.some(item => item.x === x && item.z === z)) return { ok: false, reason: 'chunk-not-found' }
    // 初始底景地块与扩建地块统一按占用判断是否可回收（仅锚点受保护）。
    const blockers = collectSandboxChunkOccupancyBlockers(x, z, state, {
      ignoreSupportSurfaceOwners: ['sandbox-reference-ground:' + x + ':' + z],
      ignoreSupportSurfaceIds: ['campus:horizon-ground', 'campus:ground'],
    })
    if (blockers.length) return { ok: false, reason: 'occupied', blockers }
    const nextState = removeReferenceSandboxChunk(state, x, z, campus?.userData?.contentBounds || null)
    if (!nextState) return { ok: false, reason: 'cannot-remove-chunk' }
    referenceSandboxWorld = nextState
    selectedSandboxChunkKeys.delete(x + ':' + z)
    syncReferenceSandboxWorldScene()
    syncSandboxBoundsAfterWorldChange({ focusOverview: true })
    return { ok: true, world: getSandboxWorldState() }
  }

  function removeSandboxWorldChunk(chunkX, chunkZ) {
    if (isReferenceSandbox || isAssetCampus) return removeReferenceSandboxWorldChunk(chunkX, chunkZ)
    if (!isBlankSandbox || !campus?.userData?.removeWorldChunk) {
      return { ok: false, reason: 'unsupported-world' }
    }
    const x = Number(chunkX), z = Number(chunkZ)
    if (!Number.isInteger(x) || !Number.isInteger(z)) return { ok: false, reason: 'invalid-chunk' }
    if (x === 0 && z === 0) return { ok: false, reason: 'origin-anchor', blockers: ['初始中心区块'] }
    const worldState = getSandboxWorldState()
    const chunk = worldState?.chunks?.find(item => item.x === x && item.z === z)
    if (!chunk) return { ok: false, reason: 'chunk-not-found' }
    const blockers = collectSandboxChunkOccupancyBlockers(x, z, worldState)
    if (blockers.length) return { ok: false, reason: 'occupied', blockers }
    if (!campus.userData.removeWorldChunk(x, z)) return { ok: false, reason: 'cannot-remove-chunk' }
    selectedSandboxChunkKeys.delete(x + ':' + z)
    syncSandboxBoundsAfterWorldChange({ focusOverview: true })
    return { ok: true, world: getSandboxWorldState() }
  }

  function restoreSandboxWorld(state) {
    if (isReferenceCampus) {
      // 参考校园世界恢复（首页参考场景与参考沙盒共用）：校验合法扩建/回收地块状态；
      // 旧版 54×42 空白沙盒世界字段返回 false 由调用方忽略并保留默认参考场景。
      const normalized = normalizeReferenceSandboxWorldState(state, campus?.userData?.contentBounds || null)
      if (!normalized) return false
      const firstReferenceWorld = !referenceSandboxGroundGroup
      referenceSandboxWorld = normalized
      if (firstReferenceWorld && !isReferenceSandbox) {
        // 首页参考场景首次启用发布地块世界：用按地块独立地面替换整块底图并刷新可站立面登记。
        hideReferenceBaseGroundForChunkWorld()
        if (campus && collisionWorld) registerCampusSupportSurfaces(campus, collisionWorld)
      }
      ensureReferenceSandboxGroundGroup()
      const existingKeys = new Set(normalized.chunks.map(chunk => chunk.x + ':' + chunk.z))
      selectedSandboxChunkKeys = new Set(Array.from(selectedSandboxChunkKeys).filter(key => existingKeys.has(key)))
      syncReferenceSandboxWorldScene()
      syncSandboxBoundsAfterWorldChange({ focusOverview: true })
      return true
    }
    if (!isBlankSandbox || !campus?.userData?.restoreWorldState || !state) return false
    const restored = campus.userData.restoreWorldState(state)
    if (!restored) return false
    syncSandboxBoundsAfterWorldChange({ focusOverview: true })
    return true
  }

  function configureSandboxPlacementOrbit(span, world) {
    const orbit = cameraRig?.orbit
    if (!orbit) return
    // Three-dimensional overview defaults to minDistance=24; that is too far for small models.
    orbit.minDistance = Math.max(1, Math.min(24, Math.max(8, span) * 0.18))
    orbit.maxDistance = Math.max(190, Math.max(world.width, world.depth) * 3)
  }

  function getSandboxGroundPoint(event) {
    if (!renderer || !cameraRig) return null
    const rect = renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    pointerNdc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointerNdc, cameraRig.camera)
    const point = new THREE.Vector3()
    return raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.025), point) ? point : null
  }

  function getSandboxPlacementConflict(bounds, state, options = {}) {
    // 普通模型用整体包围盒；道路提供逐段探针，按道路形状判重。
    const probes = Array.isArray(state?.footprintProbes) && state.footprintProbes.length
      ? state.footprintProbes
      : [bounds]
    if (isBlankSandbox || isReferenceSandbox || isAssetCampus) {
      const worldState = getSandboxWorldState()
      const width = Number(worldState?.chunkSize?.width)
      const depth = Number(worldState?.chunkSize?.depth)
      if (width > 0 && depth > 0) {
        const existing = new Set((worldState.chunks || []).map(chunk => chunk.x + ':' + chunk.z))
        for (const probe of probes) {
          const minChunkX = Math.floor((probe.min.x + width / 2 + 0.001) / width)
          const maxChunkX = Math.floor((probe.max.x + width / 2 - 0.001) / width)
          const minChunkZ = Math.floor((probe.min.z + depth / 2 + 0.001) / depth)
          const maxChunkZ = Math.floor((probe.max.z + depth / 2 - 0.001) / depth)
          for (let x = minChunkX; x <= maxChunkX; x += 1) {
            for (let z = minChunkZ; z <= maxChunkZ; z += 1) {
              if (!existing.has(x + ':' + z)) {
                return (isReferenceSandbox || isAssetCampus)
                  ? '该位置不在现有地块范围内，请先在地块管理中扩建周边空地块'
                  : '该位置包含已回收的地块'
              }
            }
          }
        }
      }
    }
    // 道路端点拉伸是编辑行为，允许贴着/压着附近模型；放置新模型仍做完整判重。
    if (options.ignoreModels === true) return null
    const overlaps = (a, b) => a.min.x < b.max.x - 0.015 && a.max.x > b.min.x + 0.015
      && a.min.z < b.max.z - 0.015 && a.max.z > b.min.z + 0.015
      && a.min.y < b.max.y - 0.015 && a.max.y > b.min.y + 0.015

    for (const [id, model] of sandboxModels) {
      if (model === state.model || !model.visible) continue
      model.updateWorldMatrix(true, true)
      const otherBounds = new THREE.Box3().setFromObject(model)
      if (otherBounds.isEmpty()) continue
      for (const probe of probes) {
        if (overlaps(probe, otherBounds)) return model.name || id
      }
    }

    // Also respect registered world colliders, including future static obstacles.
    // This is a conservative XZ broad-phase; model-vs-model checks above include height.
    for (const obstacle of collisionWorld?.obstacles || []) {
      if (obstacle.ownerId && obstacle.ownerId === state.id) continue
      if (obstacle.disabled === true) continue
      if (obstacle.sourceObject && isSandboxObjectHidden(obstacle.sourceObject)) continue
      if (isReferenceSandbox && obstacle.staticCampus && !obstacle.sourceObject) continue
      for (const probe of probes) {
        if (probe.max.x > obstacle.minX + 0.015 && probe.min.x < obstacle.maxX - 0.015
          && probe.max.z > obstacle.minZ + 0.015 && probe.min.z < obstacle.maxZ - 0.015) {
          const owner = obstacle.ownerId ? sandboxModels.get(String(obstacle.ownerId)) : null
          return owner?.name || '已有场景碰撞区域'
        }
      }
    }
    return null
  }

  function getSandboxRoadJunctionMaterial(objectType) {
    if (!sandboxRoadJunctionMaterials.has(objectType)) {
      sandboxRoadJunctionMaterials.set(objectType, createRoadSurfaceMaterial(THREE, objectType))
    }
    return sandboxRoadJunctionMaterials.get(objectType)
  }

  // 路口拼接面：两两道路的占地交叠区铺一块路面（高于边线/中线），
  // 口对口、口接路身都能盖住接缝。派生数据，随时重建，不进存档。
  function rebuildSandboxRoadJunctions() {
    if (!scene) return
    if (!sandboxRoadJunctionGroup) {
      sandboxRoadJunctionGroup = new THREE.Group()
      sandboxRoadJunctionGroup.name = 'sandbox-road-junctions'
      scene.add(sandboxRoadJunctionGroup)
    }
    for (const child of [...sandboxRoadJunctionGroup.children]) {
      sandboxRoadJunctionGroup.remove(child)
      child.geometry?.dispose?.()
    }
    const roads = []
    for (const model of sandboxModels.values()) {
      if (!isAnyStretchableRoadModel(model)) continue
      const bounds = new THREE.Box3().setFromObject(model)
      roads.push({
        objectType: model.userData.proceduralRoad.objectType,
        topY: Number.isFinite(bounds.max.y) ? bounds.max.y : 0.1,
        footprint: getRoadFootprint(model),
      })
    }
    if (roads.length < 2) return
    for (const patch of buildRoadJunctionPatches(roads)) {
      const positions = []
      for (const polygon of patch.polygons) {
        for (let index = 1; index < polygon.length - 1; index += 1) {
          positions.push(polygon[0].x, patch.y, polygon[0].z)
          positions.push(polygon[index].x, patch.y, polygon[index].z)
          positions.push(polygon[index + 1].x, patch.y, polygon[index + 1].z)
        }
      }
      if (!positions.length) continue
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      geometry.computeVertexNormals()
      const mesh = new THREE.Mesh(geometry, getSandboxRoadJunctionMaterial(patch.objectType))
      mesh.name = 'road-junction-patch'
      mesh.userData.roadJunction = true
      mesh.renderOrder = 4
      sandboxRoadJunctionGroup.add(mesh)
    }
  }

  function getSandboxRoadEditor() {
    if (sandboxRoadEditor || !scene || !renderer || !cameraRig) return sandboxRoadEditor
    sandboxRoadEditor = createSandboxRoadEditor(THREE, {
      scene,
      domElement: renderer.domElement,
      camera: cameraRig.camera,
      getGroundPoint: getSandboxGroundPoint,
      getPlacementConflict: (bounds, state) => getSandboxPlacementConflict(bounds, state, { ignoreModels: true }),
      getWorldBounds: getSandboxPlacementWorldBounds,
      commitRoadEdit: commitSandboxRoadEdit,
      insertBreakpointAt: (modelId, point) => insertSandboxRoadBreakpoint(modelId, point),
      onChange: payload => callbacks.onSandboxRoadEditChange?.(payload),
      requestFrame,
    })
    return sandboxRoadEditor
  }

  // 参考道路经端点/断点编辑后，replaceSandboxModel 产物来自内置折线道路生成器（没有程序化源码）。
  // 这里按编辑后的 proceduralRoad 端点补回自包含源码与元数据，保证编辑模型/参数/AI/资产库继续可用。
  function readRoadPartColor(model, componentId) {
    let color = ''
    model?.traverse?.(object => {
      if (color || !object?.isMesh) return
      if (object.parent?.userData?.componentId !== componentId) return
      const hex = object.material?.color?.getHexString?.()
      if (hex) color = '#' + hex
    })
    return color
  }

  function finalizeCommittedRoadEdit(id, previous) {
    const replacement = sandboxModels.get(String(id))
    if (!replacement) return false
    if (typeof replacement.userData?.proceduralModelSource === 'string' && replacement.userData.proceduralModelSource.trim()) return true
    // 闭合环路道路目前没有对应的程序化源码配方（配方按开放折线生成），保留纯折线 v4 模型，
    // 避免挂上一份不含闭合段的源码导致后续参数重建丢失环路。
    if (replacement.userData?.proceduralRoad?.closed === true) return false
    const previousRoad = previous?.userData?.proceduralRoad || null
    const recipe = buildReferenceRoadRecipeFromModel(replacement, {
      featureId: previous?.userData?.referenceFeatureId || '',
      name: replacement.name || previous?.name || '',
      isBridge: previous?.userData?.referenceRoadIsBridge === true,
      // 端点/断点编辑重建配方时沿用原参考道路（校园 Demo 配色）的路面/路缘/中央绿化带颜色。
      surfaceColor: readRoadPartColor(previous, 'road-surface'),
      curbColor: readRoadPartColor(previous, 'road-curb'),
      medianColor: previousRoad?.medianColor || '',
    })
    if (!recipe) return false
    if (previous?.userData?.referenceRoadIsBridge === true) recipe.isBridge = true
    const template = createReferenceSceneFeatureModel(recipe, {})
    const preserved = { ...(replacement.userData || {}) }
    replacement.userData = {
      ...template.userData,
      ...preserved,
      proceduralModelSource: template.userData.proceduralModelSource,
      proceduralModelParameters: template.userData.proceduralModelParameters,
      proceduralModelParts: template.userData.proceduralModelParts,
      proceduralModelPartsSource: template.userData.proceduralModelPartsSource,
      proceduralModelEnvironmentBindings: template.userData.proceduralModelEnvironmentBindings,
      proceduralModelCapabilityManifest: template.userData.proceduralModelCapabilityManifest,
      proceduralModelCapabilityManifestSource: template.userData.proceduralModelCapabilityManifestSource,
      proceduralModelCapabilityControlDocument: template.userData.proceduralModelCapabilityControlDocument,
      proceduralModelParameterValues: template.userData.proceduralModelParameterValues,
      proceduralModelConfig: {
        ...template.userData.proceduralModelConfig,
        ...(preserved.referenceFeatureId ? { sourceFeatureId: preserved.referenceFeatureId } : {}),
        ...(preserved.referenceFeatureName ? { sourceFeatureName: preserved.referenceFeatureName } : {}),
      },
      sandboxFootprintPolygon: template.userData.sandboxFootprintPolygon,
      referenceRoadIsBridge: recipe.isBridge === true,
      proceduralRoad: preserved.proceduralRoad || template.userData.proceduralRoad,
      builtinAssetRef: preserved.builtinAssetRef || template.userData.builtinAssetRef,
    }
    template.traverse(object => {
      object.geometry?.dispose?.()
      if (Array.isArray(object.material)) object.material.forEach(material => material?.dispose?.())
      else object.material?.dispose?.()
    })
    return true
  }

  function commitSandboxRoadEdit(current, solution, options = {}) {
    const id = String(current.userData.sandboxModelId)
    const ref = current.userData.builtinAssetRef
    const currentRoad = current.userData?.proceduralRoad || {}
    const width = Number(currentRoad.width) || undefined
    const objectType = typeof solution?.objectType === 'string' && ROAD_OBJECT_TYPES.includes(solution.objectType)
      ? solution.objectType
      : ref.objectType
    const currentClosed = currentRoad.closed === true
    // 端点编辑默认保持原道路闭合状态；update_road 可显式传 closed:false 打开环路。
    const closed = typeof solution?.closed === 'boolean' ? solution.closed : currentClosed
    const lockOrbit = options.lockOrbit !== false
    const targetY = Number.isFinite(Number(solution?.y)) ? Number(solution.y) : current.position.y
    const metadata = typeof solution?.name === 'string' && solution.name.trim()
      ? { name: solution.name.trim().slice(0, 120) }
      : {}
    const finish = () => {
      finalizeCommittedRoadEdit(id, current)
      // replaceSandboxModel 会经选择流程恢复轨道控制；端点模式仍处于激活状态时需重新锁定。
      if (lockOrbit) cameraRig?.setOrbitInteractionEnabled?.(false)
      return { ok: true, replacement: sandboxModels.get(id) }
    }
    const replacePolyline = (pointsInput, { closedFlag, widthValue }) => {
      let replacement
      try {
        replacement = createPolylineRoadModel(THREE, {
          objectType,
          width: widthValue,
          points: pointsInput,
          ...(closedFlag ? { closed: true } : {}),
        })
      } catch (error) {
        return { ok: false, reason: error?.message || '道路控制点无效' }
      }
      const accepted = replaceSandboxModel(id, replacement, {
        ...metadata,
        transform: {
          position: { x: 0, y: targetY, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      })
      if (!accepted) return { ok: false, reason: '道路提交失败' }
      return finish()
    }

    // 折线道路（≥3 控制点）：按世界坐标重建，根固定在原点；闭合环路保持闭合。
    if (Array.isArray(solution.points) && solution.points.length > 2) {
      return replacePolyline(solution.points, {
        closedFlag: closed === true,
        widthValue: Number(solution.width) || width || 1,
      })
    }

    // 两控制点：闭合环路收成两点时自动打开；宽度一致时回到直线道路（v1），宽度不同则保留为两点折线（v3/v4）。
    if (Array.isArray(solution.points) && solution.points.length === 2) {
      // 边缘点拖拽（端点编辑器）：按左右边缘点原样重建，松手后形状与预览完全一致。
      if (Number.isFinite(solution.points[0]?.lx) && Number.isFinite(solution.points[1]?.lx)) {
        return replacePolyline(solution.points, {
          closedFlag: false,
          widthValue: Math.max(Number(solution.width) || 0, Number(width) || 0) || 1,
        })
      }
      const stations = normalizeSolutionStations(solution.points)
      const [start, end] = stations
      const fallbackHalf = (Number(width) || 2) / 2
      const hwStart = Number.isFinite(start.hw) ? start.hw : fallbackHalf
      const hwEnd = Number.isFinite(end.hw) ? end.hw : hwStart
      const equalWidth = Math.abs(hwStart - hwEnd) <= 1e-3
      if (!equalWidth) {
        return replacePolyline([start, end], {
          closedFlag: false,
          widthValue: Math.max(hwStart, hwEnd) * 2,
        })
      }
      const dx = end.x - start.x
      const dz = end.z - start.z
      const rawLength = Math.hypot(dx, dz)
      if (!Number.isFinite(rawLength) || rawLength < 1) return { ok: false, reason: '道路控制点过近（至少 1m）' }
      if (rawLength < 2) {
        // 直线道路生成器最小长度 2m；1~2m 之间用两点折线保留精确几何。
        return replacePolyline([start, end], { closedFlag: false, widthValue: hwStart * 2 })
      }
      const clampedLength = Math.min(120, Math.max(2, rawLength))
      const fallbackDirection = rawLength > 0 ? { x: dx / rawLength, z: dz / rawLength } : { x: 1, z: 0 }
      let replacement
      try {
        replacement = createProceduralRoadModel(THREE, {
          objectType,
          length: clampedLength,
          width: hwStart * 2,
        })
      } catch (error) {
        return { ok: false, reason: error?.message || '道路长度/宽度无效' }
      }
      const accepted = replaceSandboxModel(id, replacement, {
        ...metadata,
        transform: {
          position: {
            x: start.x + fallbackDirection.x * clampedLength / 2,
            y: targetY,
            z: start.z + fallbackDirection.z * clampedLength / 2,
          },
          rotation: { x: 0, y: Math.atan2(-fallbackDirection.z, fallbackDirection.x), z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      })
      if (!accepted) return { ok: false, reason: '道路提交失败' }
      return finish()
    }

    let replacement
    try {
      replacement = createBuiltinSandboxModel(THREE, null, {
        category: ref.category,
        objectType,
        parameters: { length: solution.length },
      })
    } catch (error) {
      return { ok: false, reason: error?.message || '道路生成失败' }
    }
    const accepted = replaceSandboxModel(id, replacement, {
      ...metadata,
      transform: {
        position: solution.position,
        rotation: solution.rotation,
        scale: solution.scale,
      },
    })
    if (!accepted) return { ok: false, reason: '道路提交失败' }
    return finish()
  }

  // 全局 AI 动作 update_road 的引擎入口：用与端点编辑相同的道路重建/路口重建/元数据收尾逻辑，
  // 但不动相机轨道锁定状态。solution: { objectType?, width?, points, closed? }（世界坐标，根归零到 y）。
  function updateSandboxRoad(id, solution = {}) {
    const model = sandboxModels.get(String(id))
    if (!model || !isAnyStretchableRoadModel(model)) {
      return { ok: false, error: '目标不是可编辑的折线/直线道路模型' }
    }
    if (!solution || typeof solution !== 'object' || !Array.isArray(solution.points)) {
      return { ok: false, error: '缺少有效的道路控制点' }
    }
    try {
      const result = commitSandboxRoadEdit(model, solution, { lockOrbit: false })
      if (!result?.ok) return { ok: false, error: result?.reason || '道路更新失败' }
      const replacement = result.replacement || sandboxModels.get(String(id))
      reattachRoadEditor(id, replacement)
      callbacks.onSandboxModelsChange?.(getSandboxModels())
      requestFrame()
      return { ok: true, replacement }
    } catch (error) {
      return { ok: false, error: error?.message || '道路更新失败' }
    }
  }

  // 当前道路的控制点（中心线 + 半宽，世界坐标）；各类模型统一成同一结构。
  function roadPointsOf(model) {
    return getRoadStations(model).map(station => ({
      x: station.x,
      z: station.z,
      hw: Number.isFinite(station.hw) ? station.hw : undefined,
    }))
  }

  // 提交解里的点可能是「边缘点」（lx/lz/rx/rz）或「中心线+半宽」，统一成中心+半宽。
  function normalizeSolutionStations(points) {
    return points.map(point => {
      if (Number.isFinite(point?.lx)) {
        return {
          x: (point.lx + point.rx) / 2,
          z: (point.lz + point.rz) / 2,
          hw: Math.hypot(point.rx - point.lx, point.rz - point.lz) / 2,
        }
      }
      return {
        x: point.x,
        z: point.z,
        hw: Number.isFinite(point.hw) ? point.hw : undefined,
      }
    })
  }

  function reattachRoadEditor(id, replacement) {
    if (!sandboxRoadEditor?.isAttached?.()) return
    if (String(sandboxRoadEditor.getModelId?.()) !== String(id)) return
    sandboxRoadEditor.attach(replacement)
  }

  // 控制点序列：v4 道路直接用左右边缘点，加/删断点时不会把不对称的路缘拉回居中。
  function breakpointSourcePoints(model) {
    if (Number(model?.userData?.proceduralRoad?.version) === 4) {
      return getRoadEdgeStations(model).map(station => ({
        lx: station.left.x,
        lz: station.left.z,
        rx: station.right.x,
        rz: station.right.z,
      }))
    }
    return roadPointsOf(model)
  }

  // 加断点：直线道路一次给四个控制点（两端 + 1/3、2/3），折线在最长段中点再加一个。
  function addSandboxRoadPoint(id) {
    const model = sandboxModels.get(String(id))
    if (!model || !isAnyStretchableRoadModel(model)) return false
    const ref = model.userData.builtinAssetRef
    const width = Number(model.userData.proceduralRoad.width)
    const closed = model.userData.proceduralRoad.closed === true
    let points
    try {
      points = insertRoadBreakpoints(breakpointSourcePoints(model))
    } catch {
      return false
    }
    if (!areRoadPointsValid(points, closed)) return false
    let replacement
    try {
      replacement = createPolylineRoadModel(THREE, { objectType: ref.objectType, width, points, ...(closed ? { closed: true } : {}) })
    } catch {
      return false
    }
    const accepted = replaceSandboxModel(String(id), replacement, {
      transform: {
        position: { x: 0, y: model.position.y, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
    })
    if (!accepted) return false
    finalizeCommittedRoadEdit(String(id), model)
    const current = sandboxModels.get(String(id))
    reattachRoadEditor(id, current)
    selectSandboxModel(String(id))
    cameraRig?.setOrbitInteractionEnabled?.(false)
    return true
  }

  // 在点击位置插入单个断点（端点编辑器的加断点拾取）。
  function insertSandboxRoadBreakpoint(id, target) {
    const model = sandboxModels.get(String(id))
    if (!model || !isAnyStretchableRoadModel(model)) return false
    if (!Number.isFinite(target?.x) || !Number.isFinite(target?.z)) return false
    const ref = model.userData.builtinAssetRef
    const width = Number(model.userData.proceduralRoad.width)
    const closed = model.userData.proceduralRoad.closed === true
    let points
    try {
      points = insertRoadBreakpointAt(breakpointSourcePoints(model), target)
    } catch {
      return false
    }
    if (!areRoadPointsValid(points, closed)) return false
    let replacement
    try {
      replacement = createPolylineRoadModel(THREE, { objectType: ref.objectType, width, points, ...(closed ? { closed: true } : {}) })
    } catch {
      return false
    }
    const accepted = replaceSandboxModel(String(id), replacement, {
      transform: {
        position: { x: 0, y: model.position.y, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
    })
    if (!accepted) return false
    finalizeCommittedRoadEdit(String(id), model)
    reattachRoadEditor(id, sandboxModels.get(String(id)))
    selectSandboxModel(String(id))
    cameraRig?.setOrbitInteractionEnabled?.(false)
    return true
  }

  // 删除最后一个转折点；剩两个点时退回直线道路。
  function removeSandboxRoadPoint(id) {
    const model = sandboxModels.get(String(id))
    if (!model) return false
    if (!isPolylineRoadModel(model)) return false
    const ref = model.userData.builtinAssetRef
    const width = Number(model.userData.proceduralRoad.width)
    const closed = model.userData.proceduralRoad.closed === true
    const currentPoints = breakpointSourcePoints(model)
    let points
    try {
      points = removeRoadPoint(currentPoints)
    } catch {
      return false
    }
    if (points.length === 2) {
      // 收回到两个控制点时转成中心线+半宽，直线道路仍回到 v1（带 length 语义）。
      const centerPoints = points.map(point => {
        if (!Number.isFinite(point?.lx)) return point
        return {
          x: (point.lx + point.rx) / 2,
          z: (point.lz + point.rz) / 2,
          hw: Math.hypot(point.rx - point.lx, point.rz - point.lz) / 2,
        }
      })
      const accepted = commitSandboxRoadEdit(model, { points: centerPoints })
      if (!accepted?.ok) return false
      reattachRoadEditor(id, sandboxModels.get(String(id)))
      selectSandboxModel(String(id))
      cameraRig?.setOrbitInteractionEnabled?.(false)
      return true
    }
    if (!areRoadPointsValid(points, closed)) return false
    let replacement
    try {
      replacement = createPolylineRoadModel(THREE, { objectType: ref.objectType, width, points, ...(closed ? { closed: true } : {}) })
    } catch {
      return false
    }
    const accepted = replaceSandboxModel(String(id), replacement, {
      transform: {
        position: { x: 0, y: model.position.y, z: 0 },
        rotation: { x: 0, y: 0, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      },
    })
    if (!accepted) return false
    finalizeCommittedRoadEdit(String(id), model)
    reattachRoadEditor(id, sandboxModels.get(String(id)))
    selectSandboxModel(String(id))
    cameraRig?.setOrbitInteractionEnabled?.(false)
    return true
  }

  // 道路占地几何：填充带按平滑路缘分段成三角形，轮廓是闭合路缘多边形。
  function buildRoadFootprintFillGeometry(footprint, y) {
    const positions = []
    const push = point => positions.push(point.x, y, point.z)
    const quad = (a, b, c, d) => { push(a); push(b); push(c); push(a); push(c); push(d) }
    const { left, right } = footprint
    for (let index = 1; index < left.length; index += 1) {
      quad(left[index - 1], right[index - 1], right[index], left[index])
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.computeVertexNormals()
    return geometry
  }

  function roadFootprintOutlinePoints(footprint) {
    return [...footprint.left, ...footprint.right.slice().reverse()]
  }

  function buildRoadFootprintOutlineGeometry(footprint, y) {
    const points = roadFootprintOutlinePoints(footprint)
    const positions = []
    for (let index = 0; index < points.length; index += 1) {
      const start = points[index]
      const end = points[(index + 1) % points.length]
      positions.push(start.x, y, start.z, end.x, y, end.z)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    return geometry
  }

  // 分段探针：占地冲突按道路形状逐段判重，不再用整条路的大包围盒。
  function buildRoadFootprintProbes(footprint, topY) {
    const { left, right } = footprint
    const probes = []
    const maxY = Math.max(Number(topY) || 0, 0.05)
    for (let index = 1; index < left.length; index += 1) {
      const xs = [left[index - 1].x, left[index].x, right[index - 1].x, right[index].x]
      const zs = [left[index - 1].z, left[index].z, right[index - 1].z, right[index].z]
      probes.push(new THREE.Box3(
        new THREE.Vector3(Math.min(...xs), 0, Math.min(...zs)),
        new THREE.Vector3(Math.max(...xs), maxY, Math.max(...zs)),
      ))
    }
    return probes
  }

  // 勾绘占地多边形（本地坐标）→ 世界坐标：随模型位置与 Y 轴旋转。
  function placementFootprintWorldPolygon(state) {
    const polygon = state.footprintPolygon || []
    const yaw = Number(state.model?.rotation?.y) || 0
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const origin = state.model?.position || { x: 0, z: 0 }
    return polygon.map(point => ({
      x: origin.x + point.x * cos + point.z * sin,
      z: origin.z - point.x * sin + point.z * cos,
    }))
  }

  function buildPolygonFillGeometry(polygon, y) {
    const positions = []
    for (const triangle of triangulatePolygon(polygon)) {
      for (const point of triangle) positions.push(point.x, y, point.z)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geometry.computeVertexNormals()
    return geometry
  }

  function buildPolygonOutlineGeometry(polygon, y) {
    const positions = []
    for (let index = 0; index < polygon.length; index += 1) {
      const start = polygon[index]
      const end = polygon[(index + 1) % polygon.length]
      positions.push(start.x, y, start.z, end.x, y, end.z)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    return geometry
  }

  function updateSandboxPlacementPreview(point) {
    const state = sandboxPlacementState
    if (!state || !point) return false
    const world = getSandboxPlacementWorldBounds()
    const halfWidth = state.footprintWidth / 2
    const halfDepth = state.footprintDepth / 2
    // 吸附：先保证模型完整落在可放置区内，再在靠近边界时自动贴边、其余按 0.5m 网格对齐。
    const snapped = snapPlacementCenter({
      x: point.x,
      z: point.z,
      limitMinX: world.centerX - world.width / 2 + halfWidth,
      limitMaxX: world.centerX + world.width / 2 - halfWidth,
      limitMinZ: world.centerZ - world.depth / 2 + halfDepth,
      limitMaxZ: world.centerZ + world.depth / 2 - halfDepth,
    })
    const x = snapped.x
    const z = snapped.z
    state.model.visible = true
    state.model.position.x = x
    state.model.position.z = z
    state.model.updateWorldMatrix(true, true)
    const bounds = new THREE.Box3().setFromObject(state.model)
    if (!bounds.isEmpty()) state.model.position.y += 0.012 - bounds.min.y
    state.model.updateWorldMatrix(true, true)
    const placedBounds = new THREE.Box3().setFromObject(state.model)
    if (state.footprintPolygon) {
      // 勾绘占地：按多边形（随模型位置/旋转）更新填充、轮廓与三角探针。
      const worldPolygon = placementFootprintWorldPolygon(state)
      state.footprintProbes = buildFootprintProbes(worldPolygon, placedBounds.max.y)
      if (sandboxPlacementFootprint) {
        sandboxPlacementFootprint.geometry?.dispose?.()
        sandboxPlacementFootprint.geometry = buildPolygonFillGeometry(worldPolygon, 0.035)
        sandboxPlacementFootprint.position.set(0, 0, 0)
      }
      if (sandboxPlacementFootprintOutline) {
        sandboxPlacementFootprintOutline.geometry?.dispose?.()
        sandboxPlacementFootprintOutline.geometry = buildPolygonOutlineGeometry(worldPolygon, 0.055)
        sandboxPlacementFootprintOutline.position.set(0, 0, 0)
      }
    } else if (state.roadFootprint) {
      // 道路按实际形状更新占地填充/轮廓，冲突也用逐段探针判定。
      const footprint = getRoadFootprint(state.model)
      state.footprintProbes = buildRoadFootprintProbes(footprint, placedBounds.max.y)
      if (sandboxPlacementFootprint) {
        sandboxPlacementFootprint.geometry?.dispose?.()
        sandboxPlacementFootprint.geometry = buildRoadFootprintFillGeometry(footprint, 0.035)
        sandboxPlacementFootprint.position.set(0, 0, 0)
      }
      if (sandboxPlacementFootprintOutline) {
        sandboxPlacementFootprintOutline.geometry?.dispose?.()
        sandboxPlacementFootprintOutline.geometry = buildRoadFootprintOutlineGeometry(footprint, 0.055)
        sandboxPlacementFootprintOutline.position.set(0, 0, 0)
      }
    }
    const blockerName = getSandboxPlacementConflict(placedBounds, state)
    state.blocked = Boolean(blockerName)
    state.blockerName = blockerName
    if (sandboxPlacementFootprint) {
      sandboxPlacementFootprint.material.color.set(state.blocked ? '#e66b68' : '#8bd5a5')
      if (!state.roadFootprint) {
        sandboxPlacementFootprint.position.set(
          (placedBounds.min.x + placedBounds.max.x) / 2,
          0.035,
          (placedBounds.min.z + placedBounds.max.z) / 2,
        )
      }
      sandboxPlacementFootprint.visible = true
    }
    if (sandboxPlacementFootprintOutline) {
      sandboxPlacementFootprintOutline.material.color.set(state.blocked ? '#ff8b82' : '#b8f5c8')
      if (!state.roadFootprint) {
        sandboxPlacementFootprintOutline.position.set(
          (placedBounds.min.x + placedBounds.max.x) / 2,
          0.055,
          (placedBounds.min.z + placedBounds.max.z) / 2,
        )
      }
      sandboxPlacementFootprintOutline.visible = true
    }
    state.hasTarget = true
    state.target = { x, y: state.model.position.y, z }
    if (state.lastReportedBlocker !== blockerName) {
      state.lastReportedBlocker = blockerName
      emitSandboxPlacementState({ instruction: blockerName ? `位置冲突：与“${blockerName}”重叠，请重新选择位置` : '位置可用：未检测到现有模型或碰撞区域重叠' })
    }
    invalidateShadowMap()
    requestFrame()
    return true
  }

  function emitSandboxPlacementState(extra = {}) {
    if (!sandboxPlacementState) {
      callbacks.onSandboxPlacementChange?.({ active: false, ...extra })
      return
    }
    callbacks.onSandboxPlacementChange?.({
      active: true,
      stage: sandboxPlacementState.stage,
      level: sandboxPlacementState.level,
      hasTarget: sandboxPlacementState.hasTarget,
      candidateLocked: sandboxPlacementState.candidateLocked,
      modelName: sandboxPlacementState.model.name,
      footprint: { width: sandboxPlacementState.footprintWidth, depth: sandboxPlacementState.footprintDepth },
      target: sandboxPlacementState.target,
      blocked: sandboxPlacementState.blocked === true,
      blockerName: sandboxPlacementState.blockerName || null,
      canConfirm: sandboxPlacementState.hasTarget && sandboxPlacementState.candidateLocked && sandboxPlacementState.blocked !== true,
      ...extra,
    })
  }

  function applySandboxPlacementGhost(state) {
    state.materialSnapshots = []
    state.model.traverse(object => {
      if (!object.isMesh || !object.material) return
      const original = object.material
      const makeGhost = material => {
        const clone = material.clone()
        clone.transparent = true
        clone.opacity = Math.min(Number.isFinite(material.opacity) ? material.opacity : 1, 0.42)
        clone.depthWrite = false
        clone.needsUpdate = true
        return clone
      }
      const preview = Array.isArray(original) ? original.map(makeGhost) : makeGhost(original)
      state.materialSnapshots.push({ object, original, preview, renderOrder: object.renderOrder })
      object.material = preview
      object.renderOrder = 20
    })
  }

  function restoreSandboxPlacementGhost(state) {
    for (const snapshot of state?.materialSnapshots || []) {
      snapshot.object.material = snapshot.original
      snapshot.object.renderOrder = snapshot.renderOrder
      if (Array.isArray(snapshot.preview)) snapshot.preview.forEach(material => material?.dispose?.())
      else snapshot.preview?.dispose?.()
    }
    state.materialSnapshots = []
  }

  function beginSandboxModelPlacement(modelOrId) {
    if (!scene || sandboxPlacementState || placementState || indoorGroup) return false
    // 勾绘占地只是生成前的辅助预览，进入摆放后交给模型自身的多边形占地显示。
    clearSandboxFootprintRegion()
    const existingEntry = typeof modelOrId === 'string'
      ? [String(modelOrId), sandboxModels.get(String(modelOrId))]
      : Array.from(sandboxModels.entries()).find(([, item]) => item === modelOrId) || null
    const existing = Boolean(existingEntry?.[1])
    const model = existing ? existingEntry[1] : modelOrId
    if (!model?.isObject3D || (!existing && model.parent)) return false
    model.updateWorldMatrix(true, true)
    const initialBounds = new THREE.Box3().setFromObject(model)
    if (initialBounds.isEmpty()) return false
    const size = initialBounds.getSize(new THREE.Vector3())
    const roadFootprint = isAnyStretchableRoadModel(model)
    // 勾绘占地（AI 生成时画的区域）：本地坐标多边形，随模型移动/旋转。
    const rawFootprintPolygon = model.userData?.sandboxFootprintPolygon?.points
    const footprintPolygon = Array.isArray(rawFootprintPolygon) && rawFootprintPolygon.length >= 3
      ? rawFootprintPolygon.map(point => ({ x: Number(point.x) || 0, z: Number(point.z) || 0 }))
      : null
    const polygonBounds = footprintPolygon ? footprintPolygonBounds(footprintPolygon) : null
    const footprintWidth = polygonBounds ? Math.max(0.25, polygonBounds.width) : Math.max(0.25, size.x)
    const footprintDepth = polygonBounds ? Math.max(0.25, polygonBounds.depth) : Math.max(0.25, size.z)
    const worldBounds = getSandboxPlacementWorldBounds()
    if (footprintWidth > worldBounds.width || footprintDepth > worldBounds.depth) return false
    sandboxPlacementState = {
      model,
      existing,
      id: existingEntry?.[0] || null,
      originalPosition: model.position.clone(),
      originalRotation: model.rotation.clone(),
      originalScale: model.scale.clone(),
      originalVisible: model.visible,
      originalCameraMode: cameraRig?.mode || 'thirdPerson',
      originalInputMode: input?.mode || cameraRig?.mode || 'thirdPerson',
      footprintWidth,
      footprintDepth,
      roadFootprint,
      footprintPolygon,
      footprintProbes: null,
      stage: 'point',
      level: 0,
      hasTarget: false,
      candidateLocked: false,
      target: null,
      blocked: false,
      blockerName: null,
      lastReportedBlocker: undefined,
      materialSnapshots: [],
    }
    if (!existing) selectSandboxModel(null)
    else sandboxTransform?.detach()
    applySandboxEnvironmentBindings(model)
    if (!existing) scene.add(model)
    model.visible = true
    applySandboxPlacementGhost(sandboxPlacementState)
    const footprintMaterial = new THREE.MeshBasicMaterial({
      color: '#8bd5a5',
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    sandboxPlacementFootprint = new THREE.Mesh(
      (roadFootprint || footprintPolygon) ? new THREE.BufferGeometry() : new THREE.PlaneGeometry(footprintWidth, footprintDepth),
      footprintMaterial,
    )
    sandboxPlacementFootprint.name = 'sandbox-placement-footprint'
    if (!roadFootprint && !footprintPolygon) {
      sandboxPlacementFootprint.rotation.x = -Math.PI / 2
      sandboxPlacementFootprint.position.y = 0.035
    }
    sandboxPlacementFootprint.visible = false
    sandboxPlacementFootprint.renderOrder = 5
    scene.add(sandboxPlacementFootprint)
    let outlineGeometry
    if (roadFootprint || footprintPolygon) {
      outlineGeometry = new THREE.BufferGeometry()
    } else {
      const outlineSourceGeometry = new THREE.PlaneGeometry(footprintWidth, footprintDepth)
      outlineGeometry = new THREE.EdgesGeometry(outlineSourceGeometry)
      outlineSourceGeometry.dispose()
    }
    sandboxPlacementFootprintOutline = new THREE.LineSegments(outlineGeometry, new THREE.LineBasicMaterial({
      color: '#b8f5c8', transparent: true, opacity: 0.98, depthTest: false,
    }))
    sandboxPlacementFootprintOutline.name = 'sandbox-placement-footprint-outline'
    if (!roadFootprint && !footprintPolygon) {
      sandboxPlacementFootprintOutline.rotation.x = -Math.PI / 2
      sandboxPlacementFootprintOutline.position.y = 0.055
    }
    sandboxPlacementFootprintOutline.visible = false
    sandboxPlacementFootprintOutline.renderOrder = 1001
    scene.add(sandboxPlacementFootprintOutline)

    if (cameraRig?.mode !== 'overview') cameraRig?.setMode('overview')
    input?.setMode('overview')
    input?.setMovementEnabled(false)
    cameraRig?.setOrbitInteractionEnabled?.(true)
    const world = getSandboxPlacementWorldBounds()
    cameraRig?.focusBounds(world.width, world.depth, world.centerX, world.centerZ)
    configureSandboxPlacementOrbit(cameraRig?.overviewSpan || Math.max(world.width, world.depth), world)
    emitSandboxPlacementState({ instruction: '移动鼠标预览模型和最大水平占地范围，点击地面锁定候选位置' })
    requestFrame()
    return true
  }

  function onSandboxPlacementPointerDown(event) {
    const state = sandboxPlacementState
    if (!state || event.button !== 0) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const point = getSandboxGroundPoint(event)
    if (!point) return
    updateSandboxPlacementPreview(point)
    state.candidateLocked = true
    emitSandboxPlacementState({ instruction: '候选位置已锁定；确认前可点击“重新选择”调整位置' })
    requestFrame()
    return;
  }

  function onSandboxPlacementPointerMove(event) {
    const state = sandboxPlacementState
    if (!state || state.stage !== 'point' || state.candidateLocked) return
    const point = getSandboxGroundPoint(event)
    if (point) updateSandboxPlacementPreview(point)
  }

  function clearSandboxPlacementFootprint() {
    if (sandboxPlacementFootprint) {
      scene?.remove(sandboxPlacementFootprint)
      sandboxPlacementFootprint.geometry?.dispose?.()
      sandboxPlacementFootprint.material?.dispose?.()
      sandboxPlacementFootprint = null
    }
    if (sandboxPlacementFootprintOutline) {
      scene?.remove(sandboxPlacementFootprintOutline)
      sandboxPlacementFootprintOutline.geometry?.dispose?.()
      sandboxPlacementFootprintOutline.material?.dispose?.()
      sandboxPlacementFootprintOutline = null
    }
  }

  function restoreSandboxPlacementCamera(state) {
    const cameraMode = state?.originalCameraMode || 'thirdPerson'
    const inputMode = state?.originalInputMode || cameraMode
    if (cameraRig?.mode !== cameraMode) cameraRig?.setMode(cameraMode)
    input?.setMode(inputMode)
  }

  function unlockSandboxPlacementCandidate() {
    const state = sandboxPlacementState
    if (!state || !state.candidateLocked) return false
    state.candidateLocked = false
    emitSandboxPlacementState({ instruction: '移动鼠标预览占地范围，再点击地面锁定候选位置' })
    requestFrame()
    return true
  }

  function confirmSandboxModelPlacement() {
    const state = sandboxPlacementState
    if (!state || state.stage !== 'point' || !state.hasTarget || !state.candidateLocked) return false
    const { model, existing, id, target } = state
    model.updateWorldMatrix(true, true)
    const currentBounds = new THREE.Box3().setFromObject(model)
    const blockerName = getSandboxPlacementConflict(currentBounds, state)
    if (blockerName) {
      state.blocked = true
      state.blockerName = blockerName
      emitSandboxPlacementState({ instruction: `无法落地：与“${blockerName}”发生空间重叠，请重新选择位置` })
      return false
    }
    sandboxPlacementState = null
    clearSandboxPlacementFootprint()
    restoreSandboxPlacementGhost(state)
    model.visible = true
    if (existing) {
      const moved = model.position.distanceTo(state.originalPosition) > 1e-6
        || model.rotation.x !== state.originalRotation.x || model.rotation.y !== state.originalRotation.y || model.rotation.z !== state.originalRotation.z
        || model.scale.x !== state.originalScale.x || model.scale.y !== state.originalScale.y || model.scale.z !== state.originalScale.z
      if (moved) markReferenceModelModified(model)
      refreshSandboxModelSpatial(model)
      referenceLod?.refreshRoot(model)
      syncReferenceTreeBatchModel(model)
      selectSandboxModel(id)
    } else {
      scene.remove(model)
      addSandboxModel(model, { name: model.name, position: target })
    }
    input?.setMovementEnabled(true)
    restoreSandboxPlacementCamera(state)
    invalidateShadowMap()
    requestFrame()
    callbacks.onSandboxPlacementChange?.({ active: false, confirmed: true, id: existing ? id : model.userData.sandboxModelId })
    callbacks.onSandboxModelsChange?.(getSandboxModels())
    return true
  }

  function cancelSandboxModelPlacement() {
    const state = sandboxPlacementState
    if (!state) return false
    sandboxPlacementState = null
    clearSandboxPlacementFootprint()
    const { model, existing, id, originalPosition, originalRotation, originalScale, originalVisible } = state
    restoreSandboxPlacementGhost(state)
    model.position.copy(originalPosition)
    model.rotation.copy(originalRotation)
    model.scale.copy(originalScale)
    model.visible = originalVisible
    if (existing) {
      refreshSandboxModelSpatial(model)
      selectSandboxModel(id)
    } else {
      model.parent?.remove(model)
      disposeObjectGroup(model)
    }
    input?.setMovementEnabled(true)
    restoreSandboxPlacementCamera(state)
    invalidateShadowMap()
    requestFrame()
    callbacks.onSandboxPlacementChange?.({ active: false, cancelled: true, existing })
    return true
  }

  function onSandboxPointerDown(event) {
    sandboxPointerModelHit = false
    if (chunkManagementActive || event.button !== 0 || sandboxPlacementState || !renderer || !cameraRig || sandboxTransform?.dragging) return
    const rect = renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    pointerNdc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointerNdc, cameraRig.camera)
    const roots = Array.from(sandboxModels.values())
    const hit = raycaster.intersectObjects(roots, true).find(item => item.object.visible)
    // 参考树由 InstancedMesh 按需实例渲染：用 instanceId -> 逻辑模型 ID 映射选中单棵可编辑树。
    let treeHit = null
    let treeModelId = null
    if (referenceTreeBatch.group?.visible !== false) {
      for (const mesh of referenceTreeBatch.meshes) {
        if (!mesh || mesh.count <= 0) continue
        const hits = raycaster.intersectObject(mesh, false)
        for (const candidate of hits) {
          const id = mesh.userData.instanceModelIds?.[candidate.instanceId]
          if (!id) continue
          const record = referenceTreeBatch.records.get(String(id))
          const candidateModel = sandboxModels.get(String(id))
          if (!record?.active || !candidateModel?.userData?.referenceTreeProxy) continue
          if (!treeHit || candidate.distance < treeHit.distance) {
            treeHit = candidate
            treeModelId = String(id)
          }
          break
        }
      }
    }
    if (treeHit && (!hit || treeHit.distance < hit.distance)) {
      sandboxPointerModelHit = true
      selectSandboxModel(treeModelId)
      callbacks.onSandboxPartSelected?.(null)
      return
    }
    if (!hit) {
      selectSandboxModel(null)
      return
    }
    let root = hit.object
    while (root && !root.userData?.sandboxModelId) root = root.parent
    const modelId = root?.userData?.sandboxModelId || null
    if (!modelId) {
      selectSandboxModel(null)
      return
    }
    // 记录本次按下命中了沙盒模型：抬起时保持模型选中，不再把模型背后的底景要素选出来。
    sandboxPointerModelHit = true
    selectSandboxModel(modelId)
    let part = hit.object
    // 合批 mesh 不再带 componentId，先按命中面还原源部件，再退回祖先回溯。
    const batchPartId = resolveStaticBatchPartId(hit.object, hit.faceIndex)
    if (batchPartId) {
      let match = null
      root?.traverse(object => {
        if (!match && String(object.userData?.componentId ?? '') === batchPartId) match = object
      })
      if (match) part = match
    }
    while (part && part !== root && !part.userData?.componentId) part = part.parent
    callbacks.onSandboxPartSelected?.(part && part !== root ? {
      modelId,
      id: String(part.userData.componentId),
      name: part.name || String(part.userData.componentId),
    } : null)
  }

  function applySandboxEnvironmentBindings(model) {
    return applyEnvironmentBindings(model, {
      'lighting.artificial.enabled': environmentConfig.artificialLightingEnabled,
    })
  }

  function removeSandboxModelSpatialRegistration(ownerId) {
    if (!ownerId) return
    modelAnimationRuntime.remove(String(ownerId))
    collisionWorld?.removeObstaclesByOwner(String(ownerId))
    collisionWorld?.removeSupportSurfacesByOwner(String(ownerId))
    physicsRuntime?.removeOwner(String(ownerId))
    sandboxInteractionIndex.unregister(String(ownerId))
    sandboxWaterVolumes.delete(String(ownerId))
  }

  function getCurrentEnvironmentSnapshot() {
    return createSandboxEnvironmentSnapshot(environmentConfig)
  }

  function registerSandboxModelAnimation(model) {
    const id = model?.userData?.sandboxModelId
    if (!id) return Promise.resolve(null)
    return modelAnimationRuntime.register(String(id), model, getCurrentEnvironmentSnapshot())
  }

  function refreshSandboxModelSpatial(model, options = {}) {
    const spatialCount = refreshModelSpatialRegistration(THREE, model, collisionWorld, options)
    if (isBlankSandbox) refreshModelPhysicsRegistration(THREE, model, physicsRuntime)
    const ownerId = model?.userData?.sandboxModelId
    if (ownerId) {
      sandboxInteractionIndex.register(String(ownerId), model)
      const volumes = collectModelWaterVolumes(THREE, model, String(ownerId))
      if (volumes.length) sandboxWaterVolumes.set(String(ownerId), volumes)
      else sandboxWaterVolumes.delete(String(ownerId))
    }
    return spatialCount
  }

  // GLB 部件材质/显隐/局部变换编辑保存后刷新碰撞注册、选中框与阴影缓存。
  function refreshSandboxModelPresentation(id) {
    const model = sandboxModels.get(String(id))
    if (!model) return false
    markReferenceModelModified(model)
    refreshSandboxModelSpatial(model)
    if (sandboxSelectedModel === model) selectSandboxModel(String(id))
    referenceLod?.refreshRoot(model)
    invalidateShadowMap()
    requestFrame()
    return true
  }

  function addSandboxModel(model, options = {}) {
    if (!scene || !model?.isObject3D || model.parent) throw new TypeError('AI 建模结果必须是未挂载的 THREE.Object3D')
    const id = options.id ? String(options.id) : 'sandbox_' + (++sandboxModelSequence)
    if (sandboxModels.has(id)) throw new Error('沙盒模型实例 ID 已存在：' + id)
    const restoredSequence = Number(id.match(/^sandbox_(\d+)$/)?.[1] || 0)
    sandboxModelSequence = Math.max(sandboxModelSequence, restoredSequence)
    model.userData = { ...(model.userData || {}), sandboxModelId: id, isSandboxModel: true }
    model.name = options.name || model.name || 'AI 建模组 ' + sandboxModelSequence
    if (options.position) model.position.set(Number(options.position.x) || 0, Number(options.position.y) || 0, Number(options.position.z) || 0)
    else if (cameraRig?.player) model.position.set(cameraRig.player.x + 3, 0, cameraRig.player.z + 3)
    const treeProxyModel = model.userData?.referenceTreeProxy === true
    if (!treeProxyModel) model.traverse(object => { if (object.isMesh) { object.castShadow = true; object.receiveShadow = true } })
    if (treeProxyModel) {
      // 逻辑树代理不进入渲染场景树（由 InstancedMesh 统一渲染），避免 1527×2 个节点拖慢每帧场景遍历。
      if (!referenceTreeProxyGroup) {
        referenceTreeProxyGroup = new THREE.Group()
        referenceTreeProxyGroup.name = 'reference-tree-proxy-models'
      }
      referenceTreeProxyGroup.add(model)
    } else {
      scene.add(model)
    }
    sandboxModels.set(id, model)
    refreshSandboxModelSpatial(model, { replaceExisting: false })
    // ObjectLoader 恢复后以持久化世界状态重建灯光/材质等运行时属性。
    applyWorldStateBindings(model, model.userData.worldState || {})
    applySandboxLightingState(model, model.userData.worldState || {})
    applySandboxEnvironmentBindings(model)
    // 静态装饰 mesh 按材质合批，把数百个 draw call 降到材质数量级；部件子树受保护不参与。
    // GLB 模型保留原始网格节点，支持按部件编辑材质/显隐/变换与碰撞开关。
    // 树代理仅含隐藏选中标记，实际由共享 InstancedMesh 渲染，跳过合批扫描。
    if (!model.userData?.sandboxGlbAssetId && !treeProxyModel) batchStaticModel(model)
    referenceLod?.addRoot(model)
    registerSandboxModelAnimation(model)
    const deferRoadJunctionRebuild = options.deferRoadJunctionRebuild === true || referenceBulkSeeding
    if (!deferRoadJunctionRebuild && isAnyStretchableRoadModel(model)) rebuildSandboxRoadJunctions()
    if (options.select !== false) selectSandboxModel(id)
    invalidateShadowMap()
    requestFrame()
    if (options.deferCallback !== true) callbacks.onSandboxModelsChange?.(getSandboxModels())
    return id
  }

  function getSandboxModels() {
    return Array.from(sandboxModels, ([id, model]) => ({ id, name: model.name, spec: model.userData.objectSculptSpec || null }))
  }

  function getSandboxModel(id) {
    return sandboxModels.get(String(id)) || null
  }

  // 发布申请用的缩略图：立即渲染后同步读取当前 WebGL 画布，避免 drawingBuffer 被清空。
  function captureSandboxThumbnail(maxWidth = 640) {
    if (!renderer || !scene || !cameraRig?.camera) return null
    try {
      renderer.render(scene, cameraRig.camera)
      const source = renderer.domElement
      const scale = Math.min(1, Number(maxWidth) > 0 ? Number(maxWidth) / Math.max(1, source.width) : 1)
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(source.width * scale))
      canvas.height = Math.max(1, Math.round(source.height * scale))
      const context = canvas.getContext('2d')
      if (!context) return null
      context.drawImage(source, 0, 0, canvas.width, canvas.height)
      return canvas.toDataURL('image/jpeg', 0.68)
    } catch {
      return null
    }
  }

  function serializeSandboxModel(id) {
    const key = String(id)
    const model = sandboxModels.get(key)
    if (!model) return null
    // 新格式模型资产实例：未做实例级编辑时只保存 assetRef + 实例变换 + 轻量覆盖，恢复时从资产重建；
    // 做过材质/参数/AI 等编辑时把完整 Object3D 作为实例级 override 保存（不影响共享资产与其他实例）。
    if (model.userData?.assetInstance === true && model.userData?.assetRef) {
      model.updateMatrix()
      const transform = { position: model.position.toArray() }
      const rotation = [model.rotation.x, model.rotation.y, model.rotation.z]
      if (rotation.some(value => Math.abs(Number(value)) > 1e-9)) transform.rotation = rotation
      const scale = model.scale.toArray()
      if (scale.some(value => Math.abs(Number(value) - 1) > 1e-9)) transform.scale = scale
      const overrides = model.userData.assetInstanceOverrides && typeof model.userData.assetInstanceOverrides === 'object'
        ? JSON.parse(JSON.stringify(model.userData.assetInstanceOverrides))
        : {}
      if (model.userData.assetInstanceOverride === true) {
        bakeParametricGeometriesForSerialization(THREE, model)
        const overrideObject = modelAnimationRuntime.serializeModel(key) || model.toJSON()
        overrides.object = overrideObject
      }
      const info = model.userData.referenceFeatureInfo && typeof model.userData.referenceFeatureInfo === 'object'
        ? JSON.parse(JSON.stringify(model.userData.referenceFeatureInfo))
        : null
      return {
        assetRef: { ...model.userData.assetRef },
        object: transform,
        ...(Object.keys(overrides).length ? { overrides } : {}),
        ...(info ? { info } : {}),
      }
    }
    // 未修改的参考建筑模型只保存轻量描述（featureId/位置/覆盖元信息），恢复时按配方重建；
    // 修改/替换过的模型（referenceFeatureAuto 已清除）走完整序列化，保留全部编辑结果。
    const featureId = String(model.userData?.referenceFeatureId || '').trim()
    if (isReferenceSandbox && model.userData?.referenceFeatureAuto === true && featureId) {
      model.updateMatrix()
      // 极简轻量描述：1667 个未修改参考模型仅保存 ID/位置/featureId；名称、覆盖关系、类型在恢复时
      // 从参考数据与 snapshot 外层 models[].name 推导，避免完整源码/几何进入快照。
      return {
        object: { position: model.position.toArray() },
        referenceModel: { version: 1, featureId },
      }
    }
    // 快照保存走 Object3D.toJSON → ObjectLoader 恢复：参数化几何（ShapeGeometry / BoxGeometry /
    // ExtrudeGeometry 等）的 toJSON 只保存构造参数，会丢掉 geometry.rotateX/translate/scale 烘焙进
    // 顶点的变换（内置素材的庑殿顶、跑道环、水景面等保存重载后会变形或立起来）。序列化前统一烘焙为
    // 普通 BufferGeometry，让顶点随 attributes 原样往返；渲染外观不变。
    bakeParametricGeometriesForSerialization(THREE, model)
    const serialized = modelAnimationRuntime.serializeModel(key) || model.toJSON()
    // three r180 的 Object3D.toJSON 只写 matrix、不写 position/rotation/scale；
    // 协作地块分组与旧读取逻辑按 position 判定模型所属地块，这里补充根节点位置数组（矩阵仍作为反序列化权威）。
    const root = serialized?.object && typeof serialized.object === 'object' && !Array.isArray(serialized.object)
      ? serialized.object
      : serialized
    if (root && typeof root === 'object' && !Array.isArray(root) && root.position === undefined) {
      model.updateMatrix()
      root.position = model.position.toArray()
    }
    return serialized
  }

  function getPlayerPosition() {
    return cameraRig?.player
      ? { x: cameraRig.player.x, y: cameraRig.player.y, z: cameraRig.player.z }
      : null
  }

  function summarizeSpatialManifest(manifest) {
    const capabilities = manifest?.capabilities && typeof manifest.capabilities === 'object'
      ? manifest.capabilities
      : {}
    const spatial = capabilities.spatial && typeof capabilities.spatial === 'object'
      ? capabilities.spatial
      : {}
    return {
      colliders: Array.isArray(spatial.colliders) ? spatial.colliders : [],
      surfaces: Array.isArray(spatial.surfaces) ? spatial.surfaces : [],
      polygonColliders: Array.isArray(spatial.polygonColliders) ? spatial.polygonColliders : [],
      waterVolumes: Array.isArray(spatial.waterVolumes) ? spatial.waterVolumes : [],
      traversability: spatial.traversability && typeof spatial.traversability === 'object'
        ? spatial.traversability
        : null,
      interior: capabilities.interior && typeof capabilities.interior === 'object'
        ? capabilities.interior
        : null,
    }
  }

  function getSandboxModelSpatialState(id) {
    const key = String(id)
    const model = sandboxModels.get(key)
    if (!model) {
      return {
        exists: false,
        ownerId: key,
        consistent: false,
        issues: ['目标模型不存在'],
        manifestSignature: '',
        liveSignature: '',
        interactionsSignature: '',
        waterVolumesSignature: '',
        physicsSignature: '',
        live: null,
      }
    }
    const verification = verifyModelSpatialRegistration(THREE, model, collisionWorld)
    const manifest = summarizeSpatialManifest(model.userData?.proceduralModelCapabilityManifest)
    const interactions = typeof sandboxInteractionIndex.getRegistrationSummary === 'function'
      ? sandboxInteractionIndex.getRegistrationSummary(key)
      : { registered: false, entryCount: 0, targets: [] }
    const waterVolumes = (sandboxWaterVolumes.get(key) || [])
      .map(item => ({
        id: String(item.id),
        targetPartId: String(item.targetPartId || ''),
        surfacePartId: item.surfacePartId ? String(item.surfacePartId) : null,
        center: item.center,
        size: item.size,
        bottomY: Number(item.bottomY),
        depth: Number(item.depth),
      }))
      .sort((left, right) => left.id.localeCompare(right.id))
    const physics = typeof physicsRuntime?.getOwnerBodiesSummary === 'function'
      ? physicsRuntime.getOwnerBodiesSummary(key)
      : []
    const manifestSignature = canonicalize(manifest)
    const interactionsSignature = canonicalize(interactions)
    const waterVolumesSignature = canonicalize(waterVolumes)
    const physicsSignature = canonicalize(physics)
    const liveSignature = canonicalize({
      spatial: verification.actualSummary,
      interactions,
      waterVolumes,
      physics,
    })
    return {
      exists: true,
      ownerId: key,
      consistent: verification.consistent,
      issues: verification.issues,
      manifestSignature,
      liveSignature,
      interactionsSignature,
      waterVolumesSignature,
      physicsSignature,
      live: verification.actualSummary,
    }
  }

  function isSandboxModelRenderAttached(model) {
    if (!model) return false
    let node = model
    while (node) {
      if (node === scene || node === referenceTreeProxyGroup) return true
      node = node.parent
    }
    return false
  }

  function hasVisibleModelChain(model) {
    if (!model) return false
    let node = model
    while (node) {
      if (node.visible === false) return false
      node = node.parent
    }
    return true
  }

  function countSandboxModelRoots(id) {
    const key = String(id)
    let count = 0
    const roots = [scene, referenceTreeProxyGroup].filter(Boolean)
    for (const root of roots) {
      for (const child of root.children || []) {
        if (child?.userData?.sandboxModelId !== undefined
          && String(child.userData.sandboxModelId) === key) count += 1
      }
    }
    return count
  }

  function captureSandboxModelVerificationState(id, options = {}) {
    const key = String(id)
    const model = sandboxModels.get(key) || null
    const previousModel = options.previousModel || null
    return {
      model: captureModelState(model),
      scene: {
        sandboxModelId: model?.userData?.sandboxModelId ? String(model.userData.sandboxModelId) : null,
        uuid: model?.uuid || null,
        registered: Boolean(model && sandboxModels.get(key) === model),
        inScene: isSandboxModelRenderAttached(model),
        visibleChain: model ? hasVisibleModelChain(model) : false,
        matrixWorldFinite: Boolean(model?.matrixWorld?.elements?.every(Number.isFinite)),
        previousModelDetached: previousModel ? !previousModel.parent : true,
        previousModelInScene: previousModel ? isSandboxModelRenderAttached(previousModel) : false,
        duplicateModelCount: countSandboxModelRoots(key),
      },
      spatial: getSandboxModelSpatialState(key),
      render: {
        requestCount: renderRequestCount,
        renderedFrameCount,
      },
    }
  }

  function performSandboxModelReplacement(id, replacement, metadata = {}, verify = null) {
    const key = String(id)
    const current = sandboxModels.get(key)
    if (!current || sandboxPlacementState?.model === current || !replacement?.isObject3D || replacement.parent) {
      return { ok: false, error: '引擎拒绝替换目标模型，原模型保持不变', report: null }
    }
    if (activeSandboxInterior?.modelId === key) {
      return { ok: false, error: '当前正处于该模型室内视图，无法替换模型', report: null }
    }
    // 参考底景覆盖身份属于实例：AI 修改/重建几何时保留，避免替换后丢失与底景的覆盖关系。
    const referenceFeatureMeta = {}
    for (const metaKey of ['referenceFeatureId', 'referenceFeatureOverrideMode', 'referenceFeatureName', 'referenceFeaturePrompt']) {
      if (current.userData?.[metaKey] !== undefined && replacement.userData?.[metaKey] === undefined && metadata.userData?.[metaKey] === undefined) {
        referenceFeatureMeta[metaKey] = current.userData[metaKey]
      }
    }
    // 模型资产实例身份（assetRef/轻量覆盖/参考要素信息）属于实例：AI 优化/参数编辑/物化后保留共享资产引用，
    // 同时标记实例级 override，避免改动共享资产或影响其他实例。
    if (current.userData?.assetInstance === true) {
      const preserveAssetInstance = metadata.preserveAssetInstance === true
      for (const metaKey of [
        'assetRef', 'assetId', 'assetType', 'assetInstanceOverrides', 'referenceFeatureInfo',
        'assetFeatureGeometry', 'assetRecipe', 'referenceTreeDimensions', 'assetTreeTransform',
      ]) {
        if (current.userData?.[metaKey] !== undefined
          && replacement.userData?.[metaKey] === undefined
          && metadata.userData?.[metaKey] === undefined) {
          referenceFeatureMeta[metaKey] = JSON.parse(JSON.stringify(current.userData[metaKey]))
        }
      }
      referenceFeatureMeta.assetInstance = true
      referenceFeatureMeta.assetInstanceOverride = preserveAssetInstance
        ? Boolean(current.userData.assetInstanceOverride)
        : true
    }
    const preservedEntrance = current.userData?.indoorEntrance
      ? JSON.parse(JSON.stringify(current.userData.indoorEntrance))
      : null
    replacement.userData = {
      ...referenceFeatureMeta,
      ...(replacement.userData || {}),
      ...(metadata.userData || {}),
      // 实例运行状态与局部环境覆盖属于实例，不应因 AI 重建几何而丢失。
      worldState: metadata.userData?.worldState ?? replacement.userData?.worldState ?? current.userData?.worldState ?? {},
      environmentOverrides: metadata.userData?.environmentOverrides
        ?? replacement.userData?.environmentOverrides ?? current.userData?.environmentOverrides ?? {},
      sandboxModelId: key,
      isSandboxModel: true,
    }
    if (preservedEntrance && !replacement.userData.indoorEntrance) {
      replacement.userData.indoorEntrance = preservedEntrance
    }
    // 任何几何/参数/能力修改都视为已修改模型：清除“未修改轻量持久化”标记，确保完整存档。
    // 仅参考树代理“按需物化”（打开编辑器预览/复制前）保留未修改标记，取消编辑仍走轻量快照。
    const preserveReferenceAuto = metadata.preserveReferenceAuto === true && current.userData?.referenceFeatureAuto === true
    if (preserveReferenceAuto) replacement.userData.referenceFeatureAuto = true
    else delete replacement.userData.referenceFeatureAuto
    // 合批标记是旧实例的运行时缓存状态；若新实例没有对应合批根节点，必须清除后重新合批。
    if (replacement.userData[STATIC_BATCH_MARK] && !replacement.getObjectByName?.(STATIC_BATCH_ROOT_NAME)) {
      delete replacement.userData[STATIC_BATCH_MARK]
    }
    replacement.name = metadata.name || current.name || replacement.name
    const transform = metadata.transform
    if (transform) {
      if (transform.position) {
        replacement.position.set(transform.position.x, transform.position.y, transform.position.z)
      } else {
        replacement.position.copy(current.position)
      }
      if (transform.quaternion) {
        replacement.quaternion.set(
          Number(transform.quaternion.x) || 0,
          Number(transform.quaternion.y) || 0,
          Number(transform.quaternion.z) || 0,
          Number.isFinite(Number(transform.quaternion.w)) ? Number(transform.quaternion.w) : 1,
        )
      } else if (transform.rotation) {
        replacement.rotation.set(transform.rotation.x, transform.rotation.y, transform.rotation.z)
      } else {
        replacement.rotation.copy(current.rotation)
      }
      if (transform.scale) {
        replacement.scale.set(transform.scale.x, transform.scale.y, transform.scale.z)
      } else {
        replacement.scale.copy(current.scale)
      }
    } else {
      replacement.position.copy(current.position)
      replacement.rotation.copy(current.rotation)
      replacement.scale.copy(current.scale)
    }
    replacement.traverse(object => { if (object.isMesh) { object.castShadow = true; object.receiveShadow = true } })
    replacement.updateMatrixWorld(true)
    const keepAsTreeProxy = replacement.userData?.referenceTreeProxy === true && referenceTreeProxyGroup
    const parent = keepAsTreeProxy ? referenceTreeProxyGroup : scene
    const currentParent = current.parent
    const wasSelected = sandboxSelectedModel === current

    // 新实例先进入渲染树，旧实例暂时只移出、不释放，验收失败时可以原样恢复。
    currentParent?.remove(current)
    parent.add(replacement)
    removeSandboxModelSpatialRegistration(key)
    sandboxModels.set(key, replacement)
    refreshSandboxModelSpatial(replacement, { replaceExisting: false })
    applyWorldStateBindings(replacement, replacement.userData.worldState || {})
    applySandboxLightingState(replacement, replacement.userData.worldState || {})
    applySandboxEnvironmentBindings(replacement)
    if (!replacement.userData?.sandboxGlbAssetId && replacement.userData?.referenceTreeProxy !== true) batchStaticModel(replacement)
    registerSandboxModelAnimation(replacement)
    if (isAnyStretchableRoadModel(replacement)) rebuildSandboxRoadJunctions()
    if (current.userData?.referenceTreeProxy) deactivateReferenceTreeBatchModel(current)
    if (replacement.userData?.referenceTreeProxy) activateReferenceTreeBatchModel(replacement)
    referenceLod?.removeRoot(current)
    referenceLod?.addRoot(replacement)
    refreshCameraObstructionRoots()
    invalidateShadowMap()
    requestFrame()

    let report = null
    let verificationError = ''
    if (typeof verify === 'function') {
      try {
        const afterState = captureSandboxModelVerificationState(key, { previousModel: current })
        report = verify({ beforeState: metadata.beforeState || null, afterState })
        if (!report) verificationError = '修改结果验收未返回报告'
        else if (report.status === 'failed') verificationError = report.summary || '修改结果未通过实际场景验收'
      } catch (error) {
        verificationError = error?.message || '修改结果验收异常'
        report = null
      }
    }

    if (verificationError) {
      // 回滚：移除并释放新实例，原模型重新挂载并重建全部运行时注册。
      replacement.parent?.remove(replacement)
      if (replacement.userData?.referenceTreeProxy) deactivateReferenceTreeBatchModel(replacement)
      referenceLod?.removeRoot(replacement)
      removeSandboxModelSpatialRegistration(key)
      disposeObjectGroup(replacement)
      sandboxModels.set(key, current)
      if (currentParent) currentParent.add(current)
      else parent.add(current)
      refreshSandboxModelSpatial(current)
      registerSandboxModelAnimation(current)
      if (current.userData?.referenceTreeProxy) activateReferenceTreeBatchModel(current)
      referenceLod?.addRoot(current)
      if (isAnyStretchableRoadModel(current)) rebuildSandboxRoadJunctions()
      refreshCameraObstructionRoots()
      invalidateShadowMap()
      requestFrame()
      return { ok: false, error: verificationError, report }
    }

    // 提交：释放旧实例并完成选择态与 UI 回调同步。
    disposeObjectGroup(current)
    if (wasSelected) {
      sandboxSelectedModel = replacement
      selectSandboxModel(key)
    }
    callbacks.onSandboxModelsChange?.(getSandboxModels())
    if (!wasSelected) {
      callbacks.onSandboxModelSelected?.({
        id: key,
        name: replacement.name,
        spec: replacement.userData.objectSculptSpec || null,
      })
    }
    return { ok: true, report }
  }

  function replaceSandboxModel(id, replacement, metadata = {}) {
    return performSandboxModelReplacement(id, replacement, metadata, null).ok === true
  }

  function replaceSandboxModelVerified(id, replacement, metadata = {}) {
    const key = String(id)
    const current = sandboxModels.get(key)
    if (!current) {
      return { ok: false, status: 'failed', error: '目标模型不存在', report: null, verification: null }
    }
    const beforeState = metadata.beforeState || captureSandboxModelVerificationState(key)
    if (!beforeState?.model?.exists) {
      return { ok: false, status: 'failed', error: '无法采集原模型状态', report: null, verification: null }
    }
    const verificationMode = metadata.verificationMode === 'restore'
      ? 'restore'
      : (metadata.verificationMode === 'sync-only' ? 'sync-only' : 'edit')
    const result = performSandboxModelReplacement(key, replacement, { ...metadata, beforeState }, ({ beforeState: capturedBefore, afterState }) => {
      if (verificationMode === 'restore') {
        return verifyModelRestore({
          before: capturedBefore || beforeState,
          after: afterState,
          targetState: metadata.targetState || beforeState.model,
          compareTransform: metadata.compareTransform === true,
          instruction: metadata.instruction || '',
        })
      }
      if (verificationMode === 'sync-only') {
        return verifyModelModification({
          instruction: '',
          before: capturedBefore || beforeState,
          after: afterState,
          mode: 'sync-only',
        })
      }
      return verifyModelModification({
        instruction: metadata.instruction || '',
        before: capturedBefore || beforeState,
        after: afterState,
        expected: metadata.expected || null,
        mode: 'edit',
      })
    })
    if (!result.ok) {
      return {
        ok: false,
        status: 'failed',
        error: result.error || '模型替换后验收失败，已恢复原模型',
        report: result.report || null,
        verification: summarizeVerificationReport(result.report || null),
      }
    }
    const report = result.report || null
    const status = report?.status === 'pending' ? 'pending' : 'success'
    return {
      ok: true,
      status,
      error: '',
      report,
      verification: summarizeVerificationReport(report),
    }
  }

  function clearSandboxSelectionHelper() {
    if (!sandboxSelectionHelper) return
    scene?.remove(sandboxSelectionHelper)
    sandboxSelectionHelper.geometry?.dispose?.()
    const material = sandboxSelectionHelper.material
    if (Array.isArray(material)) material.forEach(item => item?.dispose?.())
    else material?.dispose?.()
    sandboxSelectionHelper = null
  }

  // 道路选中轮廓贴合道路形状；其他模型仍用包围盒。
  function roadOutlineY(model) {
    const box = new THREE.Box3().setFromObject(model)
    return Number.isFinite(box.max.y) ? box.max.y + 0.02 : 0.1
  }

  function createRoadSelectionOutline(model) {
    const outline = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
      color: '#a5c9b1',
      depthTest: false,
      transparent: true,
      opacity: 0.95,
      toneMapped: false,
    }))
    outline.name = 'sandbox-selection-outline'
    outline.renderOrder = 1000
    outline.update = () => {
      const geometry = buildRoadFootprintOutlineGeometry(getRoadFootprint(model), roadOutlineY(model))
      outline.geometry?.dispose?.()
      outline.geometry = geometry
    }
    outline.update()
    return outline
  }

  function selectSandboxModel(id) {
    if (sandboxPlacementState && id) return false
    const model = id ? sandboxModels.get(String(id)) : null
    if (sandboxRoadEditor?.isAttached() && sandboxRoadEditor.getModelId() !== String(id)) {
      sandboxRoadEditor.detach()
    }
    sandboxSelectedModel = model || null
    clearSandboxSelectionHelper()
    if (sandboxSelectedModel) {
      ensureReferenceSceneFeatureSource(sandboxSelectedModel)
      if (isAnyStretchableRoadModel(sandboxSelectedModel)) {
        sandboxSelectionHelper = createRoadSelectionOutline(sandboxSelectedModel)
      } else {
        // 参考树逻辑模型本体无网格，选中框基于隐藏的包围标记（随模型变换同步更新）。
        const selectionTarget = sandboxSelectedModel.userData?.referenceTreeProxy
          ? sandboxSelectedModel.getObjectByName('reference-tree-selection-marker') || sandboxSelectedModel
          : sandboxSelectedModel
        selectionTarget.updateWorldMatrix(true, false)
        sandboxSelectionHelper = new THREE.BoxHelper(selectionTarget, '#a5c9b1')
        sandboxSelectionHelper.material.depthTest = false
        sandboxSelectionHelper.material.transparent = true
        sandboxSelectionHelper.material.opacity = 0.95
        sandboxSelectionHelper.material.toneMapped = false
        sandboxSelectionHelper.renderOrder = 1000
      }
      scene?.add(sandboxSelectionHelper)
    }
    // 选中与精细调整分离：单击只更新选择，不自动挂载 Gizmo，也不接管相机。
    sandboxTransform?.detach()
    cameraRig?.setOrbitInteractionEnabled?.(true)
    // 模型与参考底景要素互斥：选中沙盒模型时清除底景要素高亮与选中面板。
    if (sandboxSelectedModel) clearFeatureSelection()
    callbacks.onSandboxModelSelected?.(sandboxSelectedModel ? {
      id: sandboxSelectedModel.userData.sandboxModelId,
      name: sandboxSelectedModel.name,
      spec: sandboxSelectedModel.userData.objectSculptSpec || null,
    } : null)
    requestFrame()
    return Boolean(sandboxSelectedModel)
  }

  // three r180 TransformControls 的轴向可见性是布尔属性（showX/showY/showZ），
  // 旧版 showX()/hideX() 方法已移除；init 前 sandboxTransform 可能仍为 null。
  function setSandboxTransformAxes(x, y, z) {
    if (!sandboxTransform) return
    sandboxTransform.showX = x
    sandboxTransform.showY = y
    sandboxTransform.showZ = z
  }

  function setSandboxTransformMode(mode) {
    if (mode === 'road-endpoints') {
      if (!isAnyStretchableRoadModel(sandboxSelectedModel)) return false
      sandboxTransform?.detach()
      const editor = getSandboxRoadEditor()
      if (!editor?.attach(sandboxSelectedModel)) return false
      cameraRig?.setOrbitInteractionEnabled?.(false)
      requestFrame()
      return true
    }

    sandboxRoadEditor?.detach()
    if (mode === 'browse') {
      sandboxTransform?.detach()
      setSandboxTransformAxes(true, true, true)
      cameraRig?.setOrbitInteractionEnabled?.(true)
      requestFrame()
      return true
    }
    if (!['translate', 'rotate', 'scale'].includes(mode)) return false
    const selectedIsRoad = isAnyStretchableRoadModel(sandboxSelectedModel)
    if (selectedIsRoad && mode === 'scale') return false
    if (sandboxSelectedModel) sandboxTransform?.attach(sandboxSelectedModel)
    cameraRig?.setOrbitInteractionEnabled?.(!sandboxSelectedModel)
    sandboxTransform?.setMode(mode)
    if (selectedIsRoad && mode === 'translate') {
      setSandboxTransformAxes(true, false, true)
    } else if (selectedIsRoad && mode === 'rotate') {
      setSandboxTransformAxes(false, true, false)
    } else {
      setSandboxTransformAxes(true, true, true)
    }
    requestFrame()
    return true
  }

  function removeSandboxModel(id) {
    const model = sandboxModels.get(String(id))
    if (!model || sandboxPlacementState?.model === model || activeSandboxInterior?.modelId === String(id)) return false
    const wasRoad = isAnyStretchableRoadModel(model)
    if (sandboxSelectedModel === model) selectSandboxModel(null)
    if (model.userData?.referenceTreeProxy) deactivateReferenceTreeBatchModel(model)
    sandboxModels.delete(String(id))
    referenceLod?.removeRoot(model)
    removeSandboxModelSpatialRegistration(id)
    model.parent?.remove(model)
    disposeObjectGroup(model)
    // 参考沙盒中底景建筑由可编辑模型独占呈现：删除模型后保留原底景隐藏，不恢复只读建筑；
    // 非参考场景（旧流程）仍恢复原底景视觉与碰撞。
    releaseReferenceFeatureOverrideForModel(id)
    if (wasRoad) rebuildSandboxRoadJunctions()
    refreshCameraObstructionRoots()
    invalidateShadowMap()
    callbacks.onSandboxModelsChange?.(getSandboxModels())
    requestFrame()
    return true
  }

  // 世界状态保存在稳定的沙盒对象 ID 上；子节点通过 stateBinding 声明如何映射到 Runtime 属性。
  function getSandboxModelState(id) {
    const model = sandboxModels.get(String(id))
    return model ? { ...(model.userData.worldState || {}) } : null
  }

  // 未修改的参考建筑模型使用轻量快照；一旦位置/旋转/缩放/参数/能力变化就升级为完整存档。
  function markReferenceModelModified(model) {
    if (!model?.userData) return false
    // 资产实例：变换仍走轻量实例条目；其他编辑（材质/参数/状态/能力等）记录为实例级 override。
    if (model.userData.assetInstance === true) {
      if (model.userData.assetInstanceOverride !== true) model.userData.assetInstanceOverride = true
      return true
    }
    if (!model.userData.referenceFeatureAuto) return false
    delete model.userData.referenceFeatureAuto
    return true
  }

  // 所有程序化 Transform 修改统一经过此入口，保证世界矩阵、碰撞体、支撑面和阴影同步。
  function setSandboxModelTransform(id, transform = {}) {
    const model = sandboxModels.get(String(id))
    if (!model || sandboxPlacementState?.model === model || !transform || typeof transform !== 'object') return false

    let changed = false
    let hasValidTransformInput = false
    for (const key of ['position', 'rotation', 'scale']) {
      const values = transform[key]
      if (!values || typeof values !== 'object') continue
      const target = model[key]
      for (const axis of ['x', 'y', 'z']) {
        if (!Object.prototype.hasOwnProperty.call(values, axis)) continue
        const value = Number(values[axis])
        if (!Number.isFinite(value)) continue
        hasValidTransformInput = true
        if (target[axis] !== value) {
          target[axis] = value
          changed = true
        }
      }
    }
    // TransformControls 已经先修改了 Object3D；即使传入值与当前值相同，也必须刷新空间注册。
    if (!hasValidTransformInput) return true
    model.updateMatrixWorld(true)
    // 资产实例的 transform 属于实例自身（轻量条目），位移/旋转/缩放不升级为完整模型 override。
    if (changed && model.userData?.assetInstance !== true) markReferenceModelModified(model)
    refreshSandboxModelSpatial(model)
    referenceLod?.refreshRoot(model)
    syncReferenceTreeBatchModel(model)
    if (isAnyStretchableRoadModel(model)) rebuildSandboxRoadJunctions()
    if (sandboxSelectedModel === model) sandboxSelectionHelper?.update()
    invalidateShadowMap()
    requestFrame()
    return true
  }

  function refreshPlayerCameraAfterTeleport() {
    if (cameraRig?.mode === 'firstPerson') cameraRig.updateFirstPersonDesired()
    else cameraRig?.updateThirdPersonDesired()
    requestFrame()
  }

  function applySandboxModelInteraction(payload = {}) {
    const sourceModelId = String(payload.id || '')
    const sourceModel = sandboxModels.get(sourceModelId)
    if (!sourceModel) return { ok: false, reason: 'model-not-found' }
    const config = payload.config || {}
    // Legacy switches may explicitly target another model instance; keep that route intact.
    const targetModelId = config.targetId ? String(config.targetId) : sourceModelId
    const targetModel = sandboxModels.get(targetModelId)
    if (!targetModel) return { ok: false, reason: 'target-model-not-found' }
    const result = executeSandboxInteractionAction({
      model: targetModel,
      sourcePartId: targetModel === sourceModel ? (payload.targetPartId || null) : null,
      config,
    })
    if (!result.ok) return result

    if (result.action === 'enter') {
      if (sourceModelId !== targetModelId) return { ok: false, reason: 'interior-source-mismatch' }
      if (activeSandboxInterior) return { ok: false, reason: 'already-inside-model' }
      const entry = resolveSandboxInteriorEntryPoint(THREE, targetModel, result.entryPointId)
      if (!entry) return { ok: false, reason: 'interior-entry-point-not-found' }
      if (collisionWorld?.isBlocked?.(entry.position.x, entry.position.z)) {
        return { ok: false, reason: 'interior-entry-point-blocked' }
      }
      activeSandboxInterior = {
        modelId: targetModelId,
        player: cameraRig.player.clone(),
        mode: cameraRig.mode,
        cameraState: {
          firstYaw: cameraRig.firstYaw,
          firstPitch: cameraRig.firstPitch,
          thirdYaw: cameraRig.thirdYaw,
          thirdPitch: cameraRig.thirdPitch,
          thirdDistance: cameraRig.thirdDistance,
        },
      }
      // Manifest positions are floor-level local coordinates; the controller stores eye height.
      const entered = input?.teleportPlayer?.({
        x: entry.position.x,
        y: entry.position.y + 1.7,
        z: entry.position.z,
      })
      if (!entered) {
        activeSandboxInterior = null
        return { ok: false, reason: 'player-teleport-failed' }
      }
      refreshPlayerCameraAfterTeleport()
      return { ...result, targetModelId, transition: 'entered' }
    }

    if (result.action === 'exit') {
      if (sourceModelId !== targetModelId) return { ok: false, reason: 'interior-source-mismatch' }
      if (!activeSandboxInterior || activeSandboxInterior.modelId !== targetModelId) {
        return { ok: false, reason: 'not-inside-target-model' }
      }
      const previousInterior = activeSandboxInterior
      cameraRig.setMode(previousInterior.mode)
      input?.setMode(previousInterior.mode)
      Object.assign(cameraRig, previousInterior.cameraState || {})
      const restored = input?.teleportPlayer?.(previousInterior.player)
      if (!restored) return { ok: false, reason: 'player-teleport-failed' }
      activeSandboxInterior = null
      refreshPlayerCameraAfterTeleport()
      return { ...result, targetModelId, transition: 'exited' }
    }

    if (result.statePatch) {
      const state = setSandboxModelState(targetModelId, result.statePatch)
      return state ? { ...result, targetModelId, state } : { ok: false, reason: 'state-update-failed' }
    }
    targetModel.updateWorldMatrix(true, true)
    markReferenceModelModified(targetModel)
    refreshSandboxModelSpatial(targetModel)
    invalidateShadowMap()
    requestFrame()
    return { ...result, targetModelId }
  }

  function setSandboxModelState(id, patch = {}) {
    const model = sandboxModels.get(String(id))
    if (!model || !patch || typeof patch !== 'object') return false
    const previous = { ...(model.userData.worldState || {}) }
    const next = { ...previous, ...patch }
    model.userData.worldState = next
    markReferenceModelModified(model)
    applyWorldStateBindings(model, next)
    applySandboxLightingState(model, next)
    // Door/hinge state can change movement collision without rebuilding the model.
    refreshSandboxModelSpatial(model)
    callbacks.onSandboxModelStateChange?.({ id: String(id), previous, state: next, patch: { ...patch } })
    invalidateShadowMap()
    requestFrame()
    return next
  }

  function setSandboxModelEnvironmentOverride(id, variable, value) {
    const model = sandboxModels.get(String(id))
    if (!model || typeof variable !== 'string' || !variable) return false
    model.userData.environmentOverrides = { ...(model.userData.environmentOverrides || {}), [variable]: value }
    markReferenceModelModified(model)
    applySandboxEnvironmentBindings(model)
    invalidateShadowMap()
    requestFrame()
    return true
  }

  function clearSandboxModelEnvironmentOverride(id, variable) {
    const model = sandboxModels.get(String(id))
    if (!model || typeof variable !== 'string' || !variable) return false
    const overrides = { ...(model.userData.environmentOverrides || {}) }
    if (!Object.prototype.hasOwnProperty.call(overrides, variable)) return false
    delete overrides[variable]
    model.userData.environmentOverrides = overrides
    markReferenceModelModified(model)
    applySandboxEnvironmentBindings(model)
    invalidateShadowMap()
    requestFrame()
    return true
  }

  function duplicateSandboxModel(id) {
    const source = sandboxModels.get(String(id))
    if (!source || sandboxPlacementState) return null
    const sourceAssetData = source.userData?.assetInstance === true && source.userData?.assetRef
      ? source.userData
      : null
    let copy
    if (source.userData?.referenceTreeProxy && source.userData.referenceTreeRecipe) {
      // 参考树逻辑代理无网格：复制时按需物化为普通完整树模型（副本不继承覆盖身份）。
      copy = createReferenceSceneFeatureModel({ ...source.userData.referenceTreeRecipe }, {})
      copy.position.copy(source.position)
      copy.rotation.copy(source.rotation)
      copy.scale.copy(source.scale)
    } else {
      // 动画模型从动画前静态基准重建副本，避免把当前动画姿态或控制器运行时节点烘焙进新模型。
      const baseline = modelAnimationRuntime.serializeModel(String(id))
      copy = clonePlacedSandboxModel(source, baseline)
      if (!baseline) copy.userData = { ...source.userData }
    }
    copy.position.x += 3
    copy.name = source.name + ' 副本'
    delete copy.userData.sandboxModelId
    // 副本是普通沙盒模型，不再继承底景覆盖身份、自动标记与入口元数据（副本必须是完整序列化模型）。
    for (const key of [
      'referenceFeatureId', 'referenceFeatureOverrideMode', 'referenceFeatureName', 'referenceFeaturePrompt',
      'referenceFeatureAuto', 'indoorEntrance', 'referenceTreeProxy', 'referenceTreeRecipe', 'referenceFeatureInfo',
    ]) {
      delete copy.userData[key]
    }
    if (sourceAssetData) {
      // 复制模型资产实例：副本共享同一 assetRef（快照不重复存几何），但拥有独立变换与实例级覆盖。
      const cloned = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
      copy.userData = {
        ...(copy.userData || {}),
        assetInstance: true,
        assetRef: cloned(sourceAssetData.assetRef),
        assetId: sourceAssetData.assetId,
        ...(sourceAssetData.assetType ? { assetType: sourceAssetData.assetType } : {}),
        assetInstanceOverrides: cloned(sourceAssetData.assetInstanceOverrides || {}),
        assetInstanceOverride: Boolean(sourceAssetData.assetInstanceOverride),
        ...(sourceAssetData.assetFeatureGeometry ? { assetFeatureGeometry: cloned(sourceAssetData.assetFeatureGeometry) } : {}),
        ...(sourceAssetData.assetRecipe ? { assetRecipe: cloned(sourceAssetData.assetRecipe) } : {}),
        ...(sourceAssetData.referenceTreeDimensions ? { referenceTreeDimensions: cloned(sourceAssetData.referenceTreeDimensions) } : {}),
      }
      if (source.userData?.referenceTreeProxy) {
        const dimensions = source.userData.referenceTreeDimensions
          || { crownRadiusM: Math.abs(source.scale.x) || 1, heightM: Math.abs(source.scale.y) || 1 }
        applyTreeInstanceColliderManifest(copy, dimensions)
      }
    }
    return addSandboxModel(copy, { name: copy.name, position: copy.position })
  }

  // ---- 参考校园底景建筑 -> 可编辑沙盒模型覆盖 ----
  function hasDisabledReferenceFeatureAncestor(object) {
    let node = object
    while (node && node !== campus) {
      if (node.userData?.referenceFeatureDisabled === true) return true
      node = node.parent
    }
    return false
  }

  function refreshCameraObstructionRoots() {
    if (!cameraRig?.setObstructionObjects) return
    const referenceModelRoots = []
    for (const entry of referenceFeatureOverrides.values()) {
      if (!referenceFeatureObstructionIds.has(entry.featureId)) continue
      const model = sandboxModels.get(entry.modelId)
      if (model) referenceModelRoots.push(model)
    }
    cameraRig.setObstructionObjects([...cameraObstacleRoots, ...loadedBuildingModels, ...referenceModelRoots])
  }

  function findReferenceFeatureOverrideByModelId(modelId) {
    const key = String(modelId ?? '')
    if (!key) return null
    for (const entry of referenceFeatureOverrides.values()) {
      if (entry.modelId === key) return entry
    }
    return null
  }

  function restoreReferenceFeatureOverride(featureId) {
    const fid = String(featureId ?? '')
    const entry = referenceFeatureOverrides.get(fid)
    if (!entry) return false
    // 参考沙盒预转换方案：原底景建筑节点永久隐藏、碰撞停用，由可编辑模型独占呈现，
    // 删除/替换模型时只解除覆盖记录，不把只读底景重新显示出来。
    const revealReferenceBackground = !isReferenceSandbox
    if (revealReferenceBackground) {
      for (const hidden of entry.hidden || []) {
        const object = hidden?.object
        if (!object) continue
        object.visible = hidden.previousVisible === true
        if (object.userData) delete object.userData.referenceFeatureDisabled
        referenceLod?.addRoot(object)
      }
      for (const item of entry.hiddenInstances || []) {
        const mesh = item?.mesh
        if (!mesh?.isInstancedMesh || !item.previousMatrix) continue
        mesh.setMatrixAt(item.instanceId, item.previousMatrix)
        mesh.instanceMatrix.needsUpdate = true
      }
      for (const obstacle of entry.disabledObstacles || []) {
        if (obstacle && obstacle.referenceFeatureDisabledBy === fid) {
          delete obstacle.disabled
          delete obstacle.referenceFeatureDisabledBy
        }
      }
      for (const root of entry.removedCameraRoots || []) {
        if (root && !cameraObstacleRoots.includes(root)) cameraObstacleRoots.push(root)
      }
      referenceFeatureObstructionIds.delete(fid)
    }
    referenceFeatureOverrides.delete(fid)
    if (!referenceBulkSeeding && ((entry.removedCameraRoots || []).length || isReferenceSandbox)) refreshCameraObstructionRoots()
    if (nearOutdoorBuildingId === fid) {
      nearOutdoorBuildingId = null
      callbacks.onIndoorPromptChange?.({ visible: false })
    }
    invalidateShadowMap()
    requestFrame()
    return true
  }

  function releaseReferenceFeatureOverrideForModel(modelId) {
    const entry = findReferenceFeatureOverrideByModelId(modelId)
    if (!entry) return false
    return restoreReferenceFeatureOverride(entry.featureId)
  }

  function applyReferenceFeatureOverride(featureId, modelId, meta = {}) {
    const fid = String(featureId ?? '').trim()
    const mid = String(modelId ?? '').trim()
    if (!fid || !mid) throw new Error('底景覆盖记录缺少 featureId 或 modelId')
    const model = sandboxModels.get(mid)
    if (!model) throw new Error('底景覆盖模型不存在：' + mid)
    const targets = collectFeatureTargets(fid, { includeDisabled: true })
    if (!targets.length) throw new Error('底景要素不存在或不可用：' + fid)
    if (referenceFeatureOverrides.has(fid)) restoreReferenceFeatureOverride(fid)

    const hidden = []
    const disabledObstacles = []
    const disabledObstacleSet = new Set()
    const removedCameraRoots = []
    for (const target of targets) {
      const referencedObstacles = Array.isArray(target.userData?.collisionObstacleRefs)
        ? target.userData.collisionObstacleRefs
        : (() => {
            const start = Number(target.userData?.collisionObstacleStart)
            const count = Number(target.userData?.collisionObstacleCount)
            if (!Number.isInteger(start) || !Number.isInteger(count) || count <= 0) return []
            return (collisionWorld?.obstacles || []).slice(start, start + count)
          })()
      for (const obstacle of referencedObstacles) {
        if (!obstacle || obstacle.disabled || disabledObstacleSet.has(obstacle)) continue
        obstacle.disabled = true
        obstacle.referenceFeatureDisabledBy = fid
        disabledObstacleSet.add(obstacle)
        disabledObstacles.push(obstacle)
      }
      hidden.push({ object: target, previousVisible: target.visible === true })
      target.visible = false
      target.userData = { ...(target.userData || {}), referenceFeatureDisabled: true }
      referenceLod?.removeRoot(target)
      if (cameraObstacleRoots.includes(target)) {
        cameraObstacleRoots = cameraObstacleRoots.filter(item => item !== target)
        removedCameraRoots.push(target)
        referenceFeatureObstructionIds.add(fid)
      }
    }
    // 首页参考底景的米制树是共享 InstancedMesh 的实例（树冠变体/树干/接触阴影），
    // 逐树 Feature 节点只是空节点：隐藏节点不会隐藏实例。这里把被覆盖要素对应的
    // 实例矩阵临时缩为 0，恢复覆盖时再还原。
    const hiddenInstances = []
    campus?.traverse(object => {
      if (!object?.isInstancedMesh) return
      const ids = object.userData?.instanceFeatureIds
      if (!Array.isArray(ids)) return
      ids.forEach((id, instanceId) => {
        if (String(id) !== fid) return
        const previousMatrix = new THREE.Matrix4()
        object.getMatrixAt(instanceId, previousMatrix)
        hiddenInstances.push({ mesh: object, instanceId, previousMatrix })
        object.setMatrixAt(instanceId, new THREE.Matrix4().makeScale(0, 0, 0))
        object.instanceMatrix.needsUpdate = true
      })
    })

    const mode = meta.mode === 'ai' ? 'ai' : 'converted'
    const info = campusFeatureInfoById.get(fid) || null
    const createdAt = meta.createdAt === null
      ? null
      : (typeof meta.createdAt === 'string' && meta.createdAt.trim() ? meta.createdAt.trim() : new Date().toISOString())
    const entry = {
      featureId: fid,
      modelId: mid,
      mode,
      name: typeof meta.name === 'string' && meta.name.trim() ? meta.name.trim() : (model.name || null),
      featureName: typeof meta.featureName === 'string' && meta.featureName.trim()
        ? meta.featureName.trim()
        : (info?.name || model.userData?.referenceFeatureName || fid),
      createdAt,
      hidden,
      hiddenInstances,
      disabledObstacles,
      removedCameraRoots,
    }
    referenceFeatureOverrides.set(fid, entry)
    const nextUserData = {
      ...(model.userData || {}),
      referenceFeatureId: fid,
      referenceFeatureOverrideMode: mode,
      referenceFeatureName: entry.featureName,
    }
    if (typeof meta.prompt === 'string' && meta.prompt.trim()) {
      nextUserData.referenceFeaturePrompt = meta.prompt.slice(0, 12000)
    }
    model.userData = nextUserData

    if (selectedFeatureId === fid) {
      restoreSelectionHighlight()
      callbacks.onObjectSelected?.(null)
      requestFrame()
    }
    if (nearOutdoorBuildingId === fid) {
      nearOutdoorBuildingId = null
      callbacks.onIndoorPromptChange?.({ visible: false })
    }
    if (!referenceBulkSeeding && (removedCameraRoots.length || referenceFeatureObstructionIds.has(fid))) refreshCameraObstructionRoots()
    invalidateShadowMap()
    requestFrame()
    return entry
  }

  function getReferenceFeatureOverrides() {
    return Array.from(referenceFeatureOverrides.values())
      .filter(entry => sandboxModels.has(entry.modelId))
      .map(entry => ({
        featureId: entry.featureId,
        modelId: entry.modelId,
        mode: entry.mode,
        name: entry.name,
        featureName: entry.featureName,
        createdAt: entry.createdAt,
      }))
  }

  function restoreReferenceFeatureOverrides(entries = []) {
    // 恢复 1667 个覆盖记录时避免每个条目都触发一次全量相机遮挡/快照刷新（O(n²)），结束后统一刷新一次。
    const previousBulkSeeding = referenceBulkSeeding
    referenceBulkSeeding = true
    let applied = 0
    try {
      for (const fid of Array.from(referenceFeatureOverrides.keys())) restoreReferenceFeatureOverride(fid)
      if (!Array.isArray(entries) || !entries.length) return 0
      for (const raw of entries) {
        const entry = normalizeReferenceFeatureOverrideEntry(raw)
        if (!entry || !sandboxModels.has(entry.modelId)) continue
        if (!collectFeatureTargets(entry.featureId, { includeDisabled: true }).length) continue
        try {
          applyReferenceFeatureOverride(entry.featureId, entry.modelId, entry)
          applied += 1
        } catch (error) {
          console.info('[ReferenceFeature] 忽略无法恢复的底景覆盖记录：' + entry.featureId + '（' + (error?.message || error) + '）')
        }
      }
      return applied
    } finally {
      referenceBulkSeeding = previousBulkSeeding
      if (!referenceBulkSeeding) refreshCameraObstructionRoots()
    }
  }

  function findAssetInstanceByFeatureId(featureId) {
    const fid = String(featureId ?? '').trim()
    if (!fid) return null
    for (const model of sandboxModels.values()) {
      if (String(model.userData?.referenceFeatureId ?? '') === fid) return model
      if (String(model.userData?.referenceFeatureInfo?.featureId ?? '') === fid) return model
    }
    return null
  }

  // 资产模式下不再有参考底景节点：由实例携带的只读要素几何/配方提供 AI 优化与建筑蓝图能力。
  function getAssetInstanceFeatureGeometry(featureId) {
    const fid = String(featureId ?? '').trim()
    const model = findAssetInstanceByFeatureId(fid)
    if (!model) return null
    const info = model.userData?.referenceFeatureInfo || campusFeatureInfoById.get(fid) || null
    const meta = model.userData?.assetFeatureGeometry || null
    let footprintLocal = Array.isArray(meta?.footprintLocal)
      ? meta.footprintLocal.map(point => ({ x: Number(point.x) || 0, z: Number(point.z) || 0 }))
      : []
    let size = meta?.size && typeof meta.size === 'object'
      ? {
          width: Number(meta.size.width) || 0,
          depth: Number(meta.size.depth) || 0,
          height: Number(meta.size.height) || 0,
          wallHeight: Number(meta.size.wallHeight) || Number(meta.size.height) || 0,
          floors: Number(meta.size.floors) || 1,
        }
      : null
    if (!footprintLocal.length) {
      try {
        model.updateWorldMatrix(true, true)
        const box = new THREE.Box3().setFromObject(model)
        if (!box.isEmpty()) {
          const center = box.getCenter(new THREE.Vector3())
          const halfX = Math.max(0.5, (box.max.x - box.min.x) / 2)
          const halfZ = Math.max(0.5, (box.max.z - box.min.z) / 2)
          const rotY = model.rotation?.y || 0
          const corners = [
            [-halfX, -halfZ], [halfX, -halfZ], [halfX, halfZ], [-halfX, halfZ],
          ].map(([x, z]) => {
            const cos = Math.cos(-rotY)
            const sin = Math.sin(-rotY)
            return { x: x * cos - z * sin, z: x * sin + z * cos }
          })
          footprintLocal = corners
          if (!size) {
            size = {
              width: box.max.x - box.min.x,
              depth: box.max.z - box.min.z,
              height: box.max.y - box.min.y,
              wallHeight: box.max.y - box.min.y,
              floors: 1,
            }
          }
        }
      } catch {
        // 忽略包围盒计算失败
      }
    }
    if (!footprintLocal.length) return null
    const center = {
      x: model.position.x,
      y: model.position.y || 0,
      z: model.position.z,
    }
    const xs = footprintLocal.map(point => point.x)
    const zs = footprintLocal.map(point => point.z)
    const width = Number(size?.width) || Math.max(0.01, Math.max(...xs) - Math.min(...xs))
    const depth = Number(size?.depth) || Math.max(0.01, Math.max(...zs) - Math.min(...zs))
    const height = Number(size?.height) || Math.max(0.01, new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()).y)
    const infoCopy = info ? JSON.parse(JSON.stringify(info)) : null
    return {
      featureId: fid,
      name: String(info?.name || model.userData?.referenceFeatureName || model.name || fid),
      buildingId: info?.featureType === 'building' ? fid : null,
      rotationY: model.rotation?.y || 0,
      center,
      footprintLocal,
      footprintWorld: footprintLocal.map(point => ({ x: center.x + point.x, z: center.z + point.z })),
      size: {
        width,
        depth,
        height,
        wallHeight: Number(size?.wallHeight) || height,
        floors: Number(size?.floors) || 1,
      },
      bounds: {
        minX: center.x + Math.min(...xs),
        maxX: center.x + Math.max(...xs),
        minY: 0,
        maxY: height,
        minZ: center.z + Math.min(...zs),
        maxZ: center.z + Math.max(...zs),
        top: height,
      },
      featureInfo: infoCopy,
      overriddenByModelId: String(model.userData?.sandboxModelId || ''),
      overrideMode: info?.mode === 'ai' || model.userData?.referenceFeatureOverrideMode === 'ai' ? 'ai' : 'converted',
      editableModelId: String(model.userData?.sandboxModelId || ''),
    }
  }

  function getReferenceFeatureGeometry(featureId) {
    const fid = String(featureId ?? '').trim()
    if (!fid) return null
    const targets = collectFeatureTargets(fid, { includeDisabled: true })
    if (!targets.length) return getAssetInstanceFeatureGeometry(fid)
    const info = campusFeatureInfoById.get(fid) || null
    const geometry = collectReferenceFeatureGeometry(targets, { featureId: fid, info })
    if (!geometry) return null
    const override = referenceFeatureOverrides.get(fid) || null
    geometry.overriddenByModelId = override?.modelId || null
    geometry.overrideMode = override?.mode || null
    geometry.editableModelId = override?.modelId || null
    return geometry
  }

  function getReferenceFeatureBuildingSource(featureId) {
    const fid = String(featureId ?? '').trim()
    if (!fid) return null
    const targets = collectFeatureTargets(fid, { includeDisabled: true })
    if (!targets.length) {
      const model = findAssetInstanceByFeatureId(fid)
      if (!model) return null
      const geometry = getAssetInstanceFeatureGeometry(fid)
      const recipe = model.userData?.assetRecipe || null
      const source = typeof model.userData?.proceduralModelSource === 'string' ? model.userData.proceduralModelSource : ''
      if (!geometry || !recipe?.footprint?.length || !source) return null
      return {
        featureId: fid,
        name: geometry.name,
        geometry,
        recipe,
        source,
        overriddenByModelId: String(model.userData?.sandboxModelId || ''),
        overrideMode: geometry.overrideMode,
      }
    }
    const info = campusFeatureInfoById.get(fid) || null
    const geometry = collectReferenceFeatureGeometry(targets, { featureId: fid, info })
    if (!geometry) return null
    const recipe = collectReferenceBuildingRecipe(targets, geometry, { featureId: fid, info })
    if (!recipe?.footprint?.length) return null
    const source = buildReferenceBuildingProceduralSource(recipe)
    const override = referenceFeatureOverrides.get(fid) || null
    return {
      featureId: fid,
      name: geometry.name,
      geometry,
      recipe,
      source,
      overriddenByModelId: override?.modelId || null,
      overrideMode: override?.mode || null,
    }
  }

  // ---- 参考校园全部空间要素进入沙盒即原生可编辑（批量预转换） ----
  function isReferenceBuildingFeatureInfo(info) {
    if (!info?.featureId) return false
    return info.featureType === 'building'
      || info.objectType === 'building'
      || String(info.typeLabel || '').startsWith('建筑')
  }

  function isReferenceTreeFeatureInfo(info) {
    return Boolean(info?.featureId && (info.objectType === 'tree' || info.featureType === 'tree'))
  }

  function isReferenceEditableFeatureInfo(info) {
    if (!info?.featureId) return false
    if (isReferenceBuildingFeatureInfo(info) || isReferenceTreeFeatureInfo(info)) return true
    return ['road', 'water', 'green', 'sports', 'plaza'].includes(info.featureType)
  }

  function referenceEditableModelId(featureId) {
    return 'ref_' + String(featureId)
  }

  function findAutoReferenceModelByFeature(featureId) {
    const fid = String(featureId ?? '')
    if (!fid) return null
    for (const model of sandboxModels.values()) {
      if (model.userData?.referenceFeatureAuto === true && String(model.userData?.referenceFeatureId ?? '') === fid) return model
    }
    return null
  }

  // ---- 1527 棵参考树的 InstancedMesh 代理渲染与逐棵逻辑模型同步 ----
  const treeProxyMatrixScratch = {
    local: new THREE.Matrix4(),
    tree: new THREE.Matrix4(),
    shadow: new THREE.Matrix4(),
    zero: new THREE.Matrix4().makeScale(0, 0, 0),
    origin: new THREE.Vector3(0, 0, 0),
    quaternion: new THREE.Quaternion(),
    scale: new THREE.Vector3(),
  }

  function computeTreeProxyMatrices(model, { tree, shadow }) {
    const dimensions = model?.userData?.treeVegetation || {}
    const crown = Math.max(0.5, Number(dimensions.crownRadiusM) || Number(model?.userData?.treeCrownRadiusM) || 3)
    const height = Math.max(1, Number(dimensions.heightM) || Number(model?.userData?.treeHeightM) || 8)
    model.updateMatrixWorld(true)
    // 新资产树使用规范化 1×1 基准几何 + 根节点实例缩放（crownRadius, height, crownRadius），
    // treeVegetation 中的基准尺寸为 1；旧参考树根节点缩放为 1，基准尺寸即真实冠幅/树高。
    // 接触阴影厚度保持世界 1 倍，不随实例高度缩放。
    const rootScaleY = Math.max(1e-4, Math.abs(Number(model.scale?.y) || 1))
    const scratch = treeProxyMatrixScratch
    scratch.scale.set(crown, height, crown)
    scratch.local.compose(scratch.origin, scratch.quaternion, scratch.scale)
    if (tree) tree.multiplyMatrices(model.matrixWorld, scratch.local)
    if (shadow) {
      scratch.scale.set(crown, 1 / rootScaleY, crown)
      scratch.local.compose(scratch.origin, scratch.quaternion, scratch.scale)
      shadow.multiplyMatrices(model.matrixWorld, scratch.local)
    }
  }

  function updateReferenceTreeBatchEntry(model, active = true) {
    const id = String(model?.userData?.sandboxModelId || '')
    const record = referenceTreeBatch.records.get(id)
    if (!record) return false
    record.active = active === true
    const zero = treeProxyMatrixScratch.zero
    const mesh = referenceTreeBatch.meshes[record.variant]
    const treeMatrix = treeProxyMatrixScratch.tree
    const shadowMatrix = treeProxyMatrixScratch.shadow
    computeTreeProxyMatrices(model, { tree: treeMatrix, shadow: shadowMatrix })
    if (mesh) {
      mesh.setMatrixAt(record.index, record.active ? treeMatrix : zero)
      mesh.instanceMatrix.needsUpdate = true
    }
    if (referenceTreeBatch.trunkMesh) {
      referenceTreeBatch.trunkMesh.setMatrixAt(record.trunkIndex, record.active ? treeMatrix : zero)
      referenceTreeBatch.trunkMesh.instanceMatrix.needsUpdate = true
    }
    if (referenceTreeBatch.shadowMesh) {
      referenceTreeBatch.shadowMesh.setMatrixAt(record.shadowIndex, record.active ? shadowMatrix : zero)
      referenceTreeBatch.shadowMesh.instanceMatrix.needsUpdate = true
    }
    return true
  }

  function syncReferenceTreeBatchModel(model) {
    if (!model?.userData?.referenceTreeProxy) return false
    const record = referenceTreeBatch.records.get(String(model.userData.sandboxModelId || ''))
    if (!record?.active) return false
    return updateReferenceTreeBatchEntry(model, true)
  }

  function deactivateReferenceTreeBatchModel(modelOrId) {
    const id = String(typeof modelOrId === 'string' ? modelOrId : modelOrId?.userData?.sandboxModelId || '')
    const record = referenceTreeBatch.records.get(id)
    if (!record?.active) return false
    record.active = false
    const zero = new THREE.Matrix4().makeScale(0, 0, 0)
    const mesh = referenceTreeBatch.meshes[record.variant]
    if (mesh) {
      mesh.setMatrixAt(record.index, zero)
      mesh.instanceMatrix.needsUpdate = true
    }
    if (referenceTreeBatch.trunkMesh) {
      referenceTreeBatch.trunkMesh.setMatrixAt(record.trunkIndex, zero)
      referenceTreeBatch.trunkMesh.instanceMatrix.needsUpdate = true
    }
    if (referenceTreeBatch.shadowMesh) {
      referenceTreeBatch.shadowMesh.setMatrixAt(record.shadowIndex, zero)
      referenceTreeBatch.shadowMesh.instanceMatrix.needsUpdate = true
    }
    return true
  }

  function activateReferenceTreeBatchModel(model) {
    if (!model?.userData?.referenceTreeProxy) return false
    const record = referenceTreeBatch.records.get(String(model.userData.sandboxModelId || ''))
    if (!record) return false
    return updateReferenceTreeBatchEntry(model, true)
  }

  function buildReferenceTreeBatch(treeModels) {
    if (!Array.isArray(treeModels) || !treeModels.length || !scene) return null
    const material = (color, extra) => new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0, flatShading: true, ...(extra || {}) })
    const treePalette = REFERENCE_CAMPUS_PALETTE.trees
    const palette = {
      // 与参考底景树实例一致：树冠白底 + instanceColor 逐棵按校园 Demo 树型色板着色，
      // 树干统一 Demo 树干色 #6e5641。
      treeCrown: material('#ffffff', { roughness: treePalette.crownRoughness }),
      treeTrunk: material(treePalette.trunk, { roughness: treePalette.trunkRoughness }),
      treeShadow: new THREE.MeshBasicMaterial({ color: '#40543b', transparent: true, opacity: 0.24, depthWrite: false }),
    }
    const geometries = [
      createMetricTreeCrownGeometry(THREE, 0),
      createMetricTreeCrownGeometry(THREE, 1),
    ]
    const trunkGeometry = createMetricTreeTrunkGeometry(THREE)
    const variantModelIds = [[], []]
    const shadowModelIds = []
    for (const model of treeModels) {
      const id = String(model.userData.sandboxModelId)
      const variant = Number(model.userData.referenceTreeVariant) % 2
      variantModelIds[variant].push(id)
      shadowModelIds.push(id)
    }
    const group = new THREE.Group()
    group.name = 'reference-editable-trees'
    group.userData.referenceTreeBatch = true
    referenceTreeBatch.records.clear()
    const instanceColor = new THREE.Color()
    let shadowCursor = 0
    for (let variant = 0; variant < 2; variant += 1) {
      const ids = variantModelIds[variant]
      const mesh = new THREE.InstancedMesh(geometries[variant], palette.treeCrown, Math.max(1, ids.length))
      mesh.count = ids.length
      mesh.name = 'reference-editable-trees-variant-' + variant
      mesh.userData.instanceModelIds = ids.slice()
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      ids.forEach((id, index) => {
        referenceTreeBatch.records.set(id, { variant, index, trunkIndex: shadowCursor, shadowIndex: shadowCursor, active: true })
        // 预转换树配方已按校园 Demo 取色；这里直接复用同一颜色作为实例色，保证代理与完整树模型一致。
        const recipe = sandboxModels.get(String(id))?.userData?.referenceTreeRecipe || null
        instanceColor.set(recipe?.crownColor || treePalette.palette.b[0])
        mesh.setColorAt(index, instanceColor)
        shadowCursor += 1
      })
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      referenceTreeBatch.meshes[variant] = mesh
      group.add(mesh)
    }
    const trunkMesh = new THREE.InstancedMesh(trunkGeometry, palette.treeTrunk, Math.max(1, shadowModelIds.length))
    trunkMesh.count = shadowModelIds.length
    trunkMesh.name = 'reference-editable-trees-trunk'
    trunkMesh.castShadow = true
    trunkMesh.receiveShadow = true
    trunkMesh.frustumCulled = false
    // 树干实例不参与拾取（由树冠实例映射回可编辑树模型）。
    trunkMesh.userData.selectionIgnore = true
    referenceTreeBatch.trunkMesh = trunkMesh
    const shadowGeometry = new THREE.BoxGeometry(2.4, 0.05, 2.1)
    shadowGeometry.translate(0, 0.04, 0)
    const shadowMesh = new THREE.InstancedMesh(shadowGeometry, palette.treeShadow, Math.max(1, shadowModelIds.length))
    shadowMesh.count = shadowModelIds.length
    shadowMesh.name = 'reference-editable-trees-shadow'
    shadowMesh.castShadow = false
    shadowMesh.receiveShadow = false
    shadowMesh.frustumCulled = false
    shadowMesh.userData.selectionIgnore = true
    referenceTreeBatch.shadowMesh = shadowMesh
    referenceTreeBatch.group = group
    referenceTreeBatch.variantModelIds = variantModelIds
    referenceTreeBatch.shadowModelIds = shadowModelIds
    referenceTreeBatch.materials = palette
    referenceTreeBatch.geometries = geometries
    referenceTreeBatch.trunkGeometry = trunkGeometry
    referenceTreeBatch.shadowGeometry = shadowGeometry
    group.add(trunkMesh, shadowMesh)
    scene.add(group)
    for (const model of treeModels) updateReferenceTreeBatchEntry(model, true)
    return group
  }

  function disposeReferenceTreeBatch() {
    if (referenceTreeBatch.group) {
      scene?.remove(referenceTreeBatch.group)
      referenceTreeBatch.group.traverse(object => {
        object.geometry?.dispose?.()
      })
      referenceTreeBatch.group = null
    }
    for (const geometry of referenceTreeBatch.geometries || []) geometry?.dispose?.()
    referenceTreeBatch.trunkGeometry?.dispose?.()
    referenceTreeBatch.shadowGeometry?.dispose?.()
    for (const mat of Object.values(referenceTreeBatch.materials || {})) mat?.dispose?.()
    referenceTreeBatch.meshes = [null, null]
    referenceTreeBatch.trunkMesh = null
    referenceTreeBatch.shadowMesh = null
    referenceTreeBatch.variantModelIds = [[], []]
    referenceTreeBatch.shadowModelIds = []
    referenceTreeBatch.records.clear()
    referenceTreeBatch.materials = null
    referenceTreeBatch.geometries = []
    referenceTreeBatch.trunkGeometry = null
    referenceTreeBatch.shadowGeometry = null
  }

  // 资产模式恢复/增删树实例后重建共享 InstancedMesh 批（1527 棵树仍只需少量 draw call）。
  function rebuildReferenceTreeBatch() {
    const treeModels = []
    for (const model of sandboxModels.values()) {
      if (model.userData?.referenceTreeProxy === true) treeModels.push(model)
    }
    disposeReferenceTreeBatch()
    if (!treeModels.length) return 0
    buildReferenceTreeBatch(treeModels)
    return treeModels.length
  }

  function notifySandboxModelsChange() {
    callbacks.onSandboxModelsChange?.(getSandboxModels())
  }

  function buildReferenceBuildingEditableModel(featureId, targets, geometry, info) {
    const fid = String(featureId ?? '').trim()
    const recipe = collectReferenceBuildingRecipe(targets, geometry, { featureId: fid, info })
    if (!recipe?.footprint?.length) throw new Error('该底景建筑缺少可用的程序化重建参数：' + fid)
    const model = createReferenceBuildingModel(recipe)
    const featureName = String(info?.name || geometry.name || fid)
    const parameters = Array.isArray(model.userData?.proceduralModelParameters) ? model.userData.proceduralModelParameters : []
    const parts = Array.isArray(model.userData?.proceduralModelParts) ? model.userData.proceduralModelParts : []
    const manifest = model.userData?.proceduralModelCapabilityManifest && typeof model.userData.proceduralModelCapabilityManifest === 'object'
      ? model.userData.proceduralModelCapabilityManifest
      : { version: 1, parameters, capabilities: {} }
    const source = model.userData?.proceduralModelSource || buildReferenceBuildingProceduralSource(recipe)
    const footprint = {
      mode: 'area',
      points: (geometry.footprintLocal || []).map(point => ({ x: point.x, z: point.z })),
    }
    const prompt = buildReferenceFeatureBasePrompt(geometry)
    const entranceSource = targets.find(target => target.userData?.indoorEntrance) || null
    const indoorEntrance = entranceSource?.userData?.indoorEntrance
      ? { ...entranceSource.userData.indoorEntrance }
      : null
    model.name = featureName
    model.userData = {
      ...(model.userData || {}),
      assetName: featureName,
      proceduralModelSource: source,
      proceduralModelParameters: parameters,
      proceduralModelParts: parts,
      proceduralModelEnvironmentBindings: Array.isArray(model.userData?.proceduralModelEnvironmentBindings)
        ? model.userData.proceduralModelEnvironmentBindings : [],
      proceduralModelCapabilityManifest: manifest,
      proceduralModelParameterValues: model.userData?.proceduralModelParameterValues || {},
      proceduralModelCapabilityControlDocument: model.userData?.proceduralModelCapabilityControlDocument
        || createCapabilityControlDocument({ manifest }),
      proceduralModelConfig: {
        protocol: 'threejs-procedural-v1',
        generator: 'reference-campus-building-auto',
        objectType: '独立 3D 模型',
        visualStyle: 'stylized',
        prompt,
        generatedAt: new Date().toISOString(),
        sourceFeatureId: fid,
        sourceFeatureName: featureName,
        footprint,
      },
      sandboxFootprintPolygon: footprint,
      sandboxFootprintFit: {
        mode: 'area',
        width: geometry.size?.width || 0,
        depth: geometry.size?.depth || 0,
        scaleX: 1,
        scaleZ: 1,
      },
      referenceFeatureAuto: true,
      ...(indoorEntrance ? { indoorEntrance } : {}),
      interactionRadius: Number(model.userData?.interactionRadius) || 4.5,
    }
    const collisionReport = analyzeModelCollisionCompleteness(model)
    model.userData.proceduralModelCollisionAnalysis = collisionReport
    if (collisionReport.status !== 'complete') {
      throw new Error('参考建筑程序化模型碰撞声明未通过完整性检查（' + collisionReport.summary.blockingIssueCount + ' 项阻断问题）')
    }
    return { model, geometry, recipe, featureName, info, prompt }
  }

  function ensureReferenceSceneFeatureSource(model) {
    if (!model?.userData) return false
    if (typeof model.userData.proceduralModelSource === 'string' && model.userData.proceduralModelSource.trim()) return true
    const recipe = model.userData.referenceTreeRecipe
    if (!recipe) return false
    model.userData.proceduralModelSource = buildReferenceSceneFeatureProceduralSource(recipe)
    return true
  }

  function buildReferenceSceneEditableModel(featureId, geometry, info) {
    const fid = String(featureId ?? '').trim()
    if (isReferenceTreeFeatureInfo(info)) {
      const feature = referenceFeatureCollectionById.get(fid)
      if (!feature) throw new Error('找不到参考树木数据：' + fid)
      const index = referenceObjectIndexById.has(fid) ? referenceObjectIndexById.get(fid) : 0
      const recipe = buildReferenceTreeRecipe(feature, info, { transform: datasetWorldTransform, index })
      const model = createReferenceSceneFeatureModel(recipe, {}, { treeProxy: true, lazySource: true })
      const featureName = String(info?.name || recipe.name || fid)
      const collisionReport = analyzeModelCollisionCompleteness(model)
      model.userData.proceduralModelCollisionAnalysis = collisionReport
      if (collisionReport.status !== 'complete') {
        throw new Error('参考树木程序化模型碰撞声明未通过完整性检查（' + collisionReport.summary.blockingIssueCount + ' 项阻断问题）')
      }
      return { model, geometry, recipe, featureName, info, prompt: model.userData.proceduralModelConfig?.prompt || '' }
    }
    const feature = referenceFeatureCollectionById.get(fid)
    if (!feature) throw new Error('找不到参考场景要素数据：' + fid)
    const recipe = buildReferenceSceneFeatureRecipe(feature, info, {
      transform: datasetWorldTransform,
      center: geometry.center,
      index: referenceObjectIndexById.get(fid) ?? 0,
    })
    if (!recipe) throw new Error('该参考要素类型暂不支持可编辑模型：' + fid)
    const model = createReferenceSceneFeatureModel(recipe, {})
    const featureName = String(info?.name || recipe.name || fid)
    model.name = featureName
    model.userData.assetName = featureName
    model.userData.sandboxFootprintFit = {
      mode: 'area',
      width: geometry.size?.width || recipe.width || 0,
      depth: geometry.size?.depth || recipe.depth || 0,
      scaleX: 1,
      scaleZ: 1,
    }
    const collisionReport = analyzeModelCollisionCompleteness(model)
    model.userData.proceduralModelCollisionAnalysis = collisionReport
    if (collisionReport.status !== 'complete') {
      throw new Error('参考要素程序化模型碰撞声明未通过完整性检查（' + collisionReport.summary.blockingIssueCount + ' 项阻断问题）')
    }
    return { model, geometry, recipe, featureName, info, prompt: model.userData.proceduralModelConfig?.prompt || '' }
  }

  function buildReferenceEditableModelForFeature(featureId) {
    const fid = String(featureId ?? '').trim()
    const targets = collectFeatureTargets(fid, { includeDisabled: true })
    if (!targets.length) throw new Error('底景要素不存在或不可用：' + fid)
    const info = campusFeatureInfoById.get(fid) || null
    const geometry = collectReferenceFeatureGeometry(targets, { featureId: fid, info })
    if (!geometry?.footprintLocal?.length) throw new Error('底景要素缺少有效占地：' + fid)
    if (isReferenceBuildingFeatureInfo(info)) return buildReferenceBuildingEditableModel(fid, targets, geometry, info)
    return buildReferenceSceneEditableModel(fid, geometry, info)
  }

  /**
   * 树的逻辑模型默认仅由 InstancedMesh 代理渲染；打开“编辑模型”/复制前按需物化为真实 Mesh 模型，
   * 仍保留未修改标记（取消编辑后轻量快照不膨胀）。其他类型模型本来就是完整网格。
   */
  function materializeReferenceAutoModel(id) {
    const key = String(id ?? '')
    const model = sandboxModels.get(key)
    if (!model) return null
    if (!model.userData?.referenceTreeProxy) return { id: key, materialized: false, model }
    const recipe = model.userData.referenceTreeRecipe
    if (!recipe) return null
    const wasAuto = model.userData.referenceFeatureAuto === true
    const wasAssetInstance = model.userData?.assetInstance === true
    const fullModel = createReferenceSceneFeatureModel({ ...recipe }, {})
    fullModel.name = model.name
    const preservedKeys = [
      'referenceFeatureId', 'referenceFeatureOverrideMode', 'referenceFeatureName', 'referenceFeaturePrompt',
      'referenceFeatureAuto', 'indoorEntrance', 'worldState', 'environmentOverrides', 'proceduralModelChatHistory',
      'assetRef', 'assetId', 'assetType', 'assetInstance', 'assetInstanceOverrides', 'assetInstanceOverride',
      'referenceFeatureInfo', 'assetFeatureGeometry', 'assetRecipe', 'referenceTreeDimensions',
    ]
    for (const preservedKey of preservedKeys) {
      if (model.userData?.[preservedKey] !== undefined) {
        const value = model.userData[preservedKey]
        fullModel.userData[preservedKey] = value && typeof value === 'object'
          ? JSON.parse(JSON.stringify(value))
          : value
      }
    }
    delete fullModel.userData.referenceTreeProxy
    delete fullModel.userData.referenceTreeRecipe
    deactivateReferenceTreeBatchModel(model)
    const replaced = replaceSandboxModel(key, fullModel, {
      name: model.name,
      transform: {
        position: { x: model.position.x, y: model.position.y, z: model.position.z },
        rotation: { x: model.rotation.x, y: model.rotation.y, z: model.rotation.z },
        scale: { x: model.scale.x, y: model.scale.y, z: model.scale.z },
      },
      preserveReferenceAuto: wasAuto,
      preserveAssetInstance: wasAssetInstance,
    })
    if (!replaced) {
      activateReferenceTreeBatchModel(model)
      return null
    }
    const next = sandboxModels.get(key)
    if (wasAuto && next) next.userData.referenceFeatureAuto = true
    if (wasAssetInstance && next) {
      const dimensions = next.userData.referenceTreeDimensions
        || { crownRadiusM: Math.abs(next.scale.x) || 1, heightM: Math.abs(next.scale.y) || 1 }
      applyTreeInstanceColliderManifest(next, dimensions)
      refreshSandboxModelSpatial(next)
    }
    return { id: key, materialized: true, model: next || fullModel }
  }

  function restoreReferenceFeatureModel(descriptor = {}) {
    if (!isReferenceSandbox) return null
    const fid = String(descriptor.featureId ?? '').trim()
    if (!fid) return null
    const info = campusFeatureInfoById.get(fid) || null
    if (!isReferenceEditableFeatureInfo(info)) return null
    const desiredId = String(descriptor.id || referenceEditableModelId(fid))
    const existing = sandboxModels.get(desiredId) || findAutoReferenceModelByFeature(fid)
    if (existing) {
      existing.userData.referenceFeatureAuto = true
      activateReferenceTreeBatchModel(existing)
      return { id: String(existing.userData.sandboxModelId), name: existing.name, featureId: fid, mode: existing.userData.referenceFeatureOverrideMode || 'converted', reused: true }
    }
    try {
      const built = buildReferenceEditableModelForFeature(fid)
      const attached = attachModelToReferenceFeature(fid, built.model, {
        id: desiredId,
        mode: descriptor.mode === 'ai' ? 'ai' : 'converted',
        align: false,
        name: descriptor.name || built.featureName,
        featureName: descriptor.featureName || built.featureName,
        prompt: built.prompt,
        createdAt: descriptor.createdAt === undefined ? null : descriptor.createdAt,
        select: false,
        auto: true,
        deferCallback: referenceBulkSeeding,
      })
      const restored = attached?.id ? sandboxModels.get(attached.id) : null
      if (restored?.userData?.referenceTreeProxy) activateReferenceTreeBatchModel(restored)
      return attached
    } catch (error) {
      console.info('[ReferenceCampus] 重建参考要素模型失败：' + fid + '（' + (error?.message || error) + '）')
      return null
    }
  }

  function getReferenceFeatureAutoModelIds() {
    const ids = []
    for (const [id, model] of sandboxModels) {
      if (model.userData?.referenceFeatureAuto === true) ids.push(String(id))
    }
    return ids
  }

  function initializeReferenceEditableFeatures() {
    if (!isReferenceSandbox || referenceEditableFeaturesInitialized) return referenceEditableFeaturesSummary
    referenceEditableFeaturesInitialized = true
    referenceBulkSeeding = true
    const summary = {
      total: 0,
      created: 0,
      failed: 0,
      byType: { building: 0, road: 0, water: 0, green: 0, sports: 0, plaza: 0, tree: 0 },
      errors: [],
    }
    const features = Array.isArray(options.featureCollection?.features) ? options.featureCollection.features : []
    referenceFeatureCollectionById = new Map(features.map(feature => [String(feature.id), feature]))
    referenceSpatialLayersCache = referenceSpatialLayersCache
      || createCampusSceneRenderData(options.featureCollection || undefined).layers
    referenceObjectIndexById.clear()
    ;(referenceSpatialLayersCache?.objects || []).forEach((item, index) => {
      if (item?.id !== undefined && item?.id !== null) referenceObjectIndexById.set(String(item.id), index)
    })
    referenceFeatureTargetsCache = buildReferenceFeatureTargetsCache()
    // 原底景树的共享 InstancedMesh（树冠变体 + 树干 + 接触阴影）由逐树逻辑模型 + 新的可编辑树实例批替代，避免两套并存。
    campus?.traverse(object => {
      if (object.isInstancedMesh && Array.isArray(object.userData?.instanceFeatureIds) && object.userData.instanceFeatureIds.length) {
        object.visible = false
        object.userData.selectionIgnore = true
        object.userData.referenceFeatureDisabled = true
      } else if (object.name === 'metric-tree-trunk-instances' || object.name === 'metric-tree-shadow-instances') {
        object.visible = false
        object.userData.selectionIgnore = true
        object.userData.referenceFeatureDisabled = true
      }
    })

    const treeModels = []
    for (const [fid, info] of campusFeatureInfoById) {
      if (!isReferenceEditableFeatureInfo(info)) continue
      summary.total += 1
      try {
        const built = buildReferenceEditableModelForFeature(fid)
        const attached = attachModelToReferenceFeature(fid, built.model, {
          id: referenceEditableModelId(fid),
          mode: 'converted',
          align: false,
          name: built.featureName,
          featureName: built.featureName,
          prompt: built.prompt,
          createdAt: null,
          select: false,
          auto: true,
          deferCallback: true,
        })
        const model = attached?.id ? sandboxModels.get(attached.id) : null
        if (model?.userData?.referenceTreeProxy) treeModels.push(model)
        summary.created += 1
        const typeKey = isReferenceBuildingFeatureInfo(info) ? 'building'
          : isReferenceTreeFeatureInfo(info) ? 'tree' : info.featureType
        if (Object.prototype.hasOwnProperty.call(summary.byType, typeKey)) summary.byType[typeKey] += 1
      } catch (error) {
        summary.failed += 1
        summary.errors.push({ featureId: fid, message: error?.message || String(error) })
      }
    }
    buildReferenceTreeBatch(treeModels)
    referenceEditableFeaturesSummary = summary
    referenceBulkSeeding = false
    refreshCameraObstructionRoots()
    callbacks.onSandboxModelsChange?.(getSandboxModels())
    callbacks.onReferenceEditableFeaturesReady?.({
      total: summary.total,
      created: summary.created,
      failed: summary.failed,
      byType: { ...summary.byType },
      errors: summary.errors.map(item => ({ ...item })),
    })
    if (summary.failed > 0) {
      console.info('[ReferenceCampus] 部分参考要素预转换失败，已保留原底景：', summary.errors)
    }
    return referenceEditableFeaturesSummary
  }

  /**
   * 把已构建好的模型（参考建筑程序化模型或 AI 优化模型）绑定到参考建筑：
   * 对齐到建筑原位置/朝向/占地/高度，隐藏原底景并停用其碰撞/遮挡/入口，注册为普通沙盒模型。
   */
  // 资产模式下把 AI 优化/重做的模型替换到已有要素实例上：保留实例 id 与共享 assetRef，
  // 把新几何记录为实例级 override（不影响共享资产与其他实例）。
  function attachAssetInstanceModelForFeature(fid, model, options = {}) {
    const existing = findAssetInstanceByFeatureId(fid)
    if (!existing) throw new Error('底景建筑不存在或已被移除')
    const existingId = String(existing.userData?.sandboxModelId || '')
    const geometry = getAssetInstanceFeatureGeometry(fid)
    if (!geometry?.footprintLocal?.length) throw new Error('底景建筑缺少有效占地，无法对齐模型')
    const info = existing.userData?.referenceFeatureInfo || campusFeatureInfoById.get(fid) || null
    const featureType = info?.featureType || existing.userData?.referenceFeatureInfo?.featureType || ''
    const recipe = existing.userData?.assetRecipe || null
    const mode = options.mode === 'ai' ? 'ai' : 'converted'
    const shouldAlign = options.align === true || (options.align !== false && mode === 'ai')
    let alignment = null
    if (shouldAlign) {
      alignment = alignGeneratedModelToReference(model, geometry, { mode: options.footprintMode || 'area' })
      if (!alignment) throw new Error('模型没有可与底景建筑对齐的可见几何')
    }
    if (featureType === 'water' && recipe) {
      const manifest = model.userData?.proceduralModelCapabilityManifest && typeof model.userData.proceduralModelCapabilityManifest === 'object'
        ? model.userData.proceduralModelCapabilityManifest : { version: 1, parameters: [], capabilities: {} }
      const spatial = manifest.capabilities?.spatial && typeof manifest.capabilities.spatial === 'object'
        ? manifest.capabilities.spatial : {}
      if (!Array.isArray(spatial.polygonColliders) || !spatial.polygonColliders.length) {
        const polygonColliders = buildReferenceSceneFeaturePolygonColliders(recipe)
        if (polygonColliders.length) {
          model.userData = {
            ...(model.userData || {}),
            proceduralModelCapabilityManifest: {
              ...manifest,
              capabilities: { ...(manifest.capabilities || {}), spatial: { ...spatial, polygonColliders } },
            },
          }
        }
      }
    }
    if (featureType === 'road' && !model.userData?.proceduralRoad && recipe) {
      const template = createReferenceSceneFeatureModel(recipe, {})
      model.userData = {
        ...(model.userData || {}),
        proceduralRoad: template.userData.proceduralRoad,
        builtinAssetRef: template.userData.builtinAssetRef,
        referenceRoadIsBridge: template.userData.referenceRoadIsBridge === true,
      }
      template.traverse(object => {
        object.geometry?.dispose?.()
        if (Array.isArray(object.material)) object.material.forEach(material => material?.dispose?.())
        else object.material?.dispose?.()
      })
    }
    const centerX = Number(geometry.center?.x) || 0
    const centerZ = Number(geometry.center?.z) || 0
    const rotationY = Number(geometry.rotationY) || 0
    model.position.set(centerX, 0, centerZ)
    model.rotation.set(0, rotationY, 0)
    if (mode === 'converted' && !shouldAlign) model.scale.set(1, 1, 1)
    model.updateMatrixWorld(true)
    const featureName = String(options.featureName || geometry.name || info?.name || fid)
    const fallbackSuffix = mode === 'ai' ? '（AI 优化）' : '（可编辑）'
    const modelName = String(options.name || model.name || (featureName + fallbackSuffix))
    model.name = modelName
    model.userData = {
      ...(model.userData || {}),
      assetName: model.userData?.assetName || modelName,
      referenceFeatureId: fid,
      referenceFeatureOverrideMode: mode,
      referenceFeatureName: featureName,
      ...(info ? { referenceFeatureInfo: JSON.parse(JSON.stringify(info)) } : {}),
      ...(existing.userData?.indoorEntrance
        ? { indoorEntrance: JSON.parse(JSON.stringify(existing.userData.indoorEntrance)) }
        : {}),
      ...(typeof options.prompt === 'string' && options.prompt.trim()
        ? { referenceFeaturePrompt: options.prompt.slice(0, 12000) }
        : {}),
    }
    const replaced = replaceSandboxModel(existingId, model, {
      name: modelName,
      transform: {
        position: { x: centerX, y: 0, z: centerZ },
        rotation: { x: 0, y: rotationY, z: 0 },
        scale: { x: model.scale.x, y: model.scale.y, z: model.scale.z },
      },
    })
    if (!replaced) throw new Error('模型替换失败，原实例保持不变')
    if (options.select !== false) selectSandboxModel(existingId)
    return {
      id: existingId,
      name: modelName,
      featureId: fid,
      mode,
      geometry,
      alignment,
      replacedModelId: existingId,
    }
  }

  function attachModelToReferenceFeature(featureId, model, options = {}) {
    const fid = String(featureId ?? '').trim()
    if (!fid) throw new Error('缺少底景要素 ID')
    if (!model?.isObject3D) throw new Error('模型实例无效')
    if (model.parent) throw new Error('模型实例已挂载到其他对象，无法替换底景建筑')
    const targets = collectFeatureTargets(fid, { includeDisabled: true })
    if (!targets.length) return attachAssetInstanceModelForFeature(fid, model, options)
    const info = campusFeatureInfoById.get(fid) || null
    const geometry = collectReferenceFeatureGeometry(targets, { featureId: fid, info })
    if (!geometry?.footprintLocal?.length) throw new Error('底景建筑缺少有效占地，无法对齐模型')
    const mode = options.mode === 'ai' ? 'ai' : 'converted'
    const shouldAlign = options.align === true || (options.align !== false && mode === 'ai')
    let alignment = null
    if (shouldAlign) {
      alignment = alignGeneratedModelToReference(model, geometry, { mode: options.footprintMode || 'area' })
      if (!alignment) throw new Error('模型没有可与底景建筑对齐的可见几何')
    }
    const centerX = Number(geometry.center?.x) || 0
    const centerZ = Number(geometry.center?.z) || 0
    const rotationY = Number(geometry.rotationY) || 0
    // AI 优化/重做生成的新模型：为水体保留多边形碰撞（含岛洞），为道路保留端点编辑元数据。
    if (info?.featureType === 'water') {
      const manifest = model.userData?.proceduralModelCapabilityManifest && typeof model.userData.proceduralModelCapabilityManifest === 'object'
        ? model.userData.proceduralModelCapabilityManifest : { version: 1, parameters: [], capabilities: {} }
      const spatial = manifest.capabilities?.spatial && typeof manifest.capabilities.spatial === 'object'
        ? manifest.capabilities.spatial : {}
      if (!Array.isArray(spatial.polygonColliders) || !spatial.polygonColliders.length) {
        const feature = referenceFeatureCollectionById.get(fid)
        const recipe = feature ? buildReferenceAreaRecipe(feature, info, { transform: datasetWorldTransform, center: geometry.center }) : null
        const polygonColliders = recipe ? buildReferenceSceneFeaturePolygonColliders(recipe) : []
        if (polygonColliders.length) {
          model.userData = {
            ...(model.userData || {}),
            proceduralModelCapabilityManifest: {
              ...manifest,
              capabilities: { ...(manifest.capabilities || {}), spatial: { ...spatial, polygonColliders } },
            },
          }
        }
      }
    }
    if (info?.featureType === 'road' && !model.userData?.proceduralRoad) {
      const feature = referenceFeatureCollectionById.get(fid)
      if (feature) {
        const recipe = buildReferenceRoadRecipe(feature, info, { transform: datasetWorldTransform, center: geometry.center })
        const template = createReferenceSceneFeatureModel(recipe, {})
        model.userData = {
          ...(model.userData || {}),
          proceduralRoad: template.userData.proceduralRoad,
          builtinAssetRef: template.userData.builtinAssetRef,
          referenceRoadIsBridge: template.userData.referenceRoadIsBridge === true,
        }
        template.traverse(object => {
          object.geometry?.dispose?.()
          if (Array.isArray(object.material)) object.material.forEach(material => material?.dispose?.())
          else object.material?.dispose?.()
        })
      }
    }
    model.position.set(centerX, 0, centerZ)
    model.rotation.set(0, rotationY, 0)
    if (mode === 'converted' && !shouldAlign) model.scale.set(1, 1, 1)
    model.updateMatrixWorld(true)

    const existing = referenceFeatureOverrides.get(fid) || null
    const previousModelId = existing?.modelId || null
    if (previousModelId && sandboxModels.has(previousModelId)) {
      if (!removeSandboxModel(previousModelId)) throw new Error('旧覆盖模型无法移除，底景保持不变')
    } else if (referenceFeatureOverrides.has(fid)) {
      restoreReferenceFeatureOverride(fid)
    }

    const featureName = String(options.featureName || geometry.name || info?.name || fid)
    const fallbackSuffix = mode === 'ai' ? '（AI 优化）' : '（可编辑）'
    const modelName = String(options.name || model.name || (featureName + fallbackSuffix))
    const entranceSource = targets.find(target => target.userData?.indoorEntrance) || null
    const indoorEntrance = model.userData?.indoorEntrance
      ? { ...model.userData.indoorEntrance }
      : (entranceSource?.userData?.indoorEntrance ? { ...entranceSource.userData.indoorEntrance } : null)
    model.name = modelName
    model.userData = {
      ...(model.userData || {}),
      assetName: model.userData?.assetName || modelName,
      referenceFeatureId: fid,
      referenceFeatureOverrideMode: mode,
      referenceFeatureName: featureName,
      ...(info?.featureType === 'road' ? { referenceSceneFeatureKind: 'road' } : {}),
      ...(options.auto === true ? { referenceFeatureAuto: true } : {}),
      ...(indoorEntrance ? { indoorEntrance } : {}),
      ...(typeof options.prompt === 'string' && options.prompt.trim()
        ? { referenceFeaturePrompt: options.prompt.slice(0, 12000) }
        : {}),
    }
    if (options.auto !== true) delete model.userData.referenceFeatureAuto
    const newId = addSandboxModel(model, {
      id: options.id ? String(options.id) : undefined,
      name: modelName,
      position: { x: centerX, y: 0, z: centerZ },
      select: false,
      deferCallback: options.deferCallback === true,
    })
    try {
      applyReferenceFeatureOverride(fid, newId, {
        mode,
        name: modelName,
        featureName,
        prompt: options.prompt,
        createdAt: options.createdAt === undefined ? undefined : options.createdAt,
      })
      if (options.select !== false) selectSandboxModel(newId)
    } catch (error) {
      removeSandboxModel(newId)
      throw error
    }
    return {
      id: newId,
      name: modelName,
      featureId: fid,
      mode,
      geometry,
      alignment,
      replacedModelId: previousModelId && previousModelId !== newId ? previousModelId : null,
    }
  }

  // 静态校园保留阴影贴图；只有场景几何变化时才重算，不随相机交互重复执行 shadow pass。
  function invalidateShadowMap() {
    if (shadowSystem) return shadowSystem.invalidateStatic()
    if (!renderer || !renderer.shadowMap.enabled) return false
    renderer.shadowMap.needsUpdate = true
    return true
  }

  function invalidateDynamicShadowMap() {
    // A/B 测试只跳过动态阴影失效；正式模式完全沿用 Three.js 原生更新语义。
    if (staticShadowTestEnabled) return false
    if (shadowSystem) return shadowSystem.invalidateDynamic()
    if (!renderer || !renderer.shadowMap.enabled) return false
    renderer.shadowMap.needsUpdate = true
    return true
  }

  function applyDirectionalLightPosition(direction) {
    if (!directionalLight) return
    const dirX = Number(direction?.[0] ?? direction?.x) || 0
    const dirY = Number(direction?.[1] ?? direction?.y) || 0
    const dirZ = Number(direction?.[2] ?? direction?.z) || 0
    const rig = directionalLightRig
    directionalLight.position.set(
      rig.centerX + dirX * rig.lightDistance,
      dirY * rig.lightDistance,
      rig.centerZ + dirZ * rig.lightDistance,
    )
    if (directionalLight.target) {
      directionalLight.target.position.set(rig.centerX, 0, rig.centerZ)
      directionalLight.target.updateMatrixWorld()
    }
  }

  function createDirectionalLightRig(centerX, centerZ, halfExtent) {
    const shadowHalfExtent = Math.max(20, Math.ceil(halfExtent))
    const lightDistance = Math.max(shadowHalfExtent * 1.6, shadowHalfExtent + 180)
    return {
      centerX,
      centerZ,
      lightDistance,
      shadowHalfExtent,
      shadowFar: lightDistance + shadowHalfExtent * 1.5 + 100,
      shadowNear: 0.5,
    }
  }

  function applyDirectionalLightRig(rig, direction = directionalLightDirection) {
    directionalLightRig = rig
    if (!directionalLight) return
    const shadowCamera = directionalLight.shadow.camera
    const half = rig.shadowHalfExtent
    shadowCamera.left = -half
    shadowCamera.right = half
    shadowCamera.top = half
    shadowCamera.bottom = -half
    shadowCamera.near = rig.shadowNear
    shadowCamera.far = rig.shadowFar
    shadowCamera.updateProjectionMatrix()
    // bias/normalBias 随阴影贴图 texel 与深度范围自适应，避免大范围时阴影痤疮、近景时阴影飘移。
    const texel = (2 * half) / 2048
    directionalLight.shadow.normalBias = Math.max(0.025, texel * 0.6)
    directionalLight.shadow.bias = -Math.max(0.00015, rig.shadowFar * 2.4e-7)
    applyDirectionalLightPosition(direction)
  }

  // 米制参考场景阴影取景：总览覆盖整座校园（只在模式切换时更新）；跟随/第一人称贴合玩家并按 texel 对齐。
  function updateShadowRigForView() {
    if (!isMetricReference || !directionalLight || !overviewShadowRig || indoorGroup) return false
    let nextRig
    if (cameraRig?.mode === 'overview' || !cameraRig?.player) {
      nextRig = overviewShadowRig
    } else {
      const half = FOLLOW_SHADOW_HALF_EXTENT
      const texel = (2 * half) / 2048
      const centerX = Math.round(cameraRig.player.x / texel) * texel
      const centerZ = Math.round(cameraRig.player.z / texel) * texel
      nextRig = createDirectionalLightRig(centerX, centerZ, half)
    }
    const current = directionalLightRig
    if (current.centerX === nextRig.centerX && current.centerZ === nextRig.centerZ
      && current.shadowHalfExtent === nextRig.shadowHalfExtent
      && current.lightDistance === nextRig.lightDistance) {
      return false
    }
    applyDirectionalLightRig(nextRig, directionalLightDirection)
    return true
  }

  function setEnvironment(config = {}) {
    const requestedTime = config.time === undefined
      ? (config.timeOfDay === 'night' ? 22 : config.timeOfDay === 'day' ? 14 : environmentConfig.time)
      : Number(config.time)
    const time = Number.isFinite(requestedTime) ? Math.max(0, Math.min(24, requestedTime)) : environmentConfig.time
    const solar = getVirtualSunState(time)
    const timeOfDay = solar.isNight ? 'night' : 'day'
    const weather = ['clear', 'rain'].includes(config.weather) ? config.weather : environmentConfig.weather
    const windValue = config.wind === undefined ? environmentConfig.wind : Number(config.wind)
    const wind = Number.isFinite(windValue) ? Math.max(0, Math.min(1, windValue)) : environmentConfig.wind
    const artificialLightingEnabled = config.artificialLightingEnabled === undefined
      ? environmentConfig.artificialLightingEnabled
      : Boolean(config.artificialLightingEnabled)
    const requestedWindDirection = config.windDirection
      ?? (typeof config.wind === 'object' ? config.wind?.direction : undefined)
      ?? environmentConfig.windDirection
    const windDirection = createSandboxEnvironmentSnapshot(
      { windDirection: requestedWindDirection },
      { windDirection: environmentConfig.windDirection },
    ).wind.direction
    environmentConfig = { time, timeOfDay, weather, wind, windDirection, artificialLightingEnabled }
    for (const model of sandboxModels.values()) applySandboxEnvironmentBindings(model)
    if (sandboxPlacementState?.model) applySandboxEnvironmentBindings(sandboxPlacementState.model)
    if (!scene) return { ...environmentConfig }

    const night = solar.isNight
    const rainy = weather === 'rain'
    const nightSky = new THREE.Color('#111d31')
    const dawnSky = new THREE.Color('#e4a77e')
    // 参考校园白天天空色取校园 Demo #b9d1d9；旧校园保持 #b9d0c2。
    const daySky = new THREE.Color(referenceEnvironment ? referenceEnvironment.sky : '#b9d0c2')
    const sky = night ? nightSky : dawnSky.lerp(daySky, solar.daylight)
    if (rainy) sky.lerp(new THREE.Color('#788894'), 0.55)
    scene.background = sky
    if (skyRuntime) {
      const skyState = getSkyVisualState(solar, weather, { r: sky.r, g: sky.g, b: sky.b })
      skyRuntime.update(skyState)
    }
    // 米制参考场景按世界线性尺度放大雾距，避免 24–180 m 的旧校园雾把 1600 m 校园整体糊掉。
    // 参考校园晴天白昼额外启用校园 Demo 远景雾（#b9d1d9）：按总览取景跨度自适应（至少 Demo 的 1308–3231 m），
    // 只让 20000 m 远景地面淡入天空，不因窄视口总览相机拉远而把整座校园糊成雾色。
    const referenceFogNear = referenceEnvironment
      ? Math.max(referenceEnvironment.fogNearMeters, Number(cameraRig?.overviewSpan) * 1.6 || 0)
      : 0
    const referenceFogFar = referenceEnvironment
      ? referenceFogNear * (referenceEnvironment.fogFarMeters / referenceEnvironment.fogNearMeters)
      : 0
    scene.fog = rainy
      ? new THREE.Fog(night ? '#303e51' : '#87939b', 24 * fogDistanceScale, 125 * fogDistanceScale)
      : night ? new THREE.Fog('#17243a', 48 * fogDistanceScale, 180 * fogDistanceScale)
        : referenceEnvironment
          ? new THREE.Fog(referenceEnvironment.fog, referenceFogNear, referenceFogFar)
          : null
    if (hemisphereLight) {
      hemisphereLight.color.set(night ? '#7187b0' : (referenceEnvironment ? referenceEnvironment.hemisphereSky : '#fff2d8'))
      hemisphereLight.groundColor.set(night ? '#202b3a' : (referenceEnvironment ? referenceEnvironment.hemisphereGround : '#71865e'))
      // 参考校园晴天满日照时半球光强度 = 校园 Demo 1.8（晴天模式 hemiScale=1）。
      hemisphereLight.intensity = night
        ? 0.48
        : referenceEnvironment ? 0.45 + solar.daylight * 1.35 : 0.55 + solar.daylight * 1.65
    }
    if (directionalLight) {
      const daySunColor = referenceEnvironment ? referenceEnvironment.sunColor : '#fff2d8'
      const daylightColor = new THREE.Color(daySunColor).lerp(new THREE.Color('#ffe0bd'), 1 - solar.daylight)
      directionalLight.color.copy(night ? new THREE.Color('#91a9d6') : daylightColor)
      // 参考校园晴天默认强度 0.5 的 sunScale=1.15；基准取 Demo 2.85 / 1.15，使默认 14:00 晴天直射光 ≈ Demo 2.85。
      directionalLight.intensity = night
        ? 0.38
        : referenceEnvironment
          ? 0.25 + solar.daylight * (referenceEnvironment.sunIntensity / 1.15 - 0.25)
          : 0.25 + solar.daylight * 2.45
      directionalLightDirection = [solar.direction[0], solar.direction[1], solar.direction[2]]
      applyDirectionalLightPosition(solar.direction)
    }
    rainField?.setVisible(!indoorGroup && rainy)
    invalidateShadowMap()
    requestFrame()
    return { ...environmentConfig }
  }

  // 天气模式：扩展后的「天气模式」下拉。只改天气相关效果（降水、云、雪、雾、光照修正），
  // 不改时间与风力——时间归时间滑杆、风力归风力开关，避免互相覆盖。
  // intensity（0–1）是每种天气的统一强度维度：晴天=阳光强度、多云=云量、阴天=暗度、
  // 下雨=雨量、下雪=雪量、大雾=浓度。下雨模式进入即自动下雨，无需额外开关。
  // 不改变沙盒存档结构（存档仍只存既有 time/weather/wind 字段）。
  function setWeatherMode(name, intensity = 0.5) {
    const mode = resolveWeatherMode(name, intensity)
    weatherModeName = mode.key
    weatherModeIntensity = mode.intensity
    // 仅更新 weather 字段，time 与 wind 保持当前值（下雨模式自动显示雨场）
    const environment = setEnvironment({ weather: mode.weather })
    // 在 setEnvironment 按当前时间算出的光照基础上叠加天气修正：
    // 阴天/雨/雾压低直射光、抬高环境漫射光，并把天空向天气色混合，避免"晴天强光 + 灰天空"的割裂。
    if (directionalLight) directionalLight.intensity *= mode.sunScale
    if (hemisphereLight) hemisphereLight.intensity *= mode.hemiScale
    if (mode.skyTint && scene?.background?.isColor) {
      scene.background = scene.background.clone().lerp(new THREE.Color(mode.skyTint), mode.skyMix)
      if (skyRuntime) {
        const solar = getVirtualSunState(environmentConfig.time)
        skyRuntime.update(getSkyVisualState(solar, environmentConfig.weather, {
          r: scene.background.r,
          g: scene.background.g,
          b: scene.background.b,
        }))
      }
    }
    cloudLayer?.setCloudiness(mode.cloudiness)
    cloudLayer?.setTint(getCloudTint(environmentConfig.time))
    snowField?.setVisible(mode.snow && !indoorGroup)
    snowField?.setIntensity(mode.snowIntensity)
    rainField?.setIntensity(mode.weather === 'rain' ? mode.rainIntensity : 0)
    if (mode.fog && scene) {
      scene.fog = new THREE.Fog(mode.fog.color, mode.fog.near * fogDistanceScale, mode.fog.far * fogDistanceScale)
    }
    invalidateShadowMap()
    requestFrame()
    return {
      ...environment,
      mode: weatherModeName,
      intensity: weatherModeIntensity,
      cloudiness: mode.cloudiness,
      snow: mode.snow,
      sunScale: mode.sunScale,
      hemiScale: mode.hemiScale,
    }
  }

  function getWeatherModeState() {
    return { mode: weatherModeName, intensity: weatherModeIntensity }
  }

  function getSandboxExpandMarkerDirections() {
    return (sandboxExpandMarkers?.children || [])
      .filter(marker => marker.userData.expandChunk)
      .map(marker => marker.userData.expandDirection)
  }

  function getSandboxExpandMarkers() {
    return (sandboxExpandMarkers?.children || [])
      .filter(marker => marker.userData.expandChunk)
      .map(marker => ({
        direction: marker.userData.expandDirection,
        chunk: { ...marker.userData.expandChunk },
      }))
  }

  // ---- 道路绘制模式：点击地面逐个生成端点，端点自动吸附已有道路，完工时自动接合 ----
  let roadDrawingState = null
  let sandboxFootprintDrawingState = null

  function collectExistingRoadPoints() {
    const points = []
    for (const model of sandboxModels.values()) {
      if (!isAnyStretchableRoadModel(model)) continue
      points.push(...roadPointsOf(model))
    }
    return points
  }

  function clearRoadDrawingPreview() {
    if (!roadDrawingState?.preview) return
    const preview = roadDrawingState.preview
    preview.traverse(object => {
      object.geometry?.dispose?.()
      object.material?.dispose?.()
    })
    scene?.remove(preview)
    roadDrawingState.preview = null
  }

  function updateRoadDrawingPreview() {
    if (!roadDrawingState) return
    const { preview, points } = roadDrawingState
    if (!preview) return
    // 清空旧预览子对象
    for (const child of [...preview.children]) {
      preview.remove(child)
      child.geometry?.dispose?.()
      child.material?.dispose?.()
    }
    const y = 0.15
    if (points.length >= 2) {
      const positions = []
      for (let index = 1; index < points.length; index += 1) {
        positions.push(points[index - 1].x, y, points[index - 1].z, points[index].x, y, points[index].z)
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      const line = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#8bd5a5' }))
      line.renderOrder = 20
      preview.add(line)
    }
    for (const point of points) {
      const marker = new THREE.Mesh(
        new THREE.CylinderGeometry(0.35, 0.35, 0.1, 16),
        new THREE.MeshBasicMaterial({ color: '#f0d98a' }),
      )
      marker.position.set(point.x, y, point.z)
      marker.renderOrder = 20
      preview.add(marker)
    }
    requestFrame()
  }

  function onRoadDrawingPointerDown(event) {
    if (!roadDrawingState || event.button !== 0) return
    const point = getSandboxGroundPoint(event)
    if (!point) return
    event.preventDefault?.()
    event.stopImmediatePropagation?.()
    addSandboxRoadDrawingPoint(point.x, point.z)
  }

  function beginSandboxRoadDrawing(objectType) {
    if (!sandboxFeaturesEnabled || !scene) return false
    if (!ROAD_OBJECT_TYPES.includes(objectType)) return false
    cancelSandboxRoadDrawing()
    sandboxRoadEditor?.detach()
    sandboxTransform?.detach()
    const definition = ROAD_DEFINITIONS.find(item => item.objectType === objectType)
    if (!definition) return false
    const preview = new THREE.Group()
    preview.name = 'sandbox-road-drawing'
    scene.add(preview)
    roadDrawingState = { objectType, width: definition.width, points: [], preview }
    renderer?.domElement?.addEventListener('pointerdown', onRoadDrawingPointerDown, true)
    updateRoadDrawingPreview()
    callbacks.onSandboxRoadDrawingChange?.({ active: true, objectType, points: [] })
    return true
  }

  // 添加一个绘制端点：自动吸附到附近已有道路控制点，并限制在世界范围内。
  function addSandboxRoadDrawingPoint(x, z) {
    if (!roadDrawingState) return null
    const world = getSandboxPlacementWorldBounds()
    const clampedX = THREE.MathUtils.clamp(Number(x), world.centerX - world.width / 2, world.centerX + world.width / 2)
    const clampedZ = THREE.MathUtils.clamp(Number(z), world.centerZ - world.depth / 2, world.centerZ + world.depth / 2)
    if (!Number.isFinite(clampedX) || !Number.isFinite(clampedZ)) return null
    const snapped = snapRoadPointToExisting({ x: clampedX, z: clampedZ }, collectExistingRoadPoints())
    const point = { x: snapped.x, z: snapped.z }
    const last = roadDrawingState.points[roadDrawingState.points.length - 1]
    if (!last || Math.hypot(last.x - point.x, last.z - point.z) > 0.05) {
      roadDrawingState.points.push(point)
      updateRoadDrawingPreview()
      callbacks.onSandboxRoadDrawingChange?.({
        active: true,
        objectType: roadDrawingState.objectType,
        points: roadDrawingState.points.map(item => ({ ...item })),
        snapped: snapped.snapped,
      })
    }
    return { ...point, snapped: snapped.snapped }
  }

  function finishSandboxRoadDrawing() {
    if (!roadDrawingState) return { ok: false, reason: 'not-drawing' }
    const { objectType, width, points } = roadDrawingState
    if (!areRoadPointsValid(points)) {
      cancelSandboxRoadDrawing()
      return { ok: false, reason: 'too-short' }
    }
    // 尝试与已有道路接合：新路端点与旧路端点重合时合并成一条折线。
    let mergedId = null
    for (const [id, model] of sandboxModels) {
      if (!isAnyStretchableRoadModel(model)) continue
      // 闭合环路没有可合并的端点，绘制新路时不与环路合并（相交处由路口面处理）。
      if (model.userData?.proceduralRoad?.closed === true) continue
      const combined = mergeRoadPointSequences(roadPointsOf(model), points)
      if (!combined || !areRoadPointsValid(combined)) continue
      const replacement = createPolylineRoadModel(THREE, {
        objectType: model.userData.proceduralRoad.objectType,
        width: Number(model.userData.proceduralRoad.width),
        points: combined,
      })
      const accepted = replaceSandboxModel(id, replacement, {
        transform: {
          position: { x: 0, y: model.position.y, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      })
      if (accepted) { mergedId = id; break }
    }
    if (!mergedId) {
      const road = createPolylineRoadModel(THREE, { objectType, width, points })
      addSandboxModel(road, { position: { x: 0, y: 0, z: 0 } })
    }
    cancelSandboxRoadDrawing()
    callbacks.onSandboxModelsChange?.(getSandboxModels())
    requestFrame()
    return { ok: true, mergedId, points: points.length }
  }

  function cancelSandboxRoadDrawing() {
    if (!roadDrawingState) return false
    renderer?.domElement?.removeEventListener('pointerdown', onRoadDrawingPointerDown, true)
    clearRoadDrawingPreview()
    roadDrawingState = null
    callbacks.onSandboxRoadDrawingChange?.({ active: false, points: [] })
    requestFrame()
    return true
  }

  function getSandboxRoadDrawingState() {
    if (!roadDrawingState) return { active: false, objectType: null, points: [] }
    return {
      active: true,
      objectType: roadDrawingState.objectType,
      width: roadDrawingState.width,
      points: roadDrawingState.points.map(point => ({ ...point })),
    }
  }

  // ---- 占地勾绘/编辑：画多边形 → 完成后保留，顶点与整体都能拖动 ----
  function footprintEventTarget() {
    return renderer?.domElement || null
  }

  function removeFootprintListeners() {
    const target = footprintEventTarget()
    if (target) {
      target.removeEventListener('pointerdown', onFootprintEditPointerDown, true)
      target.removeEventListener('pointermove', onFootprintEditPointerMove, true)
      target.removeEventListener('pointerup', onFootprintEditPointerUp, true)
      target.removeEventListener('pointerdown', onFootprintSketchPointerDown, true)
      target.removeEventListener('pointermove', onFootprintSketchPointerMove, true)
      target.removeEventListener('pointerleave', onFootprintSketchPointerLeave, true)
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', onFootprintSketchKeyDown)
    }
  }

  function disposeFootprintPreview() {
    const state = sandboxFootprintDrawingState
    if (!state?.preview) return
    state.preview.traverse(object => {
      object.geometry?.dispose?.()
      object.material?.dispose?.()
    })
    scene?.remove(state.preview)
    state.preview = null
  }

  function footprintEditHandles() {
    const state = sandboxFootprintDrawingState
    if (!state) return []
    return [...(state.handles || []), ...(state.centerHandle ? [state.centerHandle] : [])]
  }

  function emitFootprintState() {
    const state = sandboxFootprintDrawingState
    callbacks.onSandboxFootprintDrawingChange?.({
      active: Boolean(state),
      editing: state?.phase === 'editing',
      drawing: state?.phase === 'drawing',
      selfIntersecting: state?.selfIntersecting === true,
      points: state ? state.points.map(point => ({ ...point })) : [],
    })
  }

  // 占地边界：沿多边形每条边铺一条贴地的窄带。
  // 绘制阶段只按标点顺序连成折线（不自动收尾），完成后才连成闭合边界。
  function footprintBoundaryPositions(points, y, halfWidth, closed) {
    const positions = []
    const count = points.length
    const edgeCount = closed ? count : count - 1
    for (let index = 0; index < edgeCount; index += 1) {
      const a = points[index]
      const b = points[(index + 1) % count]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const length = Math.hypot(dx, dz)
      if (length < 1e-6) continue
      const nx = (-dz / length) * halfWidth
      const nz = (dx / length) * halfWidth
      positions.push(a.x + nx, y, a.z + nz)
      positions.push(b.x + nx, y, b.z + nz)
      positions.push(b.x - nx, y, b.z - nz)
      positions.push(a.x + nx, y, a.z + nz)
      positions.push(b.x - nx, y, b.z - nz)
      positions.push(a.x - nx, y, a.z - nz)
    }
    return positions
  }

  function updateFootprintPreview() {
    const state = sandboxFootprintDrawingState
    if (!state?.preview) return
    const { preview, points } = state
    for (const child of [...preview.children]) {
      preview.remove(child)
      child.geometry?.dispose?.()
      child.material?.dispose?.()
    }
    state.handles = []
    state.centerHandle = null
    state.fillMesh = null
    const editing = state.phase === 'editing'
    state.selfIntersecting = points.length >= 4 && polygonSelfIntersects(points)
    const y = 0.12
    if (points.length >= 3) {
      // 绘制中也显示半透明填充，完成后加深；轮廓自交时换橙色提示
      const positions = []
      for (const triangle of triangulatePolygon(points)) {
        for (const point of triangle) positions.push(point.x, 0.02, point.z)
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      const fill = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
        color: state.selfIntersecting ? '#e6a06b' : '#6cc08d',
        transparent: true,
        opacity: editing ? 0.45 : 0.18,
        depthWrite: false,
        side: THREE.DoubleSide,
      }))
      fill.name = 'footprint-fill'
      fill.renderOrder = 5
      preview.add(fill)
      state.fillMesh = fill
    }
    if (points.length >= 2) {
      // 绘制中按标点顺序连线，完成后收尾闭合
      const boundary = footprintBoundaryPositions(points, 0.04, 0.09, editing)
      if (boundary.length) {
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(boundary, 3))
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
          color: state.selfIntersecting ? '#e66b68' : '#46b978',
          transparent: true,
          opacity: 0.95,
          depthWrite: false,
          side: THREE.DoubleSide,
        }))
        mesh.name = 'footprint-boundary'
        mesh.renderOrder = 6
        preview.add(mesh)
      }
    }
    if (state.phase === 'drawing' && state.hover && points.length) {
      // 橡皮筋预览：从最后一个标点连到当前指针位置
      const last = points[points.length - 1]
      const positions = [last.x, 0.06, last.z, state.hover.x, 0.06, state.hover.z]
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      const line = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
        color: '#f0d98a',
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }))
      line.name = 'footprint-rubber-band'
      line.renderOrder = 7
      preview.add(line)
    }
    if (editing) {
      // 顶点手柄：拖动只改这个点
      points.forEach((point, index) => {
        const handle = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.28, 0.2, 18),
          new THREE.MeshBasicMaterial({ color: '#f0d98a' }),
        )
        handle.name = `footprint-vertex-handle-${index}`
        handle.userData.footprintHandleRole = 'vertex'
        handle.userData.index = index
        handle.position.set(point.x, y + 0.04, point.z)
        handle.renderOrder = 21
        preview.add(handle)
        state.handles.push(handle)
      })
      // 中心手柄：拖动整体平移
      if (points.length >= 3) {
        const center = polygonCentroid(points)
        const handle = new THREE.Mesh(
          new THREE.CylinderGeometry(0.38, 0.38, 0.24, 22),
          new THREE.MeshBasicMaterial({ color: '#9ad0ff' }),
        )
        handle.name = 'footprint-center-handle'
        handle.userData.footprintHandleRole = 'center'
        handle.position.set(center.x, y + 0.04, center.z)
        handle.renderOrder = 21
        preview.add(handle)
        state.centerHandle = handle
      }
    } else {
      for (const point of points) {
        const marker = new THREE.Mesh(
          new THREE.CylinderGeometry(0.22, 0.22, 0.1, 16),
          new THREE.MeshBasicMaterial({ color: '#f0d98a' }),
        )
        marker.name = 'footprint-point-marker'
        marker.position.set(point.x, y, point.z)
        marker.renderOrder = 20
        preview.add(marker)
      }
    }
    requestFrame()
  }

  function footprintHandleAt(event) {
    if (!cameraRig || !renderer) return null
    const rect = renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return null
    pointerNdc.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointerNdc, cameraRig.camera)
    const handles = footprintEditHandles()
    const hit = raycaster.intersectObjects(handles, false)[0]
    if (hit) return hit.object
    // 屏幕距离兜底：手柄正中心偶尔会因浮点精度漏检
    const pointerX = event.clientX - rect.left
    const pointerY = event.clientY - rect.top
    const world = new THREE.Vector3()
    let best = null
    let bestDistance = Infinity
    for (const handle of handles) {
      handle.getWorldPosition(world).project(cameraRig.camera)
      const x = ((world.x + 1) / 2) * rect.width
      const y = ((1 - world.y) / 2) * rect.height
      const distance = Math.hypot(x - pointerX, y - pointerY)
      if (distance < bestDistance) {
        bestDistance = distance
        best = handle
      }
    }
    return bestDistance <= 12 ? best : null
  }

  function onFootprintEditPointerDown(event) {
    const state = sandboxFootprintDrawingState
    if (!state || state.phase !== 'editing' || state.drag || event.button !== 0) return
    const handle = footprintHandleAt(event)
    let kind = null
    let index = 0
    if (handle) {
      kind = handle.userData.footprintHandleRole === 'center' ? 'center' : 'vertex'
      index = Number(handle.userData.index) || 0
    } else if (state.fillMesh) {
      // 点在区域内部也能整体拖动（射线已在 footprintHandleAt 里按本次指针设置好）
      const hit = raycaster.intersectObject(state.fillMesh, false)[0]
      if (hit) kind = 'center'
    }
    if (!kind) return
    event.preventDefault?.()
    event.stopImmediatePropagation?.()
    const ground = getSandboxGroundPoint(event)
    renderer.domElement.setPointerCapture?.(event.pointerId)
    state.drag = {
      pointerId: event.pointerId,
      kind,
      index,
      startPointer: ground ? { x: ground.x, z: ground.z } : { x: 0, z: 0 },
      basePoints: state.points.map(point => ({ ...point })),
    }
  }

  function onFootprintEditPointerMove(event) {
    const state = sandboxFootprintDrawingState
    const drag = state?.drag
    if (!drag || event.pointerId !== drag.pointerId) return
    const point = getSandboxGroundPoint(event)
    if (!point) return
    event.preventDefault?.()
    event.stopImmediatePropagation?.()
    const dx = point.x - drag.startPointer.x
    const dz = point.z - drag.startPointer.z
    state.points = drag.kind === 'center'
      ? drag.basePoints.map(item => ({ x: item.x + dx, z: item.z + dz }))
      : drag.basePoints.map((item, index) => (index === drag.index ? { x: item.x + dx, z: item.z + dz } : item))
    updateFootprintPreview()
    emitFootprintState()
  }

  function onFootprintEditPointerUp(event) {
    const state = sandboxFootprintDrawingState
    const drag = state?.drag
    if (!drag || event.pointerId !== drag.pointerId) return
    event.preventDefault?.()
    event.stopImmediatePropagation?.()
    state.drag = null
    if (renderer?.domElement?.hasPointerCapture?.(event.pointerId)) {
      renderer.domElement.releasePointerCapture(event.pointerId)
    }
    emitFootprintState()
    requestFrame()
  }

  // ---- 自由勾绘：点击地面逐点加顶点，完成后闭合成可编辑多边形 ----
  function attachFootprintEditListeners() {
    const target = footprintEventTarget()
    target?.addEventListener('pointerdown', onFootprintEditPointerDown, true)
    target?.addEventListener('pointermove', onFootprintEditPointerMove, true)
    target?.addEventListener('pointerup', onFootprintEditPointerUp, true)
  }

  function removeFootprintSketchListeners() {
    const target = footprintEventTarget()
    if (!target) return
    target.removeEventListener('pointerdown', onFootprintSketchPointerDown, true)
    target.removeEventListener('pointermove', onFootprintSketchPointerMove, true)
    target.removeEventListener('pointerleave', onFootprintSketchPointerLeave, true)
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', onFootprintSketchKeyDown)
    }
  }

  function beginSandboxFootprintSketch() {
    if (!sandboxFeaturesEnabled || !scene) return false
    clearSandboxFootprintRegion()
    sandboxRoadEditor?.detach()
    sandboxTransform?.detach()
    const preview = new THREE.Group()
    preview.name = 'sandbox-footprint-drawing'
    scene.add(preview)
    sandboxFootprintDrawingState = {
      phase: 'drawing',
      points: [],
      preview,
      handles: [],
      centerHandle: null,
      fillMesh: null,
      drag: null,
      hover: null,
      lastPointAt: 0,
      lastBreakpointIndex: null,
    }
    const target = footprintEventTarget()
    target?.addEventListener('pointerdown', onFootprintSketchPointerDown, true)
    target?.addEventListener('pointermove', onFootprintSketchPointerMove, true)
    target?.addEventListener('pointerleave', onFootprintSketchPointerLeave, true)
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', onFootprintSketchKeyDown)
    }
    updateFootprintPreview()
    emitFootprintState()
    return true
  }

  // 返回新加的点；与上一个点太近时忽略（双击收尾时第二下不会重复加点）。
  function addSandboxFootprintSketchPoint(x, z) {
    const state = sandboxFootprintDrawingState
    if (!state || state.phase !== 'drawing') return null
    const world = getSandboxPlacementWorldBounds()
    const nextX = THREE.MathUtils.clamp(Number(x), world.centerX - world.width / 2, world.centerX + world.width / 2)
    const nextZ = THREE.MathUtils.clamp(Number(z), world.centerZ - world.depth / 2, world.centerZ + world.depth / 2)
    if (!Number.isFinite(nextX) || !Number.isFinite(nextZ)) return null
    const last = state.points[state.points.length - 1]
    if (last && Math.hypot(last.x - nextX, last.z - nextZ) < 0.05) return null
    const point = { x: nextX, z: nextZ }
    state.points.push(point)
    state.lastPointAt = Date.now()
    updateFootprintPreview()
    emitFootprintState()
    return { ...point }
  }

  function undoSandboxFootprintSketchPoint() {
    const state = sandboxFootprintDrawingState
    if (!state || state.phase !== 'drawing' || !state.points.length) return false
    state.points.pop()
    state.hover = null
    updateFootprintPreview()
    emitFootprintState()
    return true
  }

  function finishSandboxFootprintSketch() {
    const state = sandboxFootprintDrawingState
    if (!state || state.phase !== 'drawing') return { ok: false, reason: 'not-drawing' }
    if (state.points.length < 3) return { ok: false, reason: 'too-few-points', points: state.points.length }
    if (polygonSelfIntersects(state.points)) {
      state.selfIntersecting = true
      updateFootprintPreview()
      emitFootprintState()
      return { ok: false, reason: 'self-intersecting', points: state.points.length }
    }
    removeFootprintSketchListeners()
    state.phase = 'editing'
    state.hover = null
    attachFootprintEditListeners()
    updateFootprintPreview()
    emitFootprintState()
    return { ok: true, points: state.points.length }
  }

  function cancelSandboxFootprintSketch() {
    const state = sandboxFootprintDrawingState
    if (!state) return false
    removeFootprintSketchListeners()
    return clearSandboxFootprintRegion()
  }

  function onFootprintSketchPointerDown(event) {
    const state = sandboxFootprintDrawingState
    if (!state || state.phase !== 'drawing' || event.button !== 0) return
    const point = getSandboxGroundPoint(event)
    if (!point) return
    event.preventDefault?.()
    event.stopImmediatePropagation?.()
    const last = state.points[state.points.length - 1]
    // 快速双击最后一个点/附近位置 = 收尾，不重复加点
    if (state.points.length >= 3 && last
      && Date.now() - (state.lastPointAt || 0) < 400
      && Math.hypot(last.x - point.x, last.z - point.z) < 0.75) {
      finishSandboxFootprintSketch()
      return
    }
    addSandboxFootprintSketchPoint(point.x, point.z)
  }

  function onFootprintSketchPointerMove(event) {
    const state = sandboxFootprintDrawingState
    if (!state || state.phase !== 'drawing') return
    const point = getSandboxGroundPoint(event)
    if (!point) return
    if (!state.hover || Math.hypot(state.hover.x - point.x, state.hover.z - point.z) > 0.04) {
      state.hover = { x: point.x, z: point.z }
      updateFootprintPreview()
    }
  }

  function onFootprintSketchPointerLeave() {
    const state = sandboxFootprintDrawingState
    if (!state || state.phase !== 'drawing' || !state.hover) return
    state.hover = null
    updateFootprintPreview()
  }

  function onFootprintSketchKeyDown(event) {
    const state = sandboxFootprintDrawingState
    if (!state || state.phase !== 'drawing') return
    const target = event.target
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
    if (event.key === 'Enter') {
      event.preventDefault?.()
      finishSandboxFootprintSketch()
    } else if (event.key === 'Escape') {
      event.preventDefault?.()
      cancelSandboxFootprintSketch()
    } else if (event.key === 'Backspace' || event.key === 'Delete') {
      event.preventDefault?.()
      undoSandboxFootprintSketchPoint()
    }
  }

  // 占地编辑器：直接给一个矩形区域，拖角点改形状、拖中心整体移动，
  // 「添加断点」在最长边上插一个可拖动的点，做出缺口/凹凸（和道路端点编辑同一套手感）。
  function beginSandboxFootprintDrawing() {
    if (!sandboxFeaturesEnabled || !scene) return false
    clearSandboxFootprintRegion()
    sandboxRoadEditor?.detach()
    sandboxTransform?.detach()
    const preview = new THREE.Group()
    preview.name = 'sandbox-footprint-drawing'
    scene.add(preview)
    const world = getSandboxPlacementWorldBounds()
    const halfWidth = 5
    const halfDepth = 4
    // 矩形落在当前角色/镜头附近，保证创建后立刻能在视野里看到；
    // 没有角色位置时退回世界中心，并整体夹在可建造边界内。
    const playerX = Number(cameraRig?.player?.x)
    const playerZ = Number(cameraRig?.player?.z)
    const anchorX = Number.isFinite(playerX) ? playerX : (Number.isFinite(world.centerX) ? world.centerX : 0)
    const anchorZ = Number.isFinite(playerZ) ? playerZ : (Number.isFinite(world.centerZ) ? world.centerZ : 0)
    const minX = world.centerX - world.width / 2 + halfWidth
    const maxX = world.centerX + world.width / 2 - halfWidth
    const minZ = world.centerZ - world.depth / 2 + halfDepth
    const maxZ = world.centerZ + world.depth / 2 - halfDepth
    const centerX = THREE.MathUtils.clamp(anchorX, Math.min(minX, maxX), Math.max(minX, maxX))
    const centerZ = THREE.MathUtils.clamp(anchorZ, Math.min(minZ, maxZ), Math.max(minZ, maxZ))
    const points = [
      { x: centerX - halfWidth, z: centerZ - halfDepth },
      { x: centerX + halfWidth, z: centerZ - halfDepth },
      { x: centerX + halfWidth, z: centerZ + halfDepth },
      { x: centerX - halfWidth, z: centerZ + halfDepth },
    ]
    sandboxFootprintDrawingState = {
      phase: 'editing',
      points,
      preview,
      handles: [],
      centerHandle: null,
      fillMesh: null,
      drag: null,
      lastBreakpointIndex: null,
    }
    const target = footprintEventTarget()
    target?.addEventListener('pointerdown', onFootprintEditPointerDown, true)
    target?.addEventListener('pointermove', onFootprintEditPointerMove, true)
    target?.addEventListener('pointerup', onFootprintEditPointerUp, true)
    updateFootprintPreview()
    emitFootprintState()
    return true
  }

  // 在最长边的中点插入一个断点，返回是否成功。
  function addSandboxFootprintBreakpoint() {
    const state = sandboxFootprintDrawingState
    if (!state || state.points.length < 3) return false
    let bestIndex = 0
    let bestLength = -1
    for (let index = 0; index < state.points.length; index += 1) {
      const a = state.points[index]
      const b = state.points[(index + 1) % state.points.length]
      const length = Math.hypot(b.x - a.x, b.z - a.z)
      if (length > bestLength) {
        bestLength = length
        bestIndex = index
      }
    }
    const a = state.points[bestIndex]
    const b = state.points[(bestIndex + 1) % state.points.length]
    const midpoint = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }
    const insertAt = bestIndex + 1
    state.points = [
      ...state.points.slice(0, insertAt),
      midpoint,
      ...state.points.slice(insertAt),
    ]
    state.lastBreakpointIndex = insertAt
    updateFootprintPreview()
    emitFootprintState()
    return true
  }

  // 删除最近一次添加的断点（至少保留三个点）。
  function removeSandboxFootprintBreakpoint() {
    const state = sandboxFootprintDrawingState
    if (!state || state.points.length <= 3) return false
    const index = Number.isInteger(state.lastBreakpointIndex)
      && state.lastBreakpointIndex >= 0
      && state.lastBreakpointIndex < state.points.length
      ? state.lastBreakpointIndex
      : state.points.length - 1
    state.points = state.points.filter((_, itemIndex) => itemIndex !== index)
    state.lastBreakpointIndex = null
    updateFootprintPreview()
    emitFootprintState()
    return true
  }

  function clearSandboxFootprintRegion() {
    if (!sandboxFootprintDrawingState) return false
    removeFootprintListeners()
    disposeFootprintPreview()
    sandboxFootprintDrawingState = null
    emitFootprintState()
    requestFrame()
    return true
  }

  function cancelSandboxFootprintDrawing() {
    return clearSandboxFootprintRegion()
  }

  function getSandboxFootprintDrawingState() {
    const state = sandboxFootprintDrawingState
    if (!state) return { active: false, drawing: false, editing: false, points: [] }
    return {
      active: true,
      drawing: state.phase === 'drawing',
      editing: state.phase === 'editing',
      selfIntersecting: state.selfIntersecting === true,
      points: state.points.map(point => ({ ...point })),
    }
  }

  function syncRenderQuality() {
    if (!renderer || !cameraRig) return
    renderer.shadowMap.enabled = true
    renderer.shadowMap.autoUpdate = false
    if (directionalLight) directionalLight.castShadow = true
    shadowSystem?.configure({ enabled: true, type: THREE.PCFSoftShadowMap })
    invalidateShadowMap()
  }

  async function init() {
    initializationStage = 'validate-container'
    try {
    if (!container) throw new Error('未找到三维场景容器')

    initializationStage = 'create-scene'
    scene = new THREE.Scene()
    scene.background = new THREE.Color(referenceEnvironment ? referenceEnvironment.sky : '#b9d0c2')
    // 暂不启用线性雾效：低角度视线会让远处地面在固定深度区间内
    // 出现横向雾化分界，视觉上像场景被水平裁切；先保持背景色统一以排除该因素。
    scene.fog = null

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    initializeGpuTimerDiagnostics()
    initializationStage = 'renderer-created'
    // 像素纹理仍使用 NearestFilter；MSAA 只平滑几何轮廓，不会把像素贴图模糊化。
    renderer.setPixelRatio(getRendererPixelRatio(container.clientWidth, container.clientHeight))
    renderer.setSize(container.clientWidth, container.clientHeight)
    // 静态阴影贴图按需更新，避免每帧重复生成。
    renderer.shadowMap.enabled = true
    renderer.shadowMap.autoUpdate = false
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    shadowSystem = new ShadowSystem(renderer)
    if (motionProbe) {
      const probeGl = renderer.getContext()
      motionProbe.setEnvironment({
        pixelRatio: renderer.getPixelRatio(),
        drawingBufferWidth: probeGl.drawingBufferWidth,
        drawingBufferHeight: probeGl.drawingBufferHeight,
        shadowMapEnabled: renderer.shadowMap.enabled,
        shadowMapType: renderer.shadowMap.type,
        userAgent: navigator.userAgent,
      })
      window.__motionProbe = motionProbe
      // 场景/渲染器入口仅供 motion-probe 诊断会话使用，便于盘点 draw call 来源与 GPU 信息。
      window.__campusRenderer = renderer
      window.__campusScene = scene
      // 短命令场景盘点：控制台执行 copy(__campusAudit()) 即可，避免长脚本粘贴损坏。
      window.__campusAudit = () => {
        const gl = renderer.getContext()
        const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
        const gpu = debugInfo
          ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL)
          : gl.getParameter(gl.RENDERER)
        let meshes = 0
        let lines = 0
        let visibleObjects = 0
        let shadowCasters = 0
        scene.traverse((object) => {
          if (object.isMesh) {
            meshes += 1
            if (object.visible) {
              visibleObjects += 1
              if (object.castShadow) shadowCasters += 1
            }
          } else if (object.isLine || object.isLineSegments) {
            lines += 1
            if (object.visible) visibleObjects += 1
          }
        })
        const topLevel = scene.children.map((child) => {
          let childMeshes = 0
          let childLines = 0
          let childVisible = 0
          child.traverse((object) => {
            if (object.isMesh) {
              childMeshes += 1
              if (object.visible) childVisible += 1
            }
            if ((object.isLine || object.isLineSegments) && object.visible) {
              childLines += 1
              childVisible += 1
            }
          })
          return {
            name: child.name || child.type,
            meshes: childMeshes,
            lines: childLines,
            visibleDraws: childVisible,
          }
        }).sort((a, b) => b.visibleDraws - a.visibleDraws).slice(0, 15)
        return JSON.stringify({
          gpu,
          pixelRatio: renderer.getPixelRatio(),
          canvas: { width: renderer.domElement.width, height: renderer.domElement.height },
          totals: { meshes, lines, visibleObjects, shadowCasters },
          rendererInfo: renderer.info.render,
          memory: renderer.info.memory,
          topLevel,
        }, null, 1)
      }
      // 合批干跑诊断：解释每个沙盒模型为什么能/不能合批，不修改场景。
      window.__batchAudit = () => JSON.stringify(
        Array.from(sandboxModels.values()).map(model => explainBatching(model)),
        null, 1,
      )
      // 走路复测摘要：走路后执行 copy(__motionSummary())。
      window.__motionSummary = () => {
        const report = motionProbe.analyze()
        if (!report.frameCount) return JSON.stringify({ frameCount: 0 })
        return JSON.stringify({
          frameCount: report.frameCount,
          windowMs: report.windowMs,
          effectiveHz: +(report.frameCount / (report.windowMs / 1000)).toFixed(1),
          longFrameRate: +(report.longFrameCount / report.frameCount).toFixed(3),
          mode: report.mode,
          intervalMs: report.intervalMs,
          renderCostMs: report.renderCostMs,
          heldFrameCount: report.heldFrameCount,
          stallFrames: report.stallFrames,
          quantizedFrames: report.quantizedFrames,
          doubleStepFrames: report.doubleStepFrames,
          shadowRate: report.shadowInvalidationRate,
          drawCalls: report.drawCalls,
          anomalies: report.anomalies,
        }, null, 1)
      }
      // 停顿段逐帧明细：走路复现卡顿后执行 copy(__motionStalls())。
      window.__motionStalls = () => JSON.stringify(extractMotionStalls(motionProbe.samples), null, 1)
    }
    renderer.outputColorSpace = THREE.SRGBColorSpace
    // 参考校园采用校园 Demo 同款 ACESFilmic + exposure 1.08；旧校园/空白沙盒保留像素美术标准色板（NoToneMapping）。
    if (referenceEnvironment) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      renderer.toneMappingExposure = referenceEnvironment.exposure
    } else {
      renderer.toneMapping = THREE.NoToneMapping
    }
    container.appendChild(renderer.domElement)
    renderer.domElement.addEventListener('webglcontextlost', event => {
      event.preventDefault()
      logRenderFailure('webglcontextlost', new Error('WebGL context lost'))
    })
    renderer.domElement.addEventListener('webglcontextrestored', () => {
      console.info('[CampusRenderDiagnostics] WebGL context restored')
      requestFrame()
    })

    initializationStage = 'create-world'
    // MVP 使用独立空白地面；正式校园与旧 RPG 样板仅在明确选择对应 sceneType 时加载。
    campus = isBlankSandbox
      ? createBlankSandboxScene(THREE, options.worldBounds || { width: 54, depth: 42 })
      : isAssetCampus
        ? createCampusAssetScene(THREE, assetCampusSceneContext)
        : isRpgSample
          ? createRpgSampleScene(THREE)
          : createCampusScene(THREE, options.featureCollection || null, { manifest: options.assetManifest || null, buildingTemplates: options.buildingTemplates || [], assetBaseUrl: options.assetBaseUrl || '' })
    // Only the legacy RPG sample has this fixed teaching-building entrance.
    // Resolve it once; the blank sandbox must not search its scene graph every frame.
    if (options.sceneType === 'rpg-sample') {
      sampleTeachingBuilding = campus.getObjectByName('sample-teaching-building') || null
      const entrance = sampleTeachingBuilding?.userData?.indoorEntrance
      if (entrance) {
        sampleTeachingEntranceLocal = new THREE.Vector3(entrance.x, 0, entrance.z)
        sampleTeachingEntranceWorld = new THREE.Vector3()
        sampleTeachingEntranceRadius = Number(entrance.radius) || 0
      }
    }
    windSwayTargets = []
    campus.traverse(object => {
      if (object.name !== 'tree-canopy-occluder') return
      windSwayTargets.push({
        object,
        baseX: object.rotation.x,
        baseZ: object.rotation.z,
        phase: windSwayTargets.length * 1.73,
        amplitude: 0.055,
      })
    })
    // 碰撞与渲染必须读取同一份规范化空间数据；不能让已移动/删除的旧湖泊继续留在碰撞层。
    // 资产场景不再加载参考底景要素图层，模型碰撞/支撑面全部由资产实例的 manifest 注册。
    const spatialLayers = isRpgSample || isAssetCampus
      ? null
      : createCampusSceneRenderData(options.featureCollection || undefined).layers
    // 基础空间图层已为校园建筑注册精确墙段/footprint 碰撞；GLB 仅替换视觉模型，
    // 不得再用 GLB 世界 AABB 叠加粗碰撞，否则不规则建筑外侧空地也会被封住。
    const canonicalBuildingIds = new Set((spatialLayers?.buildings || []).map(building => String(building.id)))
    if (!isRpgSample && !isAssetCampus && spatialLayers && options.skipSceneAudit !== true) {
      const sceneAudit = auditCampusSceneFeatureCoverage(spatialLayers, campus)
      callbacks.onSceneAudit?.(sceneAudit)
      if (sceneAudit.errorCount > 0) console.warn('[CampusSceneAudit] 检测到场景装配异常', sceneAudit)
      else if (renderDebugEnabled) console.info('[CampusSceneAudit] 场景装配检查通过', sceneAudit.summary)
    }
    scene.add(campus)
    // 底景要素只读选中信息来自 FeatureCollection；资产模式下来自快照实例携带的只读要素信息。
    if (isAssetCampus) {
      const provided = options.campusFeatureInfoById
      if (provided instanceof Map) campusFeatureInfoById = new Map(provided)
      else if (provided && typeof provided === 'object') campusFeatureInfoById = new Map(Object.entries(provided))
      else if (Array.isArray(options.campusFeatureInfo)) {
        campusFeatureInfoById = new Map()
        for (const info of options.campusFeatureInfo) {
          if (info?.featureId) campusFeatureInfoById.set(String(info.featureId), info)
        }
      } else {
        campusFeatureInfoById = new Map()
      }
    } else {
      campusFeatureInfoById = buildCampusFeatureInfoIndex(options.featureCollection)
    }
    treeInstanceIndex = buildTreeInstanceIndex(campus)
    if (isMetricReference) referenceLod = createReferenceCampusLod(THREE, campus)
    generatedAssetsGroup = new THREE.Group()
    generatedAssetsGroup.name = 'GeneratedAssets'
    campus.add(generatedAssetsGroup)
    cameraRig = new CameraRig(THREE, renderer.domElement, {
      isometricRpg: Boolean(options.isometricRpg ?? isRpgSample),
      viewMode: options.viewMode,
      freeOverview: sandboxFeaturesEnabled,
      metricScene: isMetricReference,
    })
    initializationStage = 'camera-created'
    // 默认示意场景的人物出生点与可见 Sprite 保持一致，避免相机从地图中心凭空出现。
    playerSpriteObject = campus.getObjectByName('PixelExplorerSprite')
    if (playerSpriteObject) transportVisualRuntime = new TransportVisualRuntime(THREE, playerSpriteObject)
    if (staticShadowTestEnabled && playerSpriteObject) {
      // 排除角色作为 ShadowMap caster 的成本，但保留角色正常可见性、动画和物理。
      playerSpriteObject.traverse(object => {
        if (object.isMesh) object.castShadow = false
      })
    }
    if (sandboxFeaturesEnabled && playerSpriteObject) playerCharacterRuntime = new PlayerCharacterRuntime(THREE, playerSpriteObject)
    const fallbackSpawn = datasetWorldTransform.pixelToWorld(...CAMPUS_PLAYER_SPAWN_PIXEL)
    const spawn = campus.userData.playerSpawn || fallbackSpawn
    cameraRig.player.set(playerSpriteObject?.position.x ?? spawn.x, 1.7, playerSpriteObject?.position.z ?? spawn.z)
    if (isRpgSample && !options.deferInitialFocus && campus.userData.sampleBounds) {
      cameraRig.resize(Math.max(0.1, container.clientWidth / Math.max(container.clientHeight, 1)))
      cameraRig.focusBounds(campus.userData.sampleBounds.width, campus.userData.sampleBounds.depth)
    } else if (!isRpgSample && !options.deferInitialFocus && campus.userData.contentBounds) {
      const bounds = campus.userData.contentBounds
      // 首页首次进入按真实校园内容包络居中并适配当前视口；不影响后续用户手动操作。
      cameraRig.resize(Math.max(0.1, container.clientWidth / Math.max(container.clientHeight, 1)))
      cameraRig.focusBounds(bounds.width, bounds.depth, bounds.centerX, bounds.centerZ, { immediate: true })
    }
    // 从像素地图进入建筑时，先将室外角色恢复到离开前的地图坐标；
    // enterIndoorPrototype 会快照该位置，退出室内后即可回到原地。
    if (Number.isFinite(options.initialPlayerPosition?.x) && Number.isFinite(options.initialPlayerPosition?.z)) {
      cameraRig.player.set(options.initialPlayerPosition.x, 1.7, options.initialPlayerPosition.z)
      cameraRig.updateThirdPersonDesired()
    }
    // 从明确标记为建筑的场景对象提取世界包围盒，避免把道路、树木等误判为墙体。
    campus.updateMatrixWorld(true)
    outdoorEntranceObjects = []
    campus.traverse((object) => {
      if (object.userData?.indoorEntrance) {
        outdoorEntranceObjects.push({ object, worldPosition: new THREE.Vector3() })
      }
    })
    lastEntranceCheckPosition = null
    const buildingObstacles = []
    const circularObstacles = []
    const buildingWallSets = []
    cameraObstacleRoots = []
    campus.traverse((object) => {
      if (!(object.userData?.buildingId || object.userData?.objectType === 'building')) return
      cameraObstacleRoots.push(object)
      if (object.userData?.walkable === true) return
      const bounds = new THREE.Box3().setFromObject(object)
      if (bounds.isEmpty()) return
      if (isRpgSample && object.userData?.buildingId === 'sample-teaching-building') {
        // 碰撞轮廓跟随实际挂载的生成模型，不再假设固定 14.8 × 8.5 的建筑尺寸。
        const buildingBounds = object.userData.generatedBuildingShell
          ? new THREE.Box3().setFromObject(object.userData.generatedBuildingShell)
          : bounds
        const centerX = (buildingBounds.min.x + buildingBounds.max.x) / 2
        const width = buildingBounds.max.x - buildingBounds.min.x
        const depth = buildingBounds.max.z - buildingBounds.min.z
        const frontZ = buildingBounds.max.z
        const backZ = buildingBounds.min.z
        const sideWidth = Math.min(0.55, width * 0.08)
        const doorHalfWidth = Math.min(1.08, width * 0.14)
        const wallDepth = Math.min(0.5, depth * 0.06)
        object.userData.collisionObstacleStart = buildingObstacles.length
        const staticFields = { staticCampus: true, sourceObject: object }
        buildingObstacles.push(
          { minX: buildingBounds.min.x, maxX: centerX - doorHalfWidth, minZ: frontZ - wallDepth, maxZ: frontZ + 0.12, ...staticFields },
          { minX: centerX + doorHalfWidth, maxX: buildingBounds.max.x, minZ: frontZ - wallDepth, maxZ: frontZ + 0.12, ...staticFields },
          { minX: buildingBounds.min.x, maxX: buildingBounds.max.x, minZ: backZ - 0.12, maxZ: backZ + wallDepth, ...staticFields },
          { minX: buildingBounds.min.x, maxX: buildingBounds.min.x + sideWidth, minZ: backZ, maxZ: frontZ, ...staticFields },
          { minX: buildingBounds.max.x - sideWidth, maxX: buildingBounds.max.x, minZ: backZ, maxZ: frontZ, ...staticFields },
        )
        object.userData.collisionObstacleCount = 5
      } else if (Array.isArray(object.userData?.collisionSegments) && object.userData.collisionSegments.length) {
        // 按建筑生成器的墙体分段数据注册碰撞，门洞本身不生成障碍。
        const polygons = object.userData.collisionSegments.map(segment => {
          const start = object.localToWorld(new THREE.Vector3(segment.start.x, 0, -segment.start.y))
          const end = object.localToWorld(new THREE.Vector3(segment.end.x, 0, -segment.end.y))
          const dx = end.x - start.x, dz = end.z - start.z
          const length = Math.hypot(dx, dz) || 1
          const half = Math.max(0.12, Number(segment.thickness) || 0.28) / 2
          const nx = -dz / length * half, nz = dx / length * half
          return [
            [start.x + nx, start.z + nz], [end.x + nx, end.z + nz],
            [end.x - nx, end.z - nz], [start.x - nx, start.z - nz],
          ]
        })
        buildingWallSets.push({ object, polygons })
      } else if (Array.isArray(object.userData?.collisionPolygon) && object.userData.collisionPolygon.length >= 3) {
        const polygon = object.userData.collisionPolygon
        const xs = polygon.map(point => point[0])
        const zs = polygon.map(point => point[1])
        buildingObstacles.push({
          polygon,
          holes: [],
          minX: Math.min(...xs), maxX: Math.max(...xs),
          minZ: Math.min(...zs), maxZ: Math.max(...zs),
          staticCampus: true,
          sourceObject: object,
        })
      } else {
        buildingObstacles.push({
          minX: bounds.min.x, maxX: bounds.max.x,
          minZ: bounds.min.z, maxZ: bounds.max.z,
          staticCampus: true,
          sourceObject: object,
        })
      }
    })
    // 树冠用于视觉遮挡，碰撞仅按树干半径计算，避免把整片树冠误判成墙。
    const circularObstacleSources = []
    campus.traverse((object) => {
      const radius = Number(object.userData?.collisionRadius)
      if (!(radius > 0) || object.userData?.walkable === true) return
      const position = object.getWorldPosition(new THREE.Vector3())
      const obstacle = { x: position.x, z: position.z, radius }
      circularObstacles.push(obstacle)
      circularObstacleSources.push({ object, obstacle })
    })
    collisionWorld = new CollisionWorld(campus.userData.walkableBounds, buildingObstacles, 0.62)
    if (isReferenceSandbox || isAssetCampus) hideReferenceBaseGroundForChunkWorld()
    registerCampusSupportSurfaces(campus, collisionWorld)
    if (isBlankSandbox) {
      syncSandboxWalkableChunks()
      physicsRuntime = await PhysicsRuntime.create()
      syncSandboxPhysicsWorld()
    } else if (isReferenceSandbox || isAssetCampus) {
      initializeReferenceSandboxWorld()
    }
    for (const { object, polygons } of buildingWallSets) {
      object.userData.collisionObstacleStart = collisionWorld.obstacles.length
      polygons.forEach(polygon => {
        if (!collisionWorld.addPolygonObstacle({ outer: polygon })) return
        const obstacle = collisionWorld.obstacles[collisionWorld.obstacles.length - 1]
        if (obstacle) {
          obstacle.staticCampus = true
          obstacle.sourceObject = object
        }
      })
      object.userData.collisionObstacleCount = collisionWorld.obstacles.length - object.userData.collisionObstacleStart
      // 直接保存障碍引用：底景建筑被沙盒模型覆盖/恢复时不必依赖会随过滤变化的数组下标。
      object.userData.collisionObstacleRefs = collisionWorld.obstacles.slice(
        object.userData.collisionObstacleStart,
        object.userData.collisionObstacleStart + object.userData.collisionObstacleCount,
      )
    }
    // 树木、长椅和路灯使用圆形碰撞体，避免 AABB 方形外扩占用过多步行空间。
    // 同时记录障碍引用，参考树预转换为可编辑模型后由模型碰撞接管，原底景圆碰撞停用不重复。
    for (const { object, obstacle } of circularObstacleSources) {
      const before = collisionWorld.obstacles.length
      if (!collisionWorld.addCircleObstacle(obstacle)) continue
      const refs = collisionWorld.obstacles.slice(before)
      for (const ref of refs) {
        ref.staticCampus = true
        ref.sourceObject = object
      }
      if (refs.length) {
        object.userData.collisionObstacleRefs = [...(object.userData.collisionObstacleRefs || []), ...refs]
      }
    }
    // 湖水不可通行；中央湖区保留 holes 中定义的岛屿步行区域。
    // 必须使用与首页/编辑器预览相同的 FeatureCollection 派生层，不能读取过期静态 CAMPUS_AREAS。
    const toWorldRing = ring => ring.map(([x, y]) => {
      const point = datasetWorldTransform.pixelToWorld(x, y)
      return [point.x, point.z]
    })
    for (const area of (spatialLayers?.areas || []).filter(item => item.walkable !== true && item.polygon?.length >= 3)) {
      const before = collisionWorld.obstacles.length
      const added = collisionWorld.addPolygonObstacle({
        outer: toWorldRing(area.polygon),
        holes: (area.holes || []).map(toWorldRing),
      })
      if (!added) continue
      const refs = collisionWorld.obstacles.slice(before)
      const targets = collectFeatureTargets(area.id, { includeDisabled: true })
      for (const ref of refs) {
        ref.staticCampus = true
        ref.sourceObject = targets[0] || null
      }
      for (const target of targets) {
        target.userData.collisionObstacleRefs = [...(target.userData.collisionObstacleRefs || []), ...refs]
      }
    }
    // 道路默认可通行；若编辑者显式设置为不可通行，则按道路宽度生成面碰撞。
    const blockedRoads = (spatialLayers?.roads || []).filter(road => road.walkable === false)
    if (blockedRoads.length) {
      for (const polygon of roadNetworkToMultiPolygon(blockedRoads)) {
        const outer = polygon[0]
        if (!outer?.length) continue
        const before = collisionWorld.obstacles.length
        collisionWorld.addPolygonObstacle({
          outer: toWorldRing(outer.slice(0, -1)),
          holes: polygon.slice(1).map(ring => toWorldRing(ring.slice(0, -1))),
        })
        for (let index = before; index < collisionWorld.obstacles.length; index += 1) {
          collisionWorld.obstacles[index].staticCampus = true
        }
      }
    }
    outdoorCollisionWorld = collisionWorld
    cameraRig.setObstructionObjects(cameraObstacleRoots)
    // 3D 建筑模型延迟到用户切换 3D/跟随视角时加载，2.5D 总览不承担 GLB 下载与解析成本。
    input = new InputController(THREE, renderer.domElement, cameraRig, campus.userData.walkableBounds, collisionWorld, {
      movementBackend: isBlankSandbox ? 'rapier' : 'collision-world',
      ...(isMetricReference
        ? {
            walkSpeed: playerLocomotion.walkSpeed,
            runSpeed: playerLocomotion.runSpeed,
            navigationSpeed: playerLocomotion.walkSpeed,
          }
        : {}),
    })
    if (playerCharacterRuntime) input.setPlayerDimensions(playerCharacterRuntime.getInfo().dimensions)
    if (isBlankSandbox && physicsRuntime) input.setPhysicsRuntime(physicsRuntime)
    input.setFreeCameraMovementEnabled(sandboxFeaturesEnabled)
    input.onMovementInput = () => { if (sandboxFeaturesEnabled && cameraRig?.mode === 'overview') requestFrame() }
    input.attach()
    sandboxTransform = new TransformControls(cameraRig.camera, renderer.domElement)
    sandboxTransform.setMode('translate')
    sandboxTransform.addEventListener('dragging-changed', event => {
      // 只要 Gizmo 仍挂载在对象上，精调模式就继续独占相机输入；完成调整并 detach 后才恢复镜头。
      cameraRig?.setOrbitInteractionEnabled?.(!event.value && !sandboxTransform?.object)
      input?.setMovementEnabled(!event.value)
    })
    sandboxTransform.addEventListener('objectChange', () => {
      if (sandboxSelectedModel) {
        sandboxSelectionHelper?.update()
        const model = sandboxSelectedModel
        setSandboxModelTransform(model.userData.sandboxModelId, {
          position: model.position,
          rotation: model.rotation,
          scale: model.scale,
        })
      }
    })
    sandboxTransform.addEventListener('change', () => {
      invalidateDynamicShadowMap()
      requestFrame()
    })
    scene.add(sandboxTransform.getHelper())
    renderer.domElement.addEventListener('pointerdown', onSandboxPlacementPointerDown, true)
    renderer.domElement.addEventListener('pointermove', onSandboxPlacementPointerMove, true)
    renderer.domElement.addEventListener('pointerdown', onSandboxPointerDown)
    renderer.domElement.addEventListener('pointerdown', onScenePointerDown)
    renderer.domElement.addEventListener('pointerup', onScenePointerUp)
    renderer.domElement.addEventListener('pointerup', requestFrame)
    // 总览模式按需渲染：用户操作、相机阻尼或窗口变化时才请求下一帧。
    renderer.domElement.addEventListener('pointerdown', requestFrame)
    renderer.domElement.addEventListener('pointermove', onScenePointerMove)
    renderer.domElement.addEventListener('pointermove', requestFrame)
    renderer.domElement.addEventListener('wheel', requestFrame, { passive: true })
    if (cameraRig.viewMode === '3d') void ensureCampusBuildingModelsLoaded()

    hemisphereLight = new THREE.HemisphereLight(
      referenceEnvironment ? referenceEnvironment.hemisphereSky : '#fff2d8',
      referenceEnvironment ? referenceEnvironment.hemisphereGround : '#71865e',
      referenceEnvironment ? referenceEnvironment.hemisphereIntensity : 2.2,
    )
    scene.add(hemisphereLight)
    if (isMetricReference && campus.userData.contentBounds) {
      // 米制参考校园约 1600×1010 m：总览阴影相机按内容外接圆整体覆盖并让平行光目标位于校园中心，
      // 避免旧 ±100 阴影范围只覆盖地图中央一小块、远处建筑失去阴影。
      const bounds = campus.userData.contentBounds
      const radius = Math.hypot(bounds.width / 2, bounds.depth / 2)
      overviewShadowRig = createDirectionalLightRig(bounds.centerX, bounds.centerZ, radius + 30)
      directionalLightRig = overviewShadowRig
    }
    directionalLight = new THREE.DirectionalLight(
      referenceEnvironment ? referenceEnvironment.sunColor : '#ffe2b2',
      referenceEnvironment ? referenceEnvironment.sunIntensity : 2.7,
    )
    directionalLight.castShadow = true
    directionalLight.shadow.mapSize.set(2048, 2048)
    directionalLight.shadow.radius = 3
    if (isMetricReference) {
      directionalLightDirection = new THREE.Vector3(-55, 90, 45).normalize().toArray()
      applyDirectionalLightRig(directionalLightRig, directionalLightDirection)
    } else {
      directionalLight.position.set(-55, 90, 45)
      directionalLight.shadow.camera.left = -100
      directionalLight.shadow.camera.right = 100
      directionalLight.shadow.camera.top = 100
      directionalLight.shadow.camera.bottom = -100
      directionalLight.shadow.camera.near = 0.5
      directionalLight.shadow.camera.far = 320
      directionalLight.shadow.bias = -0.00015
      directionalLight.shadow.normalBias = 0.025
    }
    scene.add(directionalLight)
    scene.add(directionalLight.target)
    skyRuntime = createSkyRuntime(THREE)
    skyRuntime.group.name = 'world-sky-layer'
    scene.add(skyRuntime.group)
    skyRuntime.update(getSkyVisualState(getVirtualSunState(environmentConfig.time), environmentConfig.weather))
    skyRuntime.setIndoor(Boolean(indoorGroup))
    rainField = createRainFieldRuntime(THREE)
    scene.add(rainField.object)
    if (cameraRig?.camera) rainField.followCamera(cameraRig.camera.position)
    cloudLayer = createCloudLayerRuntime(THREE)
    scene.add(cloudLayer.object)
    cloudLayer.setCloudiness(resolveWeatherMode('clear').cloudiness)
    if (cameraRig?.camera) {
      cloudLayer.followCamera(cameraRig.camera.position)
      cloudLayer.setOrientation(cameraRig.camera)
    }
    snowField = createSnowFieldRuntime(THREE)
    scene.add(snowField.object)
    if (cameraRig?.camera) snowField.followCamera(cameraRig.camera.position)
    // 初始化默认 14:00 环境与默认晴天模式（强度 0.5）：首页无发布快照时也立即获得与沙盒一致的
    // 太阳方向、光色与强度；沙盒页 updateEnvironment 按同一默认值再次应用，结果保持一致。
    setWeatherMode(weatherModeName, weatherModeIntensity)
    syncRenderQuality()

    initializationStage = 'install-resize-observer'
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)
    resize()
    window.addEventListener('keydown', onKeyDown)
    if (isReferenceSandbox) {
      initializationStage = 'reference-editable-features'
      referenceSpatialLayersCache = spatialLayers
      initializeReferenceEditableFeatures()
    }
    referenceLod?.update(cameraRig.camera.position)
    campusDebugApi = {
      getState() {
        const camera = cameraRig?.camera
        return {
          initialized,
          readyAtMs: engineReadyAtMs,
          mode: cameraRig?.mode || null,
          viewMode: cameraRig?.viewMode || null,
          isMetricReference,
          referenceEditableFeatures: referenceEditableFeaturesSummary
            ? {
                total: referenceEditableFeaturesSummary.total,
                created: referenceEditableFeaturesSummary.created,
                failed: referenceEditableFeaturesSummary.failed,
                byType: { ...referenceEditableFeaturesSummary.byType },
              }
            : null,
          referenceEditableBuildings: referenceEditableFeaturesSummary
            ? {
                total: referenceEditableFeaturesSummary.byType.building,
                created: referenceEditableFeaturesSummary.byType.building,
                failed: referenceEditableFeaturesSummary.errors.filter(item => isReferenceBuildingFeatureInfo(campusFeatureInfoById.get(item.featureId))).length,
              }
            : null,
          sandboxModelCount: sandboxModels.size,
          referenceAutoModelCount: getReferenceFeatureAutoModelIds().length,
          renderedFrameCount,
          renderRequestCount,
          lastRenderCostMs: Number((Number(lastRenderCostMs) || 0).toFixed(3)),
          render: renderer ? { ...renderer.info.render } : null,
          memory: renderer ? { ...renderer.info.memory } : null,
          camera: camera ? {
            type: camera.type,
            position: camera.position.toArray(),
            near: camera.near,
            far: camera.far,
            zoom: camera.zoom,
          } : null,
          player: cameraRig?.player ? {
            x: Number(cameraRig.player.x.toFixed(2)),
            y: Number(cameraRig.player.y.toFixed(2)),
            z: Number(cameraRig.player.z.toFixed(2)),
          } : null,
          fog: scene?.fog ? { near: scene.fog.near, far: scene.fog.far } : null,
          lod: referenceLod?.getStats?.() || null,
          shadows: {
            ...(shadowSystem?.getDiagnostics?.() || {}),
            directional: directionalLight ? {
              position: directionalLight.position.toArray(),
              target: directionalLight.target?.position?.toArray?.() || null,
              orthoHalfExtent: directionalLight.shadow.camera.right,
              near: directionalLight.shadow.camera.near,
              far: directionalLight.shadow.camera.far,
            } : null,
          },
          contentBounds: campus?.userData?.contentBounds || null,
        }
      },
      // 验证/诊断用：把世界坐标投影为页面 CSS 像素（与 Orca 浏览器点击坐标一致）。
      projectWorldPoint(x, y, z) {
        if (!cameraRig?.camera || !renderer?.domElement) return null
        const rect = renderer.domElement.getBoundingClientRect()
        const point = new THREE.Vector3(Number(x) || 0, Number(y) || 0, Number(z) || 0).project(cameraRig.camera)
        return {
          x: Number((rect.left + (point.x + 1) / 2 * rect.width).toFixed(1)),
          y: Number((rect.top + (1 - point.y) / 2 * rect.height).toFixed(1)),
          ndc: { x: Number(point.x.toFixed(4)), y: Number(point.y.toFixed(4)), z: Number(point.z.toFixed(4)) },
          inside: point.z >= -1 && point.z <= 1 && Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1,
        }
      },
      // 验证/诊断用瞬移（不改变产品交互；用于快速把角色放到指定世界坐标截图/对比）。
      teleportPlayer(x, z) {
        if (!input || !Number.isFinite(Number(x)) || !Number.isFinite(Number(z))) return false
        const moved = input.teleportPlayer({ x: Number(x), y: input.playerEyeHeight, z: Number(z) })
        if (moved) {
          if (cameraRig?.mode === 'firstPerson') cameraRig.updateFirstPersonDesired?.()
          else if (cameraRig?.mode === 'thirdPerson') cameraRig.updateThirdPersonDesired?.()
          requestFrame()
        }
        return moved
      },
      // 同步渲染基准（render + gl.finish）：用于在后台/被遮挡标签页 rAF 被节流的环境下测量真实帧耗时。
      benchmark(frames = 30, options = {}) {
        if (!initialized || !renderer || !scene || !cameraRig?.camera) return null
        const count = Math.max(1, Math.min(120, Math.floor(Number(frames) || 30)))
        const refreshShadows = options?.refreshShadows === true
        const gl = renderer.getContext?.()
        const finish = () => { try { gl?.finish?.() } catch { /* ignore */ } }
        const renderOnce = () => {
          if (refreshShadows) renderer.shadowMap.needsUpdate = true
          renderer.render(scene, cameraRig.camera)
        }
        renderOnce()
        finish()
        const samples = []
        for (let index = 0; index < count; index += 1) {
          const startedAt = performance.now()
          renderOnce()
          finish()
          samples.push(performance.now() - startedAt)
        }
        samples.sort((a, b) => a - b)
        const total = samples.reduce((sum, value) => sum + value, 0)
        const average = total / count
        return {
          frames: count,
          refreshShadows,
          avgMs: Number(average.toFixed(2)),
          minMs: Number(samples[0].toFixed(2)),
          p95Ms: Number(samples[Math.min(count - 1, Math.floor(count * 0.95))].toFixed(2)),
          maxMs: Number(samples[count - 1].toFixed(2)),
          fpsEquivalent: Number((1000 / average).toFixed(1)),
          calls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          mode: cameraRig.mode,
          viewMode: cameraRig.viewMode,
          lod: referenceLod?.getStats?.() || null,
        }
      },
    }
    window.__campusDebug = campusDebugApi
    initialized = true
    engineReadyAtMs = Number(performance.now().toFixed(1))
    initializationStage = 'ready'
    if (renderDebugEnabled) {
      console.info('[CampusRenderDiagnostics] 引擎初始化完成', {
        canvasConnected: renderer.domElement.isConnected,
        sceneChildren: scene.children.length,
        cameraType: cameraRig.camera.type,
        cameraPosition: cameraRig.camera.position.toArray(),
      })
    }
    callbacks.onReady?.()
    requestFrame()
    } catch (error) {
      logRenderFailure('init', error)
      throw error
    }
  }


  function disposeMaterial(material) {
    // 复制后的实例拥有独立纹理；遍历全部直接纹理属性，避免遗漏 AO/位移等贴图。
    disposeSandboxMaterial(material)
  }

  function disposeObjectGroup(group) {
    group?.traverse((object) => {
      disposeOwnedGeometry(object.geometry)
      if (Array.isArray(object.material)) object.material.forEach(disposeMaterial)
      else disposeMaterial(object.material)
    })
  }

  function shouldShowBuildingModels() {
    return !editorPreviewActive && !indoorGroup
      && (cameraRig?.viewMode === '3d' || cameraRig?.mode !== 'overview')
  }

  async function ensureCampusBuildingModelsLoaded() {
    if (isRpgSample || loadedBuildingModels.length || !scene || disposed) return
    if (buildingModelsLoadPromise) return buildingModelsLoadPromise
    // GLB 模型体积较大；2.5D 总览使用程序化像素场景，不提前下载/解析 3D 建筑资产。
    buildingModelsLoadPromise = import('../world/buildings/loadCampusBuildingModels.js')
      .then(({ loadCampusBuildingModels }) => loadCampusBuildingModels(scene))
      .then((result) => {
        if (disposed || !scene) {
          for (const model of result.models || []) {
            model.parent?.remove(model)
            disposeObjectGroup(model)
          }
          return result
        }
        loadedBuildingModels = result.models || []
        const assetInventory = createCampusBuildingAssetInventory(
          spatialLayers?.buildings || [],
          result.manifest?.buildings || [],
          datasetWorldTransform.pixelToWorld,
        )
        callbacks.onAssetInventory?.(assetInventory)
        if (assetInventory.errors.length > 0) console.warn('[CampusAssetInventory] 建筑资产清单关联异常', assetInventory)
        else if (renderDebugEnabled) console.info('[CampusAssetInventory] 建筑资产清单', assetInventory.summary)
        const modelAudit = validateCampusBuildingModels(loadedBuildingModels, canonicalBuildingIds)
        const geometryRecords = loadedBuildingModels.map(model => {
          model.updateWorldMatrix(true, true)
          const bounds = new THREE.Box3().setFromObject(model)
          const position = model.getWorldPosition(new THREE.Vector3())
          return {
            buildingId: String(model.userData.buildingId ?? model.name ?? ''),
            bounds: bounds.isEmpty() ? null : {
              minX: bounds.min.x, maxX: bounds.max.x,
              minY: bounds.min.y, maxY: bounds.max.y,
              minZ: bounds.min.z, maxZ: bounds.max.z,
            },
            transform: { x: position.x, y: position.y, z: position.z, rotationY: model.rotation.y },
          }
        })
        const geometryAudit = auditCampusBuildingModelGeometry(
          spatialLayers?.buildings || [],
          geometryRecords,
          datasetWorldTransform.pixelToWorld,
        )
        callbacks.onAssetGeometryAudit?.(geometryAudit)
        if (geometryAudit.errorCount > 0) console.warn('[CampusAssetGeometryAudit] 建筑模型与 footprint 几何偏差', geometryAudit)
        else if (renderDebugEnabled) console.info('[CampusAssetGeometryAudit] 建筑模型几何审计', geometryAudit.summary)
        const assetAudit = {
          ...modelAudit,
          loadErrorCount: (result.errors || []).length,
          loadErrors: (result.errors || []).map(item => ({ buildingId: item.buildingId, code: item.code, message: item.error?.message || String(item.error) })),
          skippedCount: (result.skipped || []).length,
          skipped: result.skipped || [],
          manifestTotal: result.total || 0,
          loadedCount: loadedBuildingModels.length,
        }
        callbacks.onAssetAudit?.(assetAudit)
        if (assetAudit.errorCount > 0 || assetAudit.loadErrorCount > 0) console.warn('[CampusAssetAudit] 建筑 GLB 资产检查发现异常', assetAudit)
        else if (renderDebugEnabled) console.info('[CampusAssetAudit] 建筑 GLB 资产检查通过', assetAudit)
        for (const model of loadedBuildingModels) {
          model.visible = shouldShowBuildingModels()
          model.userData.objectType = 'building'
          model.updateMatrixWorld(true)
          // 已存在规范 Feature footprint 的建筑继续使用初始化时注册的墙段碰撞。
          // GLB 的世界 AABB 会填满凹角/斜边外侧空地，因此不能重复注册。
          // 仅对空间数据中没有 footprint 的独立模型保留 AABB 兜底。
          if (!canonicalBuildingIds.has(String(model.userData.buildingId)) && model.userData.walkable !== true) {
            const bounds = new THREE.Box3().setFromObject(model)
            if (!bounds.isEmpty()) outdoorCollisionWorld?.addObstacle({
              minX: bounds.min.x, maxX: bounds.max.x,
              minZ: bounds.min.z, maxZ: bounds.max.z,
            })
          }
        }
        cameraRig?.setObstructionObjects([...cameraObstacleRoots, ...loadedBuildingModels])
        invalidateShadowMap()
        callbacks.onAssetsLoaded?.(result)
        requestFrame()
        return result
      })
      .catch((error) => {
        buildingModelsLoadPromise = null
        callbacks.onAssetError?.(error)
        return null
      })
    return buildingModelsLoadPromise
  }

  function clearRpgPreview() {
    editorPreviewActive = false
    activeHorizonGround = null
    if (rpgPreviewGroup) {
      scene?.remove(rpgPreviewGroup)
      disposeObjectGroup(rpgPreviewGroup)
      rpgPreviewGroup = null
    }
    invalidateShadowMap()
    playerSpriteObject = campus?.getObjectByName('PixelExplorerSprite') || null
    requestFrame()
    // 基础校园由 campus 容器和独立加载的 GLB 建筑共同组成。
    // 预览退出时必须恢复两类对象，不能只恢复 campus 容器。
    if (campus) campus.visible = true
    loadedBuildingModels.forEach((model) => { model.visible = shouldShowBuildingModels() })
    cameraRig?.setObstructionObjects([
      ...(campus ? (() => { const roots = []; campus.traverse(object => { if (object.userData?.buildingId || object.userData?.objectType === 'building') roots.push(object) }); return roots })() : []),
      ...loadedBuildingModels,
    ])
    if (outdoorCollisionWorld && !indoorGroup) {
      collisionWorld = outdoorCollisionWorld
      if (input) input.collisionWorld = collisionWorld
    }
  }

  function previewRpgMap(document) {
    if (!scene || !document?.grid || !Array.isArray(document.layers)) return false
    clearRpgPreview()
    editorPreviewActive = true
    const width = Number(document.grid.width), height = Number(document.grid.height)
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) return false
    const unit = Number(document.worldUnitsPerTile) > 0 ? Number(document.worldUnitsPerTile) : 1
    const originX = -width * unit / 2, originZ = -height * unit / 2
    const palette = { grass:'#6eaa55','grass-dark':'#4f8745',dirt:'#b58a55',sand:'#d7c17c',stone:'#a5a69a',road:'#77796f','road-edge':'#aaa58c',water:'#4c9db5','water-deep':'#367c9d' }
    rpgPreviewGroup = new THREE.Group()
    rpgPreviewGroup.name = 'RpgMapLivePreview'
    const geometry = new THREE.BoxGeometry(unit, 0.12, unit), materials = new Map()
    for (const layer of document.layers) {
      if (layer.visible === false || layer.type !== 'tile') continue
      for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
        const tile=layer.tiles?.[y]?.[x]; if (!tile) continue
        const color=palette[tile] || '#777777'
        if (!materials.has(color)) materials.set(color,new THREE.MeshStandardMaterial({color,roughness:1}))
        const mesh=new THREE.Mesh(geometry,materials.get(color))
        mesh.position.set(originX+(x+.5)*unit,0,originZ+(y+.5)*unit); mesh.receiveShadow=true
        rpgPreviewGroup.add(mesh)
      }
    }
    for (const object of document.objects || []) {
      const asset=String(object.assetId || ''), w=Math.max(.25,Number(object.width)||1)*unit, d=Math.max(.25,Number(object.height)||1)*unit
      const group=new THREE.Group(), material=new THREE.MeshStandardMaterial({color:object.color||'#39764a',roughness:.9})
      if (asset==='tree') {
        const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.09*unit,.12*unit,1.15*unit,6),new THREE.MeshStandardMaterial({color:'#765238'})); trunk.position.y=.575*unit
        const crown=new THREE.Mesh(new THREE.ConeGeometry(Math.max(w,d)*.42,1.8*unit,7),material); crown.position.y=1.85*unit; group.add(trunk,crown)
      } else if (asset==='lamp') {
        const pole=new THREE.Mesh(new THREE.CylinderGeometry(.045*unit,.07*unit,2.3*unit,6),new THREE.MeshStandardMaterial({color:'#4d5148'})); pole.position.y=1.15*unit
        const lamp=new THREE.Mesh(new THREE.SphereGeometry(.16*unit,7,5),new THREE.MeshStandardMaterial({color:'#f2d98a',emissive:'#80652c'})); lamp.position.y=2.35*unit; group.add(pole,lamp)
      } else {
        const h=(asset==='bridge'?.38:.22)*unit, mesh=new THREE.Mesh(new THREE.BoxGeometry(w*.92,h,d*.92),material); mesh.position.y=h/2; group.add(mesh)
      }
      group.position.set(originX+(Number(object.x)+w/unit/2)*unit,0,originZ+(Number(object.y)+d/unit/2)*unit)
      group.rotation.y=-(Number(object.rotation)||0)*Math.PI/180
      group.userData.rpgObjectId=object.id; rpgPreviewGroup.add(group)
    }
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(width*unit,height*unit),new THREE.MeshStandardMaterial({color:'#6eaa55',roughness:1}))
    ground.rotation.x=-Math.PI/2; ground.position.set(0,-.09,0); ground.receiveShadow=true; rpgPreviewGroup.add(ground)
    scene.add(rpgPreviewGroup)
    invalidateShadowMap()
    requestFrame()
    if (campus) campus.visible = false
    loadedBuildingModels.forEach((model) => { model.visible = false })
    cameraRig?.focusBounds(width*unit,height*unit)
    return true
  }

  function setBuildingTemplates(templates) {
    options.buildingTemplates = Array.isArray(templates) ? templates.filter(item => item?.status === 'ready') : []
  }

  function previewCampusPlan(document) {
    if (!scene || !document) return false
    // Prefer the canonical GeoJSON FeatureCollection; legacy arrays are a transitional UI adapter.
    if (document.featureCollection?.type === 'FeatureCollection') {
      const canonicalDocument = fromCampusFeatureCollection(document.featureCollection)
      const sharedRenderData = createCampusSceneRenderData(document.featureCollection)
      document = { ...document, ...canonicalDocument, ...sharedRenderData.previewDocument }
    } else {
      const legacyFeatureCollection = toCampusFeatureCollection(document)
      const sharedRenderData = createCampusSceneRenderData(legacyFeatureCollection)
      document = { ...document, ...sharedRenderData.previewDocument }
    }
    if (!Array.isArray(document.buildings) || !Array.isArray(document.roads)) return false
    clearRpgPreview()
    editorPreviewActive = true
    rpgPreviewGroup = new THREE.Group()
    rpgPreviewGroup.name = 'CampusPlanLivePreview'

    // 复制完整 3D 人物层级；预览对象独立持有几何/材质，避免退出预览时释放正式场景资源。
    const sourcePlayer = campus?.getObjectByName('PixelExplorerSprite')
    if (sourcePlayer?.isGroup) {
      const previewPlayer = sourcePlayer.clone(true)
      previewPlayer.name = 'CampusPlanPlayerSprite'
      previewPlayer.traverse(object => {
        if (!object.isMesh) return
        object.geometry = object.geometry.clone()
        const cloneMaterial = material => {
          const cloned = material.clone()
          // 预览副本独立持有贴图；退出预览释放资源时不能销毁正式角色的接触阴影纹理。
          if (material.map) cloned.map = material.map.clone()
          return cloned
        }
        if (Array.isArray(object.material)) object.material = object.material.map(cloneMaterial)
        else object.material = cloneMaterial(object.material)
      })
      previewPlayer.userData.updateAnimation = sourcePlayer.userData.updateAnimation?.bind(previewPlayer)
      previewPlayer.position.copy(sourcePlayer.position)
      previewPlayer.visible = true
      rpgPreviewGroup.add(previewPlayer)
      playerSpriteObject = previewPlayer
    }
    const calibratedPoint = (x, y) => mapEditorPointToCalibratedWorld(
      [x, y],
      document.calibration,
      document.referenceImage,
      Number(document.worldUnitsPerCampusUnit || 1),
    ) || mapPixelToWorld(x, y)

    // 世界范围从完整编辑文档计算，不再假设校园永远只有 640×480 / 150×96。
    // workspaceBounds 包含视口原点参考范围和超出底图的新增要素。
    const sourcePoints = []
    const addSourcePoints = (points) => {
      if (Array.isArray(points)) for (const point of points) {
        if (Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])) sourcePoints.push(point)
      }
    }
    for (const building of document.buildings || []) {
      if (Array.isArray(building.footprint)) addSourcePoints(building.footprint)
      else if (Array.isArray(building.rect)) {
        const [left, top, right, bottom] = building.rect
        addSourcePoints([[left, top], [right, top], [right, bottom], [left, bottom]])
      }
    }
    for (const area of document.areas || []) {
      if (Array.isArray(area.polygon)) addSourcePoints(area.polygon)
      else if (Array.isArray(area.rect)) {
        const [left, top, right, bottom] = area.rect
        addSourcePoints([[left, top], [right, top], [right, bottom], [left, bottom]])
      }
    }
    for (const road of document.roads || []) addSourcePoints(road.points)
    for (const object of document.objects || []) if (object.geometry?.type === 'Point') addSourcePoints([object.geometry.coordinates])
    const workspace = document.workspaceBounds
    if (workspace && [workspace.minX, workspace.minY, workspace.maxX, workspace.maxY].every(Number.isFinite)) {
      addSourcePoints([[workspace.minX, workspace.minY], [workspace.maxX, workspace.minY], [workspace.maxX, workspace.maxY], [workspace.minX, workspace.maxY]])
    }
    if (!sourcePoints.length) addSourcePoints([[36, 92], [612, 460]])
    const worldPoints = sourcePoints.map(([x, y]) => calibratedPoint(x, y))
    const minX = Math.min(...worldPoints.map(point => point.x))
    const maxX = Math.max(...worldPoints.map(point => point.x))
    const minZ = Math.min(...worldPoints.map(point => point.z))
    const maxZ = Math.max(...worldPoints.map(point => point.z))
    const centerX = (minX + maxX) / 2
    const centerZ = (minZ + maxZ) / 2
    // 内容边界只由校园要素/工作区决定；远景地面尺寸不能参与相机取景和角色活动边界计算。
    const contentWidth = Math.max(20, maxX - minX)
    const contentDepth = Math.max(20, maxZ - minZ)
    const margin = Math.max(8, Math.max(contentWidth, contentDepth) * 0.04)
    // 远景地面只负责填充视野，不代表校园内容范围。
    const groundWidth = Math.max(4000, contentWidth + margin * 2)
    const groundDepth = Math.max(4000, contentDepth + margin * 2)
    const ground = new THREE.Mesh(
      // 相机低角度观察时，地面边界会被投影成横向截断线；大尺寸平面并随相机水平位置移动，
      // 让地面边缘始终远离当前视锥体。校园内容边界仍使用独立的 contentWidth/contentDepth。
      new THREE.PlaneGeometry(Math.max(12000, groundWidth), Math.max(12000, groundDepth)),
      new THREE.MeshStandardMaterial({ color: '#8eae69', roughness: 1 }),
    )
    ground.name = 'campus-preview-horizon-ground'
    ground.rotation.x = -Math.PI / 2
    ground.position.set(centerX, -0.12, centerZ)
    ground.receiveShadow = true
    ground.userData.supportsStanding = true
    ground.userData.walkable = true
    ground.userData.supportSurfaceId = 'campus-preview:horizon-ground'
    activeHorizonGround = ground
    rpgPreviewGroup.add(ground)

    for (const area of document.areas || []) {
      if (area.polygon?.length >= 3) {
        const points = area.polygon.map(([x, y]) => {
          const p = calibratedPoint(x, y)
          return new THREE.Vector2(p.x, -p.z)
        })
        const shape = new THREE.Shape(points)
        for (const hole of area.holes || []) {
          if (!Array.isArray(hole) || hole.length < 3) continue
          const holePoints = hole.map(([x, y]) => {
            const point = calibratedPoint(x, y)
            return new THREE.Vector2(point.x, -point.z)
          })
          shape.holes.push(new THREE.Path(holePoints))
        }
        const mesh = new THREE.Mesh(
          new THREE.ShapeGeometry(shape),
          new THREE.MeshStandardMaterial({ color: ({ water: '#68b9b5', sports: '#b9b69f', vegetation: '#78936d', plaza: '#b8b2a0', parking: '#858b8d' }[area.type] || '#a4bd83'), roughness: area.type === 'water' ? 0.32 : 1 }),
        )
        mesh.rotation.x = -Math.PI / 2
        mesh.position.y = 0.015
        mesh.receiveShadow = true
        if (area.type !== 'water' && area.walkable !== false) {
          mesh.userData.supportsStanding = true
          mesh.userData.walkable = true
          mesh.userData.supportSurfaceId = 'campus-preview:area:' + String(area.id || 'polygon')
        }
        rpgPreviewGroup.add(mesh)
      } else if (area.rect) {
        const [left, top, right, bottom] = area.rect
        const corners = [[left, top], [right, top], [right, bottom], [left, bottom]]
          .map(([x, y]) => calibratedPoint(x, y))
        const shape = new THREE.Shape(corners.map((point) => new THREE.Vector2(point.x, -point.z)))
        const mesh = new THREE.Mesh(
          new THREE.ShapeGeometry(shape),
          new THREE.MeshStandardMaterial({ color: ({ water: '#68b9b5', sports: '#b9b69f', vegetation: '#78936d', plaza: '#b8b2a0', parking: '#858b8d' }[area.type] || '#829a70'), roughness: area.type === 'water' ? 0.32 : 1, side: THREE.DoubleSide }),
        )
        mesh.rotation.x = -Math.PI / 2
        mesh.position.y = 0.02
        if (area.type !== 'water' && area.walkable !== false) {
          mesh.userData.supportsStanding = true
          mesh.userData.walkable = true
          mesh.userData.supportSurfaceId = 'campus-preview:area:' + String(area.id || 'rect')
        }
        rpgPreviewGroup.add(mesh)
      }
    }

    // 点/实例类对象直接从统一 Feature 文档生成；不再依赖画布硬编码装饰。
    for (const feature of document.objects || []) {
      if (feature.geometry?.type !== 'Point' || !Array.isArray(feature.geometry.coordinates)) continue
      const point = calibratedPoint(feature.geometry.coordinates[0], feature.geometry.coordinates[1])
      const type = feature.type || feature.properties?.type || 'tree'
      const scale = Math.max(0.2, Number(feature.properties?.scale) || 1)
      const group = new THREE.Group()
      group.name = `campus-feature-${feature.id || type}`
      group.userData.campusFeatureId = feature.id
      group.userData.objectType = type
      group.position.set(point.x, 0, point.z)
      group.rotation.y = THREE.MathUtils.degToRad(Number(feature.properties?.rotation) || 0)
      if (type === 'tree') {
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12 * scale, 0.16 * scale, 1.1 * scale, 5), new THREE.MeshStandardMaterial({ color: '#79583b', roughness: 1 }))
        trunk.position.y = 0.55 * scale
        const crown = new THREE.Mesh(new THREE.ConeGeometry(0.72 * scale, 1.65 * scale, 6), new THREE.MeshStandardMaterial({ color: '#477b48', roughness: 1 }))
        crown.position.y = 1.75 * scale
        group.add(trunk, crown)
      } else if (type === 'streetlight') {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045 * scale, 0.06 * scale, 2.8 * scale, 6), new THREE.MeshStandardMaterial({ color: '#59645e', metalness: 0.35, roughness: 0.6 }))
        pole.position.y = 1.4 * scale
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16 * scale, 8, 6), new THREE.MeshStandardMaterial({ color: '#f5dfa0', emissive: '#b68a42', emissiveIntensity: 0.25 }))
        lamp.position.set(0, 2.82 * scale, 0)
        group.add(pole, lamp)
      } else if (type === 'bench') {
        const material = new THREE.MeshStandardMaterial({ color: '#98734f', roughness: 0.9 })
        const seat = new THREE.Mesh(new THREE.BoxGeometry(1.1 * scale, 0.12 * scale, 0.38 * scale), material)
        seat.position.y = 0.48 * scale
        const back = new THREE.Mesh(new THREE.BoxGeometry(1.1 * scale, 0.48 * scale, 0.1 * scale), material)
        back.position.set(0, 0.76 * scale, -0.14 * scale)
        group.add(seat, back)
      } else {
        const sculpture = new THREE.Mesh(new THREE.OctahedronGeometry(0.55 * scale, 0), new THREE.MeshStandardMaterial({ color: '#8c7b9e', roughness: 0.65, metalness: 0.18 }))
        sculpture.position.y = 0.58 * scale
        group.add(sculpture)
      }
      group.traverse(child => { if (child.isMesh) { child.castShadow = true; child.receiveShadow = true } })
      rpgPreviewGroup.add(group)
    }

    const roadNetwork = roadNetworkToMultiPolygon(document.roads)
    roadNetwork.forEach((polygon, polygonIndex) => {
      const outer = polygon[0]
      if (!outer || outer.length < 4) return
      const toShapePoint = ([x, y]) => {
        const point = calibratedPoint(x, y)
        return new THREE.Vector2(point.x, -point.z)
      }
      const shape = new THREE.Shape(outer.slice(0, -1).map(toShapePoint))
      for (const hole of polygon.slice(1)) {
        if (hole.length < 4) continue
        const path = new THREE.Path(hole.slice(0, -1).map(toShapePoint))
        shape.holes.push(path)
      }
      const geometry = new THREE.ShapeGeometry(shape)
      geometry.rotateX(-Math.PI / 2)
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({ color: '#c4a477', roughness: 1, side: THREE.DoubleSide }),
      )
      mesh.position.y = 0.075
      mesh.name = `RoadNetworkUnion-${polygonIndex + 1}`
      mesh.userData.supportsStanding = true
      mesh.userData.walkable = true
      mesh.userData.supportSurfaceId = 'campus-preview:road:' + String(polygonIndex + 1)
      mesh.receiveShadow = true
      rpgPreviewGroup.add(mesh)
    })

    const buildingMaterials = createCampusMaterials(THREE)
    const invalidBuildingFootprints = []
    for (const building of document.buildings) {
      const footprint = Array.isArray(building.footprint) && building.footprint.length >= 3
        ? building.footprint
        : Array.isArray(building.rect) && building.rect.length === 4
          ? [[building.rect[0], building.rect[1]], [building.rect[2], building.rect[1]], [building.rect[2], building.rect[3]], [building.rect[0], building.rect[3]]]
          : null
      if (!footprint) continue
      const footprintValidation = validateBuildingFootprint(footprint)
      if (!footprintValidation.valid) {
        invalidBuildingFootprints.push({ id: building.id, label: building.label, errors: footprintValidation.errors })
        continue
      }
      const worldPoints = footprint.map(([x, y]) => {
        const point = calibratedPoint(x, y)
        return { x: point.x, z: point.z }
      })
      const minX = Math.min(...worldPoints.map(point => point.x))
      const maxX = Math.max(...worldPoints.map(point => point.x))
      const minZ = Math.min(...worldPoints.map(point => point.z))
      const maxZ = Math.max(...worldPoints.map(point => point.z))
      const centerX = (minX + maxX) / 2
      const centerZ = (minZ + maxZ) / 2
      const width = Math.max(4.2, maxX - minX)
      const depth = Math.max(2.4, maxZ - minZ)
      const localShape = new THREE.Shape(worldPoints.map(point => new THREE.Vector2(point.x - centerX, -(point.z - centerZ))))
      const publishedTemplate = options.buildingTemplates?.find(entry => entry.templateId === building.modelTemplateId && entry.status === 'ready') || null
      const design = publishedTemplate?.modelType === 'procedural' ? publishedTemplate.buildingDesign || {} : {}
      const height = Math.max(2.2, Number(design.height ?? building.height ?? (building.floors ? building.floors * 0.45 : 3.4)))
      const group = createPixelBuilding(THREE, {
        footprint: localShape, width, depth, height,
        floors: design.floors ?? building.floors,
        roofStyle: design.roofStyle ?? building.roofStyle,
        roofRise: design.roofRise ?? building.roofRise,
        windowDensity: design.windowDensity ?? building.windowDensity,
        windowWidth: design.windowWidth ?? building.windowWidth,
        windowHeight: design.windowHeight ?? building.windowHeight,
        doorWidth: design.doorWidth ?? building.doorWidth,
        facadeStyle: design.facadeStyle ?? building.facadeStyle,
        hasBalconies: design.hasBalconies ?? building.hasBalconies,
        balconyFloors: design.balconyFloors ?? building.balconyFloors,
        columnCount: design.columnCount ?? building.columnCount,
        roofColor: design.roofColor ?? building.roofColor,
        facadeSections: design.facadeSections ?? building.facadeSections,
        hasArcade: design.hasArcade ?? building.hasArcade,
        podiumFloors: design.podiumFloors ?? building.podiumFloors,
        windowColumns: design.windowColumns ?? building.windowColumns,
        entranceEdgeIndex: building.entranceEdgeIndex,
        template: design.template || building.template || building.label,
        materials: buildingMaterials,
        label: building.label || building.id || 'Campus Building',
        confidence: building.confidence || 'unverified',
      })
      group.position.set(centerX, 0.16, centerZ)
      group.userData.campusBuildingId = building.id
      group.userData.objectType = 'building'
      group.userData.displayName = building.label
      group.userData.modelTemplateId = publishedTemplate?.templateId || null
      if (publishedTemplate?.modelType === 'glb' && publishedTemplate.modelFile?.url && options.assetBaseUrl) {
        const modelUrl = new URL(publishedTemplate.modelFile.url, options.assetBaseUrl).toString()
        new GLTFLoader().load(modelUrl, gltf => {
          const model = gltf.scene
          const originalBounds = new THREE.Box3().setFromObject(model)
          const size = originalBounds.getSize(new THREE.Vector3())
          const fit = Math.min(width / Math.max(size.x, 0.001), depth / Math.max(size.z, 0.001), height / Math.max(size.y, 0.001))
          model.scale.setScalar(fit)
          const fitted = new THREE.Box3().setFromObject(model)
          const center = fitted.getCenter(new THREE.Vector3())
          model.position.set(-center.x, -fitted.min.y, -center.z)
          group.traverse(node => { if (node !== group && node.geometry) node.geometry.dispose() })
          group.clear()
          group.add(model)
        }, undefined, error => console.warn('[CampusEditorPreview] GLB 模板加载失败，保留程序化回退：', publishedTemplate.templateId, error))
      }
      rpgPreviewGroup.add(group)
    }
    rpgPreviewGroup.userData.invalidBuildingFootprints = invalidBuildingFootprints
    if (invalidBuildingFootprints.length) {
      console.warn('三维预览已跳过无效建筑轮廓：', invalidBuildingFootprints)
    }

    scene.add(rpgPreviewGroup)
    invalidateShadowMap()
    cameraRig?.setObstructionObjects(rpgPreviewGroup.children.filter(object => object.userData?.objectType === 'building'))
    if (campus) campus.visible = false
    // GLB 建筑模型直接挂载在 scene 下，不属于 campus 容器；必须单独隐藏，
    // 否则预览中会同时残留原校园建筑，看起来像没有切换到编辑方案。
    loadedBuildingModels.forEach((model) => { model.visible = false })
    // 编辑器实时预览使用当前文档的地面边界和建筑碰撞体，不能沿用旧校园场景的碰撞数据。
    const previewBounds = {
      minX: minX - margin, maxX: maxX + margin,
      minZ: minZ - margin, maxZ: maxZ + margin,
    }
    const previewObstacles = []
    rpgPreviewGroup.updateMatrixWorld(true)
    rpgPreviewGroup.traverse(object => {
      if (object.userData?.objectType !== 'building') return
      const bounds = new THREE.Box3().setFromObject(object)
      if (!bounds.isEmpty()) previewObstacles.push({ minX: bounds.min.x, maxX: bounds.max.x, minZ: bounds.min.z, maxZ: bounds.max.z })
    })
    collisionWorld = new CollisionWorld(previewBounds, previewObstacles, 0.62)
    registerCampusSupportSurfaces(rpgPreviewGroup, collisionWorld)
    input.collisionWorld = collisionWorld
    const safeSpawn = collisionWorld.resolvePosition(cameraRig.player)
    cameraRig.player.x = safeSpawn.x
    cameraRig.player.z = safeSpawn.z
    // 相机按真实校园内容范围取景，不能按 4000 单位的远景地面取景。
    cameraRig?.focusBounds(contentWidth + margin * 2, contentDepth + margin * 2, centerX, centerZ, { immediate: true })
    if (cameraRig.mode === 'firstPerson') cameraRig.updateFirstPersonDesired()
    else if (cameraRig.mode === 'thirdPerson') cameraRig.updateThirdPersonDesired()
    requestFrame()
    return true
  }


  function clearNavigationVisuals() {
    if (!navigationVisualGroup) return
    scene?.remove(navigationVisualGroup)
    disposeObjectGroup(navigationVisualGroup)
    navigationVisualGroup = null
  }

  function showNavigationVisuals(path) {
    clearNavigationVisuals()
    if (!Array.isArray(path) || path.length < 2) return
    navigationVisualGroup = new THREE.Group()
    navigationVisualGroup.name = 'IndoorNavigationVisuals'
    const points = path.map(point => new THREE.Vector3(point.x, 0.075, point.z))
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineBasicMaterial({ color: 0xf5c85b, transparent: true, opacity: 0.95 }),
    )
    navigationVisualGroup.add(line)
    const target = path[path.length - 1]
    const marker = new THREE.Mesh(
      new THREE.RingGeometry(0.28, 0.42, 20),
      new THREE.MeshBasicMaterial({ color: 0xffdf78, side: THREE.DoubleSide }),
    )
    marker.rotation.x = -Math.PI / 2
    marker.position.set(target.x, 0.09, target.z)
    navigationVisualGroup.add(marker)
    scene.add(navigationVisualGroup)
  }

  function navigateIndoorTo(point) {
    const graph = indoorGroup?.userData.navigationGraph
    const route = graph?.findPath(
      { x: cameraRig.player.x, z: cameraRig.player.z },
      { x: point.x, z: point.z },
    )
    if (route?.length > 1 && input.setNavigationPath(route)) {
      showNavigationVisuals(route)
      navigationWasActive = true
      callbacks.onIndoorPromptChange?.({ visible: false })
      return true
    }
    input.setNavigationPath(null)
    clearNavigationVisuals()
    navigationWasActive = false
    callbacks.onIndoorPromptChange?.({ visible: true, text: '该位置不可到达，请选择走廊或房间入口' })
    return false
  }

  function getAdjacentStairTargetLevel() {
    if (!indoorBuilding || !indoorGroup?.userData?.stairPath || !cameraRig?.player) return null
    const levels = indoorBuilding.floors.map(floor => floor.level).sort((a, b) => a - b)
    const index = levels.indexOf(currentIndoorFloor)
    if (index < 0) return null
    const path = indoorGroup.userData.stairPath
    const distanceToStart = Math.hypot(cameraRig.player.x - path.start.x, cameraRig.player.z - path.start.z)
    const distanceToEnd = Math.hypot(cameraRig.player.x - path.end.x, cameraRig.player.z - path.end.z)
    // 楼梯两端分别代表上行/下行入口；按角色实际走到的平台决定方向。
    if (distanceToStart <= distanceToEnd) return levels[index + 1] ?? null
    return levels[index - 1] ?? null
  }

  function navigateToIndoorFloor(targetLevel) {
    if (!indoorGroup || !indoorBuilding || stairTransition || activeIndoorRoom) return false
    const plan = planIndoorFloorRoute(indoorBuilding, currentIndoorFloor, Number(targetLevel))
    if (!plan) return false
    if (!plan.transitions.length) {
      pendingIndoorFloorTarget = null
      input?.setNavigationPath(null)
      clearNavigationVisuals()
      navigationWasActive = false
      return true
    }
    pendingIndoorFloorTarget = Number(targetLevel)
    const stairPath = indoorGroup.userData.stairPath
    const traversal = getStairTraversalPoints(stairPath, plan.transitions[0].direction)
    if (!traversal) {
      pendingIndoorFloorTarget = null
      return false
    }
    if (isAtStairLanding(cameraRig.player, traversal.entry)) {
      const started = beginStairTransition(plan.transitions[0].toLevel)
      if (!started) pendingIndoorFloorTarget = null
      return started
    }
    const started = navigateIndoorTo(traversal.entry)
    if (!started) pendingIndoorFloorTarget = null
    return started
  }

  function onScenePointerDown(event) {
    // 校园底景（含参考校园沙盒）在总览/跟随/第一人称下都允许点选；空白沙盒保持原逻辑。
    const campusSelectionEnabled = !isBlankSandbox
    if (event.button !== 0 || (!chunkManagementActive && !placementState && cameraRig?.mode !== 'overview' && !indoorGroup && generatedAssets.size === 0 && !campusSelectionEnabled)) { pointerStart = null; return }
    pointerStart = { x: event.clientX, y: event.clientY, pointerId: event.pointerId }
  }

  function onScenePointerMove(event) {
    if (placementState) updatePlacementFromPointer(event)
  }

  function onScenePointerUp(event) {
    if (!pointerStart || pointerStart.pointerId !== event.pointerId) return
    const moved = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y)
    pointerStart = null
    const modelHitOnPointerDown = sandboxPointerModelHit
    sandboxPointerModelHit = false
    if (placementState) {
      updatePlacementFromPointer(event)
      confirmGeneratedAssetPlacement()
      return
    }
    if (chunkManagementActive) {
      if (moved <= 5) selectSandboxChunkFromPointer(event)
      return
    }
    if (moved > 5) return
    if (isBlankSandbox && cameraRig?.mode !== 'overview' && !indoorGroup && generatedAssets.size === 0) return
    const rect = renderer.domElement.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    let pointerClientX = event.clientX
    let pointerClientY = event.clientY
    if (cameraRig?.mode === 'firstPerson'
      && typeof document !== 'undefined'
      && renderer?.domElement
      && document.pointerLockElement === renderer.domElement) {
      // 指针锁定时鼠标坐标不再代表准星位置，按屏幕中心（准星）拾取。
      pointerClientX = rect.left + rect.width / 2
      pointerClientY = rect.top + rect.height / 2
    }
    pointerNdc.set(((pointerClientX - rect.left) / rect.width) * 2 - 1, -((pointerClientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointerNdc, cameraRig.camera)
    // 模型优先：按下时命中了沙盒模型，抬起时保持模型/部件选中，不被模型背后的底景要素覆盖。
    if (modelHitOnPointerDown) return
    if (indoorGroup) {
      const indoorHits = raycaster.intersectObjects(indoorGroup.children, true)
      const indoorTarget = indoorHits.find(hit => hit.object.userData?.interactionData)?.object
      if (indoorTarget?.userData?.interactionData) {
        const interaction = indoorTarget.userData.interactionData
        if (interaction.action === 'enter-room' && interaction.roomId) {
          const doorway = (indoorGroup.userData.roomInteractions || []).find(item => item.roomId === interaction.roomId)
          if (doorway) navigateIndoorTo(doorway.approach)
          return
        }
        if (interaction.action === 'change-floor') {
          const stairs = indoorGroup.userData.stairPoint
          if (stairs) navigateIndoorTo(stairs)
          return
        }
        selectIndoorObject(indoorTarget)
        return
      }
      const floorHit = indoorHits.find(hit => hit.object.name === 'indoor-floor-slab')
      if (floorHit) { navigateIndoorTo({ x: floorHit.point.x, z: floorHit.point.z }); return }
    }
    if (generatedAssetsGroup) {
      const assetHits = raycaster.intersectObjects(generatedAssetsGroup.children, true)
      let assetTarget = assetHits[0]?.object || null
      while (assetTarget && assetTarget !== generatedAssetsGroup && !assetTarget.userData?.generatedAssetId) assetTarget = assetTarget.parent
      if (assetTarget?.userData?.generatedAssetId) { selectGeneratedAsset(assetTarget); return }
    }
    const hits = raycaster.intersectObjects(campus.children.filter(child => child !== generatedAssetsGroup), true)
    const resolved = resolveCampusSelectionHit(hits)
    if (!resolved) return clearSelection()
    if (resolved.featureId) return selectObject(resolved.featureId)
    if (resolved.target.userData?.featureId) selectObject(resolved.target.userData.featureId)
    else selectCampusObject(resolved.target)
  }

  // 从命中列表里找到第一个真正可归属到要素（或校园对象）的命中：
  // - LOD 隐藏的细节子 Mesh 可能仍被 raycast 命中，这里不按 object.visible 过滤，而是向上回溯到可见的 featureId 节点；
  // - InstancedMesh（参考校园树木）用命中实例的 instanceId 映射回 featureId；
  // - 阴影/接触阴影等 selectionIgnore 对象不参与拾取，避免挡住地面/道路。
  function resolveCampusSelectionHit(hits) {
    for (const hit of hits || []) {
      const object = hit?.object
      if (!object || object.userData?.selectionIgnore === true) continue
      if (hit.instanceId !== undefined && hit.instanceId !== null) {
        const ids = object.userData?.instanceFeatureIds
        if (Array.isArray(ids)) {
          const featureId = ids[Number(hit.instanceId)]
          if (featureId !== undefined && featureId !== null && featureId !== '') {
            return { featureId: String(featureId), hit }
          }
        }
        continue
      }
      let target = object
      while (target && target !== campus
        && !target.userData?.featureId
        && !target.userData?.buildingId
        && target.userData?.objectType !== 'landmark-label') target = target.parent
      if (!target || target === campus) continue
      if (target.visible === false) continue
      // 已被沙盒模型覆盖的底景建筑不再参与拾取；点击落在模型上时由沙盒模型优先选中。
      if (hasDisabledReferenceFeatureAncestor(object) || hasDisabledReferenceFeatureAncestor(target)) continue
      return { target, hit }
    }
    return null
  }

  function buildTreeInstanceIndex(root) {
    const index = new Map()
    root?.traverse?.(object => {
      if (!object.isInstancedMesh || object.userData?.selectionIgnore === true) return
      const ids = object.userData?.instanceFeatureIds
      if (!Array.isArray(ids)) return
      ids.forEach((featureId, instanceId) => {
        if (featureId === undefined || featureId === null || featureId === '') return
        index.set(String(featureId), { mesh: object, instanceId })
      })
    })
    return index
  }

  function buildReferenceFeatureTargetsCache() {
    const map = new Map()
    if (!campus) return map
    campus.traverse(object => {
      if (object === generatedAssetsGroup) return
      const raw = object.userData?.featureId
      if (raw === undefined || raw === null || raw === '') return
      const key = String(raw)
      const list = map.get(key)
      if (list) list.push(object)
      else map.set(key, [object])
    })
    return map
  }

  function collectFeatureTargets(featureId, { includeDisabled = false } = {}) {
    const id = String(featureId ?? '')
    if (!campus || !id) return []
    if (referenceFeatureTargetsCache) {
      const cached = referenceFeatureTargetsCache.get(id)
      if (!cached?.length) return []
      if (includeDisabled) return cached.slice()
      return cached.filter(object => !hasDisabledReferenceFeatureAncestor(object))
    }
    const targets = []
    campus.traverse(object => {
      if (object === generatedAssetsGroup) return
      if (!includeDisabled && hasDisabledReferenceFeatureAncestor(object)) return
      if (String(object.userData?.featureId ?? '') === id) targets.push(object)
    })
    return targets
  }

  const FEATURE_SELECTION_EMISSIVE = '#f0b84d'
  const FEATURE_SELECTION_EMISSIVE_INTENSITY = 0.65

  // 底景材质（墙/屋顶/窗/道路/水体等）在场景内共享，直接改 emissive 会把同类要素全部点亮。
  // 选中的要素改为临时换上克隆材质，取消选中时恢复原材质并释放克隆。
  function applyHighlightMaterial(source) {
    if (!source?.clone) return null
    const clone = source.clone()
    if (clone.emissive?.set) {
      clone.emissive.set(FEATURE_SELECTION_EMISSIVE)
      clone.emissiveIntensity = FEATURE_SELECTION_EMISSIVE_INTENSITY
    } else if (clone.color?.lerp) {
      clone.color.lerp(new THREE.Color(FEATURE_SELECTION_EMISSIVE), 0.55)
    }
    clone.needsUpdate = true
    return clone
  }

  function createTreeHighlightOverlay(entry) {
    if (!scene || !entry?.mesh?.geometry || !entry.mesh.material) return null
    const { mesh, instanceId } = entry
    mesh.updateWorldMatrix(true, false)
    const instanceMatrix = new THREE.Matrix4()
    mesh.getMatrixAt(instanceId, instanceMatrix)
    const worldMatrix = new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, instanceMatrix)
    const material = applyHighlightMaterial(mesh.material)
    if (!material) return null
    material.polygonOffset = true
    material.polygonOffsetFactor = -1
    material.polygonOffsetUnits = -1
    material.needsUpdate = true
    const overlay = new THREE.Mesh(mesh.geometry, material)
    overlay.name = 'feature-selection-highlight-tree'
    overlay.matrixAutoUpdate = false
    overlay.matrix.copy(worldMatrix)
    overlay.matrixWorld.copy(worldMatrix)
    overlay.frustumCulled = false
    overlay.raycast = () => {}
    overlay.renderOrder = 6
    scene.add(overlay)
    const position = new THREE.Vector3()
    const quaternion = new THREE.Quaternion()
    const scale = new THREE.Vector3()
    worldMatrix.decompose(position, quaternion, scale)
    // 总览约 1 像素 ≈ 2 m，树冠本身只有几个像素；选中环按米制放大到总览也能看清。
    const radius = Math.max(12, Math.max(Math.abs(scale.x), Math.abs(scale.z)) * 2.5)
    const ringGeometry = new THREE.RingGeometry(radius * 0.78, radius, 40)
    const ringMaterial = new THREE.MeshBasicMaterial({
      color: FEATURE_SELECTION_EMISSIVE,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    })
    const ring = new THREE.Mesh(ringGeometry, ringMaterial)
    ring.name = 'feature-selection-highlight-tree-ring'
    ring.rotation.x = -Math.PI / 2
    ring.position.set(position.x, 0.28, position.z)
    ring.renderOrder = 1001
    ring.raycast = () => {}
    scene.add(ring)
    return {
      objects: [overlay, ring],
      materials: [material, ringMaterial],
      geometries: [ringGeometry],
    }
  }

  function createFeatureHighlightState(targets, featureId) {
    const state = { entries: [], clonedMaterials: new Set(), overlays: [] }
    const cloneCache = new Map()
    const seen = new Set()
    const visit = object => {
      if (!object || seen.has(object)) return
      seen.add(object)
      if (object.isInstancedMesh) return
      const material = object.material
      if (!material) return
      const swap = source => {
        if (!source) return source
        let clone = cloneCache.get(source)
        if (!clone) {
          clone = applyHighlightMaterial(source)
          if (!clone) return source
          cloneCache.set(source, clone)
          state.clonedMaterials.add(clone)
        }
        return clone
      }
      if (Array.isArray(material)) {
        const next = material.map(swap)
        if (next.some((item, index) => item !== material[index])) {
          state.entries.push({ object, original: material })
          object.material = next
        }
      } else {
        const next = swap(material)
        if (next && next !== material) {
          state.entries.push({ object, original: material })
          object.material = next
        }
      }
    }
    targets.forEach(root => (root?.traverse ? root.traverse(visit) : visit(root)))
    if (featureId !== null && featureId !== undefined) {
      const treeEntry = treeInstanceIndex.get(String(featureId))
      if (treeEntry) {
        const overlay = createTreeHighlightOverlay(treeEntry)
        if (overlay) state.overlays.push(overlay)
      }
    }
    return state
  }

  function restoreSelectionHighlight() {
    const state = selectedFeatureHighlight
    if (state) {
      for (const entry of state.entries) {
        if (entry?.object) entry.object.material = entry.original
      }
      for (const material of state.clonedMaterials) material?.dispose?.()
      for (const overlay of state.overlays) {
        for (const object of overlay.objects || []) object?.parent?.remove?.(object)
        for (const material of overlay.materials || []) material?.dispose?.()
        for (const geometry of overlay.geometries || []) geometry?.dispose?.()
      }
    }
    selectedFeatureHighlight = null
    selectedFeatureObject = null
    selectedFeatureId = null
    selectedFeatureInfo = null
  }

  function clearFeatureSelection() {
    if (!selectedFeatureObject && !selectedFeatureHighlight && selectedFeatureId === null) return false
    restoreSelectionHighlight()
    callbacks.onObjectSelected?.(null)
    requestFrame()
    return true
  }

  function buildFeatureSelectionPayload(featureId, target, info) {
    const data = target?.userData || {}
    const meta = info || {}
    const id = featureId === null || featureId === undefined ? null : String(featureId)
    return {
      featureId: id,
      sceneObjectId: data.sceneObjectId || null,
      buildingId: data.buildingId || null,
      objectType: meta.objectType || data.objectType || (data.buildingId ? 'building' : (id ? null : 'campus-object')),
      name: meta.name || data.displayName || target?.name || (id || '校园对象'),
      featureType: meta.featureType || null,
      kind: meta.kind || null,
      category: meta.category || data.featureCategory || null,
      typeLabel: meta.typeLabel || null,
      confidence: meta.confidence || data.confidence || null,
      sourceConfidence: meta.sourceConfidence ?? null,
      description: meta.description || null,
      metrics: meta.metrics || null,
      referenceData: meta.referenceData === true,
      surveyed: meta.surveyed === null || meta.surveyed === undefined ? undefined : meta.surveyed,
      pendingConfirmation: meta.pendingConfirmation === true,
      readonly: true,
      editable: false,
    }
  }

  function selectCampusObject(target) {
    if (!target || target === campus) return clearSelection()
    if (selectedFeatureObject === target && selectedFeatureId === null) return
    if (sandboxSelectedModel) selectSandboxModel(null)
    restoreSelectionHighlight()
    selectedIndoorObject = null
    selectedFeatureObject = target
    selectedFeatureId = null
    selectedFeatureInfo = null
    selectedFeatureHighlight = createFeatureHighlightState([target], null)
    callbacks.onObjectSelected?.(buildFeatureSelectionPayload(null, target, null))
    requestFrame()
  }

  function selectIndoorObject(target) {
    if (selectedFeatureObject || selectedFeatureHighlight || selectedFeatureId !== null) restoreSelectionHighlight()
    selectedIndoorObject = target
    callbacks.onObjectSelected?.({
      featureId: null,
      sceneObjectId: null,
      objectType: target.userData.interactionData.objectType,
      name: target.userData.interactionData.name,
      interaction: { ...target.userData.interactionData },
    })
  }

  function selectObject(featureId) {
    requestFrame()
    const id = featureId === null || featureId === undefined ? '' : String(featureId)
    if (!campus || !id) return clearSelection()
    // 已转换/AI 重做的底景建筑：点选该要素时改为选中对应的可编辑模型。
    const override = referenceFeatureOverrides.get(id)
    if (override && sandboxModels.has(override.modelId)) return selectSandboxModel(override.modelId)
    const targets = collectFeatureTargets(id)
    if (!targets.length) {
      const assetModel = findAssetInstanceByFeatureId(id)
      if (assetModel) return selectSandboxModel(String(assetModel.userData.sandboxModelId))
      return clearSelection()
    }
    if (selectedFeatureId === id && selectedFeatureObject) return
    const info = campusFeatureInfoById.get(id) || null
    // 建筑包含独立的基座 Mesh 与建筑 Group；优先把带 buildingId/objectType 的节点作为主对象。
    const primary = targets.find(item => item.userData?.buildingId || item.userData?.objectType === 'building' || item.userData?.objectType) || targets[0]
    if (sandboxSelectedModel) selectSandboxModel(null)
    restoreSelectionHighlight()
    selectedIndoorObject = null
    selectedFeatureObject = primary
    selectedFeatureId = id
    selectedFeatureInfo = info
    selectedFeatureHighlight = createFeatureHighlightState(targets, id)
    callbacks.onObjectSelected?.(buildFeatureSelectionPayload(id, primary, info))
    requestFrame()
    return true
  }

  function clearSelection() {
    requestFrame()
    if (!selectedFeatureObject && !selectedIndoorObject && !selectedFeatureHighlight && selectedFeatureId === null) return
    if (selectedFeatureObject || selectedFeatureHighlight || selectedFeatureId !== null) restoreSelectionHighlight()
    selectedIndoorObject = null
    callbacks.onObjectSelected?.(null)
  }
  function onKeyDown(event) {
    // 道路绘制：Esc 取消、Enter 完成
    if (roadDrawingState) {
      if (event.key === 'Escape') { cancelSandboxRoadDrawing(); return }
      if (event.key === 'Enter') { finishSandboxRoadDrawing(); return }
    }
    if (event.key === 'Escape' && sandboxRoadEditor?.handleEscape()) return
    if (placementState && event.key === 'Escape') { cancelGeneratedAssetPlacement(); return }
    if (placementState && ['q', 'Q', 'e', 'E'].includes(event.key)) {
      rotateGeneratedAsset(placementState.instance.userData.generatedAssetId, event.key.toLowerCase() === 'q' ? -Math.PI / 12 : Math.PI / 12)
      return
    }
    if (event.key === 'Escape') input?.exitPointerLock()
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key.toLowerCase() !== 'e') return
    // 室外靠近教学楼正门按 E 进入；室内交互继续由同一按键处理。
    if (!indoorGroup) {
      if (nearSandboxModelId) {
        const target = sandboxModels.get(nearSandboxModelId)
        if (target) {
          const interaction = nearSandboxInteractionTarget
          callbacks.onSandboxModelInteract?.({
            id: nearSandboxModelId,
            name: interaction?.name || target.name,
            targetPartId: interaction?.targetPartId || null,
            config: interaction?.config || target.userData.interactionConfig || null,
            message: target.userData.interactionMessage || ('你与 ' + (interaction?.name || target.name) + ' 完成了一次交互'),
          })
          return
        }
        nearSandboxModelId = null
      }
      if (nearOutdoorBuildingId) enterIndoorBuilding(nearOutdoorBuildingId)
      else if (nearOutdoorEntrance) {
        if (isRpgSample) enterIndoorBuilding('sample-teaching-building')
        else enterIndoorPrototype()
      }
      return
    }
    if (stairTransition) return
    if (nearIndoorExit) {
      exitIndoorPrototype()
      return
    }
    if (activeIndoorRoom && roomReturnPosition) {
      if (pendingRoomTransition) return
      pendingRoomTransition = { type: 'exit' }
      if (!navigateIndoorTo(roomReturnPosition)) pendingRoomTransition = null
      return
    }
    if (nearIndoorRoom) {
      if (pendingRoomTransition) return
      const interaction = indoorGroup.userData.roomInteractions?.find(item => item.roomId === nearIndoorRoom.roomId)
      if (!interaction) return
      roomReturnPosition = { x: cameraRig.player.x, y: cameraRig.player.y, z: cameraRig.player.z }
      pendingRoomTransition = { type: 'enter', roomId: interaction.roomId, roomName: interaction.roomName }
      nearIndoorRoom = null
      if (!navigateIndoorTo(interaction.inside)) {
        pendingRoomTransition = null
        roomReturnPosition = null
      }
      return
    }
    if (stairInteractionActive && indoorBuilding) {
      const target = getAdjacentStairTargetLevel()
      if (target !== null) navigateToIndoorFloor(target)
    }
  }

  function logRenderDiagnostics(stage) {
    if (!renderDebugEnabled || !renderer || !cameraRig) return
    const canvas = renderer.domElement
    const rect = canvas.getBoundingClientRect()
    const containerRect = container.getBoundingClientRect()
    const gl = renderer.getContext()
    const camera = cameraRig.camera
    console.info('[CampusRenderDiagnostics]', {
      stage,
      container: { width: containerRect.width, height: containerRect.height, top: containerRect.top, bottom: containerRect.bottom },
      canvas: { cssWidth: rect.width, cssHeight: rect.height, top: rect.top, bottom: rect.bottom, width: canvas.width, height: canvas.height },
      drawingBuffer: { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight },
      viewport: Array.from(gl.getParameter(gl.VIEWPORT)),
      scissor: Array.from(gl.getParameter(gl.SCISSOR_BOX)),
      scissorTest: gl.isEnabled(gl.SCISSOR_TEST),
      pixelRatio: renderer.getPixelRatio(),
      render: { ...renderer.info.render },
      memory: { ...renderer.info.memory },
      lastRenderCostMs,
      framePerformance: getFramePerformanceDiagnostics(),
      timing: lastFrameTiming ? {
        rawFrameDeltaSeconds: lastFrameTiming.rawDeltaSeconds,
        simulationDeltaSeconds: lastFrameTiming.deltaSeconds,
        droppedFrameTimeSeconds: lastFrameTiming.droppedFrameTimeSeconds,
        simulationTimeSeconds,
      } : null,
      physics: physicsRuntime ? {
        fixedTimeStep: physicsRuntime.fixedTimeStep,
        accumulator: physicsRuntime.accumulator,
        stepCount: physicsRuntime.stepCount,
        totalDroppedTime: physicsRuntime.droppedTime,
        lastStep: lastPhysicsStepResult,
      } : null,
      shadows: {
        ...(shadowSystem?.getDiagnostics?.() || {}),
        staticShadowTestEnabled,
      },
      sceneObjects: (() => { let objects = 0, meshes = 0; scene.traverse(object => { objects += 1; if (object.isMesh) meshes += 1 }); return { objects, meshes } })(),
      camera: {
        type: camera.type,
        near: camera.near,
        far: camera.far,
        zoom: camera.zoom,
        aspect: camera.aspect,
        position: camera.position.toArray(),
        target: cameraRig.currentTarget?.toArray?.() || null,
      },
    })
  }

  function logRenderFailure(stage, error) {
    const canvas = renderer?.domElement
    const gl = renderer?.getContext?.()
    let sceneSummary = null
    if (scene) {
      let objects = 0
      let meshes = 0
      let visibleMeshes = 0
      scene.traverse(object => {
        objects += 1
        if (object.isMesh) {
          meshes += 1
          if (object.visible) visibleMeshes += 1
        }
      })
      sceneSummary = { objects, meshes, visibleMeshes, children: scene.children.length }
    }
    const camera = cameraRig?.camera
    console.error('[CampusRenderFailure]', {
      stage,
      initializationStage,
      error: error?.message || String(error),
      stack: error?.stack || null,
      initialized,
      disposed,
      canvasConnected: Boolean(canvas?.isConnected),
      canvasSize: canvas ? { width: canvas.width, height: canvas.height } : null,
      contextLost: gl?.isContextLost?.() ?? null,
      drawingBuffer: gl ? { width: gl.drawingBufferWidth, height: gl.drawingBufferHeight } : null,
      scene: sceneSummary,
      camera: camera ? {
        type: camera.type,
        near: camera.near,
        far: camera.far,
        position: camera.position.toArray(),
        quaternion: camera.quaternion.toArray(),
        aspect: camera.aspect,
      } : null,
      renderInfo: renderer?.info ? { ...renderer.info.render } : null,
    })
  }

  function getRendererPixelRatio(width, height) {
    const safeWidth = Math.max(Number(width) || 0, 1)
    const safeHeight = Math.max(Number(height) || 0, 1)
    const devicePixelRatio = window.devicePixelRatio || 1
    const maxPixelRatioByBufferArea = Math.sqrt(2_400_000 / (safeWidth * safeHeight))
    // 统一初始化与 resize 的质量上限，避免 resize 覆盖初始化阶段的 1.5 DPR 限制。
    return Math.min(devicePixelRatio, 1.5, maxPixelRatioByBufferArea)
  }

  function resize() {
    if (!renderer || !cameraRig) return
    const width = Math.max(container.clientWidth, 1)
    const height = Math.max(container.clientHeight, 1)
    renderer.setPixelRatio(getRendererPixelRatio(width, height))
    renderer.setSize(width, height)
    cameraRig.resize(width / height)
    logRenderDiagnostics('resize')
    requestFrame()
  }

  function requestFrame() {
    renderRequestCount += 1
    if (disposed || frameId) return
    frameId = requestAnimationFrame(animate)
  }

  function recordMotionProbe(gateContinues, renderCostMs, shadowWasInvalidated) {
    if (!motionProbe || !cameraRig?.player) return
    const player = cameraRig.player
    const previous = motionProbeLastPlayer
    const characterState = physicsRuntime?.getKinematicCharacterState?.(input?.physicsCharacterId) || null
    motionProbe.setEnvironment({
      ...motionProbe.environment,
      mode: cameraRig.mode,
      viewMode: cameraRig.viewMode,
      wind: environmentConfig.wind,
    })
    motionProbe.record({
      intervalMs: Math.max(0, (lastFrameTiming?.rawDeltaSeconds || 0) * 1000),
      px: player.x,
      py: player.y,
      pz: player.z,
      dx: previous ? player.x - previous.x : 0,
      dy: previous ? player.y - previous.y : 0,
      dz: previous ? player.z - previous.z : 0,
      keysHeld: input?.keys?.size || 0,
      movementIntent: input?.hasMovementInput?.() === true,
      physicsSteps: lastPhysicsStepResult?.steps || 0,
      physicsAlpha: Number.isFinite(lastPhysicsStepResult?.alpha)
        ? lastPhysicsStepResult.alpha
        : (physicsRuntime?.accumulator || 0) / (physicsRuntime?.fixedTimeStep || 1),
      grounded: input?.grounded === true,
      desiredSpeed: characterState ? Math.hypot(characterState.commandedVelocity?.x || 0, characterState.commandedVelocity?.z || 0) : 0,
      actualSpeed: characterState ? Math.hypot(characterState.actualVelocity?.x || 0, characterState.actualVelocity?.z || 0) : 0,
      wallContacts: characterState?.wallContactCount || 0,
      contacts: characterState?.contactCount || 0,
      renderCostMs,
      drawCalls: renderer?.info?.render?.calls || 0,
      triangles: renderer?.info?.render?.triangles || 0,
      shadowInvalidated: shadowWasInvalidated === true,
      gateContinues: gateContinues === true,
      mode: cameraRig.mode,
    })
    motionProbeLastPlayer = { x: player.x, y: player.y, z: player.z }
    motionProbeFrameCount += 1
    if (motionProbeFrameCount % 240 === 0) {
      console.info('[MotionProbe] 滚动报告（240 帧；完整报告：__motionProbe.analyze()）', motionProbe.analyze())
    }
  }

  function animate(time) {
    frameId = 0
    const frameStartedAt = renderDebugEnabled ? performance.now() : 0
    const motionProbeShadowBefore = motionProbe ? (shadowSystem?.dynamicInvalidations ?? 0) : 0
    let motionProbeRenderCostMs = 0
    try {
    lastFrameTiming = advanceFrameTiming(time, previousTime, simulationTimeSeconds, 0.05)
    previousTime = lastFrameTiming.previousTimestampMs
    simulationTimeSeconds = lastFrameTiming.simulationTimeSeconds
    const delta = lastFrameTiming.deltaSeconds
    if (stairTransition) {
      lastPhysicsStepResult = physicsRuntime?.step(delta, {
        beforeFixedStep: context => input?.beforeFixedStep?.(context),
        afterFixedStep: context => input?.afterFixedStep?.(context),
      }) || null
      updateStairTransition(delta)
    } else {
      // Submit movement intent before advancing Rapier, avoiding a one-step input delay.
      input?.update(delta)
      lastPhysicsStepResult = physicsRuntime?.step(delta, {
        beforeFixedStep: context => input?.beforeFixedStep?.(context),
        afterFixedStep: context => input?.afterFixedStep?.(context),
      }) || null
      // Render and animate from the completed physical position.
      input?.syncPlayerFromPhysicsState?.()
    }
    if (pendingRoomTransition) {
      const completed = input?.consumeNavigationPathCompletion?.() || false
      if (completed) {
        const transition = pendingRoomTransition
        pendingRoomTransition = null
        if (transition.type === 'enter') {
          activeIndoorRoom = { id: transition.roomId, name: transition.roomName }
          callbacks.onIndoorStateChange?.({ active: true, floor: currentIndoorFloor, floors: indoorBuilding.floors.map(item => item.level), buildingId: indoorBuilding.id, buildingName: indoorBuilding.name, prototype: true, nearStairs: false, nearRoom: null, activeRoom: activeIndoorRoom })
        } else {
          activeIndoorRoom = null
          roomReturnPosition = null
          nearIndoorRoom = null
          callbacks.onIndoorStateChange?.({ active: true, floor: currentIndoorFloor, floors: indoorBuilding.floors.map(item => item.level), buildingId: indoorBuilding.id, buildingName: indoorBuilding.name, prototype: true, nearStairs: stairInteractionActive, nearRoom: null, activeRoom: null })
        }
      } else if (!input?.navigationPath) {
        // 玩家手动接管或路线被碰撞阻断时，取消未完成的房间切换，不传送角色。
        pendingRoomTransition = null
        if (!activeIndoorRoom) roomReturnPosition = null
      }
    }
    if (navigationWasActive && !input?.navigationPath) {
      navigationWasActive = false
      clearNavigationVisuals()
    }
    if (!indoorGroup && cameraRig?.player && sampleTeachingBuilding && sampleTeachingEntranceLocal) {
      // Reuse cached scene/object references and vectors; no per-frame getObjectByName traversal.
      sampleTeachingBuilding.localToWorld(sampleTeachingEntranceWorld.copy(sampleTeachingEntranceLocal))
      const near = Math.hypot(cameraRig.player.x - sampleTeachingEntranceWorld.x, cameraRig.player.z - sampleTeachingEntranceWorld.z) <= sampleTeachingEntranceRadius
      if (near !== nearOutdoorEntrance) {
        nearOutdoorEntrance = near
        callbacks.onIndoorPromptChange?.(near ? { visible: true, text: '按 E 进入教学楼' } : { visible: false })
      }
    }
    if (!indoorGroup && cameraRig?.player && !isRpgSample) {
      const player = cameraRig.player
      const movedSinceLastCheck = !lastEntranceCheckPosition
        || (player.x - lastEntranceCheckPosition.x) ** 2 + (player.z - lastEntranceCheckPosition.z) ** 2 > 0.0004
      // 入口提示只依赖玩家位置；静止帧跳过距离计算，移动时只检查初始化索引。
      if (movedSinceLastCheck) {
        lastEntranceCheckPosition = { x: player.x, z: player.z }
        let nearest = null
        for (const entry of outdoorEntranceObjects) {
          const { object, worldPosition } = entry
          const entrance = object.userData?.indoorEntrance
          if (!entrance || !object.userData?.buildingId) continue
          if (hasDisabledReferenceFeatureAncestor(object)) continue
          const point = object.localToWorld(worldPosition.set(entrance.x, 0, entrance.z))
          const distance = Math.hypot(player.x - point.x, player.z - point.z)
          if (distance <= (entrance.radius || 2.25) && (!nearest || distance < nearest.distance)) {
            nearest = { id: String(object.userData.buildingId), name: object.userData.displayName || object.name, distance }
          }
        }
        // 参考校园建筑已预转换为可编辑沙盒模型：入口提示改由模型承载（原底景节点保持隐藏），
        // 按 E 仍由 enterIndoorBuilding(featureId/buildingId) 进入对应室内原型。
        for (const model of sandboxModels.values()) {
          const entrance = model.userData?.indoorEntrance
          const featureId = model.userData?.referenceFeatureId
          if (!entrance || !featureId || model.visible === false) continue
          const point = model.localToWorld(referenceEntranceWorldScratch.set(entrance.x, 0, entrance.z))
          const distance = Math.hypot(player.x - point.x, player.z - point.z)
          if (distance <= (entrance.radius || 2.25) && (!nearest || distance < nearest.distance)) {
            nearest = {
              id: String(featureId),
              name: model.userData.referenceFeatureName || model.name || String(featureId),
              distance,
            }
          }
        }
        const nextId = nearest?.id || null
        if (nextId !== nearOutdoorBuildingId) {
          nearOutdoorBuildingId = nextId
          callbacks.onIndoorPromptChange?.(nearest
            ? { visible: true, text: '按 E 进入' + nearest.name }
            : { visible: false })
        }
      }
    }

    if (!indoorGroup && cameraRig?.player && isRpgSample && (sandboxModels.size > 0 || nearSandboxInteractionKey)) {
      const nearestSandboxModel = sandboxInteractionIndex.findNearest(cameraRig.player)
      const nextId = nearestSandboxModel?.id || null
      const nextKey = nearestSandboxModel
        ? nextId + ':' + (nearestSandboxModel.targetPartId || 'root')
        : null
      if (nextKey !== nearSandboxInteractionKey) {
        nearSandboxModelId = nextId
        nearSandboxInteractionTarget = nearestSandboxModel
        nearSandboxInteractionKey = nextKey
        const promptText = nearestSandboxModel?.config?.prompt
          || ('靠近 ' + (nearestSandboxModel?.name || '') + '，按 E 交互')
        callbacks.onSandboxInteractionPromptChange?.(nearestSandboxModel
          ? {
              visible: true,
              id: nearestSandboxModel.id,
              name: nearestSandboxModel.name,
              targetPartId: nearestSandboxModel.targetPartId,
              text: promptText,
            }
          : { visible: false })
      }
    }

    if (indoorGroup && cameraRig?.player && !stairTransition && pendingIndoorFloorTarget !== null && !activeIndoorRoom) {
      if (input?.keys?.size) {
        // 玩家主动接管移动时，取消自动楼层导航，避免之后意外触发楼层切换。
        pendingIndoorFloorTarget = null
      } else {
        const plan = planIndoorFloorRoute(indoorBuilding, currentIndoorFloor, pendingIndoorFloorTarget)
        const nextTransition = plan?.transitions?.[0]
        const traversal = getStairTraversalPoints(indoorGroup.userData.stairPath, nextTransition?.direction)
        if (!nextTransition || !traversal) {
          pendingIndoorFloorTarget = null
        } else if (isAtStairLanding(cameraRig.player, traversal.entry)) {
          input?.setNavigationPath(null)
          navigationWasActive = false
          clearNavigationVisuals()
          if (!beginStairTransition(nextTransition.toLevel)) pendingIndoorFloorTarget = null
        } else if (!input?.navigationPath) {
          // 自动寻路被碰撞中断或外部清空时，不能让楼层目标残留并在稍后误触发。
          pendingIndoorFloorTarget = null
          navigationWasActive = false
          clearNavigationVisuals()
        }
      }
    }
    if (indoorGroup && cameraRig?.player && !stairTransition) {
      const point = indoorGroup.userData.stairPoint
      const exitPoint = indoorGroup.userData.exitInteractions?.[0]
      const nearExit = !activeIndoorRoom && exitPoint && Math.hypot(cameraRig.player.x - exitPoint.x, cameraRig.player.z - exitPoint.z) <= 1.7
      nearIndoorExit = Boolean(nearExit)
      const nearStairs = !activeIndoorRoom && point && Math.hypot(cameraRig.player.x - point.x, cameraRig.player.z - point.z) <= 2.4
      const nearestRoom = activeIndoorRoom ? null : (indoorGroup.userData.roomInteractions || [])
        .map(item => ({ item, distance: Math.hypot(cameraRig.player.x - item.approach.x, cameraRig.player.z - item.approach.z) }))
        .filter(entry => entry.distance <= 1.7)
        .sort((a, b) => a.distance - b.distance)[0]?.item || null
      const nextRoom = nearestRoom ? { roomId: nearestRoom.roomId, roomName: nearestRoom.roomName } : null
      const roomChanged = nextRoom?.roomId !== nearIndoorRoom?.roomId
      const stairChanged = Boolean(nearStairs) !== stairInteractionActive
      if (stairChanged || roomChanged) {
        stairInteractionActive = Boolean(nearStairs)
        nearIndoorRoom = nextRoom
        callbacks.onIndoorStateChange?.({ active: true, floor: currentIndoorFloor, floors: indoorBuilding.floors.map(item => item.level), buildingId: indoorBuilding.id, buildingName: indoorBuilding.name, prototype: true, nearStairs: stairInteractionActive, nearRoom: nearIndoorRoom, activeRoom: activeIndoorRoom })
      }
      const stairTarget = nearStairs ? getAdjacentStairTargetLevel() : null
      const prompt = getIndoorInteractionPrompt({
        activeRoom: activeIndoorRoom,
        nearExit: Boolean(nearExit),
        nearStairs: Boolean(nearStairs && stairTarget !== null),
        stairTarget: stairTarget === null ? null : (stairTarget > currentIndoorFloor ? stairTarget : -stairTarget),
        nearRoom: nearestRoom,
        buildingName: indoorBuilding?.name || '建筑',
      })
      const nextPromptKey = prompt?.key || ''
      if (nextPromptKey !== indoorPromptKey) {
        indoorPromptKey = nextPromptKey
        callbacks.onIndoorPromptChange?.(prompt ? { visible: true, text: prompt.text } : { visible: false })
      }
    }
    const playerWaterState = getPlayerWaterState()
    const playerWaterStateKey = playerWaterState
      ? playerWaterState.volumeId + ':' + Math.round(playerWaterState.depth * 50) + ':'
        + Math.round(playerWaterState.surfaceHeight * 50) + ':' + Math.round(playerWaterState.immersionDepth * 50)
      : ''
    if (playerWaterStateKey !== lastPlayerWaterStateKey) {
      lastPlayerWaterStateKey = playerWaterStateKey
      callbacks.onPlayerWaterStateChange?.(playerWaterState)
    }
    const playerSprite = playerSpriteObject || scene?.getObjectByName('CampusPlanPlayerSprite')
    if (playerSprite && cameraRig?.player) {
      // 第一人称相机位于角色眼部，隐藏完整角色模型，避免模型遮挡视野。
      playerSprite.visible = cameraRig.mode !== 'firstPerson'
      // cameraRig.player 表示眼部高度，角色根节点需要回落到当前楼层地面。
      playerSprite.position.set(cameraRig.player.x, Math.max(0, cameraRig.player.y - (input?.playerEyeHeight || 1.7)), cameraRig.player.z)
      const dx = cameraRig.player.x - lastPlayerX
      const dz = cameraRig.player.z - lastPlayerZ
      const dy = playerSprite.position.y - lastPlayerY
      // Use the rendered character-anchor displacement as the presentation signal.
      // It is already interpolated by PhysicsRuntime and therefore matches what the user sees.
      const movementSpeed = Math.hypot(dx, dz) / Math.max(delta, 0.001)
      transportVisualRuntime?.update({ dx, dz })
      transportVisualRuntime?.setGliding(input?.transportMode === 'glider' && input?.grounded === false)
      // Movement intent preserves restrained feedback while blocked; actual rendered travel drives gait cadence.
      const movementIntent = input?.hasMovementInput?.() === true
      const moving = movementIntent || movementSpeed > 0.08
      const running = input?.keys?.has('shift') === true
      // 参考速度与 InputController 的权威步速一致：旧校园 9 / 18 世界单位每秒；米制参考场景 3 / 6 m/s。
      const referenceSpeed = running ? playerLocomotion.runSpeed : playerLocomotion.walkSpeed
      const gaitRate = movementSpeed > 0.08
        ? Math.max(0.65, Math.min(1.45, movementSpeed / referenceSpeed))
        : 0.42
      const animationDx = dx
      const animationDz = dz
      const verticalChanged = Math.abs(dy) > 0.0001
      const visibilityChanged = lastPlayerVisibility !== playerSprite.visible
      lastPlayerVisibility = playerSprite.visible
      lastPlayerY = playerSprite.position.y
      if (typeof playerSprite.userData.updateAnimation === 'function') {
        const airborne = input?.grounded === false
        playerSprite.userData.updateAnimation.call(playerSprite, moving, simulationTimeSeconds, animationDx, animationDz, running, gaitRate, airborne)
      } else {
        campus?.userData.updatePlayerAnimation?.(moving, simulationTimeSeconds, animationDx, animationDz, gaitRate)
      }
      // 动画姿态也可能改变投影；在动画更新后失效，确保本帧 ShadowMap 使用最新姿态。
      if (((moving || verticalChanged) && playerSprite.visible) || visibilityChanged) invalidateDynamicShadowMap()
      lastPlayerX = cameraRig.player.x
      lastPlayerZ = cameraRig.player.z
    }
    playerCharacterRuntime?.update(delta)
    const cameraChanged = cameraRig?.update(delta) || false
    // 参考校园建筑按相机距离 LOD：总览隐藏窗/装饰只留体量，近景恢复完整细节。
    const referenceLodChanged = referenceLod ? referenceLod.update(cameraRig.camera.position) : false
    if (rainField) {
      rainField.update(delta, environmentConfig.wind)
      if (cameraRig?.camera) rainField.followCamera(cameraRig.camera.position)
    }
    if (cloudLayer) {
      cloudLayer.update(delta, environmentConfig.wind)
      if (cameraRig?.camera) {
        cloudLayer.followCamera(cameraRig.camera.position)
        cloudLayer.setOrientation(cameraRig.camera)
      }
    }
    if (snowField) {
      snowField.update(delta, environmentConfig.wind)
      if (cameraRig?.camera) snowField.followCamera(cameraRig.camera.position)
    }
    if (windSwayTargets.length) {
      const wind = environmentConfig.wind
      const seconds = time / 1000
      for (const target of windSwayTargets) {
        const sway = Math.sin(seconds * 1.25 + target.phase) * target.amplitude * wind
        target.object.rotation.x = target.baseX + sway
        target.object.rotation.z = target.baseZ + sway * 0.62
      }
      if (wind > 0) invalidateDynamicShadowMap()
    }
    const animationSnapshot = getCurrentEnvironmentSnapshot()
    modelAnimationRuntime.update(simulationTimeSeconds, delta, animationSnapshot)
    if (modelAnimationRuntime.hasActiveAnimations()) invalidateDynamicShadowMap()
    // 米制参考场景：跟随/第一人称阴影相机随玩家移动（按 texel 对齐），总览保持整校覆盖。
    if (updateShadowRigForView()) invalidateDynamicShadowMap()
    // 远景地面跟随相机的 X/Z 坐标，避免相机平移或低角度观察时看到有限平面的边缘。
    if (activeHorizonGround && cameraRig?.camera) {
      activeHorizonGround.position.x = cameraRig.camera.position.x
      activeHorizonGround.position.z = cameraRig.camera.position.z
    }
    // 天空层 XYZ 全跟随相机，相机恒在穹顶球心；室内状态每帧同步避免进出事件漏接。
    if (skyRuntime && cameraRig?.camera) {
      skyRuntime.followCamera(cameraRig.camera.position)
      skyRuntime.setIndoor(Boolean(indoorGroup))
    }
    const renderStartedAt = renderDebugEnabled ? performance.now() : 0
    if (renderDebugEnabled) {
      collectGpuTimerResults()
      beginGpuTimeQuery()
    }
    const renderCallStartedAt = performance.now()
    renderer.render(scene, cameraRig.camera)
    lastRenderCostMs = performance.now() - renderCallStartedAt
    renderedFrameCount += 1
    if (motionProbe) motionProbeRenderCostMs = lastRenderCostMs
    if (renderDebugEnabled) {
      endGpuTimeQuery()
      const frameFinishedAt = performance.now()
      frameSequence += 1
      const frameSample = {
        frame: frameSequence,
        startedAtMs: frameStartedAt,
        endedAtMs: frameFinishedAt,
        rafIntervalMs: Math.max(0, lastFrameTiming.rawDeltaSeconds * 1000),
        updateCpuMs: Math.max(0, renderStartedAt - frameStartedAt),
        renderSubmitCpuMs: lastRenderCostMs,
        totalFrameCpuMs: Math.max(0, frameFinishedAt - frameStartedAt),
      }
      framePerformanceSamples.push(frameSample)
      if (frameSample.rafIntervalMs > 10 || frameSample.totalFrameCpuMs > 10 || lastRenderCostMs > 8.33) {
        }
      if (framePerformanceSamples.length > 120) framePerformanceSamples.shift()
      renderDebugFrame += 1
      if (renderDebugFrame === 1 || renderDebugFrame % 120 === 0) logRenderDiagnostics(renderDebugFrame === 1 ? 'first-render' : 'render')
    }
    // 角色模式持续更新输入/动画；静止总览只在 OrbitControls 阻尼或交互引发变化时继续绘制。
    const freePlayerIsMoving = sandboxFeaturesEnabled && input?.freeCameraMovementEnabled && input?.movementEnabled
      && (input.keys.size > 0 || Boolean(input.navigationPath) || !input.grounded)
    const gateContinues = cameraRig?.mode !== 'overview' || cameraChanged || referenceLodChanged || rainField?.visible
      || environmentConfig.wind > 0 || freePlayerIsMoving || modelAnimationRuntime.hasActiveAnimations()
    if (gateContinues) requestFrame()
    if (motionProbe) {
      const shadowWasInvalidated = (shadowSystem?.dynamicInvalidations ?? 0) !== motionProbeShadowBefore
      recordMotionProbe(gateContinues, motionProbeRenderCostMs, shadowWasInvalidated)
    }
    } catch (error) {
      endGpuTimeQuery()
      // 不吞掉帧内异常，也不在确定性错误后无限重试；记录完整现场，等待修复。
      logRenderFailure('animate', error)
    }
  }

  function updateSceneObject(sceneObject) {
    if (!loadedSceneData || !campus?.userData.isGISDriven || !sceneObject?.id) return false
    const item = loadedSceneData.objects.find((entry) => entry.sceneObject.id === sceneObject.id)
    if (!item) return false
    const current = campus.children.find((entry) => entry.userData?.sceneObjectId === sceneObject.id)
    if (!current) return false
    const wasSelected = selectedFeatureObject === current
      || (selectedFeatureId !== null && String(selectedFeatureId) === String(item.feature.id))
    if (wasSelected) restoreSelectionHighlight()
    const replacement = buildFeatureObject(item.feature, sceneObject, {
      mapCoordinateToWorld: loadedSceneData.mapCoordinateToWorld,
    })
    const index = campus.children.indexOf(current)
    campus.remove(current)
    campus.add(replacement)
    campus.children.splice(campus.children.indexOf(replacement), 1)
    campus.children.splice(index, 0, replacement)
    current.traverse((object) => {
      object.geometry?.dispose?.()
      if (Array.isArray(object.material)) object.material.forEach(disposeMaterial)
      else disposeMaterial(object.material)
    })
    item.sceneObject = sceneObject
    if (wasSelected) selectObject(item.feature.id)
    invalidateShadowMap()
    requestFrame()
    return true
  }

  function buildIndoorFloor(level, transitionPosition = null) {
    input?.setNavigationPath(null)
    navigationWasActive = false
    clearNavigationVisuals()
    const floor = indoorBuilding?.floors.find(item => item.level === level)
    if (!floor) return false
    const interiorPolygon = indoorBuilding.interiorFootprint?.polygon || (
      !indoorBuilding.interiorNormalized ? indoorBuilding.footprint?.polygon : null
    )
    const floorDefinition = interiorPolygon?.length >= 3
      ? { ...floor, footprintPolygon: interiorPolygon.map(point => ({ x: point.x, z: point.z })) }
      : floor
    const group = createIndoorFloor(THREE, floorDefinition, indoorBuilding.floorHeight)
    group.position.y = (level - 1) * indoorBuilding.floorHeight
    scene.add(group)
    if (indoorGroup) { scene.remove(indoorGroup); disposeObjectGroup(indoorGroup) }
    invalidateShadowMap()
    indoorGroup = group
    currentIndoorFloor = level
    collisionWorld = new CollisionWorld(indoorBuilding.bounds, group.userData.collisionObstacles, 0.48)
    input.collisionWorld = collisionWorld
    cameraRig.player.set(transitionPosition?.x ?? floor.spawnPoint.x, group.position.y + floor.spawnPoint.y, transitionPosition?.z ?? floor.spawnPoint.z)
    if (cameraRig.mode === 'firstPerson') cameraRig.updateFirstPersonDesired()
    else cameraRig.updateThirdPersonDesired()
    stairInteractionActive = false
    nearIndoorRoom = null
    activeIndoorRoom = null
    roomReturnPosition = null
    pendingRoomTransition = null
    callbacks.onIndoorStateChange?.({ active: true, floor: level, floors: indoorBuilding.floors.map(item => item.level), buildingId: indoorBuilding.id, buildingName: indoorBuilding.name, prototype: true, nearStairs: false, nearRoom: null, activeRoom: null })
    requestFrame()
    return true
  }

  function enterIndoorPrototype(definitionOverride = null) {
    if (!scene || indoorGroup) return false
    const definition = definitionOverride || indoorBuildingDefinitions.teachingBlockPrototype
    const errors = validateIndoorBuilding(definition)
    if (errors.length) throw new TypeError(errors.join('；'))
    indoorBuilding = definition
    callbacks.onIndoorPromptChange?.({ visible: false })
    nearOutdoorEntrance = false
    outdoorState = {
      visible: campus.visible,
      player: cameraRig.player.clone(),
      mode: cameraRig.mode,
      collisionWorld,
      background: scene.background?.clone?.() ?? scene.background,
      fog: scene.fog?.clone?.() ?? scene.fog,
      loadedModelVisibility: loadedBuildingModels.map(model => ({ model, visible: model.visible })),
      sandboxModelVisibility: Array.from(sandboxModels.values()).map(model => ({ model, visible: model.visible })),
      treeBatchVisible: referenceTreeBatch.group ? referenceTreeBatch.group.visible : true,
    }
    // 室内是独立空间：校园地面、树木/可编辑树实例、独立加载的建筑模型与室外沙盒模型全部隐藏，不能从室内看到室外。
    campus.visible = false
    rainField?.setVisible(false)
    loadedBuildingModels.forEach(model => { model.visible = false })
    if (referenceTreeBatch.group) referenceTreeBatch.group.visible = false
    sandboxModels.forEach(model => { model.visible = false })
    scene.background = new THREE.Color('#d9d4c5')
    scene.fog = new THREE.Fog('#d9d4c5', 38, 95)
    // 进入时直接落在一楼走廊内，以第一人称观察教室和家具，不再从建筑外部看剖面。
    cameraRig.setMode('firstPerson')
    input.setMode('firstPerson')
    buildIndoorFloor(definition.floors[0].level)
    // 楼层生成器已将建筑外门映射为室内门洞；直接使用同一门洞计算出的出生点。
    const firstFloor = definition.floors.find(floor => floor.level === currentIndoorFloor)
    const entranceLanding = firstFloor?.spawnPoint
    if (entranceLanding) {
      cameraRig.player.set(
        entranceLanding.x,
        indoorGroup.position.y + (entranceLanding.y ?? 1.7),
        entranceLanding.z,
      )
      if (cameraRig.mode === 'firstPerson') cameraRig.updateFirstPersonDesired()
      else cameraRig.updateThirdPersonDesired()
    }
    cameraRig.thirdDistance = 8
    cameraRig.updateThirdPersonDesired()
    requestFrame()
    return true
  }

  function syncOutdoorBuildingFootprint(definition) {
    if (!indoorOutdoorTarget || !indoorOutdoorBase || !definition?.footprintSize) return false
    const width = Number(definition.footprintSize.width)
    const depth = Number(definition.footprintSize.depth)
    if (!Number.isFinite(width) || !Number.isFinite(depth) || width <= 0 || depth <= 0) return false
    const target = indoorOutdoorTarget
    const rootScale = target.scale
    if (Math.abs(rootScale.x) < 1e-6 || Math.abs(rootScale.y) < 1e-6 || Math.abs(rootScale.z) < 1e-6) return false
    const localWidth = width / Math.abs(rootScale.x)
    const localDepth = depth / Math.abs(rootScale.z)
    const expansion = definition.footprint?.expansion || {}
    const shiftX = (Number(expansion.east) - Number(expansion.west)) / 2
    const shiftZ = (Number(expansion.south) - Number(expansion.north)) / 2
    const scaledPolygon = definition.footprint?.polygon
    const polygon = Array.isArray(scaledPolygon)
      ? scaledPolygon.map(point => ({ x: point.x / rootScale.x, z: point.z / rootScale.z }))
      : scaledPolygon
    const rebuildOptions = target.userData?.rebuildOptions

    // 对程序化校园建筑按真实多边形重新生成建筑实体，不再用 scale 把矩形模型硬拉伸。
    if (rebuildOptions && Array.isArray(polygon) && polygon.length >= 3) {
      const localFloorHeight = Number(definition.floorHeight) / Math.abs(rootScale.y)
      const geometryKey = JSON.stringify({
        polygon, width: localWidth, depth: localDepth,
        height: localFloorHeight * definition.floors.length,
        floors: definition.floors.length,
        roofStyle: definition.exterior?.roofStyle || rebuildOptions.roofStyle || 'flat',
      })
      if (indoorOutdoorBase.geometryKey !== geometryKey) {
      const shape = new THREE.Shape()
      shape.moveTo(polygon[0].x, -polygon[0].z)
      polygon.slice(1).forEach(point => shape.lineTo(point.x, -point.z))
      shape.closePath()
      const rebuilt = createPixelBuilding(THREE, {
        ...rebuildOptions,
        footprint: shape,
        width: localWidth,
        depth: localDepth,
        height: localFloorHeight * definition.floors.length,
        floors: definition.floors.length,
        roofStyle: definition.exterior?.roofStyle || rebuildOptions.roofStyle || 'flat',
        label: rebuildOptions.label || target.name,
      })
      const foundation = target.userData.foundationMesh
      target.children.slice().forEach(child => {
        if (child === foundation) return
        child.traverse?.(object => {
          object.geometry?.dispose?.()
        })
        target.remove(child)
      })
      rebuilt.position.y = Number(target.userData.generatedBuildingBaseY || 0)
      target.add(rebuilt)
      target.userData.generatedBuildingShell = rebuilt
      for (const key of ['floorCount', 'floorHeight', 'buildingHeight', 'roofStyle', 'entrance']) {
        if (rebuilt.userData[key] !== undefined) target.userData[key] = rebuilt.userData[key]
      }

      // 基座使用同一轮廓挤出，避免扩建后出现矩形底座露边。
      if (foundation) {
        foundation.geometry?.dispose?.()
        const foundationIsLocal = foundation.parent === target
        const foundationDepth = foundationIsLocal ? 0.55 : 0.16
        const foundationGeometry = new THREE.ExtrudeGeometry(shape, { depth: foundationDepth, bevelEnabled: false, curveSegments: 1 })
        foundationGeometry.rotateX(-Math.PI / 2)
        foundation.geometry = foundationGeometry
        foundation.userData.generatedFoundationIsLocal = foundationIsLocal
      }
      indoorOutdoorBase.geometryKey = geometryKey
      }
      target.scale.copy(indoorOutdoorBase.scale)
      const worldShift = new THREE.Vector3(shiftX, 0, shiftZ).applyQuaternion(target.quaternion)
      target.position.copy(indoorOutdoorBase.position).add(worldShift)
      if (target.userData.foundationMesh) {
        const foundation = target.userData.foundationMesh
        if (foundation.parent === target) {
          // RPG 样板的基座是建筑组子对象，保持局部坐标。
          foundation.position.set(0, 0.18, 0)
        } else {
          // 常规校园建筑的基座挂在 campus 根节点下，使用建筑世界平面坐标。
          foundation.position.set(target.position.x, 0, target.position.z)
        }
      }
    } else {
      // 非程序化模型（含 RPG 样板手工建筑）暂保留原有包围盒缩放路径。
      indoorOutdoorTarget.scale.x = indoorOutdoorBase.scale.x * localWidth / indoorOutdoorBase.width
      indoorOutdoorTarget.scale.z = indoorOutdoorBase.scale.z * localDepth / indoorOutdoorBase.depth
      const worldShift = new THREE.Vector3(shiftX, 0, shiftZ).applyQuaternion(indoorOutdoorTarget.quaternion)
      indoorOutdoorTarget.position.copy(indoorOutdoorBase.position).add(worldShift)
    }
    indoorOutdoorTarget.updateMatrixWorld(true)

    // 室外碰撞体与重建后的建筑轮廓同步；样板楼保留入口缺口，不能用整栋多边形封死门洞。
    if (Number.isInteger(indoorOutdoorBase.collisionStart) && indoorOutdoorBase.collisionCount > 0 && outdoorCollisionWorld && rebuildOptions && Array.isArray(polygon) && polygon.length >= 3) {
      const worldPolygon = polygon.map(point => {
        const worldPoint = indoorOutdoorTarget.localToWorld(new THREE.Vector3(point.x, 0, point.z))
        return { x: worldPoint.x, z: worldPoint.z }
      })
      const wallThickness = 0.28
      const entranceEdgeIndex = Number(rebuildOptions?.entranceEdgeIndex ?? 0)
      const entranceGapHalf = Math.max(0.85, (Number(rebuildOptions?.doorWidth || indoorOutdoorTarget.userData?.entrance?.width || 1.35) + 0.18) / 2)
      const wallObstacles = []
      const appendWallSegment = (start, end) => {
        const dx = end.x - start.x, dz = end.z - start.z
        const length = Math.hypot(dx, dz)
        if (length < 0.15) return
        const nx = -dz / length * wallThickness / 2
        const nz = dx / length * wallThickness / 2
        const corners = [
          [start.x + nx, start.z + nz], [end.x + nx, end.z + nz],
          [end.x - nx, end.z - nz], [start.x - nx, start.z - nz],
        ]
        const xs = corners.map(point => point[0]), zs = corners.map(point => point[1])
        wallObstacles.push({
          polygon: corners.map(([x, z]) => ({ x, z })),
          holes: [],
          minX: Math.min(...xs), maxX: Math.max(...xs),
          minZ: Math.min(...zs), maxZ: Math.max(...zs),
        })
      }
      worldPolygon.forEach((start, index) => {
        const end = worldPolygon[(index + 1) % worldPolygon.length]
        if (index === entranceEdgeIndex) {
          const dx = end.x - start.x, dz = end.z - start.z
          const length = Math.hypot(dx, dz)
          const halfGap = Math.min(entranceGapHalf, length * 0.35)
          const middle = { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 }
          const before = { x: middle.x - dx / length * halfGap, z: middle.z - dz / length * halfGap }
          const after = { x: middle.x + dx / length * halfGap, z: middle.z + dz / length * halfGap }
          appendWallSegment(start, before)
          appendWallSegment(after, end)
        } else appendWallSegment(start, end)
      })
      const previousCollisionCount = indoorOutdoorBase.collisionCount
      outdoorCollisionWorld.obstacles.splice(
        indoorOutdoorBase.collisionStart,
        previousCollisionCount,
        ...wallObstacles,
      )
      const collisionCountDelta = wallObstacles.length - previousCollisionCount
      if (collisionCountDelta) {
        campus?.traverse(object => {
          if (!Number.isInteger(object.userData?.collisionObstacleStart) ||
              object === indoorOutdoorTarget ||
              object.userData.collisionObstacleStart <= indoorOutdoorBase.collisionStart) return
          object.userData.collisionObstacleStart += collisionCountDelta
          const baseline = outdoorBuildingBaselines.get(object)
          if (baseline && Number.isInteger(baseline.collisionStart)) baseline.collisionStart += collisionCountDelta
        })
      }
      indoorOutdoorTarget.userData.collisionObstacleCount = wallObstacles.length
      indoorOutdoorBase.collisionCount = wallObstacles.length
      const baseline = outdoorBuildingBaselines.get(indoorOutdoorTarget)
      if (baseline) baseline.collisionCount = wallObstacles.length
      // 入口交互点跟随配置的入口边移动，避免扩建或拖动轮廓后仍提示旧门洞位置。
      const entranceIndex = Math.max(0, Math.min(worldPolygon.length - 1, Number(rebuildOptions?.entranceEdgeIndex || 0)))
      const entranceStart = worldPolygon[entranceIndex]
      const entranceEnd = worldPolygon[(entranceIndex + 1) % worldPolygon.length]
      const center = worldPolygon.reduce((sum, point) => ({ x: sum.x + point.x / worldPolygon.length, z: sum.z + point.z / worldPolygon.length }), { x: 0, z: 0 })
      const middle = { x: (entranceStart.x + entranceEnd.x) / 2, z: (entranceStart.z + entranceEnd.z) / 2 }
      const outwardLength = Math.hypot(middle.x - center.x, middle.z - center.z) || 1
      // 入口交互点存为建筑局部坐标；旋转、缩放后仍可正确反算到世界位置。
      const worldEntrance = new THREE.Vector3(
        middle.x + (middle.x - center.x) / outwardLength * 1.15,
        indoorOutdoorTarget.position.y,
        middle.z + (middle.z - center.z) / outwardLength * 1.15,
      )
      const localEntrance = indoorOutdoorTarget.worldToLocal(worldEntrance)
      indoorOutdoorTarget.userData.indoorEntrance = {
        x: localEntrance.x,
        z: localEntrance.z,
        radius: 2.15,
      }
    } else if (indoorOutdoorBase.collisionIndex >= 0 && outdoorCollisionWorld?.obstacles[indoorOutdoorBase.collisionIndex]) {
      if (rebuildOptions && Array.isArray(polygon) && polygon.length >= 3) {
        const worldPolygon = polygon.map(point => {
          const worldPoint = indoorOutdoorTarget.localToWorld(new THREE.Vector3(point.x, 0, point.z))
          return { x: worldPoint.x, z: worldPoint.z }
        })
        const xs = worldPolygon.map(point => point.x)
        const zs = worldPolygon.map(point => point.z)
        outdoorCollisionWorld.obstacles[indoorOutdoorBase.collisionIndex] = {
          polygon: worldPolygon,
          holes: [],
          minX: Math.min(...xs), maxX: Math.max(...xs),
          minZ: Math.min(...zs), maxZ: Math.max(...zs),
        }
      } else {
        const bounds = new THREE.Box3().setFromObject(indoorOutdoorTarget)
        outdoorCollisionWorld.obstacles[indoorOutdoorBase.collisionIndex] = {
          minX: bounds.min.x, maxX: bounds.max.x,
          minZ: bounds.min.z, maxZ: bounds.max.z,
        }
      }
    }
    cameraRig?.setObstructionObjects([
      ...(() => { const roots = []; campus?.traverse(object => { if (object.userData?.buildingId || object.userData?.objectType === 'building') roots.push(object) }); return roots })(),
      ...loadedBuildingModels,
    ])
    return true
  }

  function enterIndoorBuilding(buildingId, options = {}) {
    if (!campus || !buildingId || indoorGroup) return false
    // 资产模式建筑实例注册在 scene 根下（sandboxModels），不一在 campus 根节点下。
    const target = campus.getObjectByName(String(buildingId)) || campus.children.find(object =>
      String(object.userData?.buildingId || object.userData?.featureId || object.userData?.sceneObjectId || '') === String(buildingId))
      || Array.from(sandboxModels.values()).find(model =>
        String(model.userData?.buildingId || model.userData?.referenceFeatureId || model.userData?.featureId || '') === String(buildingId))
    if (!target) return false
    let baseline = outdoorBuildingBaselines.get(target)
    if (!baseline) {
      const originalBounds = new THREE.Box3().setFromObject(target)
      baseline = {
        width: originalBounds.max.x - originalBounds.min.x,
        depth: originalBounds.max.z - originalBounds.min.z,
        bounds: { minX: originalBounds.min.x, maxX: originalBounds.max.x, minZ: originalBounds.min.z, maxZ: originalBounds.max.z },
        position: target.position.clone(),
        scale: target.scale.clone(),
        collisionStart: target.userData?.collisionObstacleStart,
        collisionCount: target.userData?.collisionObstacleCount,
      }
      outdoorBuildingBaselines.set(target, baseline)
    }
    target.position.copy(baseline.position)
    target.scale.copy(baseline.scale)
    target.updateMatrixWorld(true)
    // 室内尺寸使用建筑自身局部坐标计算，避免旋转建筑的世界 AABB 被放大。
    const localBounds = getObjectLocalBounds(THREE, target)
    const bounds = new THREE.Box3().setFromObject(target)
    indoorOutdoorTarget = target
    if (!Number.isInteger(baseline.collisionIndex)) {
      baseline.collisionIndex = outdoorCollisionWorld?.obstacles.findIndex(obstacle =>
        !obstacle.circle && !obstacle.polygon &&
        Math.abs(obstacle.minX - baseline.bounds.minX) < 0.001 &&
        Math.abs(obstacle.maxX - baseline.bounds.maxX) < 0.001 &&
        Math.abs(obstacle.minZ - baseline.bounds.minZ) < 0.001 &&
        Math.abs(obstacle.maxZ - baseline.bounds.maxZ) < 0.001) ?? -1
    }
    const collisionIndex = baseline.collisionIndex
    indoorOutdoorBase = {
      width: baseline.width,
      depth: baseline.depth,
      bounds: baseline.bounds,
      collisionIndex,
      collisionStart: baseline.collisionStart,
      collisionCount: baseline.collisionCount,
      position: baseline.position.clone(),
      scale: baseline.scale.clone(),
    }
    const localEntrancePoint = options.entrancePoint || target.userData?.indoorEntrance || null
    const transformedFootprint = transformIndoorFootprint({
      minX: localBounds.min.x, maxX: localBounds.max.x,
      minZ: localBounds.min.z, maxZ: localBounds.max.z,
    }, target.scale, localEntrancePoint)
    const rebuildOptions = target.userData?.rebuildOptions
    const entranceEdgeIndex = Number(rebuildOptions?.entranceEdgeIndex ?? 0)
    const entranceEdgeStart = localBounds.isEmpty() ? null : (() => {
      const points = [
        { x: localBounds.min.x, z: localBounds.min.z },
        { x: localBounds.max.x, z: localBounds.min.z },
        { x: localBounds.max.x, z: localBounds.max.z },
        { x: localBounds.min.x, z: localBounds.max.z },
      ]
      const start = points[entranceEdgeIndex % points.length]
      const end = points[(entranceEdgeIndex + 1) % points.length]
      const edgeLength = Math.hypot(end.x - start.x, end.z - start.z) || 1
      return Math.hypot((end.x - start.x) * target.scale.x, (end.z - start.z) * target.scale.z) / edgeLength
    })()
    const footprint = {
      id: String(buildingId),
      name: options.name || target.userData?.name || target.name || '校园建筑',
      bounds: transformedFootprint.bounds,
    }
    // 室内尺寸按建筑根节点缩放同步；室内生成坐标仍以建筑局部中心为原点。
    const generationOptions = {
      ...options,
      floors: options.floors ?? options.floorsData?.length ?? target.userData?.floorCount ?? 1,
      floorHeight: options.floorHeight ?? (target.userData?.floorHeight ?? 3.6) * Math.abs(target.scale.y),
      doorWidth: options.doorWidth ?? ((rebuildOptions?.doorWidth || 1.28) * (entranceEdgeStart || Math.abs(target.scale.x))),
      entrancePoint: transformedFootprint.entrancePoint,
    }
    const generated = createIndoorBuildingFromFootprint(footprint, generationOptions)
    const definition = options.definition || (Array.isArray(options.floorsData) && options.floorsData.length
      ? { ...generated, floors: options.floorsData, floorHeight: Number(options.floorHeight) || generated.floorHeight }
      : generated)
    return enterIndoorPrototype(definition)
  }

  function getIndoorBuildingDefinition() { return indoorBuilding ? JSON.parse(JSON.stringify(indoorBuilding)) : null }

  function updateIndoorBuildingDefinition(definition) {
    if (!indoorBuilding || !indoorGroup || !definition || definition.id !== indoorBuilding.id) return false
    const errors = validateIndoorBuilding(definition)
    if (errors.length) throw new TypeError(errors.join('；'))
    syncOutdoorBuildingFootprint(definition)
    const currentPosition = cameraRig.player.clone()
    const previousFloor = indoorBuilding.floors.find(item => item.level === currentIndoorFloor)
    const previousFloorBaseY = previousFloor ? (currentIndoorFloor - 1) * indoorBuilding.floorHeight : 0
    const playerHeightOffset = currentPosition.y - previousFloorBaseY
    indoorBuilding = definition
    const levels = definition.floors.map(item => item.level)
    const keepsCurrentFloor = levels.includes(currentIndoorFloor)
    const nextLevel = keepsCurrentFloor ? currentIndoorFloor : levels[0]
    const nextFloor = definition.floors.find(item => item.level === nextLevel)
    const transitionPosition = keepsCurrentFloor
      ? { x: currentPosition.x, z: currentPosition.z }
      : { x: nextFloor.spawnPoint.x, z: nextFloor.spawnPoint.z }
    buildIndoorFloor(nextLevel, transitionPosition)
    // 楼层编辑可能改变层高或删除当前楼层；保留玩家相对楼板的高度，而不是沿用旧世界 Y 坐标。
    const nextFloorBaseY = (nextLevel - 1) * definition.floorHeight
    const nextHeightOffset = keepsCurrentFloor
      ? Math.max(0.5, Math.min(definition.floorHeight - 0.25, playerHeightOffset))
      : nextFloor.spawnPoint.y
    cameraRig.player.y = nextFloorBaseY + nextHeightOffset
    cameraRig.updateThirdPersonDesired()
    callbacks.onIndoorStateChange?.({ active: true, floor: currentIndoorFloor, floors: levels, buildingId: indoorBuilding.id, buildingName: indoorBuilding.name, prototype: true, nearStairs: false, nearRoom: null, activeRoom: null })
    requestFrame()
    return true
  }

  function switchIndoorFloor(level) {
    if (!indoorGroup || !indoorBuilding || !Number.isInteger(level) || level === currentIndoorFloor || stairTransition) return false
    const transitionPosition = { x: cameraRig.player.x, z: cameraRig.player.z }
    return buildIndoorFloor(level, transitionPosition)
  }

  function beginStairTransition(targetLevel) {
    if (stairTransition || !indoorBuilding || !indoorGroup) return false
    const target = indoorBuilding.floors.find(floor => floor.level === targetLevel)
    if (!target) return false
    const direction = Math.sign(targetLevel - currentIndoorFloor)
    if (!direction) return false
    const traversal = getStairTraversalPoints(indoorGroup.userData.stairPath, direction)
    if (!traversal) return false
    if (!isAtStairLanding(cameraRig.player, traversal.entry)) return false
    const fromY = cameraRig.player.y
    const horizontalDistance = Math.hypot(traversal.exit.x - traversal.entry.x, traversal.exit.z - traversal.entry.z)
    const travelDistance = Math.hypot(horizontalDistance, indoorBuilding.floorHeight)
    stairTransition = {
      targetLevel,
      fromX: traversal.entry.x,
      toX: traversal.exit.x,
      fromZ: traversal.entry.z,
      toZ: traversal.exit.z,
      fromY,
      direction,
      elapsed: 0, duration: Math.max(0.8, travelDistance / 5.5),
    }
    input.setMovementEnabled(false)
    return true
  }

  function updateStairTransition(delta) {
    if (!stairTransition) return
    const transition = stairTransition
    transition.elapsed = Math.min(transition.duration, transition.elapsed + delta)
    const progress = transition.elapsed / transition.duration
    // 楼梯几何为等高阶梯，按恒定进度沿楼梯轴线移动，避免缓入缓出造成悬浮感。
    cameraRig.player.x = transition.fromX + (transition.toX - transition.fromX) * progress
    const steppedRise = getStairStepHeight(progress, indoorBuilding.floorHeight)
    cameraRig.player.y = transition.fromY + transition.direction * steppedRise
    cameraRig.player.z = transition.fromZ + (transition.toZ - transition.fromZ) * progress
    if (cameraRig.mode === 'firstPerson') cameraRig.updateFirstPersonDesired()
    else cameraRig.updateThirdPersonDesired()
    if (progress >= 1) {
      stairTransition = null
      buildIndoorFloor(transition.targetLevel, { x: transition.toX, z: transition.toZ })
      input.setMovementEnabled(true)
      if (pendingIndoorFloorTarget === currentIndoorFloor) pendingIndoorFloorTarget = null
      else if (pendingIndoorFloorTarget !== null && indoorGroup?.userData.stairPoint) {
        const nextPlan = planIndoorFloorRoute(indoorBuilding, currentIndoorFloor, pendingIndoorFloorTarget)
        const nextTraversal = getStairTraversalPoints(indoorGroup.userData.stairPath, nextPlan?.transitions?.[0]?.direction)
        if (nextTraversal) navigateIndoorTo(nextTraversal.entry)
        else pendingIndoorFloorTarget = null
      }
    }
  }

  function exitIndoorPrototype() {
    input?.setNavigationPath(null)
    navigationWasActive = false
    clearNavigationVisuals()
    if (!indoorGroup || !outdoorState) return false
    scene.remove(indoorGroup)
    disposeObjectGroup(indoorGroup)
    invalidateShadowMap()
    indoorGroup = null
    stairInteractionActive = false
    nearIndoorRoom = null
    nearIndoorExit = false
    indoorPromptKey = ''
    callbacks.onIndoorPromptChange?.({ visible: false })
    activeIndoorRoom = null
    roomReturnPosition = null
    pendingRoomTransition = null
    stairTransition = null
    pendingIndoorFloorTarget = null
    input.setMovementEnabled(true)
    indoorBuilding = null
    indoorOutdoorTarget = null
    indoorOutdoorBase = null
    currentIndoorFloor = null
    campus.visible = outdoorState.visible
    rainField?.setVisible(environmentConfig.weather === 'rain')
    for (const item of outdoorState.loadedModelVisibility || []) item.model.visible = item.visible
    for (const item of outdoorState.sandboxModelVisibility || []) {
      if (item.model?.parent) item.model.visible = item.visible
    }
    if (referenceTreeBatch.group) referenceTreeBatch.group.visible = outdoorState.treeBatchVisible !== false
    scene.background = outdoorState.background
    scene.fog = outdoorState.fog
    nearOutdoorEntrance = false
    nearOutdoorBuildingId = null
    lastEntranceCheckPosition = null
    callbacks.onIndoorPromptChange?.({ visible: false })
    collisionWorld = outdoorState.collisionWorld
    input.collisionWorld = collisionWorld
    cameraRig.player.copy(outdoorState.player)
    cameraRig.setMode(outdoorState.mode === 'overview' ? 'thirdPerson' : outdoorState.mode)
    input.setMode(cameraRig.mode)
    cameraRig.updateThirdPersonDesired()
    outdoorState = null
    callbacks.onIndoorStateChange?.({ active: false })
    requestFrame()
    return true
  }

  function setVirtualKey(key, pressed) {
    input?.setVirtualKey(key, pressed)
  }

  function setTransportMode(mode) {
    const changed = input?.setTransportMode(mode) || false
    if (changed) {
      transportVisualRuntime?.setMode(mode)
      requestFrame()
    }
    return changed
  }

  async function loadPlayerCharacter(url, metadata = {}) {
    if (!sandboxFeaturesEnabled || !playerCharacterRuntime) throw new Error('当前场景不支持替换角色模型')
    const sourceUrl = String(url || '').trim()
    if (!sourceUrl) throw new TypeError('角色模型地址不能为空')
    const gltf = await new GLTFLoader().loadAsync(sourceUrl)
    if (disposed) {
      disposeObjectGroup(gltf.scene)
      return false
    }
    const result = playerCharacterRuntime.setModel(gltf.scene, gltf.animations || [], {
      ...metadata,
      sourceUrl,
      assetId: metadata.assetId || sourceUrl,
    })
    input?.setPlayerDimensions?.(result.dimensions)
    invalidateShadowMap()
    requestFrame()
    callbacks.onPlayerCharacterChange?.(result)
    return result
  }

  function setPlayerCharacterModel(model, animations = [], metadata = {}) {
    if (!sandboxFeaturesEnabled || !playerCharacterRuntime) throw new Error('当前场景不支持替换角色模型')
    const result = playerCharacterRuntime.setModel(model, animations, metadata)
    // 外部模型接管后清空预设标记；预设装配函数会在调用后重新写回。
    playerCharacterPresetId = null
    playerCharacterTargetHeight = result.dimensions?.height || playerCharacterTargetHeight
    input?.setPlayerDimensions?.(result.dimensions)
    invalidateShadowMap()
    requestFrame()
    callbacks.onPlayerCharacterChange?.(result)
    return result
  }

  // 内置人物预设：与默认角色同一套人形结构与走跳动作，只换外观配色与性别体型。
  function setPlayerCharacterPreset(presetId, options = {}) {
    if (!sandboxFeaturesEnabled || !playerCharacterRuntime) return null
    const preset = getPlayerPreset(presetId)
    if (!preset) return null
    const gender = options.gender === 'female' || options.gender === 'male'
      ? options.gender
      : (preset.gender || 'male')
    const model = createPlayerPresetModel(THREE, presetId, { gender })
    if (!model) return null
    const requestedHeight = Number(preset.height) || 1.8
    // 参考校园底景：预设保持与首页参考场景角色一致的约 2.1 m 身高，不因预设 1.8 m 配置缩小。
    const height = Math.max(1.4, Math.min(2.6, (isReferenceSandbox || isAssetCampus) ? Math.max(requestedHeight, 2.1) : requestedHeight))
    const result = setPlayerCharacterModel(model, [], {
      assetId: 'preset:' + presetId,
      targetHeight: height,
      source: 'preset',
    })
    playerCharacterPresetId = presetId
    playerCharacterTargetHeight = height
    playerCharacterGender = gender
    return result
  }

  // 性别切换：仅在当前为内置人物预设时重建；外部生成角色不改变外观。
  function setPlayerCharacterGender(gender) {
    if (!playerCharacterPresetId) return null
    const presetId = playerCharacterPresetId
    return setPlayerCharacterPreset(presetId, { gender })
  }

  // 人物微调：统一按目标身高重新装配（预设重建 / 外部角色按原始快照重挂）。
  function setPlayerCharacterHeight(height) {
    if (!sandboxFeaturesEnabled || !playerCharacterRuntime) return null
    const target = Math.max(1.4, Math.min(2.6, Number(height)))
    if (!Number.isFinite(target)) return null
    if (playerCharacterPresetId) {
      const presetId = playerCharacterPresetId
      if (!getPlayerPreset(presetId)) return null
      const model = createPlayerPresetModel(THREE, presetId)
      if (!model) return null
      const result = setPlayerCharacterModel(model, [], {
        assetId: 'preset:' + presetId,
        targetHeight: target,
        source: 'preset',
      })
      playerCharacterPresetId = presetId
      playerCharacterTargetHeight = target
      return result
    }
    const snapshot = playerCharacterRuntime.serialize?.()
    if (!snapshot) return null
    const result = restorePlayerCharacterFromSnapshot({ ...snapshot, targetHeight: target })
    if (result) playerCharacterTargetHeight = target
    return result
  }

  function getPlayerCharacterPresetState() {
    return {
      presetId: playerCharacterPresetId,
      targetHeight: playerCharacterTargetHeight,
      gender: playerCharacterGender,
    }
  }

  function setPlayerCharacterAnimation(state) {
    const changed = playerCharacterRuntime?.setAnimationState(state) || false
    if (changed) requestFrame()
    return changed
  }

  function restorePlayerCharacterFallback() {
    const restored = playerCharacterRuntime?.restoreFallback() || false
    if (restored) {
      playerCharacterPresetId = null
      playerCharacterTargetHeight = 2.25
      input?.setPlayerDimensions?.(playerCharacterRuntime.getInfo().dimensions)
      invalidateShadowMap()
      requestFrame()
      callbacks.onPlayerCharacterChange?.(playerCharacterRuntime.getInfo())
    }
    return restored
  }

  // 角色存档：导出当前外部角色（默认角色返回 null），供沙盒快照持久化。
  function serializePlayerCharacter() {
    if (!sandboxFeaturesEnabled) return null
    return playerCharacterRuntime?.serialize?.() || null
  }

  // 从存档恢复外部角色：用 ObjectLoader 还原原始模型后按标准流程重挂。
  function restorePlayerCharacterFromSnapshot(payload) {
    if (!sandboxFeaturesEnabled || !playerCharacterRuntime) return null
    if (!payload?.object) return null
    const model = new THREE.ObjectLoader().parse(payload.object)
    return setPlayerCharacterModel(model, [], {
      assetId: payload.assetId || 'snapshot-character',
      targetHeight: payload.targetHeight || 2.25,
      source: payload.source || 'snapshot',
      prompt: payload.prompt || null,
    })
  }

  function getPlayerCharacterInfo() {
    return playerCharacterRuntime?.getInfo() || null
  }

  function setMode(mode) {
    // 沙盒自由视角与首页近景跟随视角并存；thirdPerson 不再被强制归一化为 overview。
    const nextMode = mode
    cameraRig?.setMode(nextMode)
    if (nextMode === 'overview' && (sandboxFeaturesEnabled || hasReferenceWorldOverview())) focusSandboxOverview()
    if (sandboxTransform && cameraRig?.camera) sandboxTransform.camera = cameraRig.camera
    input?.setMode(nextMode)
    input?.setMovementEnabled(chunkManagementActive ? false : (sandboxFeaturesEnabled || nextMode !== 'overview'))
    updateShadowRigForView()
    syncRenderQuality()
    requestFrame()
    if (nextMode !== 'overview' && !editorPreviewActive) void ensureCampusBuildingModelsLoaded()
    loadedBuildingModels.forEach((model) => { model.visible = shouldShowBuildingModels() })
  }

  function setViewMode(mode) {
    // 空白沙盒与参考校园沙盒支持 free / 2.5d / 3d；首页校园只支持 2.5d / 3d 投影切换。
    if (sandboxFeaturesEnabled && !['free', '2.5d', '3d'].includes(mode)) return false
    if (!sandboxFeaturesEnabled && !['2.5d', '3d'].includes(mode)) return false
    cameraRig?.setViewMode(mode)
    if (sandboxFeaturesEnabled) {
      // 自由视角保持独立总览观察（参考校园下为整校米制总览）；2.5D/3D 复用首页第三人称近景跟随镜头。
      setMode(mode === 'free' ? 'overview' : 'thirdPerson')
    }
    if (sandboxTransform && cameraRig?.camera) sandboxTransform.camera = cameraRig.camera
    updateShadowRigForView()
    syncRenderQuality()
    requestFrame()
    if (mode === '3d' && !editorPreviewActive) void ensureCampusBuildingModelsLoaded()
    loadedBuildingModels.forEach((model) => { model.visible = shouldShowBuildingModels() })
    return true
  }

  function resetView() {
    const spawn = isRpgSample
      ? campus?.userData.playerSpawn
      : (campus?.userData.playerSpawn || datasetWorldTransform.pixelToWorld(...CAMPUS_PLAYER_SPAWN_PIXEL))
    input?.resetPosition(spawn || { x: 0, z: 14 })

    if (cameraRig?.mode === 'overview') {
      // 总览只重置当前投影下的取景，不切换相机模式；沙盒与恢复过发布世界的参考首页按当前地块世界范围居中。
      const bounds = sandboxFeaturesEnabled || isReferenceCampus
        ? campus?.userData.sampleBounds || campus?.userData.contentBounds
        : campus?.userData.contentBounds
      if (bounds) {
        cameraRig.focusBounds(bounds.width, bounds.depth, bounds.centerX, bounds.centerZ)
      } else {
        cameraRig.focusBounds(160, 120)
      }
    } else if (cameraRig?.mode === 'firstPerson') {
      // 第一人称保留当前模式和朝向，只将角色位置恢复到默认出生点。
      cameraRig.updateFirstPersonDesired()
    } else if (cameraRig?.mode === 'thirdPerson') {
      // 跟随模式保留当前投影和跟随镜头参数，仅重置角色位置。
      cameraRig.updateThirdPersonDesired()
    }
    requestFrame()
  }

  function dispose() {
    disposed = true
    cancelAnimationFrame(frameId)
    longTaskObserver?.disconnect()
    longTaskObserver = null
    disposeGpuTimerDiagnostics()
    resizeObserver?.disconnect()
    window.removeEventListener('keydown', onKeyDown)
    sandboxRoadEditor?.dispose()
    sandboxRoadEditor = null
    cancelSandboxRoadDrawing()
    cancelSandboxFootprintDrawing()
    clearSandboxExpandMarkers()
    renderer?.domElement?.removeEventListener('pointerdown', onScenePointerDown)
    renderer?.domElement?.removeEventListener('pointerup', onScenePointerUp)
    renderer?.domElement?.removeEventListener('pointerup', requestFrame)
    renderer?.domElement?.removeEventListener('pointerdown', requestFrame)
    renderer?.domElement?.removeEventListener('pointermove', onScenePointerMove)
    renderer?.domElement?.removeEventListener('pointermove', requestFrame)
    renderer?.domElement?.removeEventListener('wheel', requestFrame)
    renderer?.domElement?.removeEventListener('pointerdown', onSandboxPlacementPointerDown, true)
    renderer?.domElement?.removeEventListener('pointermove', onSandboxPlacementPointerMove, true)
    renderer?.domElement?.removeEventListener('pointerdown', onSandboxPointerDown)
    sandboxTransform?.detach()
    sandboxTransform?.dispose()
    sandboxTransform = null
    clearSandboxSelectionHelper()
    for (const id of sandboxModels.keys()) removeSandboxModelSpatialRegistration(id)
    modelAnimationRuntime.dispose()
    sandboxModels.clear()
    referenceFeatureOverrides.clear()
    referenceFeatureObstructionIds.clear()
    referenceBulkSeeding = false
    referenceEditableFeaturesInitialized = false
    referenceEditableFeaturesSummary = null
    referenceFeatureCollectionById.clear()
    referenceObjectIndexById.clear()
    referenceSpatialLayersCache = null
    referenceFeatureTargetsCache = null
    disposeReferenceTreeBatch()
    if (referenceTreeProxyGroup) {
      referenceTreeProxyGroup.clear()
      referenceTreeProxyGroup = null
    }
    sandboxSelectedModel = null
    clearSelection()
    clearNavigationVisuals()
    clearRpgPreview()
    generatedAssets.clear()
    placementState = null
    if (sandboxPlacementState) cancelSandboxModelPlacement()
    clearSandboxPlacementFootprint()
    activeHorizonGround = null
    if (indoorGroup) { scene?.remove(indoorGroup); disposeObjectGroup(indoorGroup); indoorGroup = null }
    input?.dispose()
    physicsRuntime?.dispose()
    physicsRuntime = null
    playerCharacterRuntime?.dispose()
    playerCharacterRuntime = null
    transportVisualRuntime?.dispose()
    transportVisualRuntime = null
    cameraRig?.dispose()
    shadowSystem?.dispose()
    shadowSystem = null
    if (campusDebugApi && window.__campusDebug === campusDebugApi) delete window.__campusDebug
    campusDebugApi = null
    campusFeatureInfoById = new Map()
    treeInstanceIndex = new Map()
    sandboxPointerModelHit = false
    referenceLod = null
    skyRuntime?.dispose()
    skyRuntime = null
    rainField?.dispose()
    rainField = null
    cloudLayer?.dispose()
    cloudLayer = null
    snowField?.dispose()
    snowField = null
    scene?.traverse((object) => {
      object.geometry?.dispose?.()
      if (Array.isArray(object.material)) object.material.forEach(disposeMaterial)
      else disposeMaterial(object.material)
    })
    renderer?.dispose()
    renderer?.domElement?.remove()
    initialized = false
  }

  return { init, getPhysicsDiagnostics, getMotionProbeReport: () => motionProbe?.analyze() ?? null, getPlayerWaterState, captureSandboxThumbnail, setMode, setViewMode, setVirtualKey, setTransportMode, loadPlayerCharacter, setPlayerCharacterModel, setPlayerCharacterPreset, setPlayerCharacterGender, setPlayerCharacterHeight, getPlayerCharacterPresetState, setPlayerCharacterAnimation, restorePlayerCharacterFallback, serializePlayerCharacter, restorePlayerCharacterFromSnapshot, getPlayerCharacterInfo, refreshSandboxModelSpatial, refreshSandboxModelPresentation, setSandboxModelTransform, setEnvironment, setSandboxModelEnvironmentOverride, clearSandboxModelEnvironmentOverride, resetView, getSandboxWorldState, setSandboxChunkManagement, setSandboxChunkSelection, expandSandboxWorld, removeSandboxWorldChunk, restoreSandboxWorld, addSandboxModel, replaceSandboxModel, replaceSandboxModelVerified, captureSandboxModelVerificationState, getSandboxModelSpatialState, getRenderUpdateCounters: () => ({ requestCount: renderRequestCount, renderedFrameCount }), getSandboxModels, getSandboxModel, focusSandboxModel, serializeSandboxModel, updateSandboxRoad, getReferenceFeatureGeometry, getReferenceFeatureBuildingSource, attachModelToReferenceFeature, restoreReferenceFeatureModel, materializeReferenceAutoModel, getReferenceFeatureAutoModelIds, getReferenceEditableFeaturesSummary: () => referenceEditableFeaturesSummary ? { ...referenceEditableFeaturesSummary, byType: { ...referenceEditableFeaturesSummary.byType }, errors: referenceEditableFeaturesSummary.errors.map(item => ({ ...item })) } : null, getReferenceEditableBuildingsSummary: () => referenceEditableFeaturesSummary ? { ...referenceEditableFeaturesSummary, byType: { ...referenceEditableFeaturesSummary.byType }, errors: referenceEditableFeaturesSummary.errors.map(item => ({ ...item })) } : null, getReferenceFeatureOverrides, restoreReferenceFeatureOverrides, rebuildReferenceTreeBatch, rebuildSandboxRoadJunctions, notifySandboxModelsChange, getPlayerPosition, getSandboxModelState, setSandboxModelState, applySandboxModelInteraction, selectSandboxModel, setSandboxTransformMode, addSandboxRoadPoint, removeSandboxRoadPoint, beginSandboxRoadBreakpointPick: () => sandboxRoadEditor?.beginBreakpointPick?.() ?? false, cancelSandboxRoadBreakpointPick: () => sandboxRoadEditor?.cancelBreakpointPick?.() ?? false, beginSandboxRoadDrawing, addSandboxRoadDrawingPoint, finishSandboxRoadDrawing, cancelSandboxRoadDrawing, getSandboxRoadDrawingState, beginSandboxFootprintDrawing, beginSandboxFootprintSketch, addSandboxFootprintSketchPoint, undoSandboxFootprintSketchPoint, finishSandboxFootprintSketch, cancelSandboxFootprintSketch, addSandboxFootprintBreakpoint, removeSandboxFootprintBreakpoint, cancelSandboxFootprintDrawing, clearSandboxFootprintRegion, getSandboxFootprintDrawingState, beginSandboxModelPlacement, confirmSandboxModelPlacement, cancelSandboxModelPlacement, unlockSandboxPlacementCandidate, removeSandboxModel, duplicateSandboxModel, enterIndoorPrototype, enterIndoorBuilding, beginGeneratedAssetPlacement, confirmGeneratedAssetPlacement, cancelGeneratedAssetPlacement, moveGeneratedAsset, rotateGeneratedAsset, removeGeneratedAsset, getGeneratedAssets, getIndoorBuildingDefinition, updateIndoorBuildingDefinition, switchIndoorFloor, navigateToIndoorFloor, exitIndoorPrototype, selectObject, clearSelection, updateSceneObject, previewRpgMap, setBuildingTemplates, previewCampusPlan, clearRpgPreview, setWeatherMode, getWeatherModeState, addSandboxWorldChunk, getSandboxExpandMarkerDirections, getSandboxExpandMarkers, dispose, get initialized() { return initialized } }
}
