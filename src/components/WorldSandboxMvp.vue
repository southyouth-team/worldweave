<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import * as THREE from 'three'
import { createCampusEngine } from '../three/engine/createCampusEngine.js'
import { executeProceduralModel } from '../three/sandbox/executeProceduralModel.js'
import { createCapabilityControlDocument } from '../three/sandbox/capabilityControl.js'
import { resolveProceduralModelParts } from '../three/sandbox/modelCapabilityManifest.js'
import { executeEditedProceduralModel } from '../three/sandbox/proceduralModelEdit.js'
import { analyzeModelCollisionCompleteness } from '../three/sandbox/modelCollisionAnalyzer.js'
import { createSceneAssetGeneratorRegistry } from '../three/world/campus/sceneAssetGeneratorRegistry.js'
import { createProceduralAssetClient } from './sandbox/proceduralAssetClient.js'
import {
  buildGlbAssetPayload,
  buildGlbSnapshotLoadInput,
  buildProceduralAssetPayload,
  canArchiveSandboxModel,
  createBuiltinSandboxModel,
  createRoadEditPersistence,
  getSelectedModelState,
  groupBuiltinAssetsByCategory,
  isGlbAssetRecord,
  listBuiltinAssets,
} from './sandbox/assetLibraryUi.js'
import ProceduralModelEditor from './ProceduralModelEditor.vue'
import GlbModelEditor from './GlbModelEditor.vue'
import BrandLogo from './BrandLogo.vue'
import SceneResourcePanel from './sandbox/SceneResourcePanel.vue'
import InspectorPanel from './sandbox/InspectorPanel.vue'
import SceneDrawer from './sandbox/SceneDrawer.vue'
import AiOptimizeDialog from './sandbox/AiOptimizeDialog.vue'
import AiTasksDock from './sandbox/AiTasksDock.vue'
import AiResultReview from './sandbox/AiResultReview.vue'
import GlobalSceneAssistant from './sandbox/GlobalSceneAssistant.vue'
import AiSettingsDialog from './AiSettingsDialog.vue'
import {
  loadGlobalAssistantAsset,
  runGlobalAssistantOperations as runGlobalAssistantOperationsImpl,
  undoGlobalAssistantSnapshots,
} from './sandbox/globalAssistantExecution.js'
import {
  buildGlobalAssistantScene,
  queryGlobalAssistantScene,
} from './sandbox/globalAssistantScene.js'
import {
  aiTaskModeLabel,
  buildSceneResourceItems,
  describeModelTaskConflict,
  formatClockParts,
  formatEnvironmentPillLabel,
  resolveChunkManagementButtonState,
  resolveRefineInstruction,
  toggleSandboxSidebar,
} from './sandbox/editorUx.js'
import { buildCampusFeatureInfoIndex } from '../three/world/campus/campusFeatureInfo.js'
import {
  cloneSandboxObjectResources,
  disposeSandboxObjectResources,
} from '../three/engine/sandboxModelLifecycle.js'
import { siteSettings } from '../site/siteSettings.js'
import { currentUser, isAdmin, loadCurrentUser, logout } from '../auth/authStore.js'
import { WEATHER_MODES } from '../three/engine/weatherRuntime.js'
import { analyzeHumanoidModel, buildHumanoidRetryPrompt } from '../three/sandbox/humanoidValidation.js'
import { captureModelViews } from '../three/sandbox/visualQcCapture.js'
import { buildComparisonSheet } from '../three/sandbox/comparisonSheet.js'
import {
  buildModelStructureSnapshot,
  describeOverallSizeProblems,
  describeProtectedPartChanges,
  summarizeModelSnapshot,
} from '../three/sandbox/modelPartFingerprint.js'
import {
  buildRegressionRetryFeedback,
  evaluateProceduralEditRegression,
  evaluateVisualRegression,
} from './sandbox/proceduralAiRegression.js'
import {
  describeBlueprintCoverageProblems,
  summarizeProceduralBlueprint,
} from '../../server/src/shared/procedural-model-blueprint.ts'
import {
  describeModificationPlanProblem,
  getModificationScope,
} from '../../server/src/shared/procedural-modification-plan.ts'
import { listMyPublishRequests, submitPublishRequest } from '../publish/publishRequests.js'
import { applyTextPlates, getPartTextSpec, updateTextPlate } from '../three/sandbox/textPlateRuntime.js'
import { PLAYER_PRESETS } from '../three/characters/playerPresets.js'
import { isAnyStretchableRoadModel, isPolylineRoadModel } from '../three/sandbox/roadEndpointMath.js'
import { localizePolygon, polygonArea, polygonBounds } from '../three/sandbox/footprintPolygon.js'
import { fitModelToFootprint } from '../three/sandbox/footprintFit.js'
import { buildFootprintPromptSuffix } from './sandbox/footprintPrompt.js'
import {
  buildReferenceFeatureOptimizeRequest,
  describeReferenceFeatureAiError,
} from './sandbox/referenceFeatureAi.js'
import {
  collabClient,
  diffSnapshotChunks,
} from '../collab/sharedWorkspace.js'
import { collectSnapshotReferenceFeatureOverrides } from '../three/engine/referenceFeatureEdit.js'
import { formatReferenceCampusV2StatusText } from '../data/campus/reference-v2/referenceCampusV2.js'
import { loadReferenceCampusV2 } from '../data/campus/reference-v2/loadReferenceCampusV2.js'
import { REFERENCE_SANDBOX_SCENE_TYPE, isReferenceCampusSnapshot } from '../three/world/campus/campusReferenceSandbox.js'
import { isAssetBackedSnapshot } from '../sandbox/modelAssets.js'
import {
  buildAssetBackedSnapshot,
  collectAssetSnapshotEntries,
  featureInfoIndexFromAssetSnapshot,
  resolveCampusSceneContext,
  restoreAssetSnapshotIntoEngine,
} from '../sandbox/modelAssetRuntime.js'
import {
  applySandboxGlbEditsToModel,
  buildSandboxGlbSnapshotItem,
  extractSandboxGlbRef,
  formatSandboxGlbSize,
  getSandboxModelGlbRef,
  loadSandboxGlbModel,
  loadSandboxGlbSnapshotItems,
  sandboxGlbDisplayName,
  uploadSandboxGlbFile,
  validateSandboxGlbFile,
} from './sandbox/sandboxGlb.js'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001/api/v1'
const DEV_USER_ID = import.meta.env.VITE_DEV_USER_ID || 'map-editor-local'
// 参考底景要素索引在异步加载参考校园 dataset 完成后构建（见 onMounted）。
const referenceFeatureInfoIndex = shallowRef(new Map())
const viewport = ref(null)
const proceduralModelEditorRef = ref(null)
const glbModelEditorRef = ref(null)
const glbEditorOpen = ref(false)
const glbEditingModel = shallowRef(null)
const glbEditorBusy = ref(false)
const glbEditorError = ref('')
const selectedName = ref('')
// 参考底景要素只读选中信息（通过引擎 onObjectSelected 回调；不占用沙盒模型 selected 状态）。
// 建筑/校门已预转换为原生可编辑沙盒模型，点击会直接选中模型；这里仅保留道路/水体/绿地等只读要素。
const selectedSceneFeature = ref(null)
const featureActionError = ref('')
// 新编辑台 UI 状态
const activeResourceTab = ref('reference')
const addModelOpen = ref(false)
const addModelTab = ref('ai')
const addModelTabs = [
  { id: 'ai', label: 'AI 生成' },
  { id: 'builtin', label: '内置素材' },
  { id: 'assets', label: '我的资产库' },
  { id: 'glb', label: '上传 GLB' },
  { id: 'basic', label: '基础模型' },
]
const glbUploadBusy = ref(false)
const glbUploadError = ref('')
const uploadedGlbInfo = ref(null)
const commandExpanded = ref(false)
const publishOpen = ref(false)
const aiSettingsOpen = ref(false)
const userMenuOpen = ref(false)
const sceneDrawerOpen = ref(false)
const sceneDrawerTab = ref('environment')
const aiTasksOpen = ref(false)
const globalAssistantOpen = ref(false)
const globalAssistantMinimized = ref(false)
const compactMediaQuery = typeof window !== 'undefined' ? window.matchMedia('(max-width: 900px)') : null
const compactMode = ref(Boolean(compactMediaQuery?.matches))
const leftSidebarOpen = ref(!compactMode.value)
const rightSidebarOpen = ref(!compactMode.value)
const globalAssistantHistory = ref([])
const globalAssistantExecution = ref({ busy: false, status: '', results: [], canRetry: false, cancelable: false })
const globalAssistantFailedOperations = ref([])
let globalAssistantCancelRequested = false

// ---- AI 优化后台任务队列（不占全屏工作台、可取消、可排队） ----
const AI_TASK_MAX_CONCURRENT = 1
let aiTaskSequence = 0
const aiTasks = ref([])
// 任务上下文（AbortController、基线模型快照、候选模型等原始对象）不放进响应式对象。
const aiTaskContexts = new Map()
const aiOptimizeDialogOpen = ref(false)
const aiOptimizeFeature = ref(null)
const aiOptimizePrefill = ref({ mode: '', instruction: '', staged: true, imageDataUrl: '', imageName: '' })
const aiReviewTaskId = ref('')
const aiReviewOriginalModel = shallowRef(null)
const aiReviewCandidateModel = shallowRef(null)
const aiReviewConflict = ref('')
const aiReviewApplying = ref(false)
const aiReviewApplyError = ref('')

function createAbortError() {
  try {
    return new DOMException('任务已取消', 'AbortError')
  } catch {
    const error = new Error('任务已取消')
    error.name = 'AbortError'
    return error
  }
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw createAbortError()
}

function isAbortError(error) {
  return error?.name === 'AbortError' || /AbortError|aborted|任务已取消/i.test(String(error?.message || error || ''))
}

function clonePlainData(value, fallback = null) {
  if (value === undefined || value === null) return fallback
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    return fallback
  }
}

const selectedReferenceFeatureCanEdit = computed(() => {
  const feature = selectedSceneFeature.value
  if (!feature?.featureId) return false
  return feature.featureType === 'building'
    || feature.objectType === 'building'
    || String(feature.typeLabel || '').startsWith('建筑')
})
const selectedModelReferenceFeatureId = computed(() => {
  // selected 是普通变量；依赖 selectedName 让模型切换时重新计算。
  selectedName.value
  const id = selected?.userData?.referenceFeatureId
  return id ? String(id) : ''
})
// 模型管理面板中的只读参考底景元信息（名称/kind/Feature ID/置信度/指标/描述），仅展示不影响编辑。
const selectedModelReferenceInfo = computed(() => {
  const featureId = selectedModelReferenceFeatureId.value
  if (!featureId || !engine?.getReferenceFeatureGeometry) return null
  const geometry = engine.getReferenceFeatureGeometry(featureId)
  if (!geometry) return null
  const info = geometry.featureInfo || {}
  return {
    featureId: info.featureId || featureId,
    name: info.name || geometry.name || featureId,
    typeLabel: info.typeLabel || '建筑',
    kind: info.kind || null,
    confidence: info.confidence || null,
    sourceConfidence: info.sourceConfidence || null,
    description: info.description || null,
    pendingConfirmation: info.pendingConfirmation === true,
    metrics: info.metrics || {
      widthM: geometry.size?.width,
      lengthM: geometry.size?.depth,
      heightM: geometry.size?.height,
      floors: geometry.size?.floors,
    },
  }
})
const aiReviewTask = computed(() => aiTasks.value.find(task => task.id === aiReviewTaskId.value) || null)
const aiTasksActiveCount = computed(() => aiTasks.value.filter(task => task.status === 'running' || task.status === 'queued').length)
const aiTasksRunning = computed(() => aiTasks.value.some(task => task.status === 'running'))
const selectedModelId = computed(() => {
  selectedName.value
  return selected?.userData?.sandboxModelId ? String(selected.userData.sandboxModelId) : ''
})
const selectedFailedTaskError = computed(() => {
  const fid = selectedModelReferenceFeatureId.value
  if (!fid) return ''
  const currentId = selectedModelId.value
  const failed = [...aiTasks.value].reverse().find(task =>
    task.featureId === fid
    && task.status === 'failed'
    && (!currentId || !task.baselineModelId || String(task.baselineModelId) === currentId),
  )
  return failed ? ('AI 优化失败：' + (failed.error || '未知错误') + '（底景保持不变）') : ''
})
const sceneResourceItems = computed(() => buildSceneResourceItems(
  objects.value,
  id => engine?.getSandboxModel?.(id) || null,
  referenceFeatureInfoIndex.value,
))
const globalAssistantScene = computed(() => buildGlobalAssistantScene({
  objects: objects.value,
  getModel: id => engine?.getSandboxModel?.(id) || null,
  featureInfoIndex: referenceFeatureInfoIndex.value,
  assetSceneMode: assetSceneModeUi.value,
  campusContext: assetCampusSceneContext,
  worldState: worldState.value,
}))
const globalAssistantObjects = computed(() => globalAssistantScene.value.objects)
const globalAssistantSceneContext = computed(() => globalAssistantScene.value.sceneContext)
const globalAssistantSceneSummary = computed(() => {
  const referenceFeatureCounts = {}
  for (const info of referenceFeatureInfoIndex.value.values()) {
    const key = String(info?.featureType || info?.category || 'other')
    referenceFeatureCounts[key] = (referenceFeatureCounts[key] || 0) + 1
  }
  return {
    referenceFeatureCount: referenceFeatureInfoIndex.value.size,
    referenceFeatureCounts,
  }
})
const environmentPillLabel = computed(() => formatEnvironmentPillLabel(time.value, timeEnabled.value))
const chunkManagementButton = computed(() => resolveChunkManagementButtonState(managementMode.value))

function compactNumber(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return ''
  return Math.abs(number - Math.round(number)) < 0.05 ? String(Math.round(number)) : number.toFixed(1)
}

function compactReferenceType(typeLabel) {
  const text = String(typeLabel || '')
  if (text.startsWith('建筑')) return '建筑'
  if (text.startsWith('道路')) return '道路'
  if (text.startsWith('水体')) return '水体'
  if (text.startsWith('绿地')) return '绿地'
  if (text.startsWith('运动场')) return '运动场'
  if (text.startsWith('广场')) return '广场'
  if (text.startsWith('树木')) return '树木'
  return text || '要素'
}

const inspectorModelInfo = computed(() => {
  selectedName.value
  const model = selected || null
  if (!model) return null
  const featureId = selectedModelReferenceFeatureId.value
  const info = selectedModelReferenceInfo.value
  const geometry = featureId && engine?.getReferenceFeatureGeometry ? engine.getReferenceFeatureGeometry(featureId) : null
  const metrics = info?.metrics || {}
  const buildingFeature = Boolean(info && (
    info.typeLabel?.startsWith('建筑')
    || info.featureType === 'building'
    || info.objectType === 'building'
  ))
  const width = Number(metrics.widthM ?? geometry?.size?.width)
  const length = Number(metrics.lengthM ?? geometry?.size?.depth)
  const height = Number(metrics.heightM ?? metrics.treeHeightM ?? (buildingFeature ? geometry?.size?.height : NaN))
  const floors = Number(metrics.floors ?? (buildingFeature ? geometry?.size?.floors : NaN))
  const areaM2 = Number(metrics.areaM2)
  let footprintText = '—'
  if (Number.isFinite(areaM2) && areaM2 > 0) footprintText = `约 ${compactNumber(areaM2)} m²`
  else if (width > 0 && length > 0) footprintText = `${compactNumber(width)} × ${compactNumber(length)} m`
  let heightText = '—'
  if (height > 0 || floors > 0) {
    heightText = [height > 0 ? `${compactNumber(height)} m` : '', floors > 0 ? `${compactNumber(floors)} 层` : ''].filter(Boolean).join(' · ')
  }
  const isReference = Boolean(featureId)
  const isReferenceBuilding = buildingFeature
  const glbRef = getSandboxModelGlbRef(model)
  const isGlb = Boolean(glbRef)
  if (!isReference) {
    try {
      const box = new THREE.Box3().setFromObject(model)
      if (!box.isEmpty()) {
        const size = box.getSize(new THREE.Vector3())
        footprintText = `${compactNumber(size.x)} × ${compactNumber(size.z)} m`
        heightText = `${compactNumber(size.y)} m`
      }
    } catch {
      // 忽略包围盒计算失败，保留占位符
    }
  }
  const confidenceText = info?.confidence
    ? `${info.confidence}${info.sourceConfidence ? `（源 ${info.sourceConfidence}）` : ''}`
    : '—'
  const fields = isReference
    ? [
        { label: '类型', value: info?.typeLabel || '底景要素' },
        { label: '占地', value: footprintText },
        { label: '高度 / 层数', value: heightText },
        { label: '来源', value: assetSceneModeUi.value ? '模型资产库（实例引用）' : '参考数据（非测绘）' },
        { label: '置信度', value: confidenceText },
      ]
    : isGlb
      ? [
          { label: '类型', value: 'GLB 模型' },
          { label: '原始文件', value: glbRef.originalName || '—' },
          { label: '占地', value: footprintText },
          { label: '高度', value: heightText },
          { label: '来源', value: '上传 GLB 模型' },
        ]
      : [
          { label: '类型', value: model.userData?.proceduralModelConfig?.objectType || '自定义模型' },
          { label: '占地', value: footprintText },
          { label: '高度', value: heightText },
          { label: '来源', value: '沙盒模型' },
        ]
  return {
    id: selectedModelId.value,
    name: model.name || selectedName.value || featureId || '未命名模型',
    tagLabel: isReference
      ? `${assetSceneModeUi.value ? '模型资产' : '参考底景'} · ${compactReferenceType(info?.typeLabel)}`
      : '沙盒模型',
    fields,
    featureId,
    isReferenceBuilding,
    glbNote: isGlb
      ? '上传的 GLB 模型可进入模型编辑工作台手动调整部件/材质/碰撞，也可在编辑工作台里用 AI 对话直接编辑模型。'
      : '',
    canOptimize: isReferenceBuilding,
    canEdit: Boolean(selectedEditable.value || model.userData?.proceduralModelSource),
    canArchive: Boolean(selectedCanArchive.value),
    aiDisabledReason: isGlb ? 'GLB 模型请在编辑模型工作台中使用 AI 对话直接编辑' : '',
    editDisabledReason: '',
    archiveDisabledReason: '',
    isRoad: Boolean(selectedIsRoad.value),
    isPolylineRoad: Boolean(selectedIsPolylineRoad.value),
    protected: Boolean(selectedModelProtected.value),
    error: featureActionError.value || selectedFailedTaskError.value,
    referenceInfo: info ? { ...info, metrics } : null,
  }
})
const selectedEditable = ref(false)
const selectedCanArchive = ref(false)
const selectedIsRoad = ref(false)
const selectedIsPolylineRoad = ref(false)
const precisionModeActive = ref(false)
const objects = ref([])
const command = ref('')
const aiPrompt = ref('')
// 生成风格预设：realistic / stylized / lowpoly（默认保持既有 stylized 兼容）
const modelStylePreset = ref('stylized')
const referenceImageDataUrl = ref('')
const referenceImageName = ref('')
const aiBusy = ref(false)
// 生成模型前在地块上勾绘的占地：none / area（底面贴合）/ space（空间占据）
const footprintRegionMode = ref('none')
const footprintPoints = ref([])
const footprintDrawing = ref(false)
const footprintSelfIntersecting = ref(false)
const footprintSizeLabel = computed(() => {
  if (footprintPoints.value.length < 3) return ''
  const bounds = polygonBounds(footprintPoints.value)
  const area = polygonArea(footprintPoints.value)
  return `${bounds.width.toFixed(1)} × ${bounds.depth.toFixed(1)} m，约 ${area.toFixed(1)} m²`
})
const characterPrompt = ref('一名完整的现代风格 3D 游戏角色，人体比例自然，包含头部、躯干、双臂、双腿、手掌和鞋子，适合第三人称视角观察')
const characterBusy = ref(false)
// Three.js Object3D must remain raw; deep Vue proxies violate Three.js property invariants.
const editingModel = shallowRef(null)
const editorOpen = ref(false)
const editorMode = ref('edit')
const isDraftModel = ref(false)
const generationProgress = ref([])
const editBusy = ref(false)
const editError = ref('')
// AI 建模对话记录：跟着模型的 userData 走，随沙盒存档保存
const modelChatMessages = ref([])
const editHistory = ref([])
const message = ref('正在初始化校园参考场景…')
const playerWaterState = ref(null)
const showPhysicsDiagnostics = import.meta.env.DEV
  && new URLSearchParams(window.location.search).get('debug') === 'physics'
const physicsDiagnostics = ref(null)
let physicsDiagnosticsTimer = null
const saveStatus = ref('尚未保存')
const saveStatusClass = computed(() => {
  const text = String(saveStatus.value || '')
  if (/失败|错误/.test(text)) return 'is-error'
  if (/未保存|尚未|未同步|未连接/.test(text)) return 'is-unsaved'
  if (/已保存|已同步|已载入|版本/.test(text)) return 'is-saved'
  return ''
})
const userInitial = computed(() => {
  const name = currentUser.value?.displayName || currentUser.value?.username || '访'
  return String(name).trim().slice(0, 1).toUpperCase() || '访'
})
const worldState = ref(null)
const selectedChunkKey = ref('')
const selectedChunkKeys = ref([])
const reclaimFeedback = ref(null)
const selectedChunks = computed(() => (worldState.value?.chunks || []).filter(item => selectedChunkKeys.value.includes(item.x + ':' + item.z)))
const worldSizeText = computed(() => {
  const bounds = worldState.value?.bounds
  if (bounds) return `${(bounds.maxX - bounds.minX).toFixed(0)} × ${(bounds.maxZ - bounds.minZ).toFixed(0)}`
  return isReferenceCampusScene ? '1600 × 1010' : '54 × 42'
})
const managementMode = ref('sandbox')
const sandboxViewMode = ref('free')
const sandboxFirstPerson = ref(false)
const isReferenceCampusScene = true
const SANDBOX_SCENE_TYPE = REFERENCE_SANDBOX_SCENE_TYPE
const referenceCampusStatusText = ref('')
function selectSandboxViewMode(mode) {
  if (!['free', '2.5d', '3d'].includes(mode)) return
  if (engine?.setViewMode?.(mode) === false) return
  sandboxFirstPerson.value = false
  sandboxViewMode.value = mode
}
function toggleSandboxFirstPerson() {
  if (!engine || sandboxViewMode.value !== '3d' || managementMode.value === 'chunks') return false
  sandboxFirstPerson.value = !sandboxFirstPerson.value
  engine.setMode(sandboxFirstPerson.value ? 'firstPerson' : 'thirdPerson')
  message.value = sandboxFirstPerson.value
    ? '已进入第一人称：点击场景锁定视角，WASD 移动，Esc 释放鼠标'
    : '已回到第三人称跟随'
  return true
}
function onSandboxHotkey(event) {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
  const target = event.target
  if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName))) return
  if (event.key.toLowerCase() !== 'v' || sandboxViewMode.value !== '3d' || placement.value.active) return
  event.preventDefault()
  toggleSandboxFirstPerson()
}

async function handleLogout() {
  await logout()
  window.location.assign('/login')
}
const STORAGE_KEY = 'world-sandbox-mvp:workspace:v1'
// 旧版空白沙盒本地快照的备份键：参考校园底景下不覆盖默认场景，也不直接删除旧数据；
// 用户首次在参考校园中保存新快照前，把旧快照复制到这里保留。
const LEGACY_SNAPSHOT_BACKUP_KEY = STORAGE_KEY + ':legacy-blank-sandbox-backup'
// 人物模型独立存档：与沙盒场景分开，可单独保存/恢复/删除，不随沙盒一起被覆盖。
const PLAYER_STORAGE_KEY = 'world-sandbox-mvp:player-character:v1'
const time = ref(14)
const timeEnabled = ref(true)
const weather = ref('clear')
const weatherEnabled = ref(true)
const weatherModes = WEATHER_MODES
// 天气强度（0–100）：晴天=阳光强度、多云=云量、阴天=暗度、下雨=雨量、下雪=雪量、大雾=浓度
const weatherIntensity = ref(50)
const weatherIntensityLabel = computed(
  () => WEATHER_MODES[weather.value]?.intensityLabel || '强度',
)
// 天气模式只切换天气本身（降水/云/雪/雾/光照修正），不改时间与风力。
// 下雨模式进入即自动下雨，强度滑杆控制雨量。
function applyWeatherMode() {
  engine?.setWeatherMode?.(weather.value, Number(weatherIntensity.value) / 100)
  message.value = '天气模式已切换为「' + (WEATHER_MODES[weather.value]?.label || weather.value) + '」'
}
const wind = ref(20)
const windEnabled = ref(true)
let sandboxWindDirection = { x: 1, z: 0 }
const artificialLightingEnabled = ref(true)
const transformMode = ref('translate')
const placement = ref({ active: false, stage: '', level: 0, hasTarget: false, candidateLocked: false, instruction: '' })
const objectTypes = [
  { id: 'box', label: '立方体' }, { id: 'sphere', label: '球体' },
  { id: 'cylinder', label: '圆柱体' }, { id: 'cone', label: '圆锥体' },
  { id: 'torus', label: '环形体' },
]
let engine = null
let selected = null
let disposed = false
const objectsById = new Map()
// 新架构（模型资产库 + 场景实例）场景标记：true 时使用 campus-assets 引擎并读写新格式快照。
let assetSceneMode = false
let assetCampusSceneContext = null
const assetSceneModeUi = ref(false)
const sceneStatusHelp = computed(() => assetSceneModeUi.value
  ? 'WASD / 方向键移动角色 · 模型资产实例（共享资产库去重） · 3D 模式按 V 切换第一人称 · 重新选址会检测已有模型占地冲突'
  : 'WASD / 方向键移动角色 · 底景：校园参考数据 v2（非测绘） · 3D 模式按 V 切换第一人称 · 重新选址会检测已有模型占地冲突')

// ---- 共享世界协作：服务端快照 + 地块租约锁 + 在线状态 ----
const collabRevision = ref(0)
const collabVersions = ref({})
const collabLocks = ref([])
const collabOnline = ref([])
const collabActivity = ref([])
const collabProtectedModelIds = ref([])
const collabSnapshot = ref(null)
const collabStatus = ref('offline')
const collabError = ref('')
const collabPanelOpen = ref(false)
const collabLastSyncedAt = ref('')
const collabPresenceChunk = ref('')
const collabSyncInFlight = ref(false)
const collabHasServerSnapshot = ref(false)
let collabHeartbeatTimer = null
let collabStatusTimer = null
let collabSyncTimer = null
let collabSharedReady = false

const myCollabLocks = computed(() => {
  const userId = currentUser.value?.id
  return (collabLocks.value || []).filter(lock => !userId || lock.userId === userId)
})
const collabStatusText = computed(() => ({
  offline: '共享世界未连接',
  connecting: '正在连接共享世界',
  synced: collabLastSyncedAt.value ? '已同步 · ' + collabLastSyncedAt.value : '共享世界已连接',
  syncing: '正在同步共享世界',
  locked: '当前地块被占用',
  conflict: '共享世界有冲突',
  error: '共享世界同步失败',
}[collabStatus.value] || collabStatus.value))
const collabProtectedSet = computed(() => new Set(collabProtectedModelIds.value.map(String)))
const selectedModelProtected = computed(() => {
  // selected 是普通变量；依赖 selectedName 让模型切换时重新计算。
  selectedName.value
  const id = selected?.userData?.sandboxModelId
  return Boolean(id && collabProtectedSet.value.has(String(id)))
})
const collabOtherLocks = computed(() => {
  const userId = currentUser.value?.id
  return (collabLocks.value || []).filter(lock => !userId || lock.userId !== userId)
})
const collabOnlineOthers = computed(() => {
  const userId = currentUser.value?.id
  return (collabOnline.value || []).filter(member => member.userId !== userId)
})

// 资产库：服务端持久化的「我的模型」+ 前端程序化生成的内置素材
const assetClient = createProceduralAssetClient({ baseUrl: API_BASE, devUserId: DEV_USER_ID })
let builtinAssetRegistry = null
const builtinAssetGroups = groupBuiltinAssetsByCategory(listBuiltinAssets())
const myAssets = ref([])
const assetLibraryBusy = ref(false)
const renamingAssetId = ref(null)
const renamingAssetName = ref('')
const confirmDeleteAssetId = ref(null)

function getBuiltinAssetRegistry() {
  if (!builtinAssetRegistry) builtinAssetRegistry = createSceneAssetGeneratorRegistry(THREE)
  return builtinAssetRegistry
}

function syncObjects() {
  objects.value = engine?.getSandboxModels?.() || []
  selectedName.value = selected?.name || ''
  const selectionState = getSelectedModelState(selected)
  selectedEditable.value = selectionState.editable
  selectedCanArchive.value = selectionState.canArchive
  selectedIsRoad.value = isAnyStretchableRoadModel(selected)
  selectedIsPolylineRoad.value = isPolylineRoadModel(selected)
}
function handleModelSelected(payload) {
  selected = payload?.id ? engine?.getSandboxModel?.(payload.id) || null : null
  selectedName.value = selected?.name || ''
  // 选中沙盒模型时底景要素选中态必须清空（引擎也会同步清除底景高亮）。
  if (payload?.id) {
    selectedSceneFeature.value = null
    featureActionError.value = ''
    // 参考校园建筑即原生可编辑模型：点击任意建筑直接进入模型管理面板。
    if (managementMode.value !== 'chunks' && !placement.value.active) managementMode.value = 'model'
  }
  // 视口单击与列表点选只走本回调、不触发 syncObjects，两个选择态布尔必须在这里同源刷新
  const selectionState = getSelectedModelState(selected)
  selectedEditable.value = selectionState.editable
  selectedCanArchive.value = selectionState.canArchive
  selectedIsRoad.value = isAnyStretchableRoadModel(selected)
  selectedIsPolylineRoad.value = isPolylineRoadModel(selected)
  precisionModeActive.value = false
  void focusSharedChunk()
}
function handleSceneFeatureSelected(payload) {
  if (!payload || payload.featureId !== selectedSceneFeature.value?.featureId) featureActionError.value = ''
  selectedSceneFeature.value = payload || null
}
function clearSceneFeatureSelection() {
  selectedSceneFeature.value = null
  engine?.clearSelection?.()
}
function registerModel(root, name, position = null) {
  root.name = name || root.name || '模型'
  const id = engine.addSandboxModel(root, { name: root.name, position })
  objectsById.set(id, root)
  selected = root
  syncObjects()
  message.value = '已添加建模组：' + root.name
  return root
}
function addModel(type) {
  const geometries = {
    box: () => new THREE.BoxGeometry(2, 2, 2),
    sphere: () => new THREE.SphereGeometry(1.15, 32, 24),
    cylinder: () => new THREE.CylinderGeometry(1, 1, 2, 32),
    cone: () => new THREE.ConeGeometry(1.1, 2.2, 32),
    torus: () => new THREE.TorusKnotGeometry(0.8, 0.28, 100, 16),
  }
  const mesh = new THREE.Mesh((geometries[type] || geometries.box)(), new THREE.MeshStandardMaterial({
    color: new THREE.Color().setHSL(Math.random(), 0.42, 0.56), roughness: 0.68,
  }))
  mesh.name = objectTypes.find(item => item.id === type)?.label || '模型'
  mesh.position.y = type === 'torus' ? 1.4 : 1
  const group = new THREE.Group()
  group.add(mesh)
  registerModel(group, mesh.name + ' ' + (objects.value.length + 1))
}
function addLightSwitchDemo() {
  const player = engine?.getPlayerPosition?.() || { x: 0, z: 14 }
  const lamp = new THREE.Group()
  lamp.name = '演示灯具'
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(0.34, 0.42, 0.28, 20),
    new THREE.MeshStandardMaterial({ color: '#343b42', metalness: 0.65, roughness: 0.35 }),
  )
  base.position.y = 0.14
  lamp.add(base)
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.09, 1.5, 12),
    new THREE.MeshStandardMaterial({ color: '#69747b', metalness: 0.7, roughness: 0.3 }),
  )
  stem.position.y = 0.95
  lamp.add(stem)
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 20, 16),
    new THREE.MeshStandardMaterial({
      color: '#fff0b5',
      emissive: '#ffd36a',
      emissiveIntensity: 1.4,
      roughness: 0.25,
    }),
  )
  bulb.position.y = 1.9
  bulb.userData.componentId = 'demo-light-bulb'
  bulb.userData.stateBinding = { key: 'enabled', property: 'emissiveIntensity', enabledValue: 1.4, disabledValue: 0 }
  lamp.add(bulb)
  const pointLight = new THREE.PointLight('#ffd98a', 2.2, 11, 1.8)
  pointLight.position.set(0, 1.9, 0)
  pointLight.castShadow = true
  pointLight.userData.componentId = 'demo-point-light'
  pointLight.userData.stateBinding = { key: 'enabled', property: 'intensity', enabledValue: 2.2, disabledValue: 0 }
  lamp.add(pointLight)
  lamp.userData.worldState = { enabled: true }
  const lampPosition = { x: player.x + 5, y: 0, z: player.z + 2 }
  const lampRoot = registerModel(lamp, '演示灯具', lampPosition)

  const switchRoot = new THREE.Group()
  switchRoot.name = '墙壁开关'
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 1.05, 0.12),
    new THREE.MeshStandardMaterial({ color: '#e7e5dc', roughness: 0.55 }),
  )
  plate.position.y = 1.2
  plate.userData.componentId = 'wall-switch-plate'
  switchRoot.add(plate)
  const button = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.38, 0.1),
    new THREE.MeshStandardMaterial({ color: '#b7c6c0', roughness: 0.35 }),
  )
  button.position.set(0, 1.2, 0.11)
  button.userData.componentId = 'wall-switch-button'
  button.userData.displayName = '墙壁开关'
  button.userData.interactionConfig = {
    action: 'toggle',
    targetId: lampRoot.userData.sandboxModelId,
    stateKey: 'enabled',
    radius: 4.8,
    prompt: '靠近墙壁开关，按 E 切换演示灯具',
    openMessage: '演示灯具已开启',
    closeMessage: '演示灯具已关闭',
  }
  switchRoot.add(button)
  switchRoot.userData.interactionMessage = '你按下了墙壁开关'
  const switchPosition = { x: player.x + 2, y: 0, z: player.z + 2 }
  registerModel(switchRoot, '墙壁开关', switchPosition)
  message.value = '已创建灯具与墙壁开关演示。靠近开关按 E，验证灯具亮灭。'
  saveStatus.value = '未保存演示场景'
}

function handleSandboxModelInteract(payload) {
  const result = engine?.applySandboxModelInteraction?.(payload || {})
  if (!result?.ok) {
    const errors = {
      'target-part-not-found': '交互目标部件不存在，无法执行动作',
      'interior-entry-point-not-found': '内部入口部件不存在，无法进入',
      'interior-entry-point-not-declared': '模型没有声明这个内部入口',
      'interior-entry-point-blocked': '内部入口位置被碰撞体占据，请调整入口点或墙体碰撞声明',
      'already-inside-model': '当前已经处于一个模型的内部空间',
      'not-inside-target-model': '当前不在这个模型内部，无法从此处退出',
      'interior-source-mismatch': '进入和退出动作必须由当前模型自身触发',
      'player-teleport-failed': '人物位置切换失败',
    }
    message.value = errors[result?.reason] || '当前模型未声明可执行的交互动作'
    return
  }
  const config = payload?.config || {}
  if (result.statePatch) {
    const enabled = Boolean(result.state?.[result.stateKey])
    const defaultOn = result.stateKey === 'doorOpen' ? '门已打开' : '状态已开启'
    const defaultOff = result.stateKey === 'doorOpen' ? '门已关闭' : '状态已关闭'
    message.value = enabled ? (config.openMessage || defaultOn) : (config.closeMessage || defaultOff)
  } else if (result.action === 'enter') {
    message.value = '已进入模型内部空间'
  } else if (result.action === 'exit') {
    message.value = '已返回进入前的位置'
  } else {
    message.value = config.successMessage || ('已执行 ' + result.action + ' 动作')
  }
  if (result.action !== 'enter' && result.action !== 'exit') {
    saveStatus.value = '状态已变更，记得保存'
  }
}

function selectModel(item) {
  const id = item?.id || item?.userData?.sandboxModelId
  if (id) engine?.selectSandboxModel(id)
  void focusSharedChunk()
}
function focusSelectedModelIfSupported(id) {
  if (!id) return
  void nextTick(() => {
    try {
      engine?.focusSandboxModel?.(id)
    } catch {
      // 相机聚焦是增强能力，失败不影响选中
    }
  })
}
function handleResourceSelect(item) {
  if (!item) return
  if (compactMode.value) leftSidebarOpen.value = false
  if (managementMode.value === 'chunks') setManagementMode('sandbox')
  if (item.id) {
    const selectedOk = engine?.selectSandboxModel?.(item.id)
    if (selectedOk !== false) {
      focusSelectedModelIfSupported(item.id)
      message.value = '已选中：' + (item.name || item.id)
      return
    }
  }
  if (item.featureId && engine?.selectObject) {
    engine.selectObject(item.featureId)
    message.value = '已选中：' + (item.name || item.featureId)
  }
}
function clearModelSelection() {
  selected = null
  precisionModeActive.value = false
  engine?.selectSandboxModel?.(null)
  syncObjects()
}
function closeInspector() {
  if (selectedSceneFeature.value) {
    clearSceneFeatureSelection()
    return
  }
  clearModelSelection()
}
function runQuickCommand(text) {
  command.value = text
  executeTask()
}
function openPublishDialog() {
  userMenuOpen.value = false
  sceneDrawerOpen.value = false
  collabPanelOpen.value = false
  publishOpen.value = true
  void loadMyPublishRequests()
}
function toggleAiTasksPanel() {
  userMenuOpen.value = false
  const next = !aiTasksOpen.value
  if (next) {
    sceneDrawerOpen.value = false
    collabPanelOpen.value = false
    closeCompactSidebars()
  }
  aiTasksOpen.value = next
}
function toggleGlobalAssistant() {
  if (!isAdmin.value) return
  userMenuOpen.value = false
  sceneDrawerOpen.value = false
  aiTasksOpen.value = false
  collabPanelOpen.value = false
  globalAssistantOpen.value = !globalAssistantOpen.value
  if (globalAssistantOpen.value) {
    globalAssistantMinimized.value = false
    closeCompactSidebars()
  }
}
function minimizeGlobalAssistant() {
  if (!isAdmin.value) return
  globalAssistantMinimized.value = true
}
function restoreGlobalAssistant() {
  if (!isAdmin.value) return
  globalAssistantMinimized.value = false
}
function applyGlobalAssistantPlan(plan) {
  if (!isAdmin.value || globalAssistantExecution.value.busy || !engine) return
  const operations = Array.isArray(plan?.operations) ? plan.operations.slice(0, 100) : []
  if (!operations.length) return
  void runGlobalAssistantOperations(operations)
}
async function requestGlobalAssistantModification(payload) {
  const response = await fetch(API_BASE + '/admin/scene-assistant/execute', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.message || '管理员全局模型修改失败：HTTP ' + response.status)
  return body.data || body.result || body
}
async function requestGlobalAssistantAction(payload) {
  const response = await fetch(API_BASE + '/admin/scene-assistant/execute', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.message || '管理员全局场景动作失败：HTTP ' + response.status)
  return body.data || body.result || body
}
function loadGlobalAssistantAssetById(assetId) {
  return loadGlobalAssistantAsset(assetId, { apiBase: API_BASE })
}
function resolveGlobalAssistantQuery(query) {
  return queryGlobalAssistantScene({
    objects: objects.value,
    getModel: id => engine?.getSandboxModel?.(id) || null,
    featureInfoIndex: referenceFeatureInfoIndex.value,
    assetSceneMode: assetSceneModeUi.value,
    query,
  })
}
function syncObjectsByIdFromEngine() {
  if (!engine) return
  objectsById.clear()
  for (const item of engine.getSandboxModels?.() || []) {
    const id = String(item?.id ?? '')
    const model = id ? engine.getSandboxModel?.(id) : null
    if (model) objectsById.set(id, model)
  }
  const selectedId = selected?.userData?.sandboxModelId ? String(selected.userData.sandboxModelId) : ''
  if (selectedId) {
    const nextSelected = engine.getSandboxModel?.(selectedId) || null
    selected = nextSelected
    if (!nextSelected) engine.selectSandboxModel?.(null)
  }
}
function cancelGlobalAssistantOperations() {
  if (!globalAssistantExecution.value.busy) return
  globalAssistantCancelRequested = true
  globalAssistantExecution.value = {
    ...globalAssistantExecution.value,
    status: '正在取消执行：等待当前动作安全结束并保留已完成项…',
  }
}
async function runGlobalAssistantOperations(operations) {
  const list = Array.isArray(operations) ? operations.slice(0, 100) : []
  if (!list.length || !engine) return
  globalAssistantCancelRequested = false
  globalAssistantExecution.value = { busy: true, status: '正在按计划执行动作…', results: [], canRetry: false, cancelable: true }
  const sceneBounds = assetCampusSceneContext?.contentBounds || worldState.value?.bounds || null
  const batch = await runGlobalAssistantOperationsImpl({
    operations: list,
    engine,
    requestModification: requestGlobalAssistantModification,
    requestAction: requestGlobalAssistantAction,
    executeSource: executeProceduralModel,
    assetLoader: loadGlobalAssistantAssetById,
    apiBase: API_BASE,
    sceneBounds,
    sceneObjects: globalAssistantObjects.value,
    onNotice: ({ message }) => {
      if (!globalAssistantExecution.value.busy) return
      globalAssistantExecution.value = {
        ...globalAssistantExecution.value,
        status: message,
      }
    },
    shouldCancel: () => globalAssistantCancelRequested,
    onProgress: ({ processed, total, results, failedOperations, cancelled }) => {
      globalAssistantExecution.value = {
        busy: true,
        status: cancelled
          ? '正在取消执行（已处理 ' + processed + ' / ' + total + ' 项）…'
          : '已处理 ' + processed + ' / ' + total + ' 项…',
        results: [...results],
        canRetry: failedOperations.length > 0,
        cancelable: true,
      }
    },
    onOperationApplied: ({ targetId, createdIds, deletedIds, models, model, result }) => {
      if (Array.isArray(models)) {
        for (const item of models) if (item?.id && item.model) objectsById.set(String(item.id), item.model)
      }
      if (Array.isArray(createdIds)) {
        for (const id of createdIds) {
          const created = engine?.getSandboxModel?.(id)
          if (created) objectsById.set(String(id), created)
        }
      }
      if (Array.isArray(deletedIds)) {
        for (const id of deletedIds) objectsById.delete(String(id))
      }
      if (result?.action === 'modify_model' && targetId) {
        const committed = engine?.getSandboxModel?.(targetId) || model
        if (committed) objectsById.set(String(targetId), committed)
        if (String(selected?.userData?.sandboxModelId || '') === String(targetId) && committed) selected = committed
      }
      if (result?.action === 'update_road') {
        const id = String(result.roadId || targetId || '')
        const updated = id ? (engine?.getSandboxModel?.(id) || model) : null
        if (updated) {
          objectsById.set(id, updated)
          if (String(selected?.userData?.sandboxModelId || '') === id) selected = updated
        }
      }
    },
  })
  globalAssistantCancelRequested = false
  syncObjectsByIdFromEngine()
  globalAssistantFailedOperations.value = batch.failedOperations
  if (batch.snapshots.length) {
    globalAssistantHistory.value.push({ id: 'global-batch-' + Date.now(), snapshots: batch.snapshots })
    if (globalAssistantHistory.value.length > 10) globalAssistantHistory.value.shift()
    syncObjects()
    saveStatus.value = '全局 AI 修改待保存'
  } else {
    syncObjects()
  }
  const succeeded = batch.results.filter(item => item.status === 'success').length
  const pending = batch.results.filter(item => item.status === 'pending').length
  const failed = batch.results.filter(item => item.status === 'failed').length
  const skipped = Math.max(0, list.length - batch.results.length)
  const pendingText = pending ? '，待视觉验收 ' + pending + ' 项' : ''
  const failedText = failed ? '，失败 ' + failed + ' 项（已回滚当前动作，可重试失败项）' : ''
  const cancelText = batch.cancelled ? '，已取消剩余 ' + skipped + ' 项' : ''
  const summaryText = (batch.cancelled ? '批量执行已取消：' : '批量执行完成：')
    + '成功 ' + succeeded + ' 项' + pendingText + failedText + cancelText + '。'
  globalAssistantExecution.value = {
    busy: false,
    status: summaryText,
    results: batch.results,
    canRetry: failed > 0 && batch.failedOperations.length > 0,
    cancelable: false,
  }
  message.value = '全局 AI 批量操作完成：成功 ' + succeeded + ' 项'
    + (pending ? '，待视觉验收 ' + pending + ' 项' : '')
    + '，失败 ' + failed + ' 项' + (batch.cancelled ? '，已取消剩余 ' + skipped + ' 项' : '')
    + '；请检查场景并保存。'
}
function retryFailedGlobalAssistant() {
  if (!isAdmin.value || globalAssistantExecution.value.busy || !engine || !globalAssistantFailedOperations.value.length) return
  const operations = globalAssistantFailedOperations.value.slice()
  void runGlobalAssistantOperations(operations)
}
async function undoGlobalAssistantBatch() {
  if (!isAdmin.value || globalAssistantExecution.value.busy || !globalAssistantHistory.value.length || !engine) return
  const batch = globalAssistantHistory.value.pop()
  globalAssistantExecution.value = { busy: true, status: '正在撤销最近一次批量操作…', results: [], canRetry: false, cancelable: false }
  const outcome = await undoGlobalAssistantSnapshots({
    snapshots: batch.snapshots,
    engine,
    executeSource: executeProceduralModel,
    assetLoader: loadGlobalAssistantAssetById,
    apiBase: API_BASE,
    onProgress: ({ processed, total, results }) => {
      if (processed < total) {
        globalAssistantExecution.value = {
          busy: true,
          status: '已恢复 ' + processed + ' / ' + total + ' 项…',
          results: [...results],
          canRetry: false,
          cancelable: false,
        }
      }
    },
  })
  syncObjectsByIdFromEngine()
  if (outcome.failedSnapshots.length) {
    globalAssistantHistory.value.push({ id: 'global-batch-retry-' + Date.now(), snapshots: outcome.failedSnapshots })
  }
  syncObjects()
  saveStatus.value = '批量操作已撤销，待保存'
  const succeeded = outcome.results.filter(item => item.status === 'success').length
  const failed = outcome.results.filter(item => item.status !== 'success').length
  globalAssistantExecution.value = {
    busy: false,
    status: '撤销完成：成功恢复 ' + succeeded + ' 项，失败 ' + failed + ' 项。请保存场景。',
    results: outcome.results,
    canRetry: false,
    cancelable: false,
  }
  message.value = '已撤销最近一次全局 AI 批量操作（成功 ' + succeeded + ' 项，失败 ' + failed + ' 项）；请检查场景并保存。'
}
function closeCompactSidebars() {
  if (!compactMode.value) return
  leftSidebarOpen.value = false
  rightSidebarOpen.value = false
}
function toggleLeftSidebar() {
  const next = toggleSandboxSidebar({ leftOpen: leftSidebarOpen.value, rightOpen: rightSidebarOpen.value }, 'left', compactMode.value)
  leftSidebarOpen.value = next.leftOpen
  rightSidebarOpen.value = next.rightOpen
}
function toggleRightSidebar() {
  const next = toggleSandboxSidebar({ leftOpen: leftSidebarOpen.value, rightOpen: rightSidebarOpen.value }, 'right', compactMode.value)
  leftSidebarOpen.value = next.leftOpen
  rightSidebarOpen.value = next.rightOpen
}
function syncCompactMode(event) {
  const next = event?.matches ?? Boolean(compactMediaQuery?.matches)
  if (next === compactMode.value) return
  compactMode.value = next
  if (next) {
    leftSidebarOpen.value = false
    rightSidebarOpen.value = false
  }
}
function toggleUserMenu() {
  userMenuOpen.value = !userMenuOpen.value
  collabPanelOpen.value = false
  if (userMenuOpen.value) closeCompactSidebars()
}
function toggleSceneDrawer() {
  userMenuOpen.value = false
  const next = !sceneDrawerOpen.value
  if (next) {
    aiTasksOpen.value = false
    collabPanelOpen.value = false
    closeCompactSidebars()
  }
  sceneDrawerOpen.value = next
}
function toggleCollabPanel() {
  userMenuOpen.value = false
  const next = !collabPanelOpen.value
  if (next) {
    sceneDrawerOpen.value = false
    aiTasksOpen.value = false
    closeCompactSidebars()
  }
  collabPanelOpen.value = next
}
function openAddModelPanel(tab = '') {
  if (tab) addModelTab.value = tab
  addModelOpen.value = true
  userMenuOpen.value = false
  closeCompactSidebars()
}
function openChunkManagerFromDrawer() {
  sceneDrawerOpen.value = false
  if (managementMode.value !== 'chunks') toggleChunkManagement()
}
function finishContextTool() {
  if (precisionModeActive.value) {
    setMode('browse')
    message.value = '已结束当前调整'
  }
}
function cancelFootprintSketch() {
  clearFootprint()
  message.value = '已取消勾绘占地'
}
function setMode(mode) {
  const accepted = engine?.setSandboxTransformMode?.(mode)
  if (engine && accepted === false) return
  transformMode.value = mode
  precisionModeActive.value = mode !== 'browse'
}
function beginMoveSelected() {
  if (!selected) return
  precisionModeActive.value = false
  engine?.setSandboxTransformMode('browse')
  const started = engine?.beginSandboxModelPlacement(selected.userData.sandboxModelId)
  if (started) message.value = '已进入全局选址。移动鼠标预览占地范围，点击地面锁定候选位置。'
}
function confirmPlacement() {
  if (!engine?.confirmSandboxModelPlacement?.()) {
    message.value = placement.value.blocked
      ? `当前位置与“${placement.value.blockerName || '已有物体'}”重叠，不能落地。请重新选择位置。`
      : '请先点击沙盒地面锁定一个可用候选位置，再确认落地。'
  }
}
function unlockPlacementCandidate() {
  engine?.unlockSandboxPlacementCandidate?.()
}
function cancelPlacement() {
  engine?.cancelSandboxModelPlacement?.()
}
function handlePlacementChange(payload) {
  placement.value = payload || { active: false }
  if (payload?.confirmed && payload.id) {
    const model = engine?.getSandboxModel(payload.id)
    if (model) {
      objectsById.set(payload.id, model)
      selected = model
    }
    syncObjects()
    setMode('translate')
    const saved = saveSandbox()
    message.value = saved ? '模型已完成落位并保存；可继续旋转、高度和缩放微调。' : '模型已完成落位，但存档失败，请检查存储空间后重试。'
    saveStatus.value = saved ? '已保存' : '存档失败'
  } else if (payload?.cancelled) {
    syncObjects()
    message.value = payload.existing ? '已取消移动，模型恢复原位置。' : '已取消新模型放置。'
  } else if (payload?.active) {
    message.value = payload.instruction || '正在进行分层选址。'
  }
}
function deleteSelected() {
  if (!selected) return
  const id = selected.userData.sandboxModelId
  const restoredReferenceFeature = Boolean(selected.userData?.referenceFeatureId)
  const removed = engine?.removeSandboxModel(id)
  if (!removed) return
  objectsById.delete(id)
  selected = null
  selectedIsRoad.value = false
  selectedIsPolylineRoad.value = false
  precisionModeActive.value = false
  featureActionError.value = ''
  syncObjects()
  message.value = assetSceneMode
    ? '已删除模型实例'
    : (restoredReferenceFeature ? '已删除模型，原底景建筑已恢复显示与碰撞' : '已删除模型组')
}

// ---- 生成模型前勾绘占地：在地面逐点点击画出多边形，再让模型底面贴合 ----
function handleFootprintDrawingChange(payload) {
  footprintPoints.value = Array.isArray(payload?.points) ? payload.points : []
  footprintDrawing.value = payload?.drawing === true
  footprintSelfIntersecting.value = payload?.selfIntersecting === true
}

function toggleFootprintEnabled(event) {
  const enabled = Boolean(event?.target?.checked)
  if (enabled) {
    footprintRegionMode.value = footprintRegionMode.value === 'none' ? 'area' : footprintRegionMode.value
    message.value = '已开启占地轮廓：点「勾绘占地轮廓」在地面逐点画多边形'
  } else {
    footprintRegionMode.value = 'none'
    clearFootprint()
    message.value = '已关闭占地轮廓，生成时不再限制模型底面'
  }
}

function startFootprintDrawing() {
  if (footprintRegionMode.value === 'none') {
    footprintRegionMode.value = 'area'
  }
  if (engine?.beginSandboxFootprintSketch?.()) {
    footprintPoints.value = []
    footprintDrawing.value = true
    footprintSelfIntersecting.value = false
    message.value = '正在勾绘占地：逐点点击地面加顶点，双击或点「完成轮廓」闭合；Backspace 撤销上一点，Esc 取消'
  } else {
    message.value = '无法勾绘占地：请先关闭选址或精细调整'
  }
}

function finishFootprintDrawing() {
  const result = engine?.finishSandboxFootprintSketch?.()
  if (result?.ok) {
    footprintDrawing.value = false
    message.value = `占地轮廓已完成（${result.points} 个顶点）：生成时模型底面会贴合或收进这块区域`
    return
  }
  if (result?.reason === 'too-few-points') message.value = '至少需要 3 个顶点才能闭合成占地轮廓'
  else if (result?.reason === 'self-intersecting') message.value = '轮廓有交叉（红色边），请撤销上一点或重新勾绘'
  else message.value = '当前不在勾绘状态'
}

function undoFootprintPoint() {
  if (engine?.undoSandboxFootprintSketchPoint?.()) {
    message.value = '已撤销上一个顶点'
  } else {
    message.value = '没有可撤销的顶点'
  }
}

function addFootprintBreakpoint() {
  if (engine?.addSandboxFootprintBreakpoint?.()) {
    message.value = '已在最长边上加断点：拖动新出现的黄色点做出凹凸'
  }
}

function removeFootprintBreakpoint() {
  if (engine?.removeSandboxFootprintBreakpoint?.()) {
    message.value = '已删除最近的断点'
  } else {
    message.value = '至少保留三个点，不能再删'
  }
}

function clearFootprint() {
  engine?.clearSandboxFootprintRegion?.()
  footprintPoints.value = []
  footprintDrawing.value = false
  footprintSelfIntersecting.value = false
}

// ---- 道路断点：点击道路上的位置加一个断点；中心手柄整段平移，角手柄调宽度 ----
function addSelectedRoadPoint() {
  const id = selected?.userData?.sandboxModelId
  if (!id) return
  if (engine?.beginSandboxRoadBreakpointPick?.()) {
    message.value = '点击道路上要加断点的位置（一次只加一个点）；Esc 取消'
    return
  }
  // 不在端点模式时退回自动插入（最长段中点）
  const ok = engine?.addSandboxRoadPoint?.(id)
  if (ok) {
    selected = engine.getSandboxModel(id)
    selectedIsPolylineRoad.value = isPolylineRoadModel(selected)
    message.value = '已添加断点：拖动任意控制点调整道路形状'
    saveSandbox()
    syncObjects()
  } else {
    message.value = '添加断点失败'
  }
}

function removeSelectedRoadPoint() {
  const id = selected?.userData?.sandboxModelId
  if (!id) return
  const ok = engine?.removeSandboxRoadPoint?.(id)
  if (ok) {
    selected = engine.getSandboxModel(id)
    selectedIsPolylineRoad.value = isPolylineRoadModel(selected)
    message.value = '已删除最后一个断点'
    saveSandbox()
    syncObjects()
  } else {
    message.value = '删除断点失败'
  }
}
function duplicateSelected() {
  if (!selected) return
  const newId = engine?.duplicateSandboxModel(selected.userData.sandboxModelId)
  if (newId) {
    const copy = engine.getSandboxModel(newId)
    if (copy) { objectsById.set(newId, copy); selected = copy; engine.selectSandboxModel(newId) }
    syncObjects()
    message.value = '已复制模型组'
  }
}
function onReferenceImageChange(event) {
  const file = event.target.files?.[0]
  referenceImageDataUrl.value = ''
  referenceImageName.value = ''
  if (!file) return
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    message.value = '参考图仅支持 PNG、JPG 或 WebP'
    event.target.value = ''
    return
  }
  if (file.size > 10 * 1024 * 1024) {
    message.value = '参考图不能超过 10 MB'
    event.target.value = ''
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    referenceImageDataUrl.value = String(reader.result || '')
    referenceImageName.value = file.name
    message.value = '参考图已就绪，可以开始生成'
  }
  reader.onerror = () => { message.value = '参考图读取失败' }
  reader.readAsDataURL(file)
}
function updateGenerationProgress(event) {
  const next = [...generationProgress.value]
  const index = next.findIndex(item => item.stage === event.stage)
  for (let i = 0; i < next.length; i++) {
    if (next[i].status === 'active') next[i] = { ...next[i], status: 'done' }
  }
  const entry = {
    stage: event.stage,
    label: event.label || event.stage,
    detail: event.detail || '',
    status: event.status || 'active',
  }
  if (index >= 0) next[index] = entry
  else next.push(entry)
  generationProgress.value = next
}

async function runModelVisualQualityControl(originalPrompt, options = {}) {
  updateGenerationProgress({
    stage: 'visual-inspection',
    label: 'AI 多视角视觉质量检测',
    detail: '正在从 Three.js 实际预览采集正面、侧面、顶部和等轴视图',
    status: 'active',
  })
  try {
    await nextTick()
    const screenshots = await proceduralModelEditorRef.value?.captureVisualViews?.()
    if (!Array.isArray(screenshots) || screenshots.length < 3) {
      throw new Error('无法从模型预览采集足够的多视角截图')
    }
    // 复检基线：修改前那一版的截图。首次质检没有基线，才把用户参考图当目标。
    let baselineScreenshots = Array.isArray(options?.baselineScreenshots) && options.baselineScreenshots.length
      ? options.baselineScreenshots.map(shot => ({ ...shot }))
      : null
    let includeReferenceImage = options?.includeReferenceImage !== false && !baselineScreenshots
    // 编辑请求可携带临时参考图（粘贴/选择），优先于创建时的参考图
    const reviewReferenceImage = options?.referenceImageDataUrl || referenceImageDataUrl.value || ''
    // 单张对比表评审：参考图 + 多个渲染视角合成一张带标签的图；画布不可用时退回多张截图
    const buildReviewPayload = async () => {
      try {
        const sheet = await buildComparisonSheet(screenshots, {
          referenceImageDataUrl: includeReferenceImage ? reviewReferenceImage : '',
          title: includeReferenceImage ? '视觉质检：参考图 + 渲染视角' : '视觉质检：渲染视角',
        })
        if (sheet) return { screenshots: [{ label: 'comparison-sheet', imageDataUrl: sheet }], reference: undefined }
      } catch {
        // 退回多张截图
      }
      return {
        screenshots,
        reference: includeReferenceImage ? (reviewReferenceImage || undefined) : undefined,
      }
    }
    const buildBaselinePayload = async () => {
      if (!baselineScreenshots) return undefined
      try {
        const sheet = await buildComparisonSheet(baselineScreenshots, { title: '修改前基线' })
        if (sheet) return [{ label: 'baseline-comparison-sheet', imageDataUrl: sheet }]
      } catch {
        // 退回原基线截图
      }
      return baselineScreenshots
    }
    let latestReport = null
    for (let round = 0; round <= 2; round += 1) {
      const current = editingModel.value
      if (!current) throw new Error('视觉质检时模型实例已丢失')
      updateGenerationProgress({
        stage: 'visual-inspection',
        label: round === 0 ? 'AI 视觉质量检测' : `第 ${round} 轮修正后复检`,
        detail: `正在分析 ${screenshots.length} 个实际渲染视角${baselineScreenshots ? '，并与修改前的基线对比' : ''}`,
        status: 'active',
      })
      const reviewPayload = await buildReviewPayload()
      const baselinePayload = await buildBaselinePayload()
      const currentBlueprint = options?.blueprint
        || current.userData?.proceduralModelBlueprint
        || current.userData?.proceduralModelDraftSpec
        || undefined
      const inspectResponse = await fetch(API_BASE + '/assets/ai-image/inspect-procedural-object', {
        method: 'POST',
        credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
        body: JSON.stringify({
          prompt: originalPrompt,
          objectType: current.userData.proceduralModelConfig?.objectType || '独立 3D 模型',
          referenceImageDataUrl: reviewPayload.reference,
          screenshots: reviewPayload.screenshots,
          geometryDiagnostics: current.userData.proceduralModelGeometryDiagnostics || null,
          footprint: current.userData.sandboxFootprintPolygon
            ? {
                mode: current.userData.sandboxFootprintPolygon.mode,
                points: current.userData.sandboxFootprintPolygon.points,
              }
            : undefined,
          baselineScreenshots: baselinePayload,
          ...(currentBlueprint ? { blueprint: currentBlueprint } : {}),
        }),
      })
      const inspectBody = await inspectResponse.json().catch(() => ({}))
      if (!inspectResponse.ok) throw new Error(inspectBody.message || 'AI 视觉质量检测失败：HTTP ' + inspectResponse.status)
      latestReport = inspectBody.data || inspectBody.result || inspectBody
      current.userData.proceduralModelVisualQuality = latestReport
      appendModelChat('assistant', '', { type: 'visual-qc', round, report: latestReport })
      if (latestReport.passed === true) {
        updateGenerationProgress({
          stage: 'visual-inspection',
          label: '视觉质量检测通过',
          detail: `评分 ${latestReport.score}/100：${latestReport.summary || '未发现需要自动修复的主要视觉问题'}`,
          status: 'done',
        })
        return latestReport
      }
      const actionable = (latestReport.issues || []).filter(item =>
        ['critical', 'major'].includes(item.severity) && item.repairInstruction,
      )
      if (round === 2 || !actionable.length) {
        updateGenerationProgress({
          stage: 'visual-inspection',
          label: '视觉质检未通过，保留人工调整',
          detail: latestReport.summary || '检测到问题，但没有可安全自动执行的明确修复建议',
          status: 'failed',
        })
        return latestReport
      }
      updateGenerationProgress({
        stage: 'visual-repair',
        label: `自动定向修正（${round + 1}/2）`,
        detail: actionable.map(item => item.issue).join('；').slice(0, 500),
        status: 'active',
      })
      appendModelChat('assistant', `自动修正（第 ${round + 1} 轮）：` + actionable.map(item => item.issue).join('；').slice(0, 500), { type: 'repair', round: round + 1 })
      const instruction = [
        '这是自动视觉质检后的定向修复。请根据以下可观察问题做最小必要修改，不要整体重建模型，不要修改无关部件，保留模型身份、现有稳定 componentId、参数、能力声明和交互结构。',
        ...actionable.map((item, index) => `${index + 1}. [${item.componentId || '整体模型'}] ${item.issue}。修复要求：${item.repairInstruction}`),
      ].join('\n')
      const repairResponse = await fetch(API_BASE + '/assets/ai-image/modify-procedural-object', {
        method: 'POST',
        credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
        body: JSON.stringify({
          source: current.userData.proceduralModelSource,
          parameters: current.userData.proceduralModelParameters || [],
          parameterValues: current.userData.proceduralModelParameterValues || {},
          parts: current.userData.proceduralModelParts || [],
          environmentBindings: current.userData.proceduralModelEnvironmentBindings || [],
          modelCapabilityManifest: current.userData.proceduralModelCapabilityManifest || null,
          geometryDiagnostics: current.userData.proceduralModelGeometryDiagnostics || null,
          selectedPartId: '',
          instruction,
          objectType: current.userData.proceduralModelConfig?.objectType || '独立 3D 模型',
        }),
      })
      const repairBody = await repairResponse.json().catch(() => ({}))
      if (!repairResponse.ok) throw new Error(repairBody.message || 'AI 自动修正失败：HTTP ' + repairResponse.status)
      const result = repairBody.data || repairBody.result || repairBody
      await replaceEditedModel(
        result.generatedCode,
        current.userData.proceduralModelParameterValues || {},
        result.parameters || result.modelParameters || current.userData.proceduralModelParameters || [],
        result.parts || result.modelParts || current.userData.proceduralModelParts || [],
        'AI 视觉质检自动修正完成',
        true,
        result.environmentBindings,
        result.modelCapabilityManifest,
        null,
        { instruction },
      )
      if (editingModel.value) editingModel.value.userData.proceduralModelVisualQuality = latestReport
      await nextTick()
      const refreshed = await proceduralModelEditorRef.value?.captureVisualViews?.()
      if (!Array.isArray(refreshed) || refreshed.length < 3) throw new Error('自动修正后无法重新采集视觉截图')
      // 下一轮复检以“修正前”的这一版截图为基线，并且不再依赖用户参考图
      baselineScreenshots = screenshots.map(shot => ({ ...shot }))
      includeReferenceImage = false
      screenshots.splice(0, screenshots.length, ...refreshed)
    }
    if (editingModel.value && latestReport) editingModel.value.userData.proceduralModelVisualQuality = latestReport
    return latestReport
  } catch (error) {
    updateGenerationProgress({
      stage: 'visual-inspection',
      label: '视觉质检未完成',
      detail: error?.message || '视觉检测服务异常',
      status: 'failed',
    })
    appendModelChat('assistant', '视觉质检未完成：' + (error?.message || '视觉检测服务异常'), { type: 'stage' })
    return null
  }
}

async function runModelCollisionQualityControl() {
  for (let round = 0; round <= 1; round += 1) {
    const current = editingModel.value
    if (!current) throw new Error('碰撞检查时模型实例已丢失')
    const report = analyzeModelCollisionCompleteness(current)
    current.userData.proceduralModelCollisionAnalysis = report
    if (report.status === 'complete') {
      updateGenerationProgress({
        stage: 'collision-inspection',
        label: '模型碰撞完整性检查通过',
        detail: `检查 ${report.summary.componentCount} 个部件，绑定 ${report.summary.boundColliderCount} 个有效碰撞声明`,
        status: 'done',
      })
      return true
    }
    updateGenerationProgress({
      stage: round === 0 ? 'collision-inspection' : 'collision-reinspection',
      label: round === 0 ? '检查模型碰撞完整性' : '复检模型碰撞声明',
      detail: `发现 ${report.summary.blockingIssueCount} 项阻断问题、${report.summary.reviewIssueCount} 项待复核问题`,
      status: 'active',
    })
    if (round === 1) {
      updateGenerationProgress({
        stage: 'collision-inspection',
        label: '碰撞完整性未通过',
        detail: '自动修复后仍存在未解决的碰撞声明问题；模型暂不允许加入沙盒',
        status: 'failed',
      })
      return false
    }
    const response = await fetch(API_BASE + '/assets/ai-image/repair-procedural-collisions', {
      method: 'POST',
      credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
      body: JSON.stringify({
        source: current.userData.proceduralModelSource,
        parameters: current.userData.proceduralModelParameters || [],
        parameterValues: current.userData.proceduralModelParameterValues || {},
        parts: current.userData.proceduralModelParts || [],
        modelCapabilityManifest: current.userData.proceduralModelCapabilityManifest || null,
        collisionReport: report,
        objectType: current.userData.proceduralModelConfig?.objectType || '独立 3D 模型',
      }),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.message || 'AI 碰撞声明自动补齐失败：HTTP ' + response.status)
    const result = payload.data || payload.result || payload
    if (!result?.generatedCode) throw new Error('AI 碰撞修复没有返回完整模型源码')
    await replaceEditedModel(
      result.generatedCode,
      current.userData.proceduralModelParameterValues || {},
      result.parameters || result.modelParameters || current.userData.proceduralModelParameters || [],
      result.parts || result.modelParts || current.userData.proceduralModelParts || [],
      'AI 已根据碰撞诊断补齐模型声明',
      false,
      result.environmentBindings,
      result.modelCapabilityManifest,
      null,
      { instruction: '补齐模型碰撞声明与空间能力' },
    )
  }
  return false
}

// ---- 分阶段生成（借鉴 img2threejs）：体块 → 结构 → 材质，每阶段一次视觉门禁 ----
const stagedGenerationEnabled = ref(true)
const STAGED_MODEL_OBJECT_TYPE = '独立 3D 模型'

async function requestProceduralModel({ prompt, objectType, imageDataUrl, stage, visualStyle = modelStylePreset.value || 'stylized', signal = null, onProgress = null }) {
  throwIfAborted(signal)
  const reportProgress = typeof onProgress === 'function' ? onProgress : updateGenerationProgress
  const response = await fetch(API_BASE + '/assets/ai-image/generate-procedural-object-stream', {
    method: 'POST',
    credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
    body: JSON.stringify({
      prompt,
      objectType,
      visualStyle,
      imageDataUrl: imageDataUrl || undefined,
      stage: stage || undefined,
    }),
    signal: signal || undefined,
  })
  if (!response.ok || !response.body) {
    const payload = await response.json().catch(() => ({}))
    throw new Error(payload.message || '模型生成失败：HTTP ' + response.status)
  }
  let buffer = ''
  let result = null
  let completed = false
  const decoder = new TextDecoder()
  const processEvent = event => {
    if (!event || typeof event.type !== 'string') return
    if (event.type === 'stage') {
      reportProgress({
        stage: event.stage,
        label: event.label || event.stage,
        detail: event.detail || '',
        status: event.status || 'active',
      })
    } else if (event.type === 'single') {
      result = event.result
    } else if (event.type === 'error') {
      throw new Error(event.message || '模型生成失败')
    } else if (event.type === 'complete') {
      completed = true
    }
  }
  const reader = response.body.getReader()
  try {
    while (true) {
      throwIfAborted(signal)
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line) processEvent(JSON.parse(line))
      }
    }
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) {
      try { void reader.cancel() } catch { /* ignore */ }
      throw createAbortError()
    }
    throw error
  }
  throwIfAborted(signal)
  buffer += decoder.decode()
  if (buffer.trim()) processEvent(JSON.parse(buffer.trim()))
  if (!completed || !result?.generatedCode) throw new Error('模型生成事件流提前结束，未收到完整模型源码')
  return result
}

async function requestProceduralModification({ source, instruction, objectType, parameters = [], parameterValues = {}, parts = [], environmentBindings = [], modelCapabilityManifest = null, referenceImageDataUrl = '', signal = null }, options = {}) {
  throwIfAborted(signal)
  const response = await fetch(API_BASE + '/assets/ai-image/modify-procedural-object', {
    method: 'POST',
    credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
    body: JSON.stringify({
      source,
      parameters,
      parameterValues,
      parts,
      environmentBindings,
      modelCapabilityManifest,
      geometryDiagnostics: options.geometryDiagnostics || null,
      selectedPartId: options.selectedPartId || '',
      instruction,
      objectType,
      referenceImageDataUrl: referenceImageDataUrl || undefined,
      ...(options.planFirst ? { planFirst: true } : {}),
      ...(options.stage ? { stage: options.stage } : {}),
      ...(options.blueprint ? { blueprint: options.blueprint } : {}),
      ...(options.retryFeedback ? { retryFeedback: options.retryFeedback } : {}),
    }),
    signal: signal || undefined,
  })
  let body
  try {
    body = await response.json().catch(() => ({}))
  } catch (error) {
    if (signal?.aborted || isAbortError(error)) throw createAbortError()
    throw error
  }
  throwIfAborted(signal)
  if (!response.ok) throw new Error(body.message || 'AI 修改失败：HTTP ' + response.status)
  const result = body.data || body.result || body
  if (!result?.generatedCode) throw new Error('AI 修改没有返回完整源码')
  return result
}

async function inspectStagedModel({ model, stageLabel, stageRubric, originalPrompt, footprint, referenceImage = referenceImageDataUrl.value, blueprint = null, signal = null }) {
  throwIfAborted(signal)
  const screenshots = await captureModelViews(THREE, model)
  throwIfAborted(signal)
  let reviewScreenshots = screenshots
  try {
    const sheet = await buildComparisonSheet(screenshots, {
      referenceImageDataUrl: referenceImage || '',
      title: '阶段质检：' + stageLabel,
    })
    if (sheet) reviewScreenshots = [{ label: 'comparison-sheet', imageDataUrl: sheet }]
  } catch {
    // 退回多张截图
  }
  throwIfAborted(signal)
  const response = await fetch(API_BASE + '/assets/ai-image/inspect-procedural-object', {
    method: 'POST',
    credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
    body: JSON.stringify({
      prompt: '【阶段：' + stageLabel + '】' + stageRubric + String.fromCharCode(10) + '原始需求：' + (originalPrompt || ''),
      objectType: STAGED_MODEL_OBJECT_TYPE,
      screenshots: reviewScreenshots,
      footprint: footprint || undefined,
      ...(blueprint ? { blueprint } : {}),
    }),
    signal: signal || undefined,
  })
  const body = await response.json().catch(() => ({}))
  throwIfAborted(signal)
  if (!response.ok) throw new Error(body.message || '阶段视觉质检失败：HTTP ' + response.status)
  return { report: body.data || body.result || body, screenshots }
}

async function repairStagedModel({ source, report, stageLabel, objectType, extraInstruction, blueprint = null, stage = '', geometryDiagnostics = null, model = null, signal = null }) {
  const actionable = (report?.issues || []).filter(item =>
    ['critical', 'major'].includes(item.severity) && item.repairInstruction,
  )
  if (!actionable.length && !extraInstruction) return null
  const instruction = [
    '这是' + stageLabel + '阶段的程序化校验/视觉质检定向修复。只做最小必要修改，不要整体重建模型，不要修改无关部件，保持现有部件 id 与结构。',
    ...actionable.map((item, index) => `${index + 1}. [${item.componentId || '整体模型'}] ${item.issue}。修复要求：${item.repairInstruction}`),
    extraInstruction ? ('补充硬性修复要求：' + extraInstruction) : '',
  ].filter(Boolean).join(String.fromCharCode(10))
  const currentParts = model?.userData?.proceduralModelParts || []
  const currentManifest = model?.userData?.proceduralModelCapabilityManifest || null
  const currentEnvironmentBindings = model?.userData?.proceduralModelEnvironmentBindings || []
  const currentParameters = model?.userData?.proceduralModelParameters || []
  const currentParameterValues = model?.userData?.proceduralModelParameterValues || {}
  const result = await requestProceduralModification(
    {
      source,
      instruction,
      objectType,
      parameters: currentParameters,
      parameterValues: currentParameterValues,
      parts: currentParts,
      environmentBindings: currentEnvironmentBindings,
      modelCapabilityManifest: currentManifest,
      signal,
    },
    {
      stage,
      blueprint,
      geometryDiagnostics: geometryDiagnostics || model?.userData?.proceduralModelGeometryDiagnostics || null,
    },
  )
  return result.generatedCode
}

// 程序化阶段校验：执行后的模型需满足蓝图部件存在且可见、整体比例合理
function describeStagedModelProblems(model, blueprint, stage) {
  const problems = []
  if (stage === 'structure' || stage === 'material' || stage === 'final') {
    if (blueprint) {
      const snapshot = buildModelStructureSnapshot(THREE, model)
      problems.push(...describeBlueprintCoverageProblems(blueprint, {
        partIds: snapshot.partIds,
        visiblePartIds: snapshot.visiblePartIds,
        bounds: snapshot.bounds,
      }))
    }
  }
  return problems
}

// 确定性几何门禁：拦“零厚度平面充当建筑”这类视觉质检已经多次发现的问题
function describeGeometryProblem(model) {
  const box = new THREE.Box3().setFromObject(model)
  const size = box.getSize(new THREE.Vector3())
  if (![size.x, size.y, size.z].every(Number.isFinite) || size.lengthSq() === 0) {
    return '模型没有可见几何'
  }
  const horizontal = [size.x, size.z].filter(value => value > 0)
  if (horizontal.length < 2) return '模型缺少水平方向的体量'
  const minHorizontal = Math.min(...horizontal)
  const maxHorizontal = Math.max(...horizontal)
  if (minHorizontal < 0.3 || minHorizontal / maxHorizontal < 0.08) {
    return `模型平面进深过薄（${minHorizontal.toFixed(2)} m），是零厚度平面而不是有体量的建筑；必须用闭合实体体块，保证两个水平方向都有足够进深，禁止用薄板或单面充当墙体`
  }
  return null
}

// 从需求里提取需要渲染的文字（引号内文字或“XX楼/院/馆/门”这类命名）
function extractRequestedText(prompt) {
  const found = new Set()
  const quoted = prompt.match(/[「『“"']([^「」『』“”"']{1,20})[」』”"']/g) || []
  for (const item of quoted) found.add(item.replace(/^[「『“"']|[」』”"']$/g, ''))
  const named = prompt.match(/[一-龥]{2,8}(?=楼|院|馆|门|堂|阁|塔|校)/g) || []
  for (const item of named) found.add(item)
  return [...found].filter(Boolean).slice(0, 5)
}

async function runStagedModelGeneration({
  prompt,
  generationPrompt,
  objectType,
  useFootprint,
  footprintLocal,
  footprintMode = footprintRegionMode.value,
  referenceImage = referenceImageDataUrl.value,
  onProgress = null,
  onChat = null,
  signal = null,
}) {
  const reportProgress = typeof onProgress === 'function' ? onProgress : updateGenerationProgress
  const reportChat = typeof onChat === 'function' ? onChat : appendModelChat
  throwIfAborted(signal)
  const footprint = useFootprint ? { mode: footprintMode, points: footprintLocal.points.map(point => ({ ...point })) } : undefined
  const requestedTexts = extractRequestedText(prompt)
  const attachFootprint = model => {
    if (footprint) model.userData.sandboxFootprintPolygon = { mode: footprint.mode, points: footprint.points.map(point => ({ ...point })) }
  }
  let stageIndex = 0
  let draftSpec = null
  const reviewStage = async (model, label, rubric) => {
    throwIfAborted(signal)
    try {
      reportProgress({ stage: 'stage-review', label: label + '：视觉质检', detail: '采集 4 视角并送视觉模型', status: 'active' })
      const { report } = await inspectStagedModel({ model, stageLabel: label, stageRubric: rubric, originalPrompt: prompt, footprint, referenceImage, blueprint: draftSpec, signal })
      throwIfAborted(signal)
      reportChat('assistant', '', { type: 'visual-qc', round: stageIndex, report, stageLabel: label })
      reportProgress({
        stage: 'stage-review',
        label: label + '：视觉质检' + (report?.passed ? '通过' : '未通过'),
        detail: `评分 ${report?.score}/100${report?.summary ? '：' + report.summary : ''}`.slice(0, 400),
        status: report?.passed ? 'done' : 'failed',
      })
      return report
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) throw createAbortError()
      reportProgress({
        stage: 'stage-review',
        label: label + '：视觉质检未完成',
        detail: (error?.message || '视觉质检服务异常').slice(0, 300),
        status: 'failed',
      })
      reportChat('assistant', label + '视觉质检未完成：' + (error?.message || '服务异常'), { type: 'stage' })
      return null
    }
  }

  // 阶段 1/3：体块
  reportProgress({ stage: 'blockout', label: '阶段 1/3：生成体块', detail: '只生成体块与占地，先过视觉门禁', status: 'active' })
  const blockout = await requestProceduralModel({
    prompt: generationPrompt,
    objectType,
    imageDataUrl: referenceImage || undefined,
    stage: 'blockout',
    signal,
    onProgress: reportProgress,
  })
  throwIfAborted(signal)
  let source = blockout.generatedCode
  draftSpec = blockout.draftSpec || blockout.blueprint || null
  let model = await executeProceduralModel(source, { timeoutMs: 60000 })
  throwIfAborted(signal)
  attachFootprint(model)
  if (draftSpec) {
    reportChat('assistant', '建模蓝图（已校验）：' + summarizeProceduralBlueprint(draftSpec), { type: 'stage', blueprint: draftSpec })
  }
  if (blockout.blueprintFallbackError) {
    reportProgress({
      stage: 'plan',
      label: '蓝图规划失败，已回退到直接生成',
      detail: String(blockout.blueprintFallbackError).slice(0, 300),
      status: 'failed',
    })
    reportChat('assistant', '蓝图规划未完成，已回退到无蓝图直接生成：' + String(blockout.blueprintFallbackError).slice(0, 200), { type: 'stage' })
  }
  // 确定性几何门禁：零厚度平面直接触发定向修复，不再只靠视觉模型判断
  const geometryProblem = describeGeometryProblem(model)
  if (geometryProblem) {
    reportProgress({ stage: 'blockout', label: '体块几何门禁未通过', detail: geometryProblem.slice(0, 200), status: 'failed' })
    reportChat('assistant', '体块几何门禁未通过：' + geometryProblem, { type: 'stage' })
    const repaired = await repairStagedModel({
      source,
      report: null,
      stageLabel: '体块',
      objectType,
      extraInstruction: geometryProblem + '。体块必须是闭合实体（Box/ExtrudeGeometry 等），两个水平方向都要有真实尺寸。',
      stage: 'blockout',
      model,
      signal,
    })
    if (repaired) {
      source = repaired
      model = await executeProceduralModel(source, { timeoutMs: 60000 })
      throwIfAborted(signal)
      attachFootprint(model)
    }
  }
  let report = await reviewStage(model, '体块', '评估体块轮廓、比例、占地是否与描述一致；忽略材质细节和线脚。')
  if (report?.passed !== true) {
    const repaired = await repairStagedModel({ source, report, stageLabel: '体块', objectType, stage: 'blockout', model, signal })
    if (repaired) {
      source = repaired
      model = await executeProceduralModel(source, { timeoutMs: 60000 })
      throwIfAborted(signal)
      attachFootprint(model)
      report = await reviewStage(model, '体块复检', '评估体块轮廓、比例、占地是否与描述一致；忽略材质细节和线脚。')
    }
  }

  // 阶段 2/3：结构
  stageIndex = 1
  reportProgress({ stage: 'structure', label: '阶段 2/3：补充结构', detail: '保持体块不变，补齐墙体、窗带、屋顶和入口', status: 'active' })
  const partList = draftSpec?.parts?.length
    ? draftSpec.parts.map(part => part.id + '(' + part.role + ')').join('、')
    : '墙体、横向窗带、屋顶女儿墙、入口雨棚与台阶'
  const textInstruction = requestedTexts.length
    ? '需求中的文字 ' + requestedTexts.map(text => `「${text}」`).join('、')
      + ' 必须出现在入口标牌上：在标牌部件设置 userData.textSpec（text 为对应中文），禁止自己画字形或 Canvas 文字。'
    : ''
  const structureResult = await requestProceduralModification({
    source,
    objectType,
    parameters: model.userData?.proceduralModelParameters || [],
    parameterValues: model.userData?.proceduralModelParameterValues || {},
    parts: model.userData?.proceduralModelParts || [],
    environmentBindings: model.userData?.proceduralModelEnvironmentBindings || [],
    modelCapabilityManifest: model.userData?.proceduralModelCapabilityManifest || null,
    instruction: '在保持体块尺寸、位置和部件 id 不变的前提下补充结构细节。按结构规划实现：' + partList
      + '。不要修改材质颜色和表面细节，不要新增规划之外的部件，不要改变整体占地。' + textInstruction,
    signal,
  }, { stage: 'structure', blueprint: draftSpec, geometryDiagnostics: model.userData?.proceduralModelGeometryDiagnostics || null })
  source = structureResult.generatedCode
  model = await executeProceduralModel(source, { timeoutMs: 60000 })
  throwIfAborted(signal)
  attachFootprint(model)
  let stageProblems = describeStagedModelProblems(model, draftSpec, 'structure')
  if (stageProblems.length) {
    reportProgress({ stage: 'structure', label: '结构阶段程序化校验未通过', detail: stageProblems.slice(0, 2).join('；').slice(0, 300), status: 'failed' })
    reportChat('assistant', '结构阶段程序化校验未通过，正在定向修复：' + stageProblems.slice(0, 4).join('；'), { type: 'stage' })
    const repaired = await repairStagedModel({
      source,
      report: null,
      stageLabel: '结构',
      objectType,
      extraInstruction: stageProblems.join('；'),
      blueprint: draftSpec,
      stage: 'structure',
      model,
      signal,
    })
    if (repaired) {
      source = repaired
      model = await executeProceduralModel(source, { timeoutMs: 60000 })
      throwIfAborted(signal)
      attachFootprint(model)
      stageProblems = describeStagedModelProblems(model, draftSpec, 'structure')
      if (stageProblems.length) {
        reportChat('assistant', '结构阶段修复后仍有校验提示：' + stageProblems.slice(0, 4).join('；'), { type: 'stage' })
      }
    }
  }
  report = await reviewStage(model, '结构', '评估结构细节是否补齐（墙体、窗带、屋顶、入口等）；忽略材质颜色。')
  if (report?.passed !== true) {
    const repaired = await repairStagedModel({ source, report, stageLabel: '结构', objectType, blueprint: draftSpec, stage: 'structure', model, signal })
    if (repaired) {
      source = repaired
      model = await executeProceduralModel(source, { timeoutMs: 60000 })
      throwIfAborted(signal)
      attachFootprint(model)
      report = await reviewStage(model, '结构复检', '评估结构细节是否补齐（墙体、窗带、屋顶、入口等）；忽略材质颜色。')
    }
  }

  // 阶段 3/3：材质与收尾
  stageIndex = 2
  reportProgress({ stage: 'material', label: '阶段 3/3：材质与收尾', detail: '保持几何不变，应用材质与表面细节', status: 'active' })
  const materialList = draftSpec?.materials?.length ? draftSpec.materials.map(material => material.name).join('、') : ''
  const materialResult = await requestProceduralModification({
    source,
    objectType,
    parameters: model.userData?.proceduralModelParameters || [],
    parameterValues: model.userData?.proceduralModelParameterValues || {},
    parts: model.userData?.proceduralModelParts || [],
    environmentBindings: model.userData?.proceduralModelEnvironmentBindings || [],
    modelCapabilityManifest: model.userData?.proceduralModelCapabilityManifest || null,
    instruction: '在保持几何结构不变的前提下应用材质与表面细节' + (materialList ? '（材质清单：' + materialList + '）' : '')
      + '：颜色、粗糙度、金属度、透明度、线条、污渍等。不要改结构，不要新增规划之外的部件。'
      + (requestedTexts.length ? '确认入口标牌 ' + requestedTexts.map(text => `「${text}」`).join('、') + ' 通过 userData.textSpec 声明，文字内容不能丢失。' : ''),
    signal,
  }, { stage: 'material', blueprint: draftSpec, geometryDiagnostics: model.userData?.proceduralModelGeometryDiagnostics || null })
  source = materialResult.generatedCode
  model = await executeProceduralModel(source, { timeoutMs: 60000 })
  throwIfAborted(signal)
  attachFootprint(model)
  let materialProblems = describeStagedModelProblems(model, draftSpec, 'material')
  if (materialProblems.length) {
    reportProgress({ stage: 'material', label: '材质阶段程序化校验未通过', detail: materialProblems.slice(0, 2).join('；').slice(0, 300), status: 'failed' })
    reportChat('assistant', '材质阶段程序化校验未通过，正在定向修复：' + materialProblems.slice(0, 4).join('；'), { type: 'stage' })
    const repaired = await repairStagedModel({
      source,
      report: null,
      stageLabel: '材质',
      objectType,
      extraInstruction: materialProblems.join('；'),
      blueprint: draftSpec,
      stage: 'material',
      model,
      signal,
    })
    if (repaired) {
      source = repaired
      model = await executeProceduralModel(source, { timeoutMs: 60000 })
      throwIfAborted(signal)
      attachFootprint(model)
      materialProblems = describeStagedModelProblems(model, draftSpec, 'material')
      if (materialProblems.length) {
        reportChat('assistant', '材质阶段修复后仍有校验提示：' + materialProblems.slice(0, 4).join('；'), { type: 'stage' })
      }
    }
  }
  report = await reviewStage(model, '材质', '评估最终外观（材质、颜色、表面细节），并检查穿模、悬空、断开的部件。')
  if (report?.passed !== true) {
    const repaired = await repairStagedModel({ source, report, stageLabel: '材质', objectType, blueprint: draftSpec, stage: 'material', model, signal })
    if (repaired) {
      source = repaired
      model = await executeProceduralModel(source, { timeoutMs: 60000 })
      throwIfAborted(signal)
      attachFootprint(model)
      report = await reviewStage(model, '最终复检', '评估最终外观（材质、颜色、表面细节），并检查穿模、悬空、断开的部件。')
    }
  }

  return { model, source, draftSpec, blueprint: draftSpec, report }
}

async function generateAiModelStaged({ prompt, generationPrompt, objectType, useFootprint, footprintLocal }) {
  aiBusy.value = true
  editorOpen.value = true
  editorMode.value = 'create'
  isDraftModel.value = true
  editingModel.value = null
  editHistory.value = []
  editError.value = ''
  modelChatMessages.value = []
  appendModelChat('user', prompt || '（使用参考图生成模型）', {
    referenceImage: Boolean(referenceImageDataUrl.value),
    footprint: useFootprint ? { mode: footprintRegionMode.value, points: footprintLocal.points.map(point => ({ ...point })) } : null,
  })
  generationProgress.value = [{
    stage: 'staged',
    label: '分阶段生成：体块 → 结构 → 材质',
    detail: '每个阶段生成后会做一次视觉质检，不通过则自动修正一次',
    status: 'active',
  }]
  message.value = '正在分阶段生成模型（体块 → 结构 → 材质），耗时会比单次生成长…'
  try {
    const staged = await runStagedModelGeneration({ prompt, generationPrompt, objectType, useFootprint, footprintLocal })
    const group = staged.model
    const footprintFit = useFootprint
      ? fitModelToFootprint(group, footprintLocal.points, footprintRegionMode.value)
      : null
    group.userData.proceduralModelParameterValues = modelParameterDefaults(group.userData.proceduralModelParameters || [])
    group.userData.proceduralModelParts = Array.isArray(group.userData.proceduralModelParts) ? group.userData.proceduralModelParts : []
    group.userData.proceduralModelEnvironmentBindings = Array.isArray(group.userData.proceduralModelEnvironmentBindings)
      ? group.userData.proceduralModelEnvironmentBindings : []
    group.userData.proceduralModelCapabilityManifest = group.userData.proceduralModelCapabilityManifest
      && typeof group.userData.proceduralModelCapabilityManifest === 'object'
      ? group.userData.proceduralModelCapabilityManifest
      : { version: 1, parameters: group.userData.proceduralModelParameters, capabilities: {} }
    group.userData.proceduralModelConfig = {
      protocol: 'threejs-procedural-v1',
      generator: 'img2threejs-procedural-staged',
      objectType,
      visualStyle: modelStylePreset.value || 'stylized',
      prompt,
      generatedAt: new Date().toISOString(),
      staged: true,
      footprint: useFootprint ? { mode: footprintRegionMode.value, points: footprintLocal.points.map(point => ({ ...point })) } : null,
    }
    group.userData.proceduralModelSource = staged.source
    group.name = group.userData.assetName || 'AI 程序化模型'
    if (staged.draftSpec) {
      group.userData.proceduralModelDraftSpec = staged.draftSpec
      group.userData.proceduralModelBlueprint = staged.draftSpec
    }
    if (staged.report) group.userData.proceduralModelVisualQuality = staged.report
    if (useFootprint) {
      group.userData.sandboxFootprintPolygon = {
        mode: footprintRegionMode.value,
        points: footprintLocal.points.map(point => ({ ...point })),
      }
      group.userData.sandboxFootprintFit = footprintFit
    }
    editingModel.value = group
    persistModelChatHistory(group)
    const collisionReady = await runModelCollisionQualityControl()
    if (!collisionReady) throw new Error('模型碰撞完整性检查未通过，已阻止模型进入沙盒；请继续修复未解决部件。')
    generationProgress.value = generationProgress.value.map(item => (
      item.status === 'active' || item.status === 'failed' ? { ...item, status: item.status === 'failed' ? item.status : 'done' } : item
    ))
    generationProgress.value.push({
      stage: 'preview-ready',
      label: '模型预览已就绪',
      detail: '分阶段生成与质检完成；可以继续对话调整或保存加入沙盒',
      status: 'done',
    })
    message.value = '分阶段生成完成（体块 → 结构 → 材质，每阶段已过视觉质检），可继续对话调整或保存。'
    appendModelChat('assistant', '模型预览已就绪，可以继续对话调整，或保存后加入沙盒。', { type: 'stage' })
  } catch (error) {
    const next = [...generationProgress.value]
    const activeIndex = next.findIndex(item => item.status === 'active')
    if (activeIndex >= 0) next[activeIndex] = { ...next[activeIndex], status: 'failed', detail: error?.message || '未知错误' }
    else next.push({ stage: 'failed', label: '分阶段生成失败', detail: error?.message || '未知错误', status: 'failed' })
    generationProgress.value = next
    editError.value = error?.message || '未知错误'
    message.value = 'AI 分阶段建模失败：' + editError.value
    appendModelChat('assistant', '分阶段生成失败：' + editError.value, { type: 'stage' })
  } finally {
    aiBusy.value = false
  }
}

async function generateAiModel() {
  const prompt = aiPrompt.value.trim()
  if ((!prompt && !referenceImageDataUrl.value) || aiBusy.value) return
  const footprintMode = footprintRegionMode.value
  const wantsFootprint = footprintMode !== 'none'
  const useFootprint = wantsFootprint && footprintPoints.value.length >= 3
  if (wantsFootprint && !useFootprint) {
    message.value = '已开启占地轮廓：请先点「勾绘占地轮廓」画至少 3 个顶点并完成轮廓'
    return
  }
  if (useFootprint && footprintDrawing.value) {
    message.value = '占地轮廓还没闭合：请点「完成轮廓」或双击最后一个顶点'
    return
  }
  if (useFootprint && footprintSelfIntersecting.value) {
    message.value = '占地区域轮廓有交叉（红色边），请先拖动黄色顶点调整或重画'
    return
  }
  const footprintLocal = useFootprint ? localizePolygon(footprintPoints.value) : null
  const generationPrompt = useFootprint
    ? prompt + buildFootprintPromptSuffix(footprintMode, footprintLocal.points)
    : prompt
  if (stagedGenerationEnabled.value) {
    await generateAiModelStaged({
      prompt,
      generationPrompt,
      objectType: STAGED_MODEL_OBJECT_TYPE,
      useFootprint,
      footprintLocal,
      footprintMode,
      referenceImage: referenceImageDataUrl.value,
    })
    return
  }

  aiBusy.value = true
  editorOpen.value = true
  editorMode.value = 'create'
  isDraftModel.value = true
  editingModel.value = null
  editHistory.value = []
  editError.value = ''
  modelChatMessages.value = []
  appendModelChat('user', prompt || '（使用参考图生成模型）', {
    referenceImage: Boolean(referenceImageDataUrl.value),
    footprint: useFootprint ? { mode: footprintMode, points: footprintLocal.points.map(point => ({ ...point })) } : null,
  })
  generationProgress.value = [{
    stage: 'request',
    label: '提交完整模型生成请求',
    detail: '描述与参考图将直接用于一次性生成完整 Three.js 模型',
    status: 'active',
  }]
  message.value = '正在生成完整 Three.js 模型…'

  try {
    const response = await fetch(API_BASE + '/assets/ai-image/generate-procedural-object-stream', {
      method: 'POST',
      credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
      body: JSON.stringify({
        prompt: generationPrompt,
        objectType: '独立 3D 模型',
        visualStyle: modelStylePreset.value || 'stylized',
        imageDataUrl: referenceImageDataUrl.value || undefined,
      }),
    })
    if (!response.ok || !response.body) {
      const payload = await response.json().catch(() => ({}))
      throw new Error(payload.message || '模型生成失败：HTTP ' + response.status)
    }

    let buffer = ''
    let result = null
    let completed = false
    const decoder = new TextDecoder()
    const processEvent = async event => {
      if (!event || typeof event.type !== 'string') return
      if (event.type === 'stage') {
        updateGenerationProgress({
          stage: event.stage,
          label: event.label || event.stage,
          detail: event.detail || '',
          status: event.status || 'active',
        })
        return
      }
      if (event.type === 'single') {
        result = event.result
        return
      }
      if (event.type === 'error') {
        throw new Error(event.message || '模型生成失败')
      }
      if (event.type === 'complete') {
        completed = true
      }
    }

    const reader = response.body.getReader()
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).trim()
        buffer = buffer.slice(newline + 1)
        if (line) await processEvent(JSON.parse(line))
      }
    }
    buffer += decoder.decode()
    if (buffer.trim()) await processEvent(JSON.parse(buffer.trim()))
    if (!completed || !result?.generatedCode) {
      throw new Error('模型生成事件流提前结束，未收到完整模型源码')
    }

    updateGenerationProgress({
      stage: 'worker-start',
      label: '构建完整 3D 模型',
      detail: 'AI 已返回完整模型源码，正在隔离 Worker 中创建 Three.js 对象',
    })
    const group = await executeProceduralModel(result.generatedCode, {
      timeoutMs: 60000,
      onProgress: updateGenerationProgress,
    })
    const footprintFit = useFootprint
      ? fitModelToFootprint(group, footprintLocal.points, footprintMode)
      : null
    group.userData.proceduralModelParameterValues = modelParameterDefaults(group.userData.proceduralModelParameters || [])
    group.userData.proceduralModelConfig = {
      protocol: 'threejs-procedural-v1',
      generator: result.generationMethod || 'img2threejs-procedural',
      objectType: result.objectType || '独立 3D 模型',
      visualStyle: result.visualStyle || modelStylePreset.value || 'stylized',
      stylePreset: result.stylePreset || undefined,
      prompt,
      hasReferenceImage: Boolean(referenceImageDataUrl.value),
      generatedAt: result.generatedAt || new Date().toISOString(),
      generationMetrics: result.generationMetrics || null,
      footprint: useFootprint
        ? { mode: footprintMode, points: footprintLocal.points.map(point => ({ x: point.x, z: point.z })) }
        : null,
    }
    group.userData.proceduralModelSource = result.generatedCode
    if (useFootprint) {
      group.userData.sandboxFootprintPolygon = {
        mode: footprintMode,
        points: footprintLocal.points.map(point => ({ x: point.x, z: point.z })),
      }
      group.userData.sandboxFootprintFit = footprintFit
    }
    group.userData.interactionRadius = Number(group.userData.interactionRadius) || 4.5
    editingModel.value = group
    persistModelChatHistory(group)
    const generatedBlueprint = result.blueprint || result.draftSpec || null
    if (generatedBlueprint) {
      group.userData.proceduralModelDraftSpec = result.draftSpec || generatedBlueprint
      group.userData.proceduralModelBlueprint = generatedBlueprint
      appendModelChat('assistant', '建模蓝图（已校验）：' + summarizeProceduralBlueprint(generatedBlueprint), { type: 'stage', blueprint: generatedBlueprint })
    }
    if (result.blueprintFallbackError) {
      updateGenerationProgress({
        stage: 'plan',
        label: '蓝图规划失败，已回退到直接生成',
        detail: String(result.blueprintFallbackError).slice(0, 300),
        status: 'failed',
      })
      appendModelChat('assistant', '蓝图规划未完成，已回退到无蓝图直接生成：' + String(result.blueprintFallbackError).slice(0, 200), { type: 'stage' })
    }
    try {
      const snapshot = buildModelStructureSnapshot(THREE, group)
      const coverageProblems = generatedBlueprint
        ? describeBlueprintCoverageProblems(generatedBlueprint, {
            partIds: snapshot.partIds,
            visiblePartIds: snapshot.visiblePartIds,
            bounds: snapshot.bounds,
          })
        : []
      if (coverageProblems.length) {
        updateGenerationProgress({
          stage: 'blueprint-check',
          label: '蓝图覆盖检查发现差异',
          detail: coverageProblems.slice(0, 3).join('；').slice(0, 300),
          status: 'failed',
        })
        appendModelChat('assistant', '蓝图覆盖检查提示：' + coverageProblems.slice(0, 5).join('；'), { type: 'stage' })
      } else if (generatedBlueprint) {
        updateGenerationProgress({
          stage: 'blueprint-check',
          label: '蓝图覆盖检查通过',
          detail: summarizeModelSnapshot(snapshot),
          status: 'done',
        })
      }
    } catch {
      // 覆盖检查为辅助门禁，失败不阻断后续视觉质检
    }
    appendModelChat('assistant', '模型源码已构建完成，开始碰撞检查与视觉质检。', { type: 'stage' })

    const model = editingModel.value
    if (!model) throw new Error('构建完成但没有可预览的模型')
    model.userData.proceduralModelParameterValues = modelParameterDefaults(model.userData.proceduralModelParameters || [])
    model.userData.proceduralModelParts = Array.isArray(model.userData.proceduralModelParts)
      ? model.userData.proceduralModelParts : []
    model.userData.proceduralModelEnvironmentBindings = Array.isArray(model.userData.proceduralModelEnvironmentBindings)
      ? model.userData.proceduralModelEnvironmentBindings : []
    model.userData.proceduralModelCapabilityManifest = model.userData.proceduralModelCapabilityManifest
      && typeof model.userData.proceduralModelCapabilityManifest === 'object'
      ? model.userData.proceduralModelCapabilityManifest
      : { version: 1, parameters: model.userData.proceduralModelParameters, capabilities: {} }
    model.name = model.userData.assetName || result.objectType || 'AI 程序化模型'
    const collisionReady = await runModelCollisionQualityControl()
    if (!collisionReady) throw new Error('模型碰撞完整性检查未通过，已阻止模型进入沙盒；请继续修复未解决部件。')
    await runModelVisualQualityControl(prompt)
    generationProgress.value = generationProgress.value.map(item => item.stage === 'visual-inspection' || item.stage === 'visual-repair'
      ? item
      : ({ ...item, status: 'done' }))
    generationProgress.value.push({
      stage: 'preview-ready',
      label: '模型预览已就绪',
      detail: '完整模型已构建；可以继续调整参数或通过 AI 对话编辑，保存后才会加入沙盒',
      status: 'done',
    })
    message.value = useFootprint
      ? '模型生成完成，已带上勾绘占地约束；保存后在场景里按这块区域落位。'
      : '模型生成完成，可继续调整参数或通过 AI 对话编辑；保存后才会加入沙盒。'
    appendModelChat('assistant', '模型预览已就绪，可以继续对话调整，或保存后加入沙盒。', { type: 'stage' })
  } catch (error) {
    const next = [...generationProgress.value]
    const activeIndex = next.findIndex(item => item.status === 'active')
    if (activeIndex >= 0) next[activeIndex] = { ...next[activeIndex], status: 'failed', detail: error?.message || '未知错误' }
    else next.push({ stage: 'failed', label: '模型生成失败', detail: error?.message || '未知错误', status: 'failed' })
    generationProgress.value = next
    editError.value = error?.message || '未知错误'
    message.value = 'AI 程序化建模失败：' + editError.value
  } finally {
    aiBusy.value = false
  }
}

// ---- 参考底景建筑模型：AI 优化 / 重做（后台任务队列；先确认配置，完成后预览对比再应用） ----
function applyReferenceGeneratedModelMetadata(model, {
  source, prompt, geometry, featureId, featureName, generator, staged, result,
  footprint, footprintFit, draftSpec, report, parameterValues = null,
}) {
  const parameters = Array.isArray(model.userData?.proceduralModelParameters) ? model.userData.proceduralModelParameters : []
  const parts = Array.isArray(model.userData?.proceduralModelParts) ? model.userData.proceduralModelParts : []
  const environmentBindings = Array.isArray(model.userData?.proceduralModelEnvironmentBindings)
    ? model.userData.proceduralModelEnvironmentBindings : []
  const manifest = model.userData?.proceduralModelCapabilityManifest && typeof model.userData.proceduralModelCapabilityManifest === 'object'
    ? model.userData.proceduralModelCapabilityManifest
    : { version: 1, parameters, capabilities: {} }
  const footprintPolygon = footprint && Array.isArray(footprint.points)
    ? { mode: footprint.mode || 'area', points: footprint.points.map(point => ({ x: point.x, z: point.z })) }
    : null
  model.userData = {
    ...(model.userData || {}),
    assetName: featureName,
    proceduralModelSource: source,
    proceduralModelParameters: parameters,
    proceduralModelParts: parts,
    proceduralModelEnvironmentBindings: environmentBindings,
    proceduralModelCapabilityManifest: manifest,
    proceduralModelParameterValues: modelParameterDefaults(parameters, parameterValues || {}),
    proceduralModelCapabilityControlDocument: model.userData?.proceduralModelCapabilityControlDocument
      || createCapabilityControlDocument({ manifest }),
    proceduralModelConfig: {
      protocol: 'threejs-procedural-v1',
      generator: generator || 'img2threejs-procedural',
      objectType: STAGED_MODEL_OBJECT_TYPE,
      visualStyle: result?.visualStyle || modelStylePreset.value || 'stylized',
      ...(result?.stylePreset ? { stylePreset: result.stylePreset } : {}),
      prompt,
      generatedAt: new Date().toISOString(),
      ...(staged ? { staged: true } : {}),
      ...(result?.generationMetrics ? { generationMetrics: result.generationMetrics } : {}),
      sourceFeatureId: featureId,
      sourceFeatureName: featureName,
      sourceFeatureHeight: geometry?.size?.height || null,
      sourceFeatureFootprint: geometry?.footprintLocal ? geometry.footprintLocal.map(point => ({ x: point.x, z: point.z })) : null,
      footprint: footprintPolygon,
    },
    interactionRadius: Number(model.userData?.interactionRadius) || 4.5,
  }
  if (draftSpec) {
    model.userData.proceduralModelDraftSpec = draftSpec
    model.userData.proceduralModelBlueprint = draftSpec
  }
  if (report) model.userData.proceduralModelVisualQuality = report
  if (footprintPolygon) {
    model.userData.sandboxFootprintPolygon = footprintPolygon
    if (footprintFit) model.userData.sandboxFootprintFit = footprintFit
  }
  model.name = featureName
  return model
}

function findReferenceModelByFeatureId(featureId) {
  const fid = String(featureId || '').trim()
  if (!fid || !engine) return null
  const geometry = engine.getReferenceFeatureGeometry?.(fid)
  if (geometry?.overriddenByModelId) {
    const overridden = engine.getSandboxModel?.(geometry.overriddenByModelId)
    if (overridden) return overridden
  }
  for (const item of engine.getSandboxModels?.() || []) {
    const model = engine.getSandboxModel?.(item.id)
    if (String(model?.userData?.referenceFeatureId ?? '') === fid) return model
  }
  return null
}

function referenceFootprintSize(geometry) {
  const size = geometry?.size || {}
  let width = Number(size.width) || 0
  let depth = Number(size.depth) || 0
  if (!(width > 0) || !(depth > 0)) {
    const xs = (geometry?.footprintLocal || []).map(point => Number(point?.x)).filter(Number.isFinite)
    const zs = (geometry?.footprintLocal || []).map(point => Number(point?.z)).filter(Number.isFinite)
    if (xs.length && zs.length) {
      width = Math.max(...xs) - Math.min(...xs)
      depth = Math.max(...zs) - Math.min(...zs)
    }
  }
  return { width, depth }
}

function openAiOptimizeDialog(featureId = '') {
  const fid = String(featureId || selectedModelReferenceFeatureId.value || '').trim()
  if (!fid) return
  featureActionError.value = ''
  const geometry = engine?.getReferenceFeatureGeometry?.(fid)
  if (!geometry?.footprintLocal?.length) {
    featureActionError.value = 'AI 优化失败：找不到该底景建筑的有效占地（底景保持不变）'
    message.value = featureActionError.value
    return
  }
  const request = buildReferenceFeatureOptimizeRequest(geometry)
  if (!request.footprint) {
    featureActionError.value = 'AI 优化失败：该底景建筑缺少有效占地区域（底景保持不变）'
    message.value = featureActionError.value
    return
  }
  const model = findReferenceModelByFeatureId(fid)
  const info = geometry.featureInfo || {}
  const { width, depth } = referenceFootprintSize(geometry)
  aiOptimizeFeature.value = {
    featureId: fid,
    name: String(info.name || geometry.name || model?.name || fid),
    canRefine: Boolean(model?.userData?.proceduralModelSource),
    footprintText: `${compactNumber(width) || '—'} × ${compactNumber(depth) || '—'} m`,
  }
  aiOptimizePrefill.value = {
    mode: '',
    instruction: '',
    staged: stagedGenerationEnabled.value !== false,
    imageDataUrl: '',
    imageName: '',
  }
  userMenuOpen.value = false
  aiOptimizeDialogOpen.value = true
}

function closeAiOptimizeDialog() {
  aiOptimizeDialogOpen.value = false
  aiOptimizeFeature.value = null
  aiOptimizePrefill.value = { mode: '', instruction: '', staged: stagedGenerationEnabled.value, imageDataUrl: '', imageName: '' }
}

function updateAiTaskProgress(task, event) {
  const next = Array.isArray(task.progress) ? [...task.progress] : []
  const index = next.findIndex(item => item.stage === event.stage)
  for (let i = 0; i < next.length; i += 1) {
    if (next[i].status === 'active') next[i] = { ...next[i], status: 'done' }
  }
  const entry = {
    stage: event.stage,
    label: event.label || event.stage,
    detail: event.detail || '',
    status: event.status || 'active',
  }
  if (index >= 0) next[index] = entry
  else next.push(entry)
  task.progress = next
}

function safeDisposeModelObject(model) {
  if (!model?.isObject3D) return
  try {
    // 已挂载到场景的模型由引擎管理生命周期，这里只释放未挂载的候选/快照对象。
    if (!model.parent) disposeSandboxObjectResources(model)
  } catch {
    // 释放失败不影响任务队列
  }
}

function disposeAiTaskContextModels(ctx) {
  if (!ctx) return
  if (ctx.candidateModel) {
    const candidate = ctx.candidateModel
    ctx.candidateModel = null
    if (!ctx.candidateDisposed) safeDisposeModelObject(candidate)
    ctx.candidateDisposed = true
  }
  if (ctx.originalClone) {
    const original = ctx.originalClone
    ctx.originalClone = null
    if (!ctx.originalDisposed) safeDisposeModelObject(original)
    ctx.originalDisposed = true
  }
}

function disposeAiTaskContext(ctx) {
  disposeAiTaskContextModels(ctx)
}

function snapshotRefineBaseline(model) {
  const userData = model?.userData || {}
  return {
    source: String(userData.proceduralModelSource || ''),
    parameters: clonePlainData(userData.proceduralModelParameters, []),
    parameterValues: clonePlainData(userData.proceduralModelParameterValues, {}),
    parts: clonePlainData(userData.proceduralModelParts, []),
    environmentBindings: clonePlainData(userData.proceduralModelEnvironmentBindings, []),
    manifest: clonePlainData(userData.proceduralModelCapabilityManifest, null),
    capabilityControlDocument: clonePlainData(userData.proceduralModelCapabilityControlDocument, null),
    config: clonePlainData(userData.proceduralModelConfig, {}),
    geometryDiagnostics: clonePlainData(userData.proceduralModelGeometryDiagnostics, null),
    interactionRadius: Number(userData.interactionRadius) || 4.5,
    worldState: clonePlainData(userData.worldState, {}),
    environmentOverrides: clonePlainData(userData.environmentOverrides, {}),
    footprintPolygon: clonePlainData(userData.sandboxFootprintPolygon, null),
    draftSpec: clonePlainData(userData.proceduralModelDraftSpec, null),
  }
}

function enqueueAiOptimizeTask(payload = {}) {
  const fid = String(payload.featureId || '').trim()
  if (!fid || !engine) return null
  const geometry = engine.getReferenceFeatureGeometry?.(fid)
  if (!geometry?.footprintLocal?.length) {
    featureActionError.value = 'AI 优化失败：找不到该底景建筑的有效占地（底景保持不变）'
    message.value = featureActionError.value
    return null
  }
  const geometrySnapshot = clonePlainData(geometry, null)
  const request = buildReferenceFeatureOptimizeRequest(geometrySnapshot)
  if (!request.footprint) {
    featureActionError.value = 'AI 优化失败：该底景建筑缺少有效占地区域（底景保持不变）'
    message.value = featureActionError.value
    return null
  }
  const mode = payload.mode === 'refine' ? 'refine' : 'recreate'
  const currentModel = findReferenceModelByFeatureId(fid)
  if (mode === 'refine' && !currentModel?.userData?.proceduralModelSource) {
    featureActionError.value = 'AI 优化失败：当前建筑没有可编辑模型，请选择「重做整个模型」'
    message.value = featureActionError.value
    return null
  }
  const info = geometrySnapshot.featureInfo || {}
  const featureName = String(info.name || geometrySnapshot.name || currentModel?.name || fid)
  const footprintMode = request.footprint.mode
  const footprintLocal = request.footprint.points.map(point => ({ x: Number(point.x) || 0, z: Number(point.z) || 0 }))
  const { width, depth } = referenceFootprintSize(geometrySnapshot)
  const inputInstruction = typeof payload.instruction === 'string' ? payload.instruction.trim() : ''
  // 分阶段生成（体块 → 结构 → 材质）只适用于从零重做；局部优化走单次 modify-procedural-object。
  const staged = mode === 'refine' ? false : payload.staged !== false
  const effectiveInstruction = mode === 'refine' ? resolveRefineInstruction(inputInstruction) : inputInstruction

  let prompt = request.prompt
  let generationPrompt = request.generationPrompt
  if (mode === 'recreate' && inputInstruction) {
    prompt = request.prompt + '。设计师补充要求：' + inputInstruction
    generationPrompt = prompt + buildFootprintPromptSuffix(footprintMode, footprintLocal)
  }
  const qcPrompt = mode === 'refine'
    ? request.prompt + '。本次局部优化要求：' + effectiveInstruction
    : prompt

  let originalClone = null
  if (currentModel) {
    try {
      originalClone = cloneSandboxObjectResources(currentModel)
      originalClone.position.set(0, 0, 0)
      originalClone.rotation.set(0, 0, 0)
      originalClone.updateMatrixWorld(true)
    } catch {
      originalClone = null
    }
  }

  const baseline = {
    featureId: fid,
    featureName,
    modelId: currentModel ? String(currentModel.userData?.sandboxModelId || '') : '',
    uuid: currentModel?.uuid || '',
    source: String(currentModel?.userData?.proceduralModelSource || ''),
    position: currentModel ? { x: currentModel.position.x, y: currentModel.position.y, z: currentModel.position.z } : null,
    rotation: currentModel ? { x: currentModel.rotation.x, y: currentModel.rotation.y, z: currentModel.rotation.z } : null,
    geometry: geometrySnapshot,
    prompt: request.prompt,
    footprintMode,
    footprintLocal,
    refine: mode === 'refine' ? snapshotRefineBaseline(currentModel) : null,
  }

  const task = {
    id: 'aitask_' + (++aiTaskSequence) + '_' + Date.now().toString(36),
    featureId: fid,
    featureName,
    mode,
    modeLabel: aiTaskModeLabel(mode),
    instruction: effectiveInstruction,
    inputInstruction,
    staged,
    referenceImageName: payload.referenceImageDataUrl ? (payload.referenceImageName || '参考图') : '',
    createdAt: Date.now(),
    startedAt: 0,
    finishedAt: 0,
    status: 'queued',
    progress: [],
    error: '',
    qcReport: null,
    qcError: '',
    modificationPlan: null,
    planSummary: '',
    regression: null,
    minimized: false,
    baselineModelId: currentModel ? String(currentModel.userData?.sandboxModelId || '') : '',
    footprintPoints: footprintLocal.map(point => ({ x: point.x, z: point.z })),
  }
  const context = {
    taskId: task.id,
    geometry: geometrySnapshot,
    baseline,
    mode,
    staged,
    inputInstruction,
    referenceImageDataUrl: payload.referenceImageDataUrl || '',
    referenceImageName: payload.referenceImageName || '',
    controller: null,
    originalClone,
    originalDisposed: false,
    candidateModel: null,
    candidateDisposed: false,
    running: false,
    cancelled: false,
    qcReport: null,
    prompt: qcPrompt,
    generationPrompt,
  }
  aiTaskContexts.set(task.id, context)
  aiTasks.value = [...aiTasks.value, task]
  pumpAiTaskQueue()
  return task
}

function pumpAiTaskQueue() {
  if (disposed) return
  let runningCount = aiTasks.value.filter(task => task.status === 'running').length
  for (const task of aiTasks.value) {
    if (runningCount >= AI_TASK_MAX_CONCURRENT) break
    if (task.status !== 'queued') continue
    const ctx = aiTaskContexts.get(task.id)
    if (!ctx) continue
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    ctx.controller = controller
    ctx.cancelled = false
    task.status = 'running'
    task.startedAt = Date.now()
    task.finishedAt = 0
    task.error = ''
    task.qcError = ''
    task.progress = []
    task.minimized = false
    runningCount += 1
    void runAiOptimizeTask(task, ctx, controller?.signal || undefined)
  }
}

function fitTaskCandidate(ctx, model) {
  const fit = fitModelToFootprint(model, ctx.baseline.footprintLocal, ctx.baseline.footprintMode)
  if (fit) {
    model.userData.sandboxFootprintFit = { ...(model.userData.sandboxFootprintFit || {}), ...fit }
    model.userData.sandboxFootprintPolygon = {
      mode: ctx.baseline.footprintMode,
      points: ctx.baseline.footprintLocal.map(point => ({ x: point.x, z: point.z })),
    }
  }
  return fit
}

function finalizeTaskCandidate(ctx, model, { source, generator, staged, result, draftSpec, report, parameterValues = null }) {
  const size = ctx.baseline.geometry?.size || {}
  const footprint = {
    mode: ctx.baseline.footprintMode,
    points: ctx.baseline.footprintLocal.map(point => ({ x: point.x, z: point.z })),
  }
  applyReferenceGeneratedModelMetadata(model, {
    source,
    prompt: ctx.prompt,
    geometry: ctx.baseline.geometry,
    featureId: ctx.baseline.featureId,
    featureName: ctx.baseline.featureName,
    generator,
    staged,
    result,
    footprint,
    footprintFit: { mode: footprint.mode, width: Number(size.width) || 0, depth: Number(size.depth) || 0 },
    draftSpec,
    report,
    parameterValues: parameterValues || model.userData?.proceduralModelParameterValues || null,
  })
  fitTaskCandidate(ctx, model)
  return model
}

function recordTaskCandidate(task, ctx, model) {
  if (ctx.candidateModel && ctx.candidateModel !== model) {
    const previous = ctx.candidateModel
    ctx.candidateModel = null
    safeDisposeModelObject(previous)
  }
  ctx.candidateModel = model
  ctx.candidateDisposed = false
}

async function executeTaskModelSource(current, {
  source,
  values,
  definitions = [],
  parts = [],
  environmentBindings,
  modelCapabilityManifest = null,
  capabilityControlDocument = null,
  signal = null,
}) {
  throwIfAborted(signal)
  const previousDocument = capabilityControlDocument || current.userData?.proceduralModelCapabilityControlDocument || null
  const execute = async parameters => {
    const model = await executeProceduralModel(source, {
      timeoutMs: 60000,
      parameters,
      capabilityControlDocument: previousDocument,
    })
    throwIfAborted(signal)
    return model
  }
  let replacement = await execute(values || {})
  const moduleDefinitions = Array.isArray(replacement.userData?.proceduralModelParameters) ? replacement.userData.proceduralModelParameters : []
  const moduleParts = Array.isArray(replacement.userData?.proceduralModelParts) ? replacement.userData.proceduralModelParts : []
  const moduleEnvironmentBindings = Array.isArray(replacement.userData?.proceduralModelEnvironmentBindings)
    ? replacement.userData.proceduralModelEnvironmentBindings : []
  const moduleCapabilityManifest = replacement.userData?.proceduralModelCapabilityManifest
    && typeof replacement.userData.proceduralModelCapabilityManifest === 'object'
    ? replacement.userData.proceduralModelCapabilityManifest : null
  const hasModuleManifest = replacement.userData?.proceduralModelCapabilityManifestSource === 'module'
  const resolvedCapabilityManifest = hasModuleManifest
    ? moduleCapabilityManifest
    : (modelCapabilityManifest && typeof modelCapabilityManifest === 'object'
      ? modelCapabilityManifest
      : (current.userData?.proceduralModelCapabilityManifest || moduleCapabilityManifest || null))
  const manifestCapabilities = resolvedCapabilityManifest?.capabilities && typeof resolvedCapabilityManifest.capabilities === 'object'
    ? resolvedCapabilityManifest.capabilities : {}
  const resolvedDefinitions = Array.isArray(resolvedCapabilityManifest?.parameters)
    ? resolvedCapabilityManifest.parameters
    : (Array.isArray(definitions) && definitions.length ? definitions : moduleDefinitions)
  const resolvedParts = resolveProceduralModelParts({
    moduleParts,
    modulePartsSource: replacement.userData.proceduralModelPartsSource,
    responseParts: parts,
    currentParts: current.userData?.proceduralModelParts,
  })
  const resolvedEnvironmentBindings = Array.isArray(manifestCapabilities.environmentBindings)
    ? manifestCapabilities.environmentBindings
    : (Array.isArray(environmentBindings)
      ? environmentBindings
      : (moduleEnvironmentBindings.length ? moduleEnvironmentBindings : (current.userData?.proceduralModelEnvironmentBindings || [])))
  const finalCapabilityManifest = resolvedCapabilityManifest || {
    version: 1,
    parameters: resolvedDefinitions,
    capabilities: resolvedEnvironmentBindings.length ? { environmentBindings: resolvedEnvironmentBindings } : {},
  }
  const resolvedValues = modelParameterDefaults(resolvedDefinitions, values)
  if (JSON.stringify(resolvedValues) !== JSON.stringify(values || {})) {
    safeDisposeModelObject(replacement)
    replacement = await execute(resolvedValues)
  }
  replacement.userData = {
    ...(replacement.userData || {}),
    proceduralModelSource: source,
    proceduralModelParameters: resolvedDefinitions,
    proceduralModelParts: resolvedParts,
    proceduralModelEnvironmentBindings: resolvedEnvironmentBindings,
    proceduralModelCapabilityManifest: finalCapabilityManifest,
    proceduralModelCapabilityControlDocument: replacement.userData.proceduralModelCapabilityControlDocument
      || createCapabilityControlDocument({ manifest: finalCapabilityManifest, previousDocument }),
    proceduralModelParameterValues: resolvedValues,
    worldState: { ...(current.userData?.worldState || {}) },
    environmentOverrides: { ...(current.userData?.environmentOverrides || {}) },
    proceduralModelConfig: { ...(current.userData?.proceduralModelConfig || {}), updatedAt: new Date().toISOString() },
    interactionRadius: Number(current.userData?.interactionRadius) || 4.5,
    sandboxFootprintPolygon: current.userData?.sandboxFootprintPolygon || replacement.userData.sandboxFootprintPolygon || null,
    proceduralModelDraftSpec: current.userData?.proceduralModelDraftSpec || replacement.userData?.proceduralModelDraftSpec || null,
  }
  replacement.name = current.name || ''
  return replacement
}

async function replaceTaskCandidateFromEdit(task, ctx, current, edit, signal) {
  const replacement = await executeTaskModelSource(current, {
    source: edit.source,
    values: clonePlainData(current.userData?.proceduralModelParameterValues, {}),
    definitions: edit.definitions || [],
    parts: edit.parts || [],
    environmentBindings: edit.environmentBindings,
    modelCapabilityManifest: edit.modelCapabilityManifest,
    capabilityControlDocument: current.userData?.proceduralModelCapabilityControlDocument || null,
    signal,
  })
  throwIfAborted(signal)
  replacement.name = current.name || ctx.baseline.featureName
  replacement.userData.assetName = replacement.userData.assetName || ctx.baseline.featureName
  replacement.userData.proceduralModelDraftSpec = current.userData?.proceduralModelDraftSpec
    || replacement.userData.proceduralModelDraftSpec || null
  fitTaskCandidate(ctx, replacement)
  recordTaskCandidate(task, ctx, replacement)
  return replacement
}

async function runTaskCollisionQualityControl(task, ctx, candidate, signal) {
  let current = candidate
  const reportProgress = event => {
    if (!ctx.cancelled && !signal?.aborted) updateAiTaskProgress(task, event)
  }
  for (let round = 0; round <= 1; round += 1) {
    throwIfAborted(signal)
    reportProgress({
      stage: round === 0 ? 'collision-inspection' : 'collision-reinspection',
      label: round === 0 ? '检查模型碰撞完整性' : '复检模型碰撞声明',
      detail: '检查部件碰撞声明是否能被 Sandbox 物理 Runtime 绑定',
      status: 'active',
    })
    const report = analyzeModelCollisionCompleteness(current)
    current.userData.proceduralModelCollisionAnalysis = report
    if (report.status === 'complete') {
      reportProgress({
        stage: 'collision-inspection',
        label: '模型碰撞完整性检查通过',
        detail: `检查 ${report.summary.componentCount} 个部件，绑定 ${report.summary.boundColliderCount} 个有效碰撞声明`,
        status: 'done',
      })
      return current
    }
    reportProgress({
      stage: round === 0 ? 'collision-inspection' : 'collision-reinspection',
      label: round === 0 ? '检查模型碰撞完整性' : '复检模型碰撞声明',
      detail: `发现 ${report.summary.blockingIssueCount} 项阻断问题、${report.summary.reviewIssueCount} 项待复核问题`,
      status: 'active',
    })
    if (round === 1) {
      reportProgress({
        stage: 'collision-inspection',
        label: '碰撞完整性未通过',
        detail: '自动修复后仍存在未解决的碰撞声明问题；底景保持不变',
        status: 'failed',
      })
      return null
    }
    const response = await fetch(API_BASE + '/assets/ai-image/repair-procedural-collisions', {
      method: 'POST',
      credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
      body: JSON.stringify({
        source: current.userData.proceduralModelSource,
        parameters: current.userData.proceduralModelParameters || [],
        parameterValues: current.userData.proceduralModelParameterValues || {},
        parts: current.userData.proceduralModelParts || [],
        modelCapabilityManifest: current.userData.proceduralModelCapabilityManifest || null,
        collisionReport: report,
        objectType: current.userData.proceduralModelConfig?.objectType || STAGED_MODEL_OBJECT_TYPE,
      }),
      signal: signal || undefined,
    })
    const payload = await response.json().catch(() => ({}))
    throwIfAborted(signal)
    if (!response.ok) throw new Error(payload.message || 'AI 碰撞声明自动补齐失败：HTTP ' + response.status)
    const result = payload.data || payload.result || payload
    if (!result?.generatedCode) throw new Error('AI 碰撞修复没有返回完整模型源码')
    current = await replaceTaskCandidateFromEdit(task, ctx, current, {
      source: result.generatedCode,
      definitions: result.parameters || result.modelParameters || [],
      parts: result.parts || result.modelParts || [],
      environmentBindings: result.environmentBindings,
      modelCapabilityManifest: result.modelCapabilityManifest,
    }, signal)
  }
  return null
}

async function taskInspectOnce(task, ctx, model, { signal, baselineScreenshots = null, referenceImage = '', regression = null, planSummary = '' } = {}) {
  throwIfAborted(signal)
  if (regression && (!Array.isArray(baselineScreenshots) || !baselineScreenshots.length)) {
    throw new Error('缺少修改前基线截图，无法执行视觉回归校验')
  }
  const screenshots = await captureModelViews(THREE, model)
  throwIfAborted(signal)
  let reviewScreenshots = screenshots
  try {
    const sheet = await buildComparisonSheet(screenshots, {
      referenceImageDataUrl: referenceImage || '',
      title: referenceImage ? '视觉质检：参考图 + 渲染视角' : '视觉质检：渲染视角',
    })
    if (sheet) reviewScreenshots = [{ label: 'comparison-sheet', imageDataUrl: sheet }]
  } catch {
    // 退回多张截图
  }
  throwIfAborted(signal)
  let baselinePayload
  if (Array.isArray(baselineScreenshots) && baselineScreenshots.length) {
    try {
      const sheet = await buildComparisonSheet(baselineScreenshots, { title: '修改前基线' })
      if (sheet) baselinePayload = [{ label: 'baseline-comparison-sheet', imageDataUrl: sheet }]
    } catch {
      baselinePayload = baselineScreenshots
    }
  }
  throwIfAborted(signal)
  const response = await fetch(API_BASE + '/assets/ai-image/inspect-procedural-object', {
    method: 'POST',
    credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
    body: JSON.stringify({
      prompt: ctx.prompt,
      objectType: model.userData?.proceduralModelConfig?.objectType || STAGED_MODEL_OBJECT_TYPE,
      referenceImageDataUrl: referenceImage || undefined,
      screenshots: reviewScreenshots,
      geometryDiagnostics: model.userData?.proceduralModelGeometryDiagnostics || null,
      footprint: model.userData?.sandboxFootprintPolygon
        ? {
            mode: model.userData.sandboxFootprintPolygon.mode,
            points: model.userData.sandboxFootprintPolygon.points,
          }
        : undefined,
      baselineScreenshots: baselinePayload,
      ...(model.userData?.proceduralModelBlueprint || model.userData?.proceduralModelDraftSpec
        ? { blueprint: model.userData.proceduralModelBlueprint || model.userData.proceduralModelDraftSpec }
        : {}),
      ...(regression ? { regression, ...(planSummary ? { planSummary } : {}) } : {}),
    }),
    signal: signal || undefined,
  })
  const body = await response.json().catch(() => ({}))
  throwIfAborted(signal)
  if (!response.ok) throw new Error(body.message || 'AI 视觉质量检测失败：HTTP ' + response.status)
  return { report: body.data || body.result || body, screenshots }
}

async function runTaskVisualQualityControl(task, ctx, candidate, signal) {
  let current = candidate
  let screenshots = null
  let baselineScreenshots = null
  let includeReference = Boolean(ctx.referenceImageDataUrl)
  const reportProgress = event => {
    if (!ctx.cancelled && !signal?.aborted) updateAiTaskProgress(task, event)
  }
  try {
    for (let round = 0; round <= 2; round += 1) {
      throwIfAborted(signal)
      reportProgress({
        stage: 'visual-inspection',
        label: round === 0 ? 'AI 视觉质量检测' : `第 ${round} 轮修正后复检`,
        detail: `正在从 Three.js 实际预览采集正面、侧面、顶部和等轴视图${baselineScreenshots ? '，并与修改前的基线对比' : ''}`,
        status: 'active',
      })
      if (!screenshots) {
        screenshots = await captureModelViews(THREE, current)
        throwIfAborted(signal)
      }
      const inspected = await taskInspectOnce(task, ctx, current, {
        signal,
        baselineScreenshots,
        referenceImage: includeReference ? (ctx.referenceImageDataUrl || '') : '',
      })
      screenshots = inspected.screenshots
      const report = inspected.report
      current.userData.proceduralModelVisualQuality = report
      task.qcReport = report
      ctx.qcReport = report
      if (report?.passed === true) {
        reportProgress({
          stage: 'visual-inspection',
          label: '视觉质量检测通过',
          detail: `评分 ${report.score}/100：${report.summary || '未发现需要自动修复的主要视觉问题'}`,
          status: 'done',
        })
        return current
      }
      const actionable = (report?.issues || []).filter(item =>
        ['critical', 'major'].includes(item.severity) && item.repairInstruction,
      )
      if (round === 2 || !actionable.length) {
        reportProgress({
          stage: 'visual-inspection',
          label: '视觉质检未通过，保留人工调整',
          detail: report?.summary || '检测到问题，但没有可安全自动执行的明确修复建议',
          status: 'failed',
        })
        return current
      }
      reportProgress({
        stage: 'visual-repair',
        label: `自动定向修正（${round + 1}/2）`,
        detail: actionable.map(item => item.issue).join('；').slice(0, 500),
        status: 'active',
      })
      const instruction = [
        '这是自动视觉质检后的定向修复。请根据以下可观察问题做最小必要修改，不要整体重建模型，不要修改无关部件，保留模型身份、现有稳定 componentId、参数、能力声明和交互结构。',
        ...actionable.map((item, index) => `${index + 1}. [${item.componentId || '整体模型'}] ${item.issue}。修复要求：${item.repairInstruction}`),
      ].join('\n')
      const response = await fetch(API_BASE + '/assets/ai-image/modify-procedural-object', {
        method: 'POST',
        credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
        body: JSON.stringify({
          source: current.userData.proceduralModelSource,
          parameters: current.userData.proceduralModelParameters || [],
          parameterValues: current.userData.proceduralModelParameterValues || {},
          parts: current.userData.proceduralModelParts || [],
          environmentBindings: current.userData.proceduralModelEnvironmentBindings || [],
          modelCapabilityManifest: current.userData.proceduralModelCapabilityManifest || null,
          geometryDiagnostics: current.userData.proceduralModelGeometryDiagnostics || null,
          selectedPartId: '',
          instruction,
          objectType: current.userData.proceduralModelConfig?.objectType || STAGED_MODEL_OBJECT_TYPE,
        }),
        signal: signal || undefined,
      })
      const repairBody = await response.json().catch(() => ({}))
      throwIfAborted(signal)
      if (!response.ok) throw new Error(repairBody.message || 'AI 自动修正失败：HTTP ' + response.status)
      const result = repairBody.data || repairBody.result || repairBody
      if (!result?.generatedCode) throw new Error('AI 自动修正没有返回完整源码')
      const replacement = await replaceTaskCandidateFromEdit(task, ctx, current, {
        source: result.generatedCode,
        definitions: result.parameters || result.modelParameters || [],
        parts: result.parts || result.modelParts || [],
        environmentBindings: result.environmentBindings,
        modelCapabilityManifest: result.modelCapabilityManifest,
      }, signal)
      current = replacement
      baselineScreenshots = screenshots.map(shot => ({ ...shot }))
      screenshots = null
      includeReference = false
    }
  } catch (error) {
    if (ctx.cancelled || signal?.aborted || isAbortError(error)) throw createAbortError()
    task.qcError = error?.message || '视觉检测服务异常'
    reportProgress({
      stage: 'visual-inspection',
      label: '视觉质检未完成',
      detail: task.qcError,
      status: 'failed',
    })
    return ctx.candidateModel || current
  }
  return current
}

async function runAiOptimizeTask(task, ctx, signal) {
  ctx.running = true
  const reportProgress = event => {
    if (ctx.cancelled || signal?.aborted) return
    updateAiTaskProgress(task, event)
  }
  try {
    throwIfAborted(signal)
    const { baseline, mode, staged } = ctx
    let group = null
    let source = ''
    let generator = ''
    let draftSpec = null
    let report = null
    let result = null

    if (mode === 'refine') {
      const refine = baseline.refine
      // 修改前基线：模型多视角截图 + 结构化部件/材质/尺寸指纹
      let baselineModel = ctx.originalClone || null
      if (!baselineModel && baseline.modelId) {
        const currentRefModel = engine?.getSandboxModel?.(baseline.modelId)
        if (currentRefModel) {
          try {
            baselineModel = cloneSandboxObjectResources(currentRefModel)
            baselineModel.position.set(0, 0, 0)
            baselineModel.rotation.set(0, 0, 0)
            baselineModel.updateMatrixWorld(true)
          } catch {
            baselineModel = null
          }
        }
      }
      let baselineScreenshots = null
      let baselineSnapshot = null
      if (baselineModel) {
        try { baselineScreenshots = await captureModelViews(THREE, baselineModel) } catch { baselineScreenshots = null }
        try { baselineSnapshot = buildModelStructureSnapshot(THREE, baselineModel) } catch { baselineSnapshot = null }
      }
      const knownRefineParts = new Map()
      for (const part of refine.parts || []) {
        if (part && typeof part.id === 'string' && part.id.trim()) knownRefineParts.set(part.id, part)
      }
      for (const id of baselineSnapshot?.partIds || []) {
        if (!knownRefineParts.has(id)) knownRefineParts.set(id, { id, name: id })
      }
      const refineRequestParts = [...knownRefineParts.values()]
      const holder = {
        name: baseline.featureName,
        userData: {
          proceduralModelParameters: refine.parameters,
          proceduralModelParts: refine.parts,
          proceduralModelEnvironmentBindings: refine.environmentBindings,
          proceduralModelCapabilityManifest: refine.manifest,
          proceduralModelCapabilityControlDocument: refine.capabilityControlDocument,
          proceduralModelConfig: refine.config,
          worldState: refine.worldState,
          environmentOverrides: refine.environmentOverrides,
          interactionRadius: refine.interactionRadius,
          sandboxFootprintPolygon: refine.footprintPolygon,
          proceduralModelDraftSpec: refine.draftSpec,
        },
      }
      let retryFeedback = ''
      const maxRefineAttempts = 2
      for (let attempt = 1; attempt <= maxRefineAttempts; attempt += 1) {
        reportProgress({
          stage: 'refine',
          label: attempt === 1 ? '优化当前模型' : '修正优化候选（重试）',
          detail: task.instruction,
          status: 'active',
        })
        const requestInstruction = retryFeedback ? task.instruction + '\n\n' + retryFeedback : task.instruction
        const response = await fetch(API_BASE + '/assets/ai-image/modify-procedural-object', {
          method: 'POST',
          credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
          body: JSON.stringify({
            source: refine.source,
            parameters: refine.parameters,
            parameterValues: refine.parameterValues,
            parts: refineRequestParts,
            environmentBindings: refine.environmentBindings,
            modelCapabilityManifest: refine.manifest,
            geometryDiagnostics: refine.geometryDiagnostics,
            selectedPartId: '',
            instruction: requestInstruction,
            objectType: refine.config?.objectType || STAGED_MODEL_OBJECT_TYPE,
            referenceImageDataUrl: ctx.referenceImageDataUrl || undefined,
            planFirst: true,
          }),
          signal: signal || undefined,
        })
        const body = await response.json().catch(() => ({}))
        throwIfAborted(signal)
        if (!response.ok) throw new Error(body.message || 'AI 优化当前模型失败：HTTP ' + response.status)
        const editResult = body.data || body.result || body
        if (!editResult?.generatedCode) throw new Error(body.message || editResult?.message || 'AI 优化没有返回完整源码')
        const plan = editResult.modificationPlan || null
        if (!plan) throw new Error('AI 未返回结构化修改计划，已回退原模型')
        task.modificationPlan = plan
        task.planSummary = editResult.planSummary || ''
        reportProgress({
          stage: 'refine-plan',
          label: '修改计划已校验',
          detail: (task.planSummary || '').slice(0, 400),
          status: 'done',
        })
        const mergedValues = {
          ...clonePlainData(refine.parameterValues, {}),
          ...(editResult.parameterValues && typeof editResult.parameterValues === 'object' ? editResult.parameterValues : {}),
        }
        const candidate = await executeTaskModelSource(holder, {
          source: editResult.generatedCode,
          values: mergedValues,
          definitions: editResult.parameters || editResult.modelParameters || [],
          parts: editResult.parts || editResult.modelParts || [],
          environmentBindings: editResult.environmentBindings,
          modelCapabilityManifest: editResult.modelCapabilityManifest,
          capabilityControlDocument: refine.capabilityControlDocument,
          signal,
        })
        throwIfAborted(signal)
        const afterSnapshot = buildModelStructureSnapshot(THREE, candidate)
        let scopeProblems = []
        if (baselineSnapshot) {
          try {
            const planProblem = describeModificationPlanProblem(plan, { parts: refineRequestParts })
            if (planProblem) {
              scopeProblems = ['修改计划在当前模型中无效：' + planProblem]
            } else {
              const scope = getModificationScope(plan, refineRequestParts)
              scopeProblems = describeProtectedPartChanges(baselineSnapshot, afterSnapshot, {
                allowedPartIds: [...scope.allowedIds],
              })
            }
          } catch (error) {
            scopeProblems = ['无法校验修改范围：' + (error?.message || '未知错误')]
          }
        }
        const overallProblems = baselineSnapshot ? describeOverallSizeProblems(baselineSnapshot, afterSnapshot) : []
        let visualReport = null
        let visualError = ''
        try {
          const inspected = await taskInspectOnce(task, ctx, candidate, {
            signal,
            baselineScreenshots,
            referenceImage: ctx.referenceImageDataUrl || '',
            regression: {
              instruction: task.instruction,
              expectedVisualChange: plan.expectedVisualChange || '',
              planSummary: task.planSummary || '',
            },
            planSummary: task.planSummary || '',
          })
          visualReport = inspected.report
        } catch (error) {
          if (ctx.cancelled || signal?.aborted || isAbortError(error)) throw createAbortError()
          visualError = error?.message || '视觉回归检测失败'
        }
        const regression = evaluateProceduralEditRegression({
          scopeProblems,
          overallProblems,
          visualReport,
          visualError,
        })
        task.regression = regression
        if (visualReport) {
          task.qcReport = visualReport
          if (candidate.userData) candidate.userData.proceduralModelVisualQuality = visualReport
        }
        if (!regression.ok) {
          safeDisposeModelObject(candidate)
          reportProgress({
            stage: 'refine-regression',
            label: '候选未通过回归校验，已回退原模型',
            detail: (regression.reasons?.join('；') || regression.summary || '').slice(0, 400),
            status: 'failed',
          })
          if (attempt < maxRefineAttempts) {
            retryFeedback = buildRegressionRetryFeedback(regression)
            reportProgress({
              stage: 'refine',
              label: '自动重试优化当前模型',
              detail: '上一次候选已回退：' + (regression.reasons?.[0] || '未通过回归校验'),
              status: 'active',
            })
            continue
          }
          throw new Error(regression.summary || '优化当前模型未通过回归校验，已回退原模型')
        }
        source = editResult.generatedCode
        generator = 'img2threejs-procedural-modified'
        group = candidate
        draftSpec = group.userData?.proceduralModelDraftSpec || refine.draftSpec || null
        finalizeTaskCandidate(ctx, group, {
          source,
          generator,
          staged: false,
          result: null,
          draftSpec,
          report: visualReport,
          parameterValues: group.userData?.proceduralModelParameterValues || refine.parameterValues || {},
        })
        recordTaskCandidate(task, ctx, group)
        reportProgress({
          stage: 'refine',
          label: '候选模型已生成并通过回归校验',
          detail: editResult.changeSummary || '正在检查碰撞与视觉质量',
          status: 'done',
        })
        break
      }
    } else if (staged) {
      const stagedResult = await runStagedModelGeneration({
        prompt: ctx.prompt,
        generationPrompt: ctx.generationPrompt,
        objectType: STAGED_MODEL_OBJECT_TYPE,
        useFootprint: true,
        footprintLocal: { points: baseline.footprintLocal.map(point => ({ ...point })) },
        footprintMode: baseline.footprintMode,
        referenceImage: ctx.referenceImageDataUrl || '',
        onProgress: reportProgress,
        onChat: () => {},
        signal,
      })
      throwIfAborted(signal)
      group = stagedResult.model
      source = stagedResult.source
      generator = 'img2threejs-procedural-staged'
      draftSpec = stagedResult.draftSpec || null
      report = stagedResult.report || null
      finalizeTaskCandidate(ctx, group, { source, generator, staged: true, result: null, draftSpec, report })
      recordTaskCandidate(task, ctx, group)
      task.qcReport = report || null
      if (!report) task.qcError = '分阶段视觉质检未返回报告'
    } else {
      reportProgress({
        stage: 'generate',
        label: '生成完整模型',
        detail: ctx.referenceImageDataUrl
          ? '提交参考资料、补充要求与占地约束，一次性生成完整模型'
          : '根据参考资料与占地约束，一次性生成完整模型',
        status: 'active',
      })
      const generated = await requestProceduralModel({
        prompt: ctx.generationPrompt,
        objectType: STAGED_MODEL_OBJECT_TYPE,
        imageDataUrl: ctx.referenceImageDataUrl || undefined,
        signal,
        onProgress: reportProgress,
      })
      throwIfAborted(signal)
      source = generated.generatedCode
      generator = generated.generationMethod || 'img2threejs-procedural'
      result = generated
      draftSpec = generated.draftSpec || null
      group = await executeProceduralModel(source, {
        timeoutMs: 60000,
        onProgress: event => reportProgress(event),
      })
      throwIfAborted(signal)
      finalizeTaskCandidate(ctx, group, { source, generator, staged: false, result, draftSpec, report: null })
      recordTaskCandidate(task, ctx, group)
      reportProgress({
        stage: 'generate',
        label: '模型已生成',
        detail: '正在检查碰撞完整性与视觉质量',
        status: 'done',
      })
    }

    if (!group) throw new Error('AI 没有返回可用的模型实例')
    if (!group.userData?.proceduralModelSource) throw new Error('生成结果缺少可编辑的程序化源码')

    const collisionReady = await runTaskCollisionQualityControl(task, ctx, group, signal)
    if (!collisionReady) throw new Error('模型碰撞完整性检查未通过，已阻止模型替换底景')
    group = ctx.candidateModel || group
    throwIfAborted(signal)

    if (!staged && mode !== 'refine') {
      group = await runTaskVisualQualityControl(task, ctx, group, signal)
      group = ctx.candidateModel || group
      if (task.qcReport) task.qcError = ''
    } else if (task.qcReport) {
      task.qcError = ''
    }
    if (!group?.userData?.proceduralModelSource) throw new Error('生成结果缺少可编辑的程序化源码')
    task.qcReport = task.qcReport || group.userData?.proceduralModelVisualQuality || null
    throwIfAborted(signal)
    if (ctx.cancelled) throw createAbortError()

    task.status = 'pending'
    task.finishedAt = Date.now()
    task.error = ''
    task.progress = (Array.isArray(task.progress) ? task.progress : []).map(item => (
      item.status === 'active' ? { ...item, status: 'done' } : item
    ))
    message.value = `AI 优化已完成：「${task.featureName}」（${task.modeLabel}），请在「AI 任务」面板查看结果对比后再决定是否应用。`
  } catch (error) {
    if (ctx.cancelled || isAbortError(error) || signal?.aborted) {
      ctx.cancelled = true
      return
    }
    const reason = describeReferenceFeatureAiError(error)
    task.status = 'failed'
    task.finishedAt = Date.now()
    task.error = reason
    const nextProgress = (Array.isArray(task.progress) ? task.progress : []).map(item => (
      item.status === 'active' ? { ...item, status: 'failed', detail: reason } : item
    ))
    if (!nextProgress.some(item => item.status === 'failed')) {
      nextProgress.push({ stage: 'failed', label: 'AI 优化失败', detail: reason, status: 'failed' })
    }
    task.progress = nextProgress
    disposeAiTaskContextModels(ctx)
    message.value = `AI 优化失败：${reason}（底景保持不变）`
  } finally {
    ctx.running = false
    const stillExists = aiTasks.value.some(item => item.id === task.id)
    if (ctx.cancelled || !stillExists) {
      disposeAiTaskContext(ctx)
      aiTaskContexts.delete(task.id)
      if (aiReviewTaskId.value === task.id) closeAiReview()
    }
    pumpAiTaskQueue()
  }
}

function dropAiTask(id, { silent = false, removedLabel = '' } = {}) {
  const task = aiTasks.value.find(item => item.id === id)
  if (!task) return
  if (aiReviewTaskId.value === task.id) closeAiReview()
  const ctx = aiTaskContexts.get(task.id)
  const wasRunning = task.status === 'running' || ctx?.running === true
  const wasQueued = task.status === 'queued'
  aiTasks.value = aiTasks.value.filter(item => item.id !== task.id)
  if (!aiTasks.value.length) aiTasksOpen.value = false
  if (ctx) {
    ctx.cancelled = true
    if (wasRunning) {
      ctx.controller?.abort()
      // 运行中的 Worker / fetch 收尾后由 runAiOptimizeTask 的 finally 释放模型与上下文。
    } else {
      disposeAiTaskContext(ctx)
      aiTaskContexts.delete(task.id)
    }
  }
  if (!silent) {
    if (removedLabel) message.value = `${removedLabel}：${task.featureName}（${task.modeLabel}）`
    else if (wasRunning || wasQueued) message.value = `已取消 AI 任务：${task.featureName}（${task.modeLabel}）`
    else message.value = `已放弃 AI 任务结果：${task.featureName}（${task.modeLabel}）`
  }
  pumpAiTaskQueue()
}

function cancelAiTask(id) {
  dropAiTask(id)
}

function abandonAiTask(id) {
  dropAiTask(id)
}

function removeFailedAiTask(id) {
  dropAiTask(id, { removedLabel: '已移除失败任务' })
}

function toggleAiTaskMinimize(id) {
  const task = aiTasks.value.find(item => item.id === id)
  if (task && task.status === 'running') task.minimized = !task.minimized
}

function retryAiTask(id) {
  const task = aiTasks.value.find(item => item.id === id)
  if (!task || task.status !== 'failed') return
  const oldCtx = aiTaskContexts.get(id)
  const config = {
    featureId: task.featureId,
    mode: task.mode,
    instruction: task.inputInstruction != null ? task.inputInstruction : task.instruction,
    staged: task.staged,
    referenceImageDataUrl: oldCtx?.referenceImageDataUrl || '',
    referenceImageName: oldCtx?.referenceImageName || task.referenceImageName || '',
  }
  const nextTask = enqueueAiOptimizeTask(config)
  if (!nextTask) {
    message.value = '无法重试：' + (featureActionError.value || '建筑资料已不可用')
    return
  }
  aiTasks.value = aiTasks.value.filter(item => item.id !== id)
  disposeAiTaskContext(oldCtx)
  aiTaskContexts.delete(id)
  aiTasksOpen.value = true
  message.value = `已按原配置重新排队：${task.featureName}（${task.modeLabel}）`
  pumpAiTaskQueue()
}

function computeAiTaskConflict(task, ctx) {
  if (!engine) return '场景尚未就绪'
  const geometry = engine.getReferenceFeatureGeometry?.(task.featureId)
  if (!geometry) return '底景中已找不到该建筑'
  const currentId = geometry.overriddenByModelId ? String(geometry.overriddenByModelId) : ''
  const baselineId = ctx?.baseline?.modelId ? String(ctx.baseline.modelId) : ''
  if (baselineId && currentId && currentId !== baselineId) return '该建筑已被其他模型覆盖或重新生成'
  const currentModel = currentId ? engine.getSandboxModel?.(currentId) : findReferenceModelByFeatureId(task.featureId)
  return describeModelTaskConflict({ ...(ctx?.baseline || {}), featureId: task.featureId }, currentModel)
}

function openAiReview(taskId = '') {
  const task = aiTasks.value.find(item => item.id === taskId)
  const ctx = task ? aiTaskContexts.get(taskId) : null
  if (!task || !ctx?.candidateModel) {
    message.value = 'AI 任务结果尚未就绪或已失效'
    return
  }
  aiReviewTaskId.value = taskId
  aiReviewOriginalModel.value = ctx.originalClone || null
  aiReviewCandidateModel.value = ctx.candidateModel
  aiReviewConflict.value = computeAiTaskConflict(task, ctx)
  aiReviewApplyError.value = ''
  aiReviewApplying.value = false
}

function closeAiReview() {
  aiReviewTaskId.value = ''
  aiReviewOriginalModel.value = null
  aiReviewCandidateModel.value = null
  aiReviewConflict.value = ''
  aiReviewApplyError.value = ''
  aiReviewApplying.value = false
}

async function applyAiReview() {
  const task = aiReviewTask.value
  const ctx = task ? aiTaskContexts.get(task.id) : null
  if (!task || !ctx?.candidateModel) {
    aiReviewApplyError.value = '结果已失效，请放弃后重新生成'
    return
  }
  if (aiReviewApplying.value) return
  aiReviewApplyError.value = ''
  const latestConflict = computeAiTaskConflict(task, ctx)
  if (latestConflict && latestConflict !== aiReviewConflict.value) {
    aiReviewConflict.value = latestConflict
    aiReviewApplyError.value = '检测到新的冲突，请确认覆盖后再次点击应用'
    return
  }
  aiReviewApplying.value = true
  try {
    const geometry = engine?.getReferenceFeatureGeometry?.(task.featureId)
    if (!geometry) throw new Error('底景建筑不存在或已被移除')
    const candidate = ctx.candidateModel
    const attached = engine.attachModelToReferenceFeature(task.featureId, candidate, {
      mode: 'ai',
      align: true,
      footprintMode: ctx.baseline.footprintMode || 'area',
      name: ctx.baseline.featureName + '（AI 优化）',
      featureName: ctx.baseline.featureName,
      prompt: ctx.prompt,
    })
    // 候选模型已交给场景，脱离任务上下文生命周期。
    ctx.candidateModel = null
    ctx.candidateDisposed = true
    ctx.cancelled = true
    const model = attached?.id ? engine.getSandboxModel(attached.id) : null
    if (model) {
      objectsById.set(attached.id, model)
      selected = model
      if (attached.alignment) {
        model.userData.sandboxFootprintFit = { ...(model.userData.sandboxFootprintFit || {}), ...attached.alignment }
      }
    }
    selectedSceneFeature.value = null
    featureActionError.value = ''
    managementMode.value = 'model'
    precisionModeActive.value = false
    syncObjects()
    saveStatus.value = '未保存 · 已应用 AI 模型'
    message.value = `AI 模型已应用到「${ctx.baseline.featureName}」（位置/朝向/占地/高度已对齐）。尚未自动保存，请点击顶栏「保存」写入存档。`
    const taskId = task.id
    closeAiReview()
    aiTasks.value = aiTasks.value.filter(item => item.id !== taskId)
    if (!aiTasks.value.length) aiTasksOpen.value = false
    const finishedCtx = aiTaskContexts.get(taskId)
    aiTaskContexts.delete(taskId)
    disposeAiTaskContext(finishedCtx)
    pumpAiTaskQueue()
  } catch (error) {
    const reason = describeReferenceFeatureAiError(error)
    aiReviewApplyError.value = '应用失败：' + reason + '（当前场景保持不变）'
    message.value = aiReviewApplyError.value
  } finally {
    aiReviewApplying.value = false
  }
}

function reopenAiOptimizeFromReview() {
  const task = aiReviewTask.value
  if (!task) return
  const ctx = aiTaskContexts.get(task.id)
  const prefill = {
    mode: task.mode,
    instruction: task.inputInstruction != null ? task.inputInstruction : '',
    staged: task.staged,
    imageDataUrl: ctx?.referenceImageDataUrl || '',
    imageName: ctx?.referenceImageName || task.referenceImageName || '',
  }
  closeAiReview()
  dropAiTask(task.id, { silent: true })
  openAiOptimizeDialog(task.featureId)
  if (aiOptimizeDialogOpen.value) {
    aiOptimizePrefill.value = prefill
  }
}

function onAiOptimizeDialogStart(payload) {
  const task = enqueueAiOptimizeTask(payload)
  if (!task) return
  if (payload.mode !== 'refine') stagedGenerationEnabled.value = payload.staged !== false
  closeAiOptimizeDialog()
  aiTasksOpen.value = true
  message.value = `已开始 AI 优化任务：「${task.featureName}」（${task.modeLabel}${task.staged ? ' · 分阶段生成' : ''}），可在后台继续编辑其他内容。`
}

function onAiOptimizeDialogCancel() {
  closeAiOptimizeDialog()
}

const HUMANOID_PROMPT_SUFFIX = '。必须生成一个标准人形角色（humanoid）：头部、脖子、躯干、左右上臂与前臂、双手、左右大腿与小腿、双脚齐全；比例约 7 头身，肩宽约身高 1/4，双脚落在 y=0 基准面，正面朝向 +Z。各身体部位请使用独立命名的子网格或子分组：head、torso、left-arm、right-arm、left-leg、right-leg、left-foot、right-foot（命名用于绑定行走/跳跃动作）。使用 Three.js 几何体与材质，颜色分明，避免全黑或全反射材质；不要生成地面、底座、场景、文字或相机。'

// 请求一次角色生成源码；流式事件与原有实现保持一致。
async function requestGeneratedCharacterCode(promptText) {
  const response = await fetch(API_BASE + '/assets/ai-image/generate-procedural-object-stream', {
    method: 'POST',
    credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
    body: JSON.stringify({
      prompt: promptText,
      objectType: '第三人称玩家角色',
      visualStyle: 'stylized',
    }),
  })
  if (!response.ok || !response.body) {
    const payload = await response.json().catch(() => ({}))
    throw new Error(payload.message || 'AI 角色生成失败：HTTP ' + response.status)
  }
  let buffer = ''
  let result = null
  let completed = false
  const decoder = new TextDecoder()
  const processEvent = event => {
    if (!event || typeof event.type !== 'string') return
    if (event.type === 'single') result = event.result
    else if (event.type === 'error') throw new Error(event.message || 'AI 角色生成失败')
    else if (event.type === 'complete') completed = true
  }
  const reader = response.body.getReader()
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line) processEvent(JSON.parse(line))
    }
  }
  buffer += decoder.decode()
  if (buffer.trim()) processEvent(JSON.parse(buffer.trim()))
  if (!completed || !result?.generatedCode) throw new Error('AI 角色生成事件流提前结束，未收到完整模型源码')
  return result.generatedCode
}

async function generateAiPlayerCharacter() {
  const prompt = characterPrompt.value.trim()
  if (!prompt || characterBusy.value) return
  if (!engine?.setPlayerCharacterModel) {
    message.value = '当前场景不支持角色替换'
    return
  }
  characterBusy.value = true
  message.value = '正在通过 AI 生成角色模型…'
  // 立刻打开角色编辑工作台：生成进度直接显示在对话/进度卡里
  editorOpen.value = true
  editorMode.value = 'character'
  isDraftModel.value = false
  editingModel.value = null
  editHistory.value = []
  editError.value = ''
  modelChatMessages.value = []
  generationProgress.value = [{
    stage: 'character',
    label: '正在生成角色模型',
    detail: 'AI 正在生成完整的人形角色源码',
    status: 'active',
  }]
  appendModelChat('user', prompt, { type: 'stage' })
  try {
    let model = null
    let analysis = null
    let characterSource = ''
    // 最多两次：首轮失败后把具体失败指标作为纠正提示再生成一次。
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) {
        message.value = '生成结果不像人形（' + analysis.reasons.join('；') + '），正在自动重试…'
        updateGenerationProgress({
          stage: 'character-retry',
          label: `人形检查未通过，自动重试（${attempt + 1}/2）`,
          detail: analysis.reasons.join('；').slice(0, 300),
          status: 'active',
        })
      }
      const promptText = attempt === 0
        ? prompt + HUMANOID_PROMPT_SUFFIX
        : prompt + HUMANOID_PROMPT_SUFFIX + buildHumanoidRetryPrompt(analysis)
      message.value = '正在请求 AI 生成角色源码…'
      updateGenerationProgress({ stage: 'character-request', label: '请求角色生成', detail: '提交角色描述与人形约束', status: 'active' })
      const generatedCode = await requestGeneratedCharacterCode(promptText)
      message.value = 'AI 已返回模型源码，正在隔离 Worker 中构建…'
      updateGenerationProgress({ stage: 'character-build', label: '构建角色模型', detail: '隔离 Worker 中执行生成源码', status: 'active' })
      model = await executeProceduralModel(generatedCode, { timeoutMs: 60000 })
      characterSource = generatedCode
      updateGenerationProgress({ stage: 'character-humanoid', label: '人形检查', detail: '检查头/躯干/四肢比例与完整性', status: 'active' })
      analysis = analyzeHumanoidModel(THREE, model)
      if (analysis.humanoid) break
    }
    if (!analysis?.humanoid) {
      const reason = '两次生成的结果都不像人形（' + (analysis?.reasons?.join('；') || '未知原因') + '），已取消应用。请换一种描述再试，例如“一个站立的人形角色，身高约 2 米，穿蓝色上衣”。'
      message.value = reason
      editError.value = reason
      generationProgress.value = generationProgress.value.map(item => item.status === 'active'
        ? { ...item, status: 'failed' } : item)
      appendModelChat('assistant', reason, { type: 'stage' })
      return
    }
    generationProgress.value = generationProgress.value.map(item => item.status === 'active' ? { ...item, status: 'done' } : item)
    appendModelChat('assistant', '人形检查通过。可在左侧预览、右侧对话继续调整；保存后应用到玩家。', { type: 'stage' })
    // 角色也进入和模型一样的编辑工作台：先建好可编辑草稿，再做视觉质检（含自动修正）
    model.name = 'AI 玩家角色'
    model.userData.proceduralModelSource = characterSource
    model.userData.proceduralModelConfig = {
      protocol: 'threejs-procedural-v1',
      generator: 'img2threejs-procedural-character',
      objectType: '第三人称玩家角色',
      visualStyle: 'stylized',
      prompt,
      generatedAt: new Date().toISOString(),
    }
    model.userData.proceduralModelParameterValues = modelParameterDefaults(model.userData.proceduralModelParameters || [])
    model.userData.proceduralModelParts = Array.isArray(model.userData.proceduralModelParts) ? model.userData.proceduralModelParts : []
    model.userData.proceduralModelEnvironmentBindings = Array.isArray(model.userData.proceduralModelEnvironmentBindings)
      ? model.userData.proceduralModelEnvironmentBindings : []
    model.userData.proceduralModelCapabilityManifest = model.userData.proceduralModelCapabilityManifest
      && typeof model.userData.proceduralModelCapabilityManifest === 'object'
      ? model.userData.proceduralModelCapabilityManifest
      : { version: 1, parameters: model.userData.proceduralModelParameters, capabilities: {} }
    editingModel.value = model
    isDraftModel.value = true
    await nextTick()
    message.value = 'AI 角色已生成，正在做视觉质检…'
    const characterReport = await runModelVisualQualityControl(prompt, { includeReferenceImage: false })
    const finalAnalysis = analyzeHumanoidModel(THREE, editingModel.value || model)
    if (!finalAnalysis.humanoid) {
      appendModelChat('assistant', '视觉修正后的人形检查未通过：' + (finalAnalysis.reasons?.join('；') || '未知原因'), { type: 'stage' })
      message.value = '角色已生成，但视觉修正后不像人形；请继续对话调整，或关闭放弃。'
    } else {
      message.value = characterReport?.passed === true
        ? 'AI 角色已生成并通过人形与视觉检查；可在编辑页继续调整，保存后应用到玩家。'
        : 'AI 角色已生成并通过人形检查；视觉质检仍有提示，可在编辑页继续调整，保存后应用到玩家。'
    }
  } catch (error) {
    message.value = 'AI 角色生成失败：' + (error?.message || '未知错误')
    editError.value = message.value
    generationProgress.value = generationProgress.value.map(item => item.status === 'active'
      ? { ...item, status: 'failed' } : item)
    appendModelChat('assistant', message.value, { type: 'stage' })
  } finally {
    characterBusy.value = false
  }
}

async function importPlayerCharacter(input) {
  const fromEvent = input && typeof input === 'object' && 'target' in input
  const file = fromEvent ? input.target?.files?.[0] : (input && typeof input.name === 'string' ? input : null)
  if (!file || characterBusy.value) return
  if (!/\.glb$/i.test(file.name)) {
    message.value = '当前仅支持单文件 GLB 导入；含外部依赖的 glTF 暂不支持'
    if (fromEvent && input.target) input.target.value = ''
    return
  }
  characterBusy.value = true
  const objectUrl = URL.createObjectURL(file)
  try {
    const info = await engine.loadPlayerCharacter(objectUrl, { assetId: 'glb:' + file.name, source: 'glb' })
    savePlayerCharacterToStorage({ silent: true })
    message.value = `GLB 角色已加载：高度 ${info.dimensions?.height?.toFixed(2) || '—'}，碰撞半径 ${info.dimensions?.colliderRadius?.toFixed(2) || '—'}。已单独保存人物模型，刷新后自动恢复。`
  } catch (error) {
    message.value = 'GLB 角色导入失败：' + (error?.message || '未知错误')
  } finally {
    URL.revokeObjectURL(objectUrl)
    characterBusy.value = false
    if (fromEvent && input.target) input.target.value = ''
  }
}


function handleCapabilityChange(payload) {
  const model = editingModel.value
  if (!model || !payload?.capabilityId || !payload?.targetPartId) return
  const document = model.userData.proceduralModelCapabilityControlDocument
    || createCapabilityControlDocument({ manifest: model.userData.proceduralModelCapabilityManifest })
  const scope = { targetType: 'part', targetId: String(payload.targetPartId) }
  const overrides = [...(document.overrides || [])]
  const index = overrides.findIndex(record =>
    record?.capabilityId === payload.capabilityId &&
    record.scope?.targetType === scope.targetType &&
    String(record.scope?.targetId || '') === scope.targetId)
  const nextOverride = {
    capabilityId: payload.capabilityId,
    scope,
    action: 'set',
    value: { blocksMovement: Boolean(payload.blocksMovement) },
    updatedAt: new Date().toISOString(),
  }
  if (index >= 0) overrides[index] = nextOverride
  else overrides.push(nextOverride)
  model.userData.proceduralModelCapabilityControlDocument = {
    ...document,
    overrides,
  }
  const updated = isDraftModel.value ? true : engine?.refreshSandboxModelSpatial?.(model)
  message.value = payload.blocksMovement
    ? '已启用该部件的玩家移动阻挡'
    : '已关闭该部件的玩家移动阻挡'
  if (updated === undefined) message.value += '（碰撞 Runtime 刷新接口不可用）'
  saveStatus.value = '能力已调整，记得保存沙盒'
}

function loadModelChatHistory(model) {
  const history = Array.isArray(model?.userData?.proceduralModelChatHistory)
    ? model.userData.proceduralModelChatHistory : []
  modelChatMessages.value = history.map(item => ({ ...item }))
}

function persistModelChatHistory(model = editingModel.value) {
  if (!model) return
  model.userData.proceduralModelChatHistory = modelChatMessages.value.map(item => ({ ...item }))
}

function appendModelChat(role, text, meta = {}) {
  const entry = {
    id: 'msg_' + Date.now().toString(36) + '_' + modelChatMessages.value.length,
    role,
    text,
    at: new Date().toISOString(),
    ...meta,
  }
  modelChatMessages.value = [...modelChatMessages.value, entry]
  if (modelChatMessages.value.length > 200) {
    modelChatMessages.value = modelChatMessages.value.slice(-200)
  }
  persistModelChatHistory()
}

function openModelEditor(payload) {
  let model = payload?.id ? engine?.getSandboxModel(payload.id) : selected
  if (getSandboxModelGlbRef(model)) {
    glbEditingModel.value = model
    glbEditorOpen.value = true
    glbEditorError.value = ''
    glbEditorBusy.value = false
    if (managementMode.value !== 'chunks' && !placement.value.active) managementMode.value = 'model'
    return
  }
  // 参考树默认由 InstancedMesh 代理渲染（逻辑模型无网格，源码按需生成）；打开编辑器前物化为完整网格模型。
  if (model?.userData?.referenceTreeProxy) {
    const materialized = engine?.materializeReferenceAutoModel?.(model.userData.sandboxModelId)
    if (materialized?.model) {
      model = materialized.model
      selected = model
      objectsById.set(model.userData.sandboxModelId, model)
      syncObjects()
    }
  }
  if (!model?.userData?.proceduralModelSource) {
    message.value = '该模型没有可编辑的 AI 程序化源码'
    return
  }
  editingModel.value = model
  loadModelChatHistory(model)
  if (!modelChatMessages.value.length) {
    appendModelChat('assistant', '已打开模型编辑，可以继续对话调整，或修改左侧参数与组件结构。', { type: 'stage' })
  }
  editorOpen.value = true
  editorMode.value = 'edit'
  isDraftModel.value = false
  editHistory.value = []
  editError.value = ''
}

function closeGlbEditor() {
  if (glbEditorBusy.value) return
  glbEditorOpen.value = false
  glbEditingModel.value = null
  glbEditorError.value = ''
}

function saveGlbEditor(payload = {}) {
  const model = glbEditingModel.value
  if (!model || glbEditorBusy.value) return
  const id = model.userData?.sandboxModelId
  try {
    applySandboxGlbEditsToModel(model, payload?.edits || null)
    if (id) engine?.refreshSandboxModelPresentation?.(id)
    else engine?.refreshSandboxModelSpatial?.(model)
    const persisted = saveSandbox()
    glbEditorOpen.value = false
    glbEditingModel.value = null
    glbEditorError.value = ''
    syncObjects()
    message.value = persisted
      ? 'GLB 模型修改已保存到沙盒存档'
      : 'GLB 模型修改已应用到当前沙盒，但存档失败；请检查存储空间后重试保存'
  } catch (error) {
    glbEditorError.value = error?.message || 'GLB 模型修改保存失败'
    message.value = 'GLB 模型修改保存失败：' + glbEditorError.value
  }
}

function closeModelEditor() {
  const wasCharacter = editorMode.value === 'character'
  editorOpen.value = false
  editingModel.value = null
  if (wasCharacter) {
    isDraftModel.value = false
    message.value = '已关闭角色编辑，未应用到玩家'
    return
  }
  if (isDraftModel.value) {
    isDraftModel.value = false
    message.value = '已取消创建，模型未加入沙盒'
  }
}

function saveEditorModel() {
  const model = editingModel.value
  if (!model) return
  // 角色草稿：保存即应用到玩家角色并单独存档
  if (editorMode.value === 'character') {
    const analysis = analyzeHumanoidModel(THREE, model)
    if (!analysis.humanoid) {
      message.value = '角色当前不像人形（' + (analysis.reasons?.join('；') || '未知原因') + '），已阻止应用。请继续对话调整。'
      return
    }
    const info = engine.setPlayerCharacterModel(model, [], {
      assetId: 'ai-character-' + Date.now().toString(36),
      targetHeight: 2.25,
      source: 'ai-procedural',
      prompt: model.userData.proceduralModelConfig?.prompt || characterPrompt.value,
    })
    savePlayerCharacterToStorage({ silent: true })
    editorOpen.value = false
    editingModel.value = null
    isDraftModel.value = false
    message.value = `AI 角色已应用到玩家：高度 ${info.dimensions?.height?.toFixed(2) || '—'}，碰撞半径 ${info.dimensions?.colliderRadius?.toFixed(2) || '—'}。已单独保存人物模型，刷新后自动恢复。`
    return
  }
  if (isDraftModel.value) {
    const collisionReport = analyzeModelCollisionCompleteness(model)
    model.userData.proceduralModelCollisionAnalysis = collisionReport
    if (collisionReport.status !== 'complete') {
      message.value = '碰撞完整性检查未通过，模型不能加入沙盒。请先补齐 required 部件的 Collider，并明确所有部件的 collisionPolicy。'
      return
    }
  }
  const wasDraft = isDraftModel.value
  if (wasDraft) {
    const name = model.userData?.assetName || model.name || 'AI 程序化模型'
    model.name = name + ' ' + (objects.value.length + 1)
    const started = engine?.beginSandboxModelPlacement?.(model)
    if (!started) {
      message.value = '无法启动模型选址，请确认当前处于室外沙盒且模型未被挂载。'
      return
    }
    isDraftModel.value = false
    aiPrompt.value = ''
    referenceImageDataUrl.value = ''
    referenceImageName.value = ''
    editorOpen.value = false
    editingModel.value = null
    message.value = '模型已生成，尚未加入存档。请从沙盒全貌逐级选择区域并确认落位。'
    return
  }
  const persisted = saveSandbox()
  if (!persisted) {
    message.value = wasDraft
      ? '模型已加入当前沙盒，但存档失败；请检查存储空间后重试保存'
      : '模型修改已应用到当前沙盒，但存档失败；请检查存储空间后重试保存'
    return
  }
  editorOpen.value = false
  editingModel.value = null
  message.value = wasDraft ? '模型已加入沙盒并保存存档' : '模型修改已保存到沙盒存档'
}
function modelParameterDefaults(definitions, existing = {}) {
  const values = { ...(existing || {}) }
  for (const item of definitions || []) {
    if (item?.id && values[item.id] === undefined && item.default !== undefined) values[item.id] = item.default
  }
  return values
}
async function replaceEditedModel(source, values, definitions, parts, summary = '模型已更新', recordHistory = true, environmentBindings = null, modelCapabilityManifest = null, capabilityControlDocument = null, options = {}) {
  const current = editingModel.value
  if (!current) throw new Error('当前没有正在编辑的模型')
  const id = current.userData.sandboxModelId
  const previousCapabilityControlDocument = capabilityControlDocument
    || current.userData.proceduralModelCapabilityControlDocument || null
  const explicitValues = options?.explicitValues && typeof options.explicitValues === 'object'
    ? options.explicitValues
    : {}
  const resultLike = {
    generatedCode: source,
    parameters: Array.isArray(definitions) ? definitions : [],
    parts: Array.isArray(parts) ? parts : [],
    environmentBindings: Array.isArray(environmentBindings) ? environmentBindings : undefined,
    modelCapabilityManifest: modelCapabilityManifest && typeof modelCapabilityManifest === 'object'
      ? modelCapabilityManifest
      : null,
  }
  const built = await executeEditedProceduralModel({
    source,
    result: resultLike,
    currentUserData: current.userData,
    previousDefinitions: current.userData.proceduralModelParameters || [],
    previousValues: current.userData.proceduralModelParameterValues || {},
    explicitValues,
    resetToDefaults: options?.resetToDefaults === true,
    capabilityControlDocument: previousCapabilityControlDocument,
    executeSource: executeProceduralModel,
    timeoutMs: 60000,
  })
  let replacement = built.replacement
  const resolvedDefinitions = built.definitions
  const resolvedParts = built.parts
  const resolvedEnvironmentBindings = built.environmentBindings
  const finalCapabilityManifest = built.manifest || {
    version: 1,
    parameters: resolvedDefinitions,
    capabilities: resolvedEnvironmentBindings.length ? { environmentBindings: resolvedEnvironmentBindings } : {},
  }
  const resolvedValues = built.values
  replacement.userData = {
    ...(replacement.userData || {}),
    proceduralModelSource: source,
    proceduralModelParameters: resolvedDefinitions,
    proceduralModelParts: resolvedParts,
    proceduralModelEnvironmentBindings: resolvedEnvironmentBindings,
    proceduralModelCapabilityManifest: finalCapabilityManifest,
    proceduralModelCapabilityControlDocument: replacement.userData?.proceduralModelCapabilityControlDocument
      || createCapabilityControlDocument({ manifest: finalCapabilityManifest, previousDocument: previousCapabilityControlDocument }),
    proceduralModelParameterValues: resolvedValues,
    worldState: { ...(current.userData.worldState || {}) },
    environmentOverrides: { ...(current.userData.environmentOverrides || {}) },
    proceduralModelConfig: { ...(current.userData.proceduralModelConfig || {}), updatedAt: new Date().toISOString() },
    interactionRadius: Number(current.userData.interactionRadius) || 4.5,
    proceduralModelChatHistory: modelChatMessages.value.map(item => ({ ...item })),
    sandboxFootprintPolygon: current.userData.sandboxFootprintPolygon || replacement.userData.sandboxFootprintPolygon || null,
    proceduralModelDraftSpec: current.userData.proceduralModelDraftSpec || replacement.userData.proceduralModelDraftSpec || null,
    proceduralModelBlueprint: current.userData.proceduralModelBlueprint || replacement.userData.proceduralModelBlueprint || current.userData.proceduralModelDraftSpec || null,
  }
  replacement.name = current.name
  let finalSummary = summary
  let beforeState = null
  if (isDraftModel.value) {
    replacement.position.copy(current.position)
    replacement.quaternion.copy(current.quaternion)
    replacement.scale.copy(current.scale)
    replacement.updateMatrixWorld(true)
  } else {
    beforeState = options?.beforeState || engine?.captureSandboxModelVerificationState?.(id) || null
    const verificationMode = options?.verificationMode === 'restore'
      ? 'restore'
      : (options?.verificationMode === 'sync-only' ? 'sync-only' : 'edit')
    const outcome = engine.replaceSandboxModelVerified(id, replacement, {
      name: current.name,
      instruction: typeof options?.instruction === 'string' ? options.instruction : summary,
      changeSummary: summary,
      expected: options?.expected || null,
      verificationMode,
      targetState: options?.targetState || null,
      compareTransform: options?.compareTransform === true,
      beforeState,
    })
    if (!outcome?.ok) {
      const error = new Error(outcome?.error || '模型替换后验收失败，原模型已恢复')
      error.verification = outcome?.verification || null
      throw error
    }
    if (outcome.status === 'pending') finalSummary = summary + '（待视觉验收）'
  }
  if (recordHistory) {
    editHistory.value.push({
      source: current.userData.proceduralModelSource,
      values: { ...(current.userData.proceduralModelParameterValues || {}) },
      definitions: current.userData.proceduralModelParameters || [],
      parts: current.userData.proceduralModelParts || [],
      environmentBindings: current.userData.proceduralModelEnvironmentBindings || [],
      modelCapabilityManifest: current.userData.proceduralModelCapabilityManifest || null,
      capabilityControlDocument: current.userData.proceduralModelCapabilityControlDocument || null,
      modelState: beforeState?.model || null,
    })
    if (editHistory.value.length > 10) editHistory.value.shift()
  }
  if (id) {
    const committed = engine?.getSandboxModel?.(id) || replacement
    objectsById.set(id, committed)
    selected = committed
    replacement = committed
  }
  editingModel.value = replacement
  syncObjects()
  message.value = finalSummary
}
function captureModelEditSnapshot(model) {
  const id = model?.userData?.sandboxModelId
  const beforeState = !isDraftModel.value && id && engine?.captureSandboxModelVerificationState
    ? engine.captureSandboxModelVerificationState(id)
    : null
  return {
    source: String(model.userData.proceduralModelSource || ''),
    values: { ...(model.userData.proceduralModelParameterValues || {}) },
    definitions: clonePlainData(model.userData.proceduralModelParameters, []),
    parts: clonePlainData(model.userData.proceduralModelParts, []),
    environmentBindings: clonePlainData(model.userData.proceduralModelEnvironmentBindings, []),
    modelCapabilityManifest: clonePlainData(model.userData.proceduralModelCapabilityManifest, null),
    capabilityControlDocument: clonePlainData(model.userData.proceduralModelCapabilityControlDocument, null),
    modelState: beforeState?.model || null,
    blueprint: clonePlainData(model.userData.proceduralModelBlueprint || model.userData.proceduralModelDraftSpec, null),
    prompt: model.userData.proceduralModelConfig?.prompt || '',
    objectType: model.userData.proceduralModelConfig?.objectType || '独立 3D 模型',
  }
}

async function restoreModelEditSnapshot(snapshot) {
  await replaceEditedModel(
    snapshot.source,
    snapshot.values,
    snapshot.definitions,
    snapshot.parts,
    '已回退到修改前模型',
    false,
    snapshot.environmentBindings,
    snapshot.modelCapabilityManifest,
    snapshot.capabilityControlDocument,
    {
      verificationMode: snapshot.modelState ? 'restore' : 'sync-only',
      targetState: snapshot.modelState || null,
      instruction: '',
      explicitValues: { ...(snapshot.values || {}) },
    },
  )
}

async function inspectModelEditVisualRegression({
  model,
  originalSnapshot,
  plan,
  planSummary,
  instruction,
  referenceImageDataUrl,
  baselineScreenshots,
}) {
  if (!Array.isArray(baselineScreenshots) || baselineScreenshots.length < 3) {
    throw new Error('无法采集修改前多视角基线截图')
  }
  await nextTick()
  const afterScreenshots = await proceduralModelEditorRef.value?.captureVisualViews?.()
  if (!Array.isArray(afterScreenshots) || afterScreenshots.length < 3) {
    throw new Error('无法采集修改后多视角截图')
  }
  let reviewScreenshots = afterScreenshots
  let baselinePayload = baselineScreenshots
  try {
    const afterSheet = await buildComparisonSheet(afterScreenshots, { title: '修改后渲染视角' })
    if (afterSheet) reviewScreenshots = [{ label: 'after-comparison-sheet', imageDataUrl: afterSheet }]
    const beforeSheet = await buildComparisonSheet(baselineScreenshots, { title: '修改前基线' })
    if (beforeSheet) baselinePayload = [{ label: 'baseline-comparison-sheet', imageDataUrl: beforeSheet }]
  } catch {
    // 退回多张原始截图
  }
  const response = await fetch(API_BASE + '/assets/ai-image/inspect-procedural-object', {
    method: 'POST',
    credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
    body: JSON.stringify({
      prompt: originalSnapshot.prompt || instruction || '',
      objectType: model.userData?.proceduralModelConfig?.objectType || originalSnapshot.objectType,
      referenceImageDataUrl: referenceImageDataUrl || undefined,
      screenshots: reviewScreenshots,
      geometryDiagnostics: model.userData?.proceduralModelGeometryDiagnostics || null,
      footprint: model.userData?.sandboxFootprintPolygon
        ? { mode: model.userData.sandboxFootprintPolygon.mode, points: model.userData.sandboxFootprintPolygon.points }
        : undefined,
      baselineScreenshots: baselinePayload,
      ...(originalSnapshot.blueprint ? { blueprint: originalSnapshot.blueprint } : {}),
      regression: {
        instruction: instruction || originalSnapshot.prompt || '',
        expectedVisualChange: plan?.expectedVisualChange || '',
        planSummary: planSummary || '',
      },
    }),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.message || '视觉回归检测失败：HTTP ' + response.status)
  return { report: body.data || body.result || body, afterScreenshots }
}

async function handleModelEdit(payload) {
  const current = editingModel.value
  if (!current || editBusy.value) return
  editBusy.value = true
  editError.value = ''
  const original = captureModelEditSnapshot(current)
  appendModelChat('user', payload?.instruction || '（参数调整）', {
    selectedPartId: payload?.selectedPartId || '',
    selectedPartName: payload?.selectedPartName || '',
    referenceImage: Boolean(payload?.referenceImageDataUrl),
  })
  // 修改前的多角度截图 + 结构化指纹作为回归基线
  let baselineScreenshots = null
  try {
    baselineScreenshots = await proceduralModelEditorRef.value?.captureVisualViews?.()
  } catch {
    baselineScreenshots = null
  }
  const baselineSnapshot = buildModelStructureSnapshot(THREE, current)
  const knownOriginalParts = new Map()
  for (const part of original.parts || []) {
    if (part && typeof part.id === 'string' && part.id.trim()) knownOriginalParts.set(part.id, part)
  }
  for (const id of baselineSnapshot.partIds) {
    if (!knownOriginalParts.has(id)) knownOriginalParts.set(id, { id, name: id })
  }
  const requestParts = [...knownOriginalParts.values()]
  let retryFeedback = ''
  const maxAttempts = 2
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const userInstruction = payload?.instruction || ''
      const requestInstruction = retryFeedback ? userInstruction + '\n\n' + retryFeedback : userInstruction
      const values = { ...(original.values || {}), ...(payload?.parameterValues || {}) }
      const response = await fetch(API_BASE + '/assets/ai-image/modify-procedural-object', {
        method: 'POST',
        credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Dev-User-Id': DEV_USER_ID },
        body: JSON.stringify({
          source: original.source,
          parameters: original.definitions,
          parameterValues: values,
          parts: requestParts,
          environmentBindings: original.environmentBindings,
          modelCapabilityManifest: original.modelCapabilityManifest,
          geometryDiagnostics: editingModel.value?.userData?.proceduralModelGeometryDiagnostics || null,
          selectedPartId: payload?.selectedPartId || '',
          instruction: requestInstruction,
          objectType: original.objectType,
          referenceImageDataUrl: payload?.referenceImageDataUrl || undefined,
          planFirst: true,
        }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.message || 'AI 模型编辑失败：HTTP ' + response.status)
      const result = body.data || body.result || body
      const plan = result.modificationPlan || null
      const planSummary = result.planSummary || ''
      if (!plan) throw new Error('AI 未返回结构化修改计划，已拒绝修改并保持原模型')
      appendModelChat('assistant', planSummary || '修改计划已生成', { type: 'edit-plan', plan, planSummary })
      const definitions = Array.isArray(result.parameters)
        ? result.parameters
        : (Array.isArray(result.modelParameters) ? result.modelParameters : original.definitions)
      const parts = Array.isArray(result.parts)
        ? result.parts
        : (Array.isArray(result.modelParts) ? result.modelParts : requestParts)
      const candidateSource = typeof result.generatedCode === 'string' && result.generatedCode.trim()
        ? result.generatedCode
        : original.source
      const explicitUpdates = {
        ...(payload?.parameterValues && typeof payload.parameterValues === 'object' ? payload.parameterValues : {}),
        ...(result.parameterUpdates && typeof result.parameterUpdates === 'object' ? result.parameterUpdates : {}),
        ...(result.editMode === 'parameter-update' && result.parameterValues && typeof result.parameterValues === 'object'
          ? result.parameterValues : {}),
      }
      const candidateValues = result.parameterValues && typeof result.parameterValues === 'object'
        ? { ...values, ...result.parameterValues }
        : values
      await replaceEditedModel(
        candidateSource,
        candidateValues,
        definitions,
        parts,
        result.changeSummary || 'AI 已完成模型调整',
        false,
        result.environmentBindings,
        result.modelCapabilityManifest,
        null,
        {
          instruction: userInstruction,
          explicitValues: explicitUpdates,
        },
      )
      const afterModel = editingModel.value
      const afterSnapshot = buildModelStructureSnapshot(THREE, afterModel)
      let scopeProblems = []
      try {
        const planProblem = describeModificationPlanProblem(plan, { parts: requestParts })
        if (planProblem) {
          scopeProblems = ['修改计划在当前模型中无效：' + planProblem]
        } else {
          const scope = getModificationScope(plan, requestParts)
          scopeProblems = describeProtectedPartChanges(baselineSnapshot, afterSnapshot, {
            allowedPartIds: [...scope.allowedIds],
          })
        }
      } catch (error) {
        scopeProblems = ['无法校验修改范围：' + (error?.message || '未知错误')]
      }
      const overallProblems = describeOverallSizeProblems(baselineSnapshot, afterSnapshot)
      let visualReport = null
      let visualError = ''
      try {
        const inspected = await inspectModelEditVisualRegression({
          model: afterModel,
          originalSnapshot: original,
          plan,
          planSummary,
          instruction: userInstruction,
          referenceImageDataUrl: payload?.referenceImageDataUrl || '',
          baselineScreenshots,
        })
        visualReport = inspected.report
      } catch (error) {
        visualError = error?.message || '视觉回归检测失败'
      }
      if (visualReport) {
        if (afterModel?.userData) afterModel.userData.proceduralModelVisualQuality = visualReport
        appendModelChat('assistant', '', {
          type: 'visual-qc',
          round: 0,
          report: visualReport,
          stageLabel: '修改后视觉回归',
        })
      }
      const regression = evaluateProceduralEditRegression({
        scopeProblems,
        overallProblems,
        visualReport,
        visualError,
      })
      appendModelChat('assistant', regression.summary, {
        type: 'regression',
        passed: regression.ok,
        rolledBack: !regression.ok,
        status: regression.status,
        reasons: regression.reasons,
        attempt,
      })
      if (regression.ok) {
        editHistory.value.push({
          source: original.source,
          values: { ...original.values },
          definitions: original.definitions,
          parts: original.parts,
          environmentBindings: original.environmentBindings,
          modelCapabilityManifest: original.modelCapabilityManifest,
          capabilityControlDocument: original.capabilityControlDocument,
          modelState: original.modelState,
        })
        if (editHistory.value.length > 10) editHistory.value.shift()
        appendModelChat('assistant', result.changeSummary || 'AI 已完成模型调整', { type: 'edit-result' })
        editError.value = ''
        message.value = result.changeSummary || 'AI 已完成模型调整'
        return
      }
      // 回归未通过：原子回退到修改前模型（保留原模型可用），视情况带反馈重试一次
      try {
        await restoreModelEditSnapshot(original)
      } catch (restoreError) {
        editError.value = '修改未通过回归校验且回退失败：' + (restoreError?.message || '未知错误')
        appendModelChat('assistant', editError.value, { type: 'stage' })
        return
      }
      if (attempt < maxAttempts) {
        retryFeedback = buildRegressionRetryFeedback(regression)
        appendModelChat('assistant', `第 ${attempt} 次候选未通过回归校验，已回退原模型并自动重试…`, { type: 'stage' })
        continue
      }
      editError.value = regression.summary
      message.value = regression.summary
      return
    }
  } catch (error) {
    if (editingModel.value && editingModel.value.userData?.proceduralModelSource !== original.source) {
      try {
        await restoreModelEditSnapshot(original)
      } catch {
        // 回退失败时保留当前错误提示，交由用户撤销或重新打开
      }
    }
    editError.value = error?.message || '模型调整失败'
    appendModelChat('assistant', '调整失败：' + editError.value, { type: 'stage' })
  } finally {
    editBusy.value = false
  }
}

async function undoModelEdit() {
  const snapshot = editHistory.value.pop()
  if (!snapshot || !editingModel.value || editBusy.value) return
  editBusy.value = true
  editError.value = ''
  try {
    await replaceEditedModel(
      snapshot.source,
      snapshot.values,
      snapshot.definitions,
      snapshot.parts,
      '已恢复上一版本',
      false,
      snapshot.environmentBindings,
      snapshot.modelCapabilityManifest,
      snapshot.capabilityControlDocument,
      {
        verificationMode: snapshot.modelState ? 'restore' : 'sync-only',
        targetState: snapshot.modelState || null,
        instruction: '',
      },
    )
  } catch (error) {
    editHistory.value.push(snapshot)
    editError.value = error?.message || '恢复失败'
  } finally {
    editBusy.value = false
  }
}

function describeParameterChangeVerification(definition, parameterId) {
  const text = [
    parameterId,
    definition?.label,
    definition?.description,
    definition?.group,
    definition?.type,
  ].filter(Boolean).join(' ').toLowerCase()
  if (definition?.type === 'color' || /color|colour|颜色|色彩|色值/.test(text)) {
    return {
      instruction: '修改材质颜色参数',
      expected: { categories: ['material'], material: { fieldGroups: [['color']], fields: ['color'] } },
    }
  }
  if (/emissive|发光|glow/.test(text)) {
    return {
      instruction: '修改发光材质参数',
      expected: { categories: ['material'], material: { fieldGroups: [['emissive', 'emissiveIntensity']], fields: ['emissive', 'emissiveIntensity'] } },
    }
  }
  if (/rough|粗糙|光滑|哑光/.test(text)) {
    return {
      instruction: '修改材质粗糙度参数',
      expected: { categories: ['material'], material: { fieldGroups: [['roughness']], fields: ['roughness'] } },
    }
  }
  if (/metal|金属/.test(text)) {
    return {
      instruction: '修改材质金属度参数',
      expected: { categories: ['material'], material: { fieldGroups: [['metalness']], fields: ['metalness'] } },
    }
  }
  if (/opacity|transparent|透明/.test(text)) {
    return {
      instruction: '修改材质透明度参数',
      expected: { categories: ['material'], material: { fieldGroups: [['opacity', 'transparent']], fields: ['opacity', 'transparent'] } },
    }
  }
  if (/width|height|size|depth|length|radius|crown|thickness|scale|尺寸|宽度|高度|长度|厚度|半径|比例|尺寸|距离|偏移|offset/.test(text)) {
    return {
      instruction: '修改模型几何尺寸参数',
      expected: { categories: ['geometry'] },
    }
  }
  return { instruction: '参数更新 ' + String(parameterId || ''), expected: null }
}

async function handleParameterChange(payload) {
  const current = editingModel.value
  if (!current || editBusy.value || !payload?.id) return
  const values = { ...(current.userData.proceduralModelParameterValues || {}), [payload.id]: payload.value }
  const definition = (current.userData.proceduralModelParameters || [])
    .find(item => item?.id === payload.id) || null
  const verification = describeParameterChangeVerification(definition, payload.id)
  editBusy.value = true
  editError.value = ''
  try {
    await replaceEditedModel(
      current.userData.proceduralModelSource,
      values,
      current.userData.proceduralModelParameters || [],
      current.userData.proceduralModelParts || [],
      '参数已更新',
      true,
      current.userData.proceduralModelEnvironmentBindings || [],
      current.userData.proceduralModelCapabilityManifest || null,
      null,
      {
        instruction: verification.instruction,
        expected: verification.expected,
        explicitValues: { [payload.id]: payload.value },
      },
    )
  } catch (error) {
    editError.value = error?.message || '参数更新失败'
  } finally {
    editBusy.value = false
  }
}

function expandWorld(direction) {
  if (!engine) return false
  if (isReferenceCampusScene) {
    message.value = '参考校园请在「地块管理」中点击地块边缘的「+」单块扩建周边空地块'
    return false
  }
  const expanded = engine.expandSandboxWorld(direction, 1)
  if (!expanded) {
    message.value = '世界扩建失败，请检查当前沙盒状态'
    return false
  }
  worldState.value = engine.getSandboxWorldState()
  const bounds = worldState.value?.bounds
  message.value = bounds
    ? `世界已扩建：${(bounds.maxX - bounds.minX).toFixed(0)} × ${(bounds.maxZ - bounds.minZ).toFixed(0)}，原有模型坐标保持不变。`
    : '世界已扩建，原有模型坐标保持不变。'
  saveStatus.value = '有未保存的世界变更'
  return true
}

async function loadMyAssets() {
  assetLibraryBusy.value = true
  try {
    myAssets.value = await assetClient.listAssets()
  } catch (error) {
    // 服务端离线不阻断沙盒主流程：面板显示空库存 + 不可用提示
    myAssets.value = []
    message.value = '资产库暂不可用：' + (error?.message || '未知错误')
  } finally {
    assetLibraryBusy.value = false
  }
}

function ensurePlacementAvailable(actionLabel) {
  if (placement.value.active) {
    message.value = '当前已有模型正在选址，请先确认落地或取消后再' + actionLabel
    return false
  }
  return true
}

async function onGlbFileSelected(event) {
  const input = event?.target || null
  const file = input?.files?.[0] || null
  try {
    await uploadAndPlaceGlb(file)
  } finally {
    if (input) input.value = ''
  }
}

async function uploadAndPlaceGlb(file) {
  if (glbUploadBusy.value) return
  glbUploadError.value = ''
  uploadedGlbInfo.value = null
  if (!file) {
    glbUploadError.value = '请选择 .glb 文件'
    return
  }
  if (!ensurePlacementAvailable('上传 GLB')) return
  const invalid = validateSandboxGlbFile(file)
  if (invalid) {
    glbUploadError.value = invalid
    message.value = 'GLB 上传失败：' + invalid
    return
  }
  glbUploadBusy.value = true
  let pendingModel = null
  try {
    message.value = `正在上传 GLB「${file.name}」…`
    const uploaded = await uploadSandboxGlbFile(file, { apiBase: API_BASE, devUserId: DEV_USER_ID })
    uploadedGlbInfo.value = uploaded
    message.value = `GLB「${uploaded.originalName}」上传成功，正在载入模型并进入选址…`
    const loaded = await loadSandboxGlbModel(uploaded, { apiBase: API_BASE })
    pendingModel = loaded.model
    const started = engine?.beginSandboxModelPlacement?.(loaded.model)
    if (!started) throw new Error('无法启动模型选址，请确认当前处于室外沙盒且模型未被挂载。')
    pendingModel = null
    addModelOpen.value = false
    message.value = `已上传「${uploaded.originalName}」，请在沙盒地面点击目标位置并确认落地。`
  } catch (error) {
    if (pendingModel) disposeSandboxObjectResources(pendingModel)
    const detail = error?.message || '未知错误'
    glbUploadError.value = detail
    message.value = 'GLB 上传失败：' + detail
  } finally {
    glbUploadBusy.value = false
  }
}

function placeBuiltinAsset(item) {
  if (!ensurePlacementAvailable('取出素材')) return
  try {
    const model = createBuiltinSandboxModel(THREE, getBuiltinAssetRegistry(), item)
    const report = analyzeModelCollisionCompleteness(model)
    if (report.status !== 'complete') {
      message.value = '内置素材碰撞声明不完整，已阻止放置，请补全适配规则后再试。'
      return
    }
    const started = engine?.beginSandboxModelPlacement?.(model)
    if (!started) {
      message.value = '无法启动模型选址，请确认当前处于室外沙盒且模型未被挂载。'
      return
    }
    message.value = `已取出内置素材「${item.label}」，点击地面锁定候选位置后确认落地。`
  } catch (error) {
    message.value = '内置素材取出失败：' + (error?.message || '未知错误')
  }
}

async function placeLibraryAsset(item) {
  if (!ensurePlacementAvailable('取出模型') || assetLibraryBusy.value) return
  assetLibraryBusy.value = true
  try {
    const record = await assetClient.getAsset(item.assetId)
    if (isGlbAssetRecord(record)) {
      const loadInput = buildGlbSnapshotLoadInput(record)
      if (!loadInput) throw new Error('GLB 资产缺少有效的模型资源引用')
      const loaded = await loadSandboxGlbModel(loadInput, { apiBase: API_BASE })
      const model = loaded.model
      model.name = record.name || model.name
      model.userData.assetName = record.name
      const started = engine?.beginSandboxModelPlacement?.(model)
      if (!started) {
        disposeSandboxObjectResources(model)
        message.value = '无法启动模型选址，请确认当前处于室外沙盒且模型未被挂载。'
        return
      }
      message.value = `已取出 GLB 资产「${record.name}」，点击地面锁定候选位置后确认落地。`
      return
    }
    const model = await executeProceduralModel(record.sourceCode, { timeoutMs: 60000 })
    // 库存重建实例补回身份字段，保证再编辑/再入库链路与现场生成的 AI 模型一致
    model.userData.proceduralModelSource = record.sourceCode
    model.userData.assetName = record.name
    model.userData.proceduralModelConfig = {
      ...(model.userData.proceduralModelConfig || {}),
      objectType: record.objectType,
    }
    const report = analyzeModelCollisionCompleteness(model)
    if (report.status !== 'complete') {
      message.value = '存档模型的碰撞声明不完整，已阻止放置，请在模型编辑器中补全后再试。'
      return
    }
    const started = engine?.beginSandboxModelPlacement?.(model)
    if (!started) {
      disposeSandboxObjectResources(model)
      message.value = '无法启动模型选址，请确认当前处于室外沙盒且模型未被挂载。'
      return
    }
    message.value = `已取出存档模型「${record.name}」，点击地面锁定候选位置后确认落地。`
  } catch (error) {
    message.value = '存档模型取出失败：' + (error?.message || '未知错误')
  } finally {
    assetLibraryBusy.value = false
  }
}

async function archiveSelectedModel() {
  if (!selected || assetLibraryBusy.value) return
  if (!canArchiveSandboxModel(selected)) {
    message.value = '内置素材或旧版本地模型没有可入库的源码，无法存入资产库。'
    return
  }
  assetLibraryBusy.value = true
  try {
    const glbRef = getSandboxModelGlbRef(selected)
    const payload = glbRef
      ? buildGlbAssetPayload(selected, selected.name || sandboxGlbDisplayName(glbRef.originalName))
      : buildProceduralAssetPayload(selected, selected.name || '未命名模型')
    await assetClient.saveAsset(payload)
    message.value = glbRef
      ? 'GLB 模型已存入资产库（包含当前部件/材质/碰撞编辑数据）'
      : '已存入资产库'
    await loadMyAssets()
  } catch (error) {
    message.value = '资产入库失败：' + (error?.message || '未知错误')
  } finally {
    assetLibraryBusy.value = false
  }
}

function startRenameAsset(item) {
  renamingAssetId.value = item.assetId
  renamingAssetName.value = item.name || ''
  confirmDeleteAssetId.value = null
}

function cancelRenameAsset() {
  renamingAssetId.value = null
  renamingAssetName.value = ''
}

async function confirmRenameAsset(item) {
  const name = renamingAssetName.value.trim()
  if (!name) {
    message.value = '模型名称不能为空'
    return
  }
  assetLibraryBusy.value = true
  try {
    await assetClient.renameAsset(item.assetId, name)
    renamingAssetId.value = null
    renamingAssetName.value = ''
    await loadMyAssets()
  } catch (error) {
    message.value = '资产重命名失败：' + (error?.message || '未知错误')
  } finally {
    assetLibraryBusy.value = false
  }
}

function requestDeleteAsset(item) {
  confirmDeleteAssetId.value = item.assetId
  renamingAssetId.value = null
}

function cancelDeleteAsset() {
  confirmDeleteAssetId.value = null
}

async function confirmDeleteAsset(item) {
  assetLibraryBusy.value = true
  try {
    await assetClient.removeAsset(item.assetId)
    confirmDeleteAssetId.value = null
    message.value = '库存记录已删除，场景内已放置的模型不受影响'
    await loadMyAssets()
  } catch (error) {
    message.value = '资产删除失败：' + (error?.message || '未知错误')
  } finally {
    assetLibraryBusy.value = false
  }
}

function setManagementMode(mode) {
  const nextMode = mode === 'chunks'
    ? 'chunks'
    : mode === 'model'
      ? 'model'
      : mode === 'environment'
        ? 'environment'
        : 'sandbox'
  if (managementMode.value === 'chunks' && nextMode !== 'chunks') {
    engine?.setSandboxChunkManagement?.(false)
    selectedChunkKeys.value = []
    selectedChunkKey.value = ''
    reclaimFeedback.value = null
  }
  managementMode.value = nextMode
  if (nextMode === 'chunks') {
    engine?.clearSelection?.()
    engine?.setSandboxChunkManagement?.(true)
  }
  void focusSharedChunk()
}

function toggleChunkManagement() {
  setManagementMode(managementMode.value === 'chunks' ? 'sandbox' : 'chunks')
}

function handleSandboxChunkSelectionChange(payload) {
  const chunks = Array.isArray(payload?.chunks) ? payload.chunks : []
  selectedChunkKeys.value = chunks.map(item => item.x + ':' + item.z)
  if (payload?.primary) selectedChunkKey.value = payload.primary.x + ':' + payload.primary.z
  else selectedChunkKey.value = selectedChunkKeys.value[selectedChunkKeys.value.length - 1] || ''
  reclaimFeedback.value = null
  void focusSharedChunk()
}

function removeSelectedWorldChunks() {
  if (!engine || placement.value.active || !selectedChunks.value.length) return false
  reclaimFeedback.value = null
  const targets = [...selectedChunks.value]
  const failures = []
  let removed = 0
  for (const chunk of targets) {
    const result = engine.removeSandboxWorldChunk(chunk.x, chunk.z)
    if (result?.ok) {
      removed += 1
      worldState.value = result.world || engine.getSandboxWorldState()
    } else {
      const reasonMessages = {
        'origin-anchor': '世界锚点受保护',
        'chunk-not-found': '地块已不存在',
        'occupied': '仍有玩家、模型或碰撞对象占用',
        'cannot-remove-chunk': '至少需要保留一个地块',
        'invalid-chunk': '地块坐标无效',
      }
      failures.push({ chunk, reason: reasonMessages[result?.reason] || '系统拒绝回收', blockers: [...new Set(result?.blockers || [])] })
    }
  }
  const remainingKeys = new Set((worldState.value?.chunks || []).map(chunk => chunk.x + ':' + chunk.z))
  selectedChunkKeys.value = selectedChunkKeys.value.filter(key => remainingKeys.has(key))
  selectedChunkKey.value = selectedChunkKeys.value[selectedChunkKeys.value.length - 1] || ''
  engine.setSandboxChunkSelection(selectedChunks.value)
  if (removed) saveStatus.value = '有未保存的世界变更'
  if (failures.length) {
    reclaimFeedback.value = {
      type: removed ? 'warning' : 'error',
      title: removed ? '部分地块已回收' : '地块回收失败',
      message: `已回收 ${removed} 块，${failures.length} 块未回收。被占用或受保护的地块已保留。`,
      blockers: failures.flatMap(item => [
        `地块（${item.chunk.x}, ${item.chunk.z}）：${item.reason}`,
        ...item.blockers.map(blocker => `  · ${blocker}`),
      ]),
    }
  } else {
    reclaimFeedback.value = {
      type: 'success',
      title: '批量回收完成',
      message: `已成功回收 ${removed} 块地块，其他地块的位置没有变化。`,
      blockers: [],
    }
  }
  message.value = reclaimFeedback.value.message
  return failures.length === 0
}

function applyCollabState(state) {
  collabRevision.value = Number(state?.workspace?.revision) || 0
  collabVersions.value = { ...(state?.chunkVersions || {}) }
  collabLocks.value = Array.isArray(state?.locks) ? state.locks : []
  collabOnline.value = Array.isArray(state?.online) ? state.online : []
  collabActivity.value = Array.isArray(state?.activity) ? state.activity : []
  collabProtectedModelIds.value = Array.isArray(state?.protectedModelIds) ? state.protectedModelIds : []
}

function chunkForWorldPosition(x, z) {
  const size = worldState.value?.chunkSize || {}
  const width = Math.max(1, Number(size.width) || 54)
  const depth = Math.max(1, Number(size.depth) || 42)
  return Math.floor((Number(x) + width / 2) / width) + ':' + Math.floor((Number(z) + depth / 2) / depth)
}

function currentSharedChunk() {
  if (managementMode.value === 'chunks' && selectedChunkKey.value) return selectedChunkKey.value
  if (selected?.position) return chunkForWorldPosition(selected.position.x, selected.position.z)
  return selectedChunkKey.value || '0:0'
}

function collabTimeLabel(value = new Date()) {
  return value instanceof Date ? value.toLocaleTimeString() : new Date(value).toLocaleTimeString()
}

async function refreshCollabStatus() {
  if (!currentUser.value || disposed) return null
  try {
    const state = await collabClient.fetchStatus()
    if (disposed) return null
    applyCollabState(state)
    collabSharedReady = true
    const currentChunk = currentSharedChunk()
    const otherLock = (state.locks || []).find(
      lock => lock.chunkKey === currentChunk && lock.userId !== currentUser.value?.id,
    )
    if (otherLock) {
      collabStatus.value = 'locked'
      collabError.value = '地块 ' + currentChunk + ' 正由 ' + (otherLock.displayName || otherLock.username) + ' 编辑'
    } else if (['offline', 'connecting', 'locked', 'synced'].includes(collabStatus.value)) {
      collabStatus.value = 'synced'
      collabError.value = ''
    }
    return state
  } catch (error) {
    if (error?.status === 401) {
      collabStatus.value = 'offline'
      return null
    }
    collabStatus.value = 'error'
    collabError.value = error?.message || '无法连接共享世界'
    return null
  }
}

async function releaseStaleCollabLocks(nextChunk) {
  if (!collabSnapshot.value || !myCollabLocks.value.length) return
  const diff = diffSnapshotChunks(collabSnapshot.value, buildSandboxSnapshot())
  const pending = new Set(diff.chunks)
  const stale = myCollabLocks.value
    .map(lock => lock.chunkKey)
    .filter(key => key !== nextChunk && !pending.has(key))
  if (!stale.length) return
  try {
    await collabClient.releaseLocks({ chunkKeys: stale, currentChunk: nextChunk })
    await refreshCollabStatus()
  } catch {
    // 释放失败时交给租约自动过期，不阻塞当前编辑。
  }
}

async function focusSharedChunk() {
  if (!currentUser.value || disposed) return
  const chunk = currentSharedChunk()
  collabPresenceChunk.value = chunk
  try {
    await collabClient.touchPresence({ currentChunk: chunk })
  } catch {
    // 在线状态失败不影响编辑；保存时会再次校验身份与锁。
  }
  if (isAdmin.value || !collabSharedReady) return
  await releaseStaleCollabLocks(chunk)
  if (myCollabLocks.value.some(lock => lock.chunkKey === chunk)) return
  try {
    await collabClient.acquireLocks({ chunkKeys: [chunk], currentChunk: chunk, leaseSeconds: 120 })
    await refreshCollabStatus()
  } catch (error) {
    if (error?.code === 'CHUNK_LOCKED') {
      collabStatus.value = 'locked'
      collabError.value = error.message
      message.value = '共享世界：' + error.message
    } else if (error?.status !== 401) {
      collabStatus.value = 'error'
      collabError.value = error?.message || '无法锁定当前地块'
    }
  }
}

async function loadSharedWorkspace(prefetchedState = null) {
  collabStatus.value = 'connecting'
  try {
    const state = prefetchedState && prefetchedState.workspace !== undefined
      ? prefetchedState
      : await collabClient.fetchWorkspace()
    applyCollabState(state)
    collabSharedReady = true
    const snapshot = state?.workspace?.snapshot
    collabHasServerSnapshot.value = Boolean(snapshot)
    if (!snapshot) {
      collabStatus.value = 'synced'
      return false
    }
    if (isAssetBackedSnapshot(snapshot) !== assetSceneMode) {
      // 预检时共享世界尚未可用或刚被切换格式：整页重载以正确的场景模式初始化。
      console.info('[WorldSandbox] 共享世界快照格式与当前场景模式不一致，重新载入页面…')
      window.location.reload()
      return false
    }
    await applySandboxSnapshot(snapshot, { sourceLabel: '共享世界' })
    collabSnapshot.value = buildSandboxSnapshot()
    collabStatus.value = 'synced'
    collabLastSyncedAt.value = state.workspace.updatedAt ? collabTimeLabel(state.workspace.updatedAt) : collabTimeLabel()
    return true
  } catch (error) {
    collabSharedReady = false
    collabStatus.value = error?.status === 401 ? 'offline' : 'error'
    collabError.value = error?.status === 401 ? '' : (error?.message || '共享世界载入失败')
    return false
  }
}

async function refreshSharedWorkspace({ reload = true } = {}) {
  collabStatus.value = 'syncing'
  collabError.value = ''
  try {
    const state = await collabClient.fetchWorkspace()
    applyCollabState(state)
    collabSharedReady = true
    collabHasServerSnapshot.value = Boolean(state?.workspace?.snapshot)
    if (!state?.workspace?.snapshot) {
      collabStatus.value = 'synced'
      message.value = '共享世界还没有保存过内容'
      return false
    }
    if (reload && engine) {
      message.value = '正在刷新共享世界…'
      window.location.reload()
      return true
    }
    await applySandboxSnapshot(state.workspace.snapshot, { sourceLabel: '共享世界' })
    collabSnapshot.value = buildSandboxSnapshot()
    collabStatus.value = 'synced'
    collabLastSyncedAt.value = state.workspace.updatedAt ? collabTimeLabel(state.workspace.updatedAt) : collabTimeLabel()
    return true
  } catch (error) {
    collabStatus.value = 'error'
    collabError.value = error?.message || '共享世界刷新失败'
    message.value = '共享世界刷新失败：' + collabError.value
    return false
  }
}

async function syncSandboxToShared() {
  if (!currentUser.value || !engine || collabSyncInFlight.value || disposed) return false
  if (!collabSharedReady || collabStatus.value === 'offline') {
    collabStatus.value = 'error'
    collabError.value = '共享世界尚未连接，改动只保存在本地浏览器'
    saveStatus.value = '共享世界未连接'
    message.value = '共享世界尚未连接：改动已保存在本地，请刷新页面重新连接后再保存到共享世界'
    return false
  }
  if (collabHasServerSnapshot.value && !collabSnapshot.value) {
    collabStatus.value = 'error'
    collabError.value = '共享世界基线未载入'
    saveStatus.value = '共享世界未同步'
    message.value = '共享世界基线未载入，请点击「刷新共享世界」后再保存，避免覆盖其他成员的内容'
    return false
  }
  let snapshot
  let diff
  try {
    snapshot = buildSandboxSnapshot()
    if (!snapshot) return false
    diff = diffSnapshotChunks(collabSnapshot.value, snapshot)
  } catch (error) {
    collabStatus.value = 'error'
    collabError.value = error?.message || '无法生成共享快照'
    saveStatus.value = '共享世界未同步'
    message.value = '共享世界同步失败：' + collabError.value
    return false
  }
  if (!diff.chunks.length) {
    collabStatus.value = 'synced'
    saveStatus.value = '已保存 · 无需同步'
    message.value = '沙盒已保存在本地，没有检测到需要同步到共享世界的改动'
    return true
  }
  collabSyncInFlight.value = true
  collabStatus.value = 'syncing'
  collabError.value = ''
  try {
    await collabClient.acquireLocks({
      chunkKeys: diff.chunks,
      currentChunk: currentSharedChunk(),
      leaseSeconds: 120,
    })
    const expectedVersions = {}
    for (const key of diff.chunks) expectedVersions[key] = Number(collabVersions.value[key]) || 0
    const result = await collabClient.saveWorkspace({
      snapshot,
      changedChunks: diff.chunks,
      expectedVersions,
    })
    collabRevision.value = Number(result?.revision) || collabRevision.value
    collabVersions.value = { ...collabVersions.value, ...(result?.chunkVersions || {}) }
    collabSnapshot.value = snapshot
    collabHasServerSnapshot.value = true
    collabLastSyncedAt.value = collabTimeLabel()
    collabStatus.value = 'synced'
    collabError.value = ''
    saveStatus.value = '已同步共享世界 · ' + collabLastSyncedAt.value
    message.value = '共享世界已同步：' + diff.chunks.length + ' 个地块版本已更新'
    void refreshCollabStatus()
    return true
  } catch (error) {
    if (error?.code === 'VERSION_CONFLICT') {
      collabStatus.value = 'conflict'
      collabError.value = '共享世界已被其他成员更新，请先刷新共享世界再重做'
    } else if (error?.code === 'CHUNK_LOCKED') {
      collabStatus.value = 'locked'
      collabError.value = error.message
    } else if (error?.code === 'CHUNK_NOT_LOCKED') {
      collabStatus.value = 'locked'
      collabError.value = '地块锁已失效，请稍后重试'
    } else if (error?.code === 'MODEL_ID_CONFLICT') {
      collabStatus.value = 'conflict'
      collabError.value = '模型 ID 在合并后重复，请刷新共享世界后重做'
    } else {
      collabStatus.value = 'error'
      collabError.value = error?.message || '共享世界同步失败'
    }
    saveStatus.value = '共享世界未同步'
    message.value = '共享世界同步失败：' + collabError.value
    return false
  } finally {
    collabSyncInFlight.value = false
  }
}

function scheduleSharedSync() {
  if (!currentUser.value || disposed) return
  if (collabSyncTimer !== null) window.clearTimeout(collabSyncTimer)
  collabSyncTimer = window.setTimeout(() => {
    collabSyncTimer = null
    void syncSandboxToShared()
  }, 900)
}

async function heartbeatSharedLocks() {
  if (!currentUser.value || disposed) return
  const keys = myCollabLocks.value.map(lock => lock.chunkKey)
  const currentChunk = currentSharedChunk()
  try {
    if (keys.length) {
      await collabClient.heartbeatLocks({ chunkKeys: keys, currentChunk, leaseSeconds: 120 })
    } else {
      await collabClient.touchPresence({ currentChunk })
    }
    void refreshCollabStatus()
  } catch {
    void refreshCollabStatus()
  }
}

async function forceUnlockSharedChunk(chunkKey) {
  if (!isAdmin.value || !chunkKey) return
  try {
    await collabClient.forceUnlock({ chunkKeys: [chunkKey] })
    collabError.value = ''
    message.value = '已强制释放地块 ' + chunkKey + ' 的编辑锁'
    await refreshCollabStatus()
    await focusSharedChunk()
  } catch (error) {
    collabError.value = error?.message || '强制解锁失败'
    message.value = '强制解锁失败：' + collabError.value
  }
}

function handleCollabBeforeUnload() {
  const keys = myCollabLocks.value.map(lock => lock.chunkKey)
  if (!keys.length) return
  void collabClient.releaseLocks({ chunkKeys: keys }, { keepalive: true }).catch(() => {})
}

function startCollabTimers() {
  stopCollabTimers()
  collabStatusTimer = window.setInterval(() => { void refreshCollabStatus() }, 12000)
  collabHeartbeatTimer = window.setInterval(() => { void heartbeatSharedLocks() }, 20000)
  window.addEventListener('beforeunload', handleCollabBeforeUnload)
}

function stopCollabTimers() {
  if (collabStatusTimer !== null) window.clearInterval(collabStatusTimer)
  if (collabHeartbeatTimer !== null) window.clearInterval(collabHeartbeatTimer)
  if (collabSyncTimer !== null) window.clearTimeout(collabSyncTimer)
  collabStatusTimer = null
  collabHeartbeatTimer = null
  collabSyncTimer = null
  window.removeEventListener('beforeunload', handleCollabBeforeUnload)
}

function isReferenceLocalSnapshotRaw(raw) {
  if (!raw) return false
  try {
    return isReferenceCampusSnapshot(JSON.parse(raw))
  } catch {
    return false
  }
}

// 旧版空白沙盒本地快照在参考校园底景下不自动恢复；覆盖前先复制一份备份，避免无声丢失旧数据。
function backupLegacyLocalSnapshot(raw) {
  if (!raw || isReferenceLocalSnapshotRaw(raw)) return false
  try {
    if (localStorage.getItem(LEGACY_SNAPSHOT_BACKUP_KEY)) return false
    localStorage.setItem(LEGACY_SNAPSHOT_BACKUP_KEY, raw)
    console.info('[WorldSandbox] 旧版空白沙盒本地快照已备份到 ' + LEGACY_SNAPSHOT_BACKUP_KEY)
    return true
  } catch (error) {
    console.info('[WorldSandbox] 旧版本地快照备份失败（原数据保持不变）：' + (error?.message || '存储不可用'))
    return false
  }
}

function currentEnvironmentSnapshot() {
  return {
    time: Number(time.value),
    timeEnabled: timeEnabled.value,
    weather: weather.value,
    weatherIntensity: Number(weatherIntensity.value),
    weatherEnabled: weatherEnabled.value,
    // rainEnabled 是旧存档的遗留字段，仅为向下兼容保留写入
    rainEnabled: weather.value === 'rain',
    wind: Number(wind.value),
    windEnabled: windEnabled.value,
    windDirection: { ...sandboxWindDirection },
    artificialLightingEnabled: artificialLightingEnabled.value,
  }
}

function buildSandboxSnapshot() {
  if (!engine) return null
  if (assetSceneMode) {
    // 新格式：场景实例引用模型资产（assetRef），资产清单随快照冻结；不再写 referenceModel/底景覆盖。
    return buildAssetBackedSnapshot({
      world: engine.getSandboxWorldState(),
      environment: currentEnvironmentSnapshot(),
      models: collectAssetSnapshotEntries(engine),
      campusScene: assetCampusSceneContext,
      selectedModelId: selected?.userData?.sandboxModelId || null,
      savedAt: new Date().toISOString(),
    })
  }
  const models = engine.getSandboxModels().flatMap(({ id, name }) => {
    const model = engine.getSandboxModel(id)
    if (!model) return []
    // GLB 场景模型只保存轻量引用与根变换，不把几何写进快照；恢复时按 assetId 异步重新加载。
    const glbRef = getSandboxModelGlbRef(model)
    if (glbRef) {
      return [buildSandboxGlbSnapshotItem({ id, name: model.name || name, model, ref: glbRef })]
    }
    const serialized = engine.serializeSandboxModel?.(id) ?? model?.toJSON?.()
    if (!serialized) return []
    // 未修改参考模型：把轻量描述提升到模型条目顶层（object 仅保留 position 供分块/服务端合并读取），
    // 恢复时据此按参考数据重建，避免完整源码/几何进入快照。
    if (serialized.referenceModel && serialized.object) {
      return [{ id, name: model.name || name, object: serialized.object, referenceModel: serialized.referenceModel }]
    }
    // 防御：若当前场景中出现资产实例条目（例如资产模式下已生成），保持新格式字段。
    if (serialized.assetRef) {
      return [{
        id,
        name: model.name || name,
        assetRef: serialized.assetRef,
        object: serialized.object,
        ...(serialized.overrides ? { overrides: serialized.overrides } : {}),
        ...(serialized.info ? { info: serialized.info } : {}),
      }]
    }
    return [{ id, name: model.name || name, object: serialized }]
  })
  return {
    version: 4,
    sceneType: SANDBOX_SCENE_TYPE,
    world: engine.getSandboxWorldState(),
    savedAt: new Date().toISOString(),
    environment: currentEnvironmentSnapshot(),
    selectedModelId: selected?.userData?.sandboxModelId || null,
    models,
    // 参考校园预转换模型集合标记：恢复时据此把默认 89 栋可编辑模型与快照严格对齐（含删除）。
    ...(isReferenceCampusScene ? { referenceCampusEditableBuildings: true } : {}),
    // 参考底景覆盖关系：未修改的预转换模型已由模型自身轻量描述携带覆盖元信息，
    // 这里只保留非默认（AI 优化/修改过）的覆盖记录，避免顶层数组在协作合并时冗余或过期。
    referenceFeatureOverrides: (engine.getReferenceFeatureOverrides?.() || []).filter(entry => {
      const model = engine.getSandboxModel?.(entry.modelId)
      return model?.userData?.referenceFeatureAuto !== true
    }),
  }
}

function saveSandbox() {
  if (!engine) return false
  let snapshot
  let serialized
  try {
    snapshot = buildSandboxSnapshot()
    if (!snapshot) return false
    serialized = JSON.stringify(snapshot)
  } catch (error) {
    saveStatus.value = '保存失败'
    message.value = '沙盒保存失败：' + (error?.message || '无法生成快照')
    return false
  }

  let localSaved = false
  let localError = null
  try {
    // 保存参考校园快照前，先保留可能仍存在的旧版空白沙盒本地快照。
    backupLegacyLocalSnapshot(localStorage.getItem(STORAGE_KEY))
    localStorage.setItem(STORAGE_KEY, serialized)
    localSaved = true
  } catch (error) {
    localError = error
    // 旧版本地快照可能正是占满配额的原因；先删掉同一个 key 再试一次。
    try {
      localStorage.removeItem(STORAGE_KEY)
      localStorage.setItem(STORAGE_KEY, serialized)
      localSaved = true
      localError = null
    } catch (retryError) {
      localError = retryError
    }
  }

  const timeLabel = new Date(snapshot.savedAt).toLocaleTimeString()
  if (localSaved) {
    saveStatus.value = '已保存 · ' + timeLabel
    message.value = currentUser.value
      ? '沙盒已保存，正在同步到共享世界…'
      : '沙盒已保存到本地浏览器'
  } else {
    const reason = localError?.name === 'QuotaExceededError'
      ? '浏览器本地存储空间不足'
      : (localError?.message || '浏览器本地缓存不可用')
    if (!currentUser.value) {
      saveStatus.value = '保存失败'
      message.value = '沙盒保存失败：' + reason
      return false
    }
    // 本地缓存失败不能阻止共享世界保存；服务端快照才是协作的权威数据。
    saveStatus.value = '本地缓存失败 · 正在同步共享世界'
    message.value = '浏览器本地缓存失败（' + reason + '），正在直接同步到共享世界…'
  }

  if (currentUser.value) scheduleSharedSync()
  return true
}

// 发布申请：成员只能提交冻结快照，管理员审核通过后才会写入首页。
const publishNote = ref('')
const publishSubmitting = ref(false)
const publishStatus = ref('')
const myPublishRequests = ref([])
const latestPublishRequest = computed(() => myPublishRequests.value[0] || null)

async function loadMyPublishRequests() {
  try {
    myPublishRequests.value = await listMyPublishRequests()
  } catch {
    // 未登录或后端不可用时保持空列表，不阻塞编辑器
  }
}

function publishStatusLabel(status) {
  return { pending: '待审核', approved: '已发布', rejected: '已驳回', stale: '已过期' }[status] || status
}

async function submitSandboxPublishRequest() {
  const snapshot = buildSandboxSnapshot()
  if (!snapshot) {
    publishStatus.value = '提交失败：沙盒尚未就绪'
    return
  }
  publishSubmitting.value = true
  publishStatus.value = ''
  try {
    const thumbnailDataUrl = engine?.captureSandboxThumbnail?.(720) || null
    await submitPublishRequest({
      snapshot,
      note: publishNote.value.trim(),
      thumbnailDataUrl,
    })
    publishNote.value = ''
    publishStatus.value = '已提交发布申请，等待管理员审核。'
    message.value = publishStatus.value
    await loadMyPublishRequests()
  } catch (error) {
    publishStatus.value = '提交发布申请失败：' + (error?.message || '未知错误')
  } finally {
    publishSubmitting.value = false
  }
}

const persistRoadEdit = createRoadEditPersistence({ save: saveSandbox, sync: syncObjects })

// ---- 人物模型独立存档 ----
const PLAYER_CHARACTER_SAVE_LIMIT = 2_000_000
// 两个内置人物：默认角色（男）/（女），选择即切换。
const playerPresetOptions = computed(() => Object.entries(PLAYER_PRESETS).map(([presetId, preset]) => ({
  value: `preset:${presetId}`,
  label: preset.label,
})))
const characterSelection = ref('preset:male')
const hasSavedCharacter = ref(false)

function refreshSavedCharacterFlag() {
  try {
    hasSavedCharacter.value = Boolean(localStorage.getItem(PLAYER_STORAGE_KEY))
  } catch {
    hasSavedCharacter.value = false
  }
}

function applyCharacterSelection() {
  const selection = characterSelection.value
  if (selection === 'saved') {
    if (restorePlayerCharacterFromStorage()) characterSelection.value = 'saved'
    return
  }
  // 形如 preset:<presetId>，性别由预设自身携带
  const parts = selection.split(':')
  if (parts[0] === 'preset' && parts[1]) {
    const presetId = parts[1]
    const info = engine?.setPlayerCharacterPreset?.(presetId)
    const preset = PLAYER_PRESETS[presetId]
    if (info && preset) message.value = '已切换人物：' + preset.label
  }
}

function savePlayerCharacterToStorage({ silent = false } = {}) {
  try {
    const character = engine?.serializePlayerCharacter?.() || null
    if (!character) {
      if (!silent) message.value = '当前是默认角色，没有可保存的人物模型'
      return false
    }
    const payload = { ...character, savedAt: new Date().toISOString() }
    if (JSON.stringify(payload).length > PLAYER_CHARACTER_SAVE_LIMIT) {
      message.value = '人物模型过大（超过 2MB），无法保存到浏览器存储'
      return false
    }
    localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(payload))
    hasSavedCharacter.value = true
    if (!silent) message.value = '人物模型已单独保存，刷新后自动恢复'
    return true
  } catch (error) {
    const reason = error?.name === 'QuotaExceededError' ? '浏览器本地存储空间不足' : (error?.message || '未知错误')
    message.value = '人物模型保存失败：' + reason
    return false
  }
}

function restorePlayerCharacterFromStorage({ silent = false } = {}) {
  try {
    const raw = localStorage.getItem(PLAYER_STORAGE_KEY)
    if (!raw) return false
    const payload = JSON.parse(raw)
    const info = engine?.restorePlayerCharacterFromSnapshot?.(payload)
    if (!info) return false
    hasSavedCharacter.value = true
    characterSelection.value = 'saved'
    if (!silent) message.value = '已恢复上次保存的人物模型'
    return true
  } catch (error) {
    console.warn('[WorldSandbox] 人物存档恢复失败', error)
    if (!silent) message.value = '人物模型恢复失败：' + (error?.message || '存档可能已损坏')
    return false
  }
}

function clearSavedPlayerCharacter() {
  try {
    localStorage.removeItem(PLAYER_STORAGE_KEY)
    hasSavedCharacter.value = false
    if (characterSelection.value === 'saved') characterSelection.value = 'preset:male'
    message.value = '已删除人物存档；当前角色不受影响'
  } catch (error) {
    message.value = '删除人物存档失败：' + (error?.message || '未知错误')
  }
}

function handleSandboxRoadEditChange(payload) {
  if (payload?.phase === 'breakpoint-pick') {
    message.value = '点击道路上要加断点的位置（一次只加一个点）；Esc 取消'
    return
  }
  if (payload?.phase === 'breakpoint-cancelled') {
    message.value = '已取消添加断点'
    return
  }
  if (payload?.phase === 'breakpoint-added') {
    const id = payload?.id || selected?.userData?.sandboxModelId
    selected = (id ? engine.getSandboxModel?.(id) : null) || selected
    selectedIsPolylineRoad.value = isPolylineRoadModel(selected)
    syncObjects()
    saveSandbox()
    message.value = '已在该位置添加断点：拖它拐弯，或拖蓝色中心手柄整段平移'
    return
  }
  if (payload?.phase === 'breakpoint-failed') {
    message.value = payload.reason || '添加断点失败'
    return
  }
  if (payload?.phase === 'blocked') {
    message.value = `道路调整未生效：${payload.reason || '当前位置存在冲突'}`
    return
  }
  if (payload?.phase === 'cancelled') {
    message.value = '已取消道路拉伸，道路保持原长度和朝向。'
    return
  }
  if (payload?.phase !== 'committed') return
  const saved = persistRoadEdit(payload)
  message.value = saved
    ? '道路端点已调整并保存。'
    : '道路端点已调整，但存档失败，请检查存储空间后重试。'
}

function applySnapshotEnvironment(snapshot) {
  if (!snapshot?.environment) return
  time.value = Number.isFinite(Number(snapshot.environment.time)) ? Number(snapshot.environment.time) : 14
  timeEnabled.value = snapshot.environment.timeEnabled !== false
  // 老存档只有 clear/rain；新模式（多云/阴/雪/雾）按已注册模式恢复，未知回退晴天
  const storedWeather = String(snapshot.environment.weather || 'clear')
  weather.value = Object.prototype.hasOwnProperty.call(WEATHER_MODES, storedWeather) ? storedWeather : 'clear'
  weatherEnabled.value = snapshot.environment.weatherEnabled !== false
  weatherIntensity.value = Number.isFinite(Number(snapshot.environment.weatherIntensity))
    ? Math.min(100, Math.max(0, Number(snapshot.environment.weatherIntensity)))
    : 50
  wind.value = Number.isFinite(Number(snapshot.environment.wind)) ? Number(snapshot.environment.wind) : 20
  windEnabled.value = snapshot.environment.windEnabled !== false
  sandboxWindDirection = {
    x: Number(snapshot.environment.windDirection?.x),
    z: Number(snapshot.environment.windDirection?.z),
  }
  artificialLightingEnabled.value = snapshot.environment.artificialLightingEnabled !== false
  updateEnvironment()
  engine?.setWeatherMode?.(weather.value, Number(weatherIntensity.value) / 100)
}

async function applySandboxSnapshot(snapshot, { sourceLabel = '本地' } = {}) {
  if (!snapshot || ![1, 2, 3, 4, 5].includes(snapshot.version) || !Array.isArray(snapshot.models)) {
    throw new Error('保存文件版本不兼容')
  }
  if (isAssetBackedSnapshot(snapshot)) {
    if (!assetSceneMode) throw new Error('当前场景模式不支持模型资产快照，请刷新页面重新载入')
    const restored = await restoreAssetSnapshotIntoEngine(engine, snapshot, { apiBase: API_BASE })
    if (restored.failures.length) {
      console.warn('[WorldSandbox] 部分模型资产实例恢复失败：', restored.failures.slice(0, 8))
    }
    worldState.value = engine.getSandboxWorldState() || worldState.value
    objectsById.clear()
    for (const item of engine.getSandboxModels?.() || []) {
      const model = engine.getSandboxModel?.(item.id)
      if (model) objectsById.set(String(item.id), model)
    }
    referenceFeatureInfoIndex.value = featureInfoIndexFromAssetSnapshot(snapshot)
    applySnapshotEnvironment(snapshot)
    if (snapshot.selectedModelId) {
      const selectedModel = engine.getSandboxModel?.(String(snapshot.selectedModelId)) || null
      if (selectedModel) {
        selected = selectedModel
        objectsById.set(String(snapshot.selectedModelId), selectedModel)
        engine.selectSandboxModel(String(snapshot.selectedModelId))
      }
    }
    syncObjects()
    saveStatus.value = snapshot.savedAt
      ? sourceLabel + '版本 · ' + new Date(snapshot.savedAt).toLocaleString()
      : '已载入' + sourceLabel + '场景'
    const failedCount = restored.failures.length
    const missingCount = Array.isArray(restored.missingAssets) ? restored.missingAssets.length : 0
    const detail = failedCount || missingCount
      ? `；${failedCount} 个实例恢复失败${missingCount ? '（缺失资产 ' + missingCount + ' 个）' : ''}`
      : ''
    message.value = `已载入${sourceLabel}场景（模型资产实例），共 ${restored.restored} 个模型${detail}`
    return
  }
  if (snapshot.world) {
    const restoredWorld = engine.restoreSandboxWorld(snapshot.world)
    if (!restoredWorld) {
      // 参考校园：旧版 54×42 空白沙盒世界字段或非法参考世界字段无法套用，但快照中的模型与环境仍可叠加到参考校园。
      if (isReferenceCampusScene) {
        console.info('[WorldSandbox] 快照的世界区块与参考校园底景不兼容，已忽略世界区块，仅恢复模型与环境')
      } else {
        throw new Error('世界区块存档无效或与当前区块规格不兼容')
      }
    }
    worldState.value = engine.getSandboxWorldState() || worldState.value
  } else {
    worldState.value = engine.getSandboxWorldState()
  }
  const loader = new THREE.ObjectLoader()
  const snapshotItems = snapshot.models.filter(item => (
    item && item.id !== undefined && item.id !== null
    && (item.object || item.referenceModel?.featureId || extractSandboxGlbRef(item))
  ))
  const lightweightItems = snapshotItems.filter(item => item.referenceModel?.featureId)
  const glbItems = snapshotItems.filter(item => !item.referenceModel?.featureId && extractSandboxGlbRef(item))
  const fullItems = snapshotItems.filter(item => !item.referenceModel?.featureId && !extractSandboxGlbRef(item) && item.object)
  // 先解析所有完整模型，解析失败时不改动当前场景。
  const restoredModels = fullItems.map(item => {
    const model = loader.parse(item.object)
    model.name = item.name || model.name || '已保存模型'
    applyTextPlates(THREE, model)
    model.userData = {
      ...(model.userData || {}),
      proceduralModelCapabilityControlDocument: model.userData?.proceduralModelCapabilityControlDocument
        || createCapabilityControlDocument({ manifest: model.userData?.proceduralModelCapabilityManifest }),
    }
    return { id: String(item.id), model }
  })
  // GLB 条目从服务端异步重新加载；单个失败只警告，不阻塞其它模型恢复。
  const glbFailures = []
  const restoredGlbModels = []
  for (const result of await loadSandboxGlbSnapshotItems(glbItems, { apiBase: API_BASE })) {
    if (result.error) {
      const name = String(result.item?.name || result.item?.sandboxGlb?.originalName || result.id)
      console.warn('[WorldSandbox] GLB 模型恢复失败', result.id, result.error)
      glbFailures.push({ id: result.id, name, error: result.error?.message || String(result.error) })
      continue
    }
    restoredGlbModels.push({ id: result.id, model: result.model })
  }
  if (disposed) {
    for (const { model } of restoredGlbModels) disposeSandboxObjectResources(model)
    return
  }

  // 参考校园沙盒：初始化时已预转换 89 栋可编辑模型。恢复快照时把当前默认模型与快照对齐：
  // - 轻量描述（未修改模型）保留已有模型，缺失时按参考配方重建；
  // - 完整模型（已修改/新增）移除同 ID 默认模型后完整还原；
  // - 标记快照严格移除已删除的默认模型；兼容旧快照时仅移除被覆盖的对应建筑。
  if (isReferenceCampusScene) {
    const itemsById = new Map(snapshotItems.map(item => [String(item.id), item]))
    const snapshotOverrides = collectSnapshotReferenceFeatureOverrides(snapshot)
    const snapshotFeatureIds = new Set(snapshotOverrides.map(entry => String(entry.featureId)))
    for (const item of lightweightItems) snapshotFeatureIds.add(String(item.referenceModel.featureId))
    const strictReferenceSet = snapshot.referenceCampusEditableBuildings === true
    for (const current of [...(engine.getSandboxModels?.() || [])]) {
      const id = String(current.id)
      const model = engine.getSandboxModel(id)
      if (!model) continue
      const isAuto = model.userData?.referenceFeatureAuto === true
      const item = itemsById.get(id)
      const keepLightweight = Boolean(item?.referenceModel?.featureId) && isAuto
        && String(model.userData?.referenceFeatureId ?? '') === String(item.referenceModel.featureId)
      if (keepLightweight) continue
      if (item?.referenceModel?.featureId || item?.object) {
        engine.removeSandboxModel(id)
        objectsById.delete(id)
        continue
      }
      const featureId = String(model.userData?.referenceFeatureId ?? '')
      if (!isAuto || strictReferenceSet || snapshotFeatureIds.has(featureId)) {
        engine.removeSandboxModel(id)
        objectsById.delete(id)
      }
    }
  }

  const registeredIds = []
  try {
    if (isReferenceCampusScene) {
      for (const item of lightweightItems) {
        const id = String(item.id)
        const existing = engine.getSandboxModel?.(id)
        if (existing) {
          objectsById.set(id, existing)
          continue
        }
        const ref = item.referenceModel
        const attached = engine.restoreReferenceFeatureModel?.({
          id,
          featureId: ref.featureId,
          mode: ref.mode,
          name: item.name || ref.name,
          featureName: ref.featureName,
          createdAt: ref.createdAt ?? null,
        })
        if (!attached?.id) throw new Error('参考建筑模型重建失败：' + ref.featureId)
        const rebuilt = engine.getSandboxModel(attached.id)
        if (rebuilt) objectsById.set(attached.id, rebuilt)
        registeredIds.push(attached.id)
      }
    }
    for (const { id, model } of [...restoredModels, ...restoredGlbModels]) {
      // ObjectLoader / GLB 恢复已应用完整 Transform；显式传回原位置，避免 addSandboxModel 的新模型默认落点覆盖存档坐标。
      const registeredId = engine.addSandboxModel(model, {
        name: model.name,
        id,
        position: { x: model.position.x, y: model.position.y, z: model.position.z },
        ...(isReferenceCampusScene ? { select: false } : {}),
      })
      registeredIds.push(registeredId)
      objectsById.set(registeredId, model)
    }
  } catch (error) {
    for (const id of registeredIds) {
      engine.removeSandboxModel(id)
      objectsById.delete(id)
    }
    throw error
  }
  // 恢复底景覆盖关系（顶层记录 + 模型 userData/轻量描述兜底）：隐藏原底景并停用其碰撞/入口。
  // 参考沙盒中保留的默认预转换模型仍需要各自的覆盖记录，这里与快照记录合并后统一恢复。
  const snapshotOverrides = collectSnapshotReferenceFeatureOverrides(snapshot)
  let referenceFeatureOverrides = snapshotOverrides
  if (isReferenceCampusScene) {
    const autoIds = new Set(engine.getReferenceFeatureAutoModelIds?.() || [])
    const keptOverrides = (engine.getReferenceFeatureOverrides?.() || [])
      .filter(entry => autoIds.has(String(entry.modelId)))
    const byFeature = new Map(snapshotOverrides.map(entry => [String(entry.featureId), entry]))
    for (const entry of keptOverrides) {
      if (!byFeature.has(String(entry.featureId))) byFeature.set(String(entry.featureId), entry)
    }
    referenceFeatureOverrides = Array.from(byFeature.values())
  }
  engine.restoreReferenceFeatureOverrides?.(referenceFeatureOverrides)
  applySnapshotEnvironment(snapshot)
  if (snapshot.selectedModelId) {
    const selectedModel = engine.getSandboxModel?.(String(snapshot.selectedModelId)) || null
    if (selectedModel) {
      selected = selectedModel
      objectsById.set(String(snapshot.selectedModelId), selectedModel)
      engine.selectSandboxModel(String(snapshot.selectedModelId))
    }
  }
  syncObjects()
  saveStatus.value = snapshot.savedAt
    ? sourceLabel + '版本 · ' + new Date(snapshot.savedAt).toLocaleString()
    : '已载入' + sourceLabel + '场景'
  const totalModels = engine.getSandboxModels?.().length ?? objectsById.size
  if (glbFailures.length) {
    const failedNames = glbFailures.map(item => item.name).slice(0, 3).join('、')
    message.value = `已载入${sourceLabel}场景，共 ${totalModels} 个模型；${glbFailures.length} 个 GLB 模型加载失败（${failedNames}${glbFailures.length > 3 ? ' 等' : ''}），其余模型已正常恢复`
  } else {
    message.value = '已载入' + sourceLabel + '场景，共 ' + totalModels + ' 个模型'
  }
}

async function restoreSandbox() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return false
    const snapshot = JSON.parse(raw)
    // 资产场景模式下忽略旧格式本地快照（避免把 referenceModel/完整模型旧存档混入新场景）。
    if (assetSceneMode && !isAssetBackedSnapshot(snapshot)) {
      backupLegacyLocalSnapshot(raw)
      console.info('[WorldSandbox] 已忽略旧格式本地快照，使用共享世界的模型资产场景（旧快照已备份保留）')
      return false
    }
    // 旧的空白沙盒本地快照不覆盖参考校园默认场景；保留原始数据并复制备份，不无声删除。
    if (!assetSceneMode && isReferenceCampusScene && !isReferenceCampusSnapshot(snapshot)) {
      backupLegacyLocalSnapshot(raw)
      console.info('[WorldSandbox] 已忽略旧版空白沙盒本地快照，使用参考校园默认场景（旧快照已备份保留）')
      return false
    }
    await applySandboxSnapshot(snapshot, { sourceLabel: '本地' })
    return true
  } catch (error) {
    saveStatus.value = '恢复失败'
    message.value = '本地沙盒恢复失败：' + (error?.message || '保存数据可能已损坏')
    return false
  }
}

function buildRawEnvironment() {
  // MVP 环境开关由世界配置持有；这里仅把有效值适配到现有 Three.js Runtime。
  // 关闭时间系统时保留当前小时，关闭天气/降雨时不创建雨效，关闭风力时风速归零。
  // 主场景与编辑器预览共用这一份 raw 配置，由各自 Runtime 归一化，避免两套天气状态。
  return {
    time: Number(time.value),
    // 雨天由天气模式决定（进入下雨模式即自动下雨，不再有独立降雨开关）
    weather: weatherEnabled.value && weather.value === 'rain' ? 'rain' : 'clear',
    wind: windEnabled.value ? Number(wind.value) / 100 : 0,
    windDirection: { ...sandboxWindDirection },
    artificialLightingEnabled: artificialLightingEnabled.value,
  }
}
function updateEnvironment() {
  if (!engine) return
  const nextEnvironment = engine.setEnvironment(buildRawEnvironment())
  if (nextEnvironment?.windDirection) sandboxWindDirection = { ...nextEnvironment.windDirection }
  // setEnvironment 会按时间重算光照；随后重新应用天气模式与强度，
  // 避免拖动时间滑杆后天气光照/云雪雾被重置回默认。
  engine.setWeatherMode?.(
    weatherEnabled.value ? weather.value : 'clear',
    Number(weatherIntensity.value) / 100,
  )
}
const previewEnvironment = computed(() => buildRawEnvironment())
function executeTask() {
  const text = command.value.trim()
  if (!text) return
  if (/创建.*(立方体|方块|cube)/i.test(text)) addModel('box')
  else if (/创建.*(球体|球|sphere)/i.test(text)) addModel('sphere')
  else if (/创建.*(圆柱|cylinder)/i.test(text)) addModel('cylinder')
  else if (/创建.*(圆锥|cone)/i.test(text)) addModel('cone')
  else if (/创建.*(环形|torus)/i.test(text)) addModel('torus')
  else if (/雨|rain/i.test(text)) { weather.value = 'rain'; updateEnvironment(); message.value = '环境已切换为雨天' }
  else if (/晴天|放晴|clear/i.test(text)) { weather.value = 'clear'; updateEnvironment(); message.value = '环境已切换为晴天' }
  else if (/(时间|time)[^0-9]*(\d{1,2})/i.test(text)) {
    if (!timeEnabled.value) {
      message.value = '时间系统已关闭，请先启用后再调整时间'
    } else {
      const hour = Number(text.match(/(?:时间|time)[^0-9]*(\d{1,2})/i)[1])
      time.value = Math.min(24, Math.max(0, hour))
      updateEnvironment()
      message.value = '时间已调整为 ' + time.value + ':00'
    }
  } else if (/删除|delete/i.test(text)) deleteSelected()
  else if (/复制|duplicate/i.test(text)) duplicateSelected()
  else if (/移动|move/i.test(text)) {
    const match = text.match(/(-?\d+(?:\.\d+)?)[,，\s]+(-?\d+(?:\.\d+)?)[,，\s]+(-?\d+(?:\.\d+)?)/)
    if (!selected) message.value = '请先选择一个模型'
    else if (!match) message.value = '移动指令格式：移动 2,0,3'
    else {
      engine?.setSandboxModelTransform(selected.userData.sandboxModelId, {
        position: { x: Number(match[1]), y: Number(match[2]), z: Number(match[3]) },
      })
      message.value = '模型已移动到指定坐标'
    }
  } else if (/旋转|rotate/i.test(text)) {
    const degrees = Number((text.match(/-?\d+(?:\.\d+)?/) || [0])[0])
    if (!selected) message.value = '请先选择一个模型'
    else {
      engine?.setSandboxModelTransform(selected.userData.sandboxModelId, {
        rotation: { y: selected.rotation.y + THREE.MathUtils.degToRad(degrees) },
      })
      message.value = '模型已旋转 ' + degrees + '°'
    }
  } else message.value = '试试：创建球体、移动 2,0,3、旋转 45、切换雨天、时间 18 点、复制、删除。'
  command.value = ''
  syncObjects()
}
onMounted(async () => {
  disposed = false
  // 确保拿到当前会话用户；未登录时由 App.vue 路由守卫跳转登录页。
  if (!currentUser.value) await loadCurrentUser()
  if (isAdmin.value && new URLSearchParams(window.location.search).get('assistant') === 'global') {
    globalAssistantOpen.value = true
  }
  loadMyPublishRequests()
  window.addEventListener('keydown', onSandboxHotkey)
  if (compactMediaQuery?.addEventListener) compactMediaQuery.addEventListener('change', syncCompactMode)
  else compactMediaQuery?.addListener?.(syncCompactMode)
  try {
    // 先确定即将载入的快照格式：新格式（模型资产 + 场景实例）直接用资产构建场景，
    // 不再请求/渲染参考校园 v2 底景数据集；旧格式（或尚无快照）保持原参考校园底景流程兼容。
    const initialWorkspaceState = currentUser.value
      ? await collabClient.fetchWorkspace().catch(() => null)
      : null
    const localRaw = localStorage.getItem(STORAGE_KEY)
    let localSnapshot = null
    try { localSnapshot = localRaw ? JSON.parse(localRaw) : null } catch { localSnapshot = null }
    const candidateSnapshot = initialWorkspaceState?.workspace?.snapshot || localSnapshot || null
    assetSceneMode = isAssetBackedSnapshot(candidateSnapshot)
    assetSceneModeUi.value = assetSceneMode
    const callbacks = {
      onReady: () => {
        worldState.value = engine?.getSandboxWorldState?.() || null
        message.value = assetSceneMode
          ? '模型资产场景已就绪：每个要素都是独立模型实例，共享模型资产库去重存储。'
          : '校园参考数据 v2 已就绪（参考数据，非测绘），可生成模型并放置到场景中。'
      },
      onError: error => { message.value = '沙盒初始化失败：' + (error?.message || '未知错误') },
      onSandboxModelsChange: list => { objects.value = list },
      onSandboxWorldChange: state => { worldState.value = state },
      onSandboxChunkSelectionChange: handleSandboxChunkSelectionChange,
      onSandboxPlacementChange: handlePlacementChange,
      onSandboxModelSelected: handleModelSelected,
      onObjectSelected: handleSceneFeatureSelected,
      onSandboxInteractionPromptChange: payload => {
        if (payload?.visible) message.value = payload.text
        else if (message.value.startsWith('靠近 ')) message.value = '使用 WASD 或方向键移动人物，靠近模型按 E 交互。'
      },
      onSandboxModelInteract: handleSandboxModelInteract,
      onSandboxRoadEditChange: handleSandboxRoadEditChange,
      onSandboxFootprintDrawingChange: handleFootprintDrawingChange,
      onPlayerWaterStateChange: state => { playerWaterState.value = state ? { ...state } : null },
    }
    if (assetSceneMode) {
      assetCampusSceneContext = resolveCampusSceneContext(candidateSnapshot)
      referenceFeatureInfoIndex.value = featureInfoIndexFromAssetSnapshot(candidateSnapshot)
      referenceCampusStatusText.value = '模型资产实例：' + (Array.isArray(candidateSnapshot?.models) ? candidateSnapshot.models.length : 0)
        + ' 个实例 / ' + (Array.isArray(candidateSnapshot?.assets) ? candidateSnapshot.assets.length : 0) + ' 份资产'
      engine = createCampusEngine(viewport.value, callbacks, {
        sceneType: 'campus-assets',
        isometricRpg: true,
        viewMode: '3d',
        sandboxFeatures: true,
        campusScene: assetCampusSceneContext,
        campusFeatureInfoById: referenceFeatureInfoIndex.value,
      })
    } else {
      // 编辑台打开时先异步加载参考底景数据（来自后端接口；失败/空数据自动降级到仓库内置示例），
      // 再构建只读要素信息索引与初始化引擎。
      const referenceLoad = await loadReferenceCampusV2({ apiBase: API_BASE })
      const referenceFeatureCollection = referenceLoad.dataset
      referenceFeatureInfoIndex.value = buildCampusFeatureInfoIndex(referenceFeatureCollection)
      referenceCampusStatusText.value = formatReferenceCampusV2StatusText(referenceFeatureCollection.metadata?.counts)
      engine = createCampusEngine(viewport.value, callbacks, {
        // 底景与首页一致：没有共享工作区快照时默认加载校园参考数据 v2（1 世界单位 = 1 m，非测绘）；
        // sandboxFeatures 在此基础上开放沙盒模型、地块与角色覆盖层能力。
        sceneType: SANDBOX_SCENE_TYPE,
        isometricRpg: true,
        viewMode: '3d',
        featureCollection: referenceFeatureCollection,
        sandboxFeatures: true,
      })
    }
    await engine.init()
    if (disposed) return
    if (!assetSceneMode) {
      console.info(
        '[ReferenceCampus] 沙盒已加载校园参考数据 v2（参考数据，非测绘）',
        referenceFeatureInfoIndex.value.size,
        '（来自后端接口或示例回退）',
      )
    }
    if (showPhysicsDiagnostics) {
      const refreshDiagnostics = () => {
        physicsDiagnostics.value = engine?.getPhysicsDiagnostics?.() || null
      }
      refreshDiagnostics()
      physicsDiagnosticsTimer = window.setInterval(refreshDiagnostics, 150)
    }
    engine.setMode('overview')
    engine.setViewMode('free')
    engine.setSandboxTransformMode(transformMode.value)
    const sharedRestored = await loadSharedWorkspace(initialWorkspaceState)
    const restored = sharedRestored || await restoreSandbox()
    if (!restored) {
      updateEnvironment()
      syncObjects()
    }
    // 共享世界为空时保留本地快照作为首次上传的基线；已有服务端快照时以载入结果为准。
    if (sharedRestored) {
      collabSnapshot.value = buildSandboxSnapshot()
    } else if (!collabHasServerSnapshot.value) {
      collabSnapshot.value = null
    }
    startCollabTimers()
    void focusSharedChunk()
    // 人物模型独立存档：无论沙盒是否恢复成功都尝试还原上次保存的角色。
    refreshSavedCharacterFlag()
    const restoredCharacter = restorePlayerCharacterFromStorage({ silent: true })
    // 没有人物存档时默认男性角色
    if (!restoredCharacter) {
      characterSelection.value = 'preset:male'
      engine?.setPlayerCharacterPreset?.('male')
    }
    // 资产库加载失败只提示不阻断，loadMyAssets 内部已兜底
    loadMyAssets()
  } catch (error) {
    message.value = '沙盒初始化失败：' + (error?.message || '未知错误')
  }
})
onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('keydown', onSandboxHotkey)
  if (compactMediaQuery?.removeEventListener) compactMediaQuery.removeEventListener('change', syncCompactMode)
  else compactMediaQuery?.removeListener?.(syncCompactMode)
  handleCollabBeforeUnload()
  stopCollabTimers()
  if (physicsDiagnosticsTimer !== null) window.clearInterval(physicsDiagnosticsTimer)
  physicsDiagnosticsTimer = null
  for (const task of aiTasks.value) {
    const ctx = aiTaskContexts.get(task.id)
    if (!ctx) continue
    ctx.cancelled = true
    ctx.controller?.abort()
    if (!ctx.running) disposeAiTaskContext(ctx)
  }
  aiTaskContexts.clear()
  aiTasks.value = []
  closeAiReview()
  engine?.dispose()
  engine = null
  objectsById.clear()
  selected = null
})
</script>

<template>
  <main class="world-mvp" :class="{ 'is-left-sidebar-collapsed': !leftSidebarOpen, 'is-right-sidebar-collapsed': !rightSidebarOpen }" @click="userMenuOpen = false">
    <div ref="viewport" class="world-mvp__viewport"></div>

    <aside v-if="showPhysicsDiagnostics && physicsDiagnostics" class="world-mvp__physics-debug">
      <strong>物理诊断（debug=physics）</strong>
      <span>输入：{{ physicsDiagnostics.movement.requested ? '持续按下' : '无' }} · 按键 {{ physicsDiagnostics.movement.keys.join(', ') || '—' }}</span>
      <span>期望速度：{{ JSON.stringify(physicsDiagnostics.movement.commandedVelocity) }}</span>
      <span>实际速度：{{ JSON.stringify(physicsDiagnostics.movement.actualVelocity) }}</span>
      <span>物理步数：{{ physicsDiagnostics.movement.physicsStepCount }} · 累积器 {{ Number(physicsDiagnostics.accumulator).toFixed(4) }}s</span>
      <span>刚体位置：{{ JSON.stringify(physicsDiagnostics.movement.physicsPosition) }}</span>
      <span>相机角色位置：{{ JSON.stringify(physicsDiagnostics.movement.position) }}</span>
    </aside>
    <div v-if="playerWaterState" class="world-mvp__water-status">
      <strong>涉水状态</strong>
      <span>水深 {{ playerWaterState.depth.toFixed(2) }} m</span>
      <span>水面高度 {{ playerWaterState.surfaceHeight.toFixed(2) }} m</span>
      <span>角色浸入 {{ playerWaterState.immersionDepth.toFixed(2) }} m</span>
      <span>浸入比例 {{ Math.round(playerWaterState.characterImmersionRatio * 100) }}%</span>
    </div>

    <header class="world-mvp__header">
      <div class="world-mvp__brand-wrap">
        <div class="world-mvp__brand">
          <BrandLogo class="world-mvp__mark" />
          <div>
            <strong>{{ siteSettings.sandboxBrandName }}</strong>
            <span>{{ siteSettings.sandboxBrandSubtitle }}</span>
          </div>
        </div>
        <span class="world-mvp__crumb-sep" aria-hidden="true"></span>
        <span class="world-mvp__crumb" title="校园参考场景 v2 · 南昌工学院">校园参考场景 v2 · 南昌工学院</span>
      </div>

      <div class="world-mvp__view-switch" role="group" aria-label="沙盒视角">
        <button type="button" :class="{ active: sandboxViewMode === 'free' }" @click="selectSandboxViewMode('free')">自由视角</button>
        <button type="button" :class="{ active: sandboxViewMode === '2.5d' }" @click="selectSandboxViewMode('2.5d')">2.5D</button>
        <button type="button" :class="{ active: sandboxViewMode === '3d' }" @click="selectSandboxViewMode('3d')">3D</button>
      </div>

      <div class="world-mvp__header-actions">
        <button
          type="button"
          class="world-mvp__tasks-button"
          :class="{ active: aiTasksOpen }"
          aria-label="打开 AI 任务面板"
          @click="toggleAiTasksPanel"
        >
          <span v-if="aiTasksRunning" class="world-mvp__header-spinner" aria-hidden="true"></span>
          <span>AI 任务</span>
          <b v-if="aiTasksActiveCount" class="world-mvp__badge">{{ aiTasksActiveCount }}</b>
        </button>
        <button v-if="currentUser" type="button" class="world-mvp__header-btn world-mvp__ai-settings-button" :class="{ active: aiSettingsOpen }" @click="aiSettingsOpen = true">AI 设置</button>
        <button v-if="isAdmin" type="button" class="world-mvp__header-btn world-mvp__global-ai-button" :class="{ active: globalAssistantOpen }" @click="toggleGlobalAssistant">全局 AI</button>
        <button
          type="button"
          class="world-mvp__header-btn world-mvp__chunk-toggle-button"
          :class="{ active: chunkManagementButton.active }"
          :aria-pressed="chunkManagementButton.ariaPressed"
          :title="chunkManagementButton.active ? '退出地块管理' : '进入地块管理'"
          @click="toggleChunkManagement"
        >地块管理</button>
        <span class="world-mvp__save-pill" :class="saveStatusClass" :title="saveStatus">{{ saveStatus }}</span>
        <button type="button" class="world-mvp__header-btn" @click="openPublishDialog">发布</button>
        <button type="button" class="world-mvp__save-button" :disabled="placement.active" @click="saveSandbox">保存</button>
        <button
          type="button"
          class="world-mvp__header-btn world-mvp__collab-button"
          :class="{ active: collabPanelOpen }"
          @click="toggleCollabPanel"
        >
          <i class="world-mvp__collab-dot" :class="'is-' + collabStatus" :title="collabStatusText" aria-hidden="true"></i>
          <span>协作</span>
          <b v-if="collabOnline.length" class="world-mvp__badge">{{ collabOnline.length }}</b>
        </button>
        <div class="world-mvp__user-menu" @click.stop>
          <button type="button" class="world-mvp__avatar" aria-label="账号菜单" :aria-expanded="userMenuOpen" @click="toggleUserMenu">{{ userInitial }}</button>
          <div v-if="userMenuOpen" class="world-mvp__user-dropdown" role="menu">
            <div class="world-mvp__user-name">{{ currentUser ? (currentUser.displayName || currentUser.username) : '访客' }}</div>
            <button v-if="currentUser" type="button" class="world-mvp__user-dropdown-item" role="menuitem" @click="userMenuOpen = false; aiSettingsOpen = true">AI 设置</button>
            <a v-if="isAdmin" href="/admin?view=settings" role="menuitem" @click="userMenuOpen = false">站点设置</a>
            <a v-if="isAdmin" href="/admin" role="menuitem" @click="userMenuOpen = false">成员管理</a>
            <a v-if="currentUser" href="/" role="menuitem" @click="userMenuOpen = false">返回首页</a>
            <a href="/" role="menuitem" @click.prevent="handleLogout">退出登录</a>
          </div>
        </div>
      </div>
    </header>

    <button
      v-if="compactMode && (leftSidebarOpen || rightSidebarOpen)"
      type="button"
      class="world-mvp__drawer-backdrop"
      aria-label="关闭侧栏"
      @click="closeCompactSidebars"
    ></button>
    <div class="world-mvp__sidebar">
      <SceneResourcePanel
        :items="sceneResourceItems"
        :selected-id="selectedModelId"
        :selected-feature-id="selectedSceneFeature?.featureId || ''"
        v-model:active-tab="activeResourceTab"
        @select="handleResourceSelect"
        @add-model="openAddModelPanel()"
      />
    </div>

    <button type="button" class="world-mvp__sidebar-toggle world-mvp__sidebar-toggle--left" :aria-label="leftSidebarOpen ? '收起场景资源栏' : '展开场景资源栏'" :aria-expanded="leftSidebarOpen" @click="toggleLeftSidebar">{{ leftSidebarOpen ? '‹' : '›' }}</button>
    <div class="world-mvp__inspector">
      <InspectorPanel
        :model-info="inspectorModelInfo"
        :readonly-feature="selectedSceneFeature"
        :asset-library-busy="assetLibraryBusy"
        @close="clearModelSelection"
        @close-feature="clearSceneFeatureSelection"
        @ai-optimize="openAiOptimizeDialog(selectedModelReferenceFeatureId)"
        @edit-model="openModelEditor()"
        @reselect="beginMoveSelected"
        @precision="setMode('translate')"
        @road-endpoints="setMode('road-endpoints')"
        @archive="archiveSelectedModel"
        @duplicate="duplicateSelected"
        @delete="deleteSelected"
      />
    </div>
    <button type="button" class="world-mvp__sidebar-toggle world-mvp__sidebar-toggle--right" :aria-label="rightSidebarOpen ? '收起属性检查器' : '展开属性检查器'" :aria-expanded="rightSidebarOpen" @click="toggleRightSidebar">{{ rightSidebarOpen ? '›' : '‹' }}</button>

    <button type="button" class="world-mvp__env-pill" :class="{ active: sceneDrawerOpen }" @click="toggleSceneDrawer">
      <span class="world-mvp__env-dot" aria-hidden="true"></span>
      <span>{{ environmentPillLabel }}</span>
    </button>
    <div v-if="sceneDrawerOpen" class="world-mvp__drawer">
      <SceneDrawer
        v-model:open="sceneDrawerOpen"
        v-model:tab="sceneDrawerTab"
        v-model:time-enabled="timeEnabled"
        v-model:time="time"
        v-model:weather-enabled="weatherEnabled"
        v-model:weather="weather"
        v-model:weather-intensity="weatherIntensity"
        v-model:artificial-lighting-enabled="artificialLightingEnabled"
        v-model:wind-enabled="windEnabled"
        v-model:wind="wind"
        v-model:character-selection="characterSelection"
        v-model:character-prompt="characterPrompt"
        :weather-modes="weatherModes"
        :weather-intensity-label="weatherIntensityLabel"
        :world-size-text="worldSizeText"
        :chunk-count="worldState?.chunks?.length || (isReferenceCampusScene ? 15 : 1)"
        :is-reference-campus-scene="isReferenceCampusScene"
        :reference-campus-status-text="referenceCampusStatusText"
        :player-preset-options="playerPresetOptions"
        :character-busy="characterBusy"
        :has-saved-character="hasSavedCharacter"
        :model-count="sceneResourceItems.length"
        @update-environment="updateEnvironment"
        @apply-weather-mode="applyWeatherMode"
        @open-chunks="openChunkManagerFromDrawer"
        @open-publish="openPublishDialog"
        @apply-character="applyCharacterSelection"
        @generate-character="generateAiPlayerCharacter"
        @import-character="importPlayerCharacter"
        @save-character="savePlayerCharacterToStorage()"
        @restore-character="restorePlayerCharacterFromStorage()"
        @restore-default-character="engine?.restorePlayerCharacterFallback?.()"
        @clear-character="clearSavedPlayerCharacter"
      />
    </div>

    <div v-if="placement.active" class="world-mvp__context">
      <section class="ctx__placement">
        <header>
          <span>重新选址 · 全局视图</span>
          <strong>{{ placement.modelName || selectedName || '当前模型' }}</strong>
        </header>
        <p>沙盒保持全景视野。移动鼠标查看模型占地；绿色表示可放置，红色表示与已有模型或碰撞区域重叠。点击地面只锁定候选位置，不会落地或保存。</p>
        <div class="ctx__facts">
          <div v-if="placement.footprint">
            <span>最大水平占地范围</span>
            <b>{{ placement.footprint.width.toFixed(2) }} × {{ placement.footprint.depth.toFixed(2) }}</b>
            <small>世界单位 · 模型包围盒水平投影</small>
          </div>
          <div v-if="placement.target && placement.candidateLocked">
            <span>候选位置</span>
            <b>X {{ placement.target.x.toFixed(2) }} / Z {{ placement.target.z.toFixed(2) }}</b>
          </div>
        </div>
        <p class="ctx__status" :class="{ 'is-blocked': placement.blocked }">
          {{ placement.blocked ? `位置冲突：与“${placement.blockerName || '已有物体'}”重叠，禁止落地。` : placement.candidateLocked ? '候选位置已锁定且无冲突，可以确认落地。' : '尚未锁定位置，请在沙盒地面点击目标位置。' }}
        </p>
        <div v-if="!isReferenceCampusScene" class="ctx__expand">
          <span>空间不足？直接扩建世界</span>
          <div class="world-mvp__expand-grid">
            <span></span><button type="button" @click="expandWorld('north')">北</button><span></span>
            <button type="button" @click="expandWorld('west')">西</button><span class="world-mvp__world-center">扩建</span><button type="button" @click="expandWorld('east')">东</button>
            <span></span><button type="button" @click="expandWorld('south')">南</button><span></span>
          </div>
        </div>
        <p v-else class="ctx__note">如需在校园外选址，请先在地块管理中点击地块边缘的「+」扩建空地块。</p>
      </section>
      <div class="ctx__bar">
        <button type="button" class="ctx__primary" :disabled="!placement.candidateLocked || placement.blocked" @click="confirmPlacement">确认落地</button>
        <button type="button" :disabled="!placement.candidateLocked" @click="unlockPlacementCandidate">重新选择</button>
        <button type="button" @click="cancelPlacement">取消</button>
      </div>
    </div>
    <div v-else-if="footprintDrawing" class="world-mvp__context">
      <div class="ctx__hint">正在勾绘：已点 {{ footprintPoints.length }} 个顶点。继续点击地面加点；双击最后一个点或按 Enter 闭合，Backspace 撤销，Esc 取消。</div>
      <div class="ctx__bar">
        <button type="button" class="ctx__primary" @click="finishFootprintDrawing">完成轮廓</button>
        <button type="button" @click="undoFootprintPoint">撤销上一点</button>
        <button type="button" @click="cancelFootprintSketch">取消</button>
      </div>
    </div>
    <div v-else-if="selectedName && selectedModelId" class="world-mvp__context">
      <template v-if="precisionModeActive && transformMode === 'road-endpoints'">
        <div class="ctx__hint">蓝色中心手柄拖动整段截面（两侧路缘一起走，宽度不变）适合拐弯/挪段；黄色角手柄只调这一侧路缘的宽度。「添加断点」后点击道路上要加点的位置，一次只加一个断点，拖它就能拉出弧度。</div>
        <div class="ctx__bar">
          <span class="ctx__label">道路端点</span>
          <button type="button" @click="addSelectedRoadPoint">添加断点</button>
          <button type="button" :disabled="!selectedIsPolylineRoad" @click="removeSelectedRoadPoint">删除断点</button>
          <button type="button" class="ctx__primary" @click="finishContextTool">完成</button>
        </div>
      </template>
      <template v-else-if="precisionModeActive">
        <div class="ctx__hint">当前仅操作这个模型。拖动坐标轴调整对象，镜头输入已锁定。</div>
        <div class="ctx__bar">
          <span class="ctx__label">精细调整</span>
          <button type="button" :class="{ active: transformMode === 'translate' }" @click="setMode('translate')">位置</button>
          <button type="button" :class="{ active: transformMode === 'rotate' }" @click="setMode('rotate')">旋转</button>
          <button type="button" v-if="!selectedIsRoad" :class="{ active: transformMode === 'scale' }" @click="setMode('scale')">缩放</button>
          <button type="button" class="ctx__primary" @click="finishContextTool">完成</button>
        </div>
      </template>
      <div v-else class="ctx__bar">
        <button type="button" @click="setMode('translate')">移动</button>
        <button type="button" @click="setMode('rotate')">旋转</button>
        <button type="button" :disabled="selectedIsRoad" :title="selectedIsRoad ? '道路请使用道路端点或移动' : ''" @click="setMode('scale')">缩放</button>
        <button type="button" v-if="selectedIsRoad" @click="setMode('road-endpoints')">道路端点</button>
        <button type="button" class="ctx__primary" @click="finishContextTool">完成</button>
      </div>
    </div>

    <section v-if="collabPanelOpen" class="world-mvp__collab-panel" aria-live="polite">
      <header>
        <div>
          <b>共享世界</b>
          <span class="world-mvp__collab-state" :class="'is-' + collabStatus">{{ collabStatusText }}</span>
        </div>
        <button type="button" class="world-mvp__collab-close" aria-label="关闭协作面板" @click="collabPanelOpen = false">×</button>
      </header>
      <p v-if="collabError" class="world-mvp__collab-error">{{ collabError }}</p>
      <div class="world-mvp__collab-meta">版本 R{{ collabRevision }} · 在线 {{ collabOnline.length }} 人 · 我的锁 {{ myCollabLocks.length }}</div>
      <div class="world-mvp__collab-section">
        <strong>在线成员</strong>
        <div v-if="!collabOnline.length" class="world-mvp__collab-empty">暂无在线成员</div>
        <div v-for="member in collabOnline" :key="member.userId" class="world-mvp__collab-member">
          <span>{{ member.displayName || member.username }}<small v-if="member.userId === currentUser?.id">（我）</small></span>
          <em>{{ member.currentChunk || '浏览中' }}</em>
        </div>
      </div>
      <div v-if="collabLocks.length" class="world-mvp__collab-section">
        <strong>地块编辑锁</strong>
        <div v-for="lock in collabLocks" :key="lock.chunkKey" class="world-mvp__collab-lock">
          <span><b>{{ lock.chunkKey }}</b> {{ lock.displayName || lock.username }}<small v-if="lock.userId === currentUser?.id">（我）</small></span>
          <button v-if="isAdmin" type="button" @click="forceUnlockSharedChunk(lock.chunkKey)">强制解锁</button>
        </div>
      </div>
      <div class="world-mvp__collab-actions">
        <button type="button" @click="refreshSharedWorkspace({ reload: true })">刷新共享世界</button>
        <button type="button" :disabled="collabSyncInFlight" @click="syncSandboxToShared()">{{ collabSyncInFlight ? '同步中…' : '立即同步' }}</button>
      </div>
      <p class="world-mvp__collab-hint">不同地块可同时编辑；同一地块按版本号拦截覆盖。已发布模型普通成员不可删除或修改。</p>
    </section>

    <section v-if="managementMode === 'chunks' && !placement.active" class="world-mvp__chunk-manager">
      <div class="world-mvp__chunk-manager-head">
        <div>
          <b>地块管理已开启</b>
          <span v-if="isReferenceCampusScene">参考校园为米制底景，按粗粒度地块（约 320×337 m/块）划分；点击地块边缘的「+」可单块扩建周边空地块（只增加空间，不移动已有内容）；选中地块可回收，但地块内有玩家、模型或碰撞占用时会拒绝并列出占用者，锚点地块受保护。点击地面选择地块，Ctrl / Shift / Cmd 可多选。</span>
          <span v-else>直接点击沙盒地面选择地块；Ctrl / Shift / Cmd 点击可多选。场景模型保持显示。</span>
        </div>
        <div class="world-mvp__chunk-manager-actions">
          <span>已选 {{ selectedChunks.length }} / {{ worldState?.chunks?.length || 0 }}</span>
          <button type="button" @click="selectedChunkKeys = []; selectedChunkKey = ''; engine?.setSandboxChunkSelection?.([])">清空</button>
          <button type="button" class="danger" :disabled="!selectedChunks.length" @click="removeSelectedWorldChunks">回收选中</button>
          <button type="button" class="primary" @click="toggleChunkManagement">完成</button>
        </div>
      </div>
      <div v-if="selectedChunks.length" class="world-mvp__chunk-manager-selected">
        <b>当前选择</b>
        <span v-for="chunk in selectedChunks.slice(0, 8)" :key="chunk.x + ':' + chunk.z">({{ chunk.x }}, {{ chunk.z }}){{ chunk.x === 0 && chunk.z === 0 ? ' · 锚点' : '' }}</span>
        <small v-if="selectedChunks.length > 8">另有 {{ selectedChunks.length - 8 }} 块已选</small>
      </div>
      <div class="world-mvp__chunk-manager-expand">
        <div class="world-mvp__chunk-manager-size">
          <span>当前世界尺寸</span>
          <strong>{{ worldSizeText }}</strong>
        </div>
        <div class="world-mvp__chunk-manager-expand-actions">
          <span v-if="isReferenceCampusScene">点击地块边缘的「+」可扩建空地块（单块，只增加空间，不移动已有内容）；选中地块可回收，但地块内有玩家、模型或碰撞占用时会拒绝并列出占用者，锚点地块受保护。</span>
          <span v-else>点击地块边缘的 + 即可朝该方向扩建（只增加空间，不移动已有模型）</span>
        </div>
      </div>
      <div v-if="reclaimFeedback" class="world-mvp__reclaim-feedback" :class="reclaimFeedback.type" role="status" aria-live="polite">
        <b>{{ reclaimFeedback.title }}</b>
        <p>{{ reclaimFeedback.message }}</p>
        <ul v-if="reclaimFeedback.blockers.length"><li v-for="(blocker, index) in reclaimFeedback.blockers" :key="index">{{ blocker }}</li></ul>
      </div>
    </section>

    <aside
      v-if="addModelOpen && !placement.active && !footprintDrawing"
      class="world-mvp__add-panel"
      role="dialog"
      aria-label="添加模型"
    >
      <header class="world-mvp__add-head">
        <div>
          <strong>添加模型</strong>
          <span>AI 生成、内置素材、资产库、GLB 上传与基础模型</span>
        </div>
        <button type="button" class="world-mvp__icon-btn" aria-label="关闭添加模型面板" @click="addModelOpen = false">×</button>
      </header>
      <nav class="world-mvp__add-tabs" role="tablist" aria-label="添加模型方式">
        <button
          v-for="tab in addModelTabs"
          :key="tab.id"
          type="button"
          role="tab"
          :aria-selected="addModelTab === tab.id"
          :class="{ active: addModelTab === tab.id }"
          @click="addModelTab = tab.id"
        >{{ tab.label }}</button>
      </nav>
      <div class="world-mvp__add-body">
        <template v-if="addModelTab === 'ai'">
          <section class="world-mvp__form-section">
            <label class="world-mvp__form-label" for="sandbox-ai-prompt">模型描述</label>
            <div class="world-mvp__command">
              <input id="sandbox-ai-prompt" v-model="aiPrompt" placeholder="描述模型，例如：一栋带玻璃幕墙的现代图书馆" @keydown.enter="generateAiModel">
              <button type="button" :disabled="aiBusy || (!aiPrompt.trim() && !referenceImageDataUrl)" @click="generateAiModel">{{ aiBusy ? '生成中' : '生成' }}</button>
            </div>
            <div class="world-mvp__file-row">
              <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="上传参考图" @change="onReferenceImageChange">
            </div>
            <p v-if="referenceImageName" class="world-mvp__hint-line">参考图：{{ referenceImageName }}</p>
            <div class="world-mvp__field-row">
              <select v-model="modelStylePreset" aria-label="模型风格预设">
                <option value="realistic">写实预设（比例分层、门窗檐口细节、PBR 材质）</option>
                <option value="stylized">风格化预设（简洁体块与清晰配色，默认）</option>
                <option value="lowpoly">低多边形预设（低面数、少部件）</option>
              </select>
            </div>
            <label class="world-mvp__toggle">
              <input v-model="stagedGenerationEnabled" type="checkbox">
              <span>分阶段生成（体块 → 结构 → 材质，更准但更慢）</span>
            </label>
            <label class="world-mvp__toggle">
              <input type="checkbox" :checked="footprintRegionMode !== 'none'" @change="toggleFootprintEnabled">
              <span>勾绘占地轮廓（先在地面画多边形，再让生成模型底面匹配）</span>
            </label>
            <div v-if="footprintRegionMode !== 'none'" class="world-mvp__field-row">
              <select v-model="footprintRegionMode" aria-label="占地约束方式">
                <option value="area">底面贴合轮廓（铺满区域）</option>
                <option value="space">空间占据（不超出区域）</option>
              </select>
            </div>
            <div v-if="footprintRegionMode !== 'none'" class="world-mvp__tools-inline">
              <template v-if="!footprintPoints.length">
                <button type="button" @click="startFootprintDrawing">勾绘占地轮廓</button>
              </template>
              <template v-else>
                <button type="button" @click="startFootprintDrawing">重新勾绘</button>
                <button type="button" @click="addFootprintBreakpoint">添加断点</button>
                <button type="button" @click="removeFootprintBreakpoint">删除断点</button>
                <button type="button" @click="clearFootprint">清除区域</button>
              </template>
            </div>
            <small v-if="footprintPoints.length" class="world-mvp__hint-line">
              已勾绘占地（{{ footprintPoints.length }} 个顶点）：拖黄色顶点改形状，拖蓝色中心整体移动
              <template v-if="footprintSizeLabel">（{{ footprintSizeLabel }}）</template>
            </small>
            <small v-if="footprintSelfIntersecting" class="world-mvp__warn-line">轮廓有交叉（红色边），请拖动顶点调整或清除重画</small>
            <p class="world-mvp__hint-line">AI 返回 Three.js 源码，在隔离环境构建后直接加入 RPG 场景；不经过 GLB。</p>
          </section>
        </template>

        <template v-else-if="addModelTab === 'builtin'">
          <p class="world-mvp__hint-line">即点即试：点击素材进入场景选址，确认落地后才会加入沙盒。</p>
          <details v-for="group in builtinAssetGroups" :key="group.category" open class="world-mvp__asset-group">
            <summary>{{ group.label }}（{{ group.items.length }}）</summary>
            <div class="world-mvp__model-grid">
              <button
                v-for="item in group.items"
                :key="group.category + ':' + item.objectType"
                type="button"
                :disabled="placement.active || assetLibraryBusy"
                @click="placeBuiltinAsset(item)"
              >
                {{ item.label }}
                <small v-if="item.note" class="world-mvp__model-note">{{ item.note }}</small>
              </button>
            </div>
          </details>
        </template>

        <template v-else-if="addModelTab === 'assets'">
          <div class="world-mvp__assets-head">
            <p>我的资产库：服务端保存的程序化模型与 GLB 场景模型。</p>
            <button type="button" class="world-mvp__mini-btn" :disabled="assetLibraryBusy" @click="loadMyAssets">{{ assetLibraryBusy ? '加载中…' : '刷新' }}</button>
          </div>
          <p v-if="assetLibraryBusy" class="world-mvp__hint-line">资产库加载中…</p>
          <div v-else-if="!myAssets.length" class="world-mvp__empty-card">
            <strong>资产库还是空的</strong>
            <span>选中场景里的 AI 模型或上传的 GLB 模型，在检查器「更多 ⋯」里点击「存入资产库」。</span>
          </div>
          <div v-else class="world-mvp__asset-list">
            <div v-for="item in myAssets" :key="item.assetId" class="world-mvp__asset-card">
              <div v-if="renamingAssetId === item.assetId" class="world-mvp__command">
                <input
                  v-model="renamingAssetName"
                  placeholder="模型名称"
                  @keydown.enter="confirmRenameAsset(item)"
                  @keydown.esc="cancelRenameAsset"
                >
                <button type="button" :disabled="assetLibraryBusy" @click="confirmRenameAsset(item)">确认</button>
                <button type="button" :disabled="assetLibraryBusy" @click="cancelRenameAsset">取消</button>
              </div>
              <template v-else>
                <div class="world-mvp__asset-info">
                  <strong>{{ item.name }}<em v-if="isGlbAssetRecord(item)" class="world-mvp__asset-badge">GLB</em></strong>
                  <span>{{ item.objectType }}<template v-if="item.glb?.originalName"> · {{ item.glb.originalName }}</template></span>
                </div>
                <div class="world-mvp__tools-inline">
                  <button type="button" class="primary" :disabled="placement.active || assetLibraryBusy" @click="placeLibraryAsset(item)">放置</button>
                  <button type="button" :disabled="assetLibraryBusy" @click="startRenameAsset(item)">重命名</button>
                  <button v-if="confirmDeleteAssetId !== item.assetId" type="button" :disabled="assetLibraryBusy" @click="requestDeleteAsset(item)">删除</button>
                  <template v-else>
                    <button type="button" class="danger" :disabled="assetLibraryBusy" @click="confirmDeleteAsset(item)">确认删除</button>
                    <button type="button" :disabled="assetLibraryBusy" @click="cancelDeleteAsset">取消</button>
                  </template>
                </div>
              </template>
            </div>
          </div>
          <p class="world-mvp__hint-line">删除库存记录不会影响场景里已经放置的模型。</p>
        </template>

        <template v-else-if="addModelTab === 'glb'">
          <section class="world-mvp__form-section">
            <label class="world-mvp__form-label" for="sandbox-glb-file">选择 .glb 模型文件</label>
            <div class="world-mvp__file-row">
              <input
                id="sandbox-glb-file"
                type="file"
                accept=".glb,model/gltf-binary"
                aria-label="上传 GLB 模型"
                :disabled="glbUploadBusy || placement.active"
                @change="onGlbFileSelected"
              >
            </div>
            <p v-if="glbUploadBusy" class="world-mvp__hint-line" role="status">正在上传并解析 GLB 模型，随后进入地面选址…</p>
            <p v-if="glbUploadError" class="world-mvp__warn-line" role="alert">{{ glbUploadError }}</p>
            <p v-if="uploadedGlbInfo" class="world-mvp__hint-line">
              最近上传：{{ uploadedGlbInfo.originalName }}（{{ formatSandboxGlbSize(uploadedGlbInfo.sizeBytes) }}）
            </p>
            <p class="world-mvp__hint-line">仅支持自包含单文件 GLB（Blender 导出时把贴图/缓冲内嵌；不支持外部 uri 贴图，也不支持 .gltf + 外部文件）。单位按 1 unit = 1 m。</p>
            <p class="world-mvp__hint-line">上传成功后进入选址：在沙盒地面点击目标位置并确认落地，即可加入场景。</p>
            <p class="world-mvp__hint-line">落地后可选中模型进入「编辑模型」工作台：手动调整部件材质/显隐/变换与碰撞阻挡，或用 AI 对话直接编辑 GLB，也可存入资产库复用。</p>
          </section>
        </template>

        <template v-else>
          <section class="world-mvp__form-section">
            <h3 class="world-mvp__form-label">基础模型</h3>
            <div class="world-mvp__model-grid">
              <button v-for="item in objectTypes" :key="item.id" type="button" @click="addModel(item.id)">＋ {{ item.label }}</button>
            </div>
            <button type="button" class="world-mvp__demo-button" @click="addLightSwitchDemo">创建开关灯交互演示</button>
          </section>
        </template>
      </div>
      <footer class="world-mvp__add-foot">
        <button type="button" class="world-mvp__command-toggle" :aria-expanded="commandExpanded" @click="commandExpanded = !commandExpanded">
          <span :class="{ open: commandExpanded }" aria-hidden="true"></span>命令输入
        </button>
        <div v-if="commandExpanded" class="world-mvp__command-box">
          <div class="world-mvp__command">
            <input v-model="command" placeholder="输入任务，例如：创建球体" @keydown.enter="executeTask">
            <button type="button" @click="executeTask">执行</button>
          </div>
          <div class="world-mvp__examples">
            <button type="button" @click="runQuickCommand('创建球体')">创建球体</button>
            <button type="button" @click="runQuickCommand('移动 2,0,3')">移动模型</button>
            <button type="button" @click="runQuickCommand('旋转 45')">旋转模型</button>
            <button type="button" @click="runQuickCommand('切换雨天')">切换雨天</button>
            <button type="button" @click="runQuickCommand('时间 18 点')">时间 18 点</button>
            <button type="button" @click="runQuickCommand('复制')">复制</button>
            <button type="button" @click="runQuickCommand('删除')">删除</button>
          </div>
        </div>
      </footer>
    </aside>

    <AiTasksDock
      v-if="aiTasksOpen"
      class="world-mvp__tasks-dock"
      :tasks="aiTasks"
      @close="aiTasksOpen = false"
      @view="openAiReview"
      @cancel="cancelAiTask"
      @abandon="abandonAiTask"
      @retry="retryAiTask"
      @remove="removeFailedAiTask"
      @toggle-minimize="toggleAiTaskMinimize"
    />

    <GlobalSceneAssistant
      v-if="isAdmin && globalAssistantOpen"
      :scene-objects="globalAssistantObjects"
      :scene-summary="globalAssistantSceneSummary"
      :scene-context="globalAssistantSceneContext"
      :execution="globalAssistantExecution"
      :can-undo="globalAssistantHistory.length > 0"
      :minimized="globalAssistantMinimized"
      :query-resolver="resolveGlobalAssistantQuery"
      @close="globalAssistantOpen = false; globalAssistantMinimized = false"
      @minimize="minimizeGlobalAssistant"
      @execute="applyGlobalAssistantPlan"
      @undo="undoGlobalAssistantBatch"
      @retry="retryFailedGlobalAssistant"
      @cancel="cancelGlobalAssistantOperations"
    />
    <button
      v-if="isAdmin && globalAssistantOpen && globalAssistantMinimized"
      type="button"
      class="world-mvp__global-ai-fab"
      aria-label="展开全局 AI 管理助手"
      title="展开全局 AI 管理助手"
      @click="restoreGlobalAssistant"
    >
      <span class="world-mvp__global-ai-fab-icon">AI</span>
      <span>全局助手</span>
    </button>

    <AiOptimizeDialog
      :open="aiOptimizeDialogOpen"
      :feature="aiOptimizeFeature"
      :initial-mode="aiOptimizePrefill.mode"
      :initial-instruction="aiOptimizePrefill.instruction"
      :initial-staged="aiOptimizePrefill.staged"
      :initial-image-data-url="aiOptimizePrefill.imageDataUrl"
      :initial-image-name="aiOptimizePrefill.imageName"
      @cancel="onAiOptimizeDialogCancel"
      @start="onAiOptimizeDialogStart"
    />

    <AiResultReview
      :open="Boolean(aiReviewTask)"
      :task="aiReviewTask"
      :original-model="aiReviewOriginalModel"
      :candidate-model="aiReviewCandidateModel"
      :conflict="aiReviewConflict"
      :applying="aiReviewApplying"
      :apply-error="aiReviewApplyError"
      @close="closeAiReview"
      @abandon="abandonAiTask(aiReviewTaskId)"
      @refine-again="reopenAiOptimizeFromReview"
      @apply="applyAiReview"
    />

    <div v-if="publishOpen" class="world-mvp__modal-backdrop" @click.self="publishOpen = false">
      <section class="world-mvp__modal world-mvp__publish-modal" role="dialog" aria-modal="true" aria-labelledby="publish-title">
        <header class="world-mvp__modal-head">
          <div>
            <h2 id="publish-title">发布</h2>
            <p>申请将当前冻结快照发布到首页</p>
          </div>
          <button type="button" class="world-mvp__modal-close" aria-label="关闭发布弹窗" @click="publishOpen = false">×</button>
        </header>
        <div class="world-mvp__modal-body">
          <label class="world-mvp__form-field">
            <span>发布说明</span>
            <textarea v-model="publishNote" rows="3" maxlength="1000" placeholder="给管理员说明这次发布的内容（可选）"></textarea>
          </label>
          <button type="button" class="world-mvp__primary-btn world-mvp__publish-submit" :disabled="publishSubmitting" @click="submitSandboxPublishRequest">{{ publishSubmitting ? '提交中…' : '申请发布到首页' }}</button>
          <p v-if="publishStatus" class="world-mvp__publish-status" role="status">{{ publishStatus }}</p>
          <div v-if="latestPublishRequest" class="world-mvp__publish-state">
            <b>最近一次申请：{{ publishStatusLabel(latestPublishRequest.status) }}</b>
            <span v-if="latestPublishRequest.createdAt">{{ new Date(latestPublishRequest.createdAt).toLocaleString('zh-CN', { hour12: false }) }}</span>
            <span v-if="latestPublishRequest.reviewNote">审核说明：{{ latestPublishRequest.reviewNote }}</span>
          </div>
          <p class="world-mvp__modal-note">提交后由管理员审核；通过后首页才会切换到这份冻结版本。成员的编辑不会直接影响首页。</p>
        </div>
      </section>
    </div>

    <AiSettingsDialog
      :open="aiSettingsOpen"
      :api-base="API_BASE"
      :dev-user-id="DEV_USER_ID"
      @close="aiSettingsOpen = false"
    />

    <GlbModelEditor
      ref="glbModelEditorRef"
      v-if="glbEditorOpen"
      :model="glbEditingModel"
      :environment="previewEnvironment"
      :api-base="API_BASE"
      :dev-user-id="DEV_USER_ID"
      :busy="glbEditorBusy"
      :error="glbEditorError"
      @close="closeGlbEditor"
      @save="saveGlbEditor"
    />

    <ProceduralModelEditor
      ref="proceduralModelEditorRef"
      v-if="editorOpen"
      :model="editingModel"
      :environment="previewEnvironment"
      :mode="editorMode"
      :progress="generationProgress"
      :messages="modelChatMessages"
      :busy="aiBusy || editBusy || characterBusy"
      :error="editError"
      :can-undo="editHistory.length > 0"
      @undo="undoModelEdit"
      @close="closeModelEditor"
      @save="saveEditorModel"
      @edit="handleModelEdit"
      @parameter-change="handleParameterChange"
      @capability-change="handleCapabilityChange"
    />

    <footer class="world-mvp__statusbar">
      <span class="world-mvp__status-msg" :title="message">{{ message }}</span>
      <span class="world-mvp__status-help">{{ sceneStatusHelp }}</span>
    </footer>
  </main>
</template>


<style scoped>
.world-mvp {
  --ws-pine-950: #081c16;
  --ws-pine-900: #0f2a22;
  --ws-pine-800: #16382f;
  --ws-pine-700: #1f4a3d;
  --ws-mint: #7ff0c8;
  --ws-mint-strong: #35c99b;
  --ws-mint-soft: #e3f7ef;
  --ws-chalk: #f2efe3;
  --ws-cream: #e8ddc3;
  --ws-sage: #a9b8a6;
  --ws-sage-dim: #7e9586;
  --ws-paper: #fbfaf4;
  --ws-paper-2: #f4f3ed;
  --ws-ink: #0f2a22;
  --ws-ink-soft: #4c665a;
  --ws-ink-dim: #6f8679;
  --ws-line-dark: rgba(242, 239, 227, 0.14);
  --ws-line: rgba(15, 42, 34, 0.12);
  --ws-danger: #c2553c;
  --ws-warn: #b87a1f;
  position: relative;
  width: 100%;
  height: 100vh;
  height: 100dvh;
  min-height: 0;
  overflow: hidden;
  color: var(--ws-chalk);
  background: #dfe6e1;
  font-family: 'Noto Sans SC', 'Microsoft YaHei', sans-serif;
  font-size: 13px;
  line-height: 1.5;
}
.world-mvp *,
.world-mvp *::before,
.world-mvp *::after { box-sizing: border-box; }
.world-mvp button { font-family: inherit; }

.world-mvp__viewport { position: absolute; inset: 64px 332px 30px 300px; overflow: hidden; background: #d9e2dc; }
.world-mvp__viewport :deep(canvas) { display: block; width: 100%; height: 100%; }

/* ---------- 顶栏 ---------- */
.world-mvp__header {
  position: absolute;
  z-index: 20;
  top: 0;
  left: 0;
  right: 0;
  height: 64px;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 16px;
  color: var(--ws-chalk);
  background: var(--ws-pine-900);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: 0 6px 22px rgba(4, 18, 13, 0.2);
}
.world-mvp__brand-wrap { display: flex; align-items: center; gap: 13px; min-width: 0; flex: 1 1 auto; }
.world-mvp__brand { display: flex; align-items: center; gap: 10px; flex: none; }
.world-mvp__mark { width: 34px; height: 34px; flex: none; border-radius: 9px; }
.world-mvp__brand strong, .world-mvp__brand span { display: block; }
.world-mvp__brand strong { color: var(--ws-chalk); font-size: 15px; font-weight: 700; letter-spacing: 0.4px; line-height: 1.25; white-space: nowrap; }
.world-mvp__brand span { margin-top: 2px; color: var(--ws-sage); font-size: 12px; letter-spacing: 0.2px; white-space: nowrap; }
.world-mvp__crumb-sep { width: 1px; height: 26px; flex: none; background: rgba(242, 239, 227, 0.16); }
.world-mvp__crumb { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #cfdcd4; font-size: 13px; font-weight: 500; }
.world-mvp__view-switch { display: flex; align-items: center; gap: 2px; flex: none; padding: 3px; border: 1px solid rgba(242, 239, 227, 0.14); border-radius: 11px; background: rgba(255, 255, 255, 0.05); }
.world-mvp__view-switch button { height: 30px; padding: 0 13px; border: 0; border-radius: 8px; color: var(--ws-sage); background: transparent; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; transition: background 0.15s, color 0.15s; }
.world-mvp__view-switch button:hover { color: var(--ws-chalk); }
.world-mvp__view-switch button.active { color: #073b2e; background: var(--ws-mint); box-shadow: 0 4px 12px rgba(53, 201, 155, 0.22); }
.world-mvp__header-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex: none; min-width: 0; }
.world-mvp__tasks-button,
.world-mvp__header-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 34px; padding: 0 12px; border: 1px solid rgba(242, 239, 227, 0.14); border-radius: 9px; color: var(--ws-chalk); background: rgba(255, 255, 255, 0.05); cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; transition: background 0.15s, border-color 0.15s, color 0.15s; }
.world-mvp__tasks-button:hover,
.world-mvp__header-btn:hover { border-color: rgba(127, 240, 200, 0.45); background: rgba(127, 240, 200, 0.1); color: #ffffff; }
.world-mvp__tasks-button.active,
.world-mvp__header-btn.active { border-color: var(--ws-mint); background: rgba(127, 240, 200, 0.16); color: var(--ws-mint); }
.world-mvp__header-spinner { width: 13px; height: 13px; flex: none; border: 2px solid rgba(127, 240, 200, 0.25); border-top-color: var(--ws-mint); border-radius: 50%; animation: world-mvp-spin 0.9s linear infinite; }
@keyframes world-mvp-spin { to { transform: rotate(360deg); } }
.world-mvp__badge { display: inline-flex; align-items: center; justify-content: center; min-width: 19px; height: 19px; padding: 0 5px; border-radius: 999px; color: #062a20; background: var(--ws-mint); font-size: 11px; font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums; }
.world-mvp__save-pill { display: inline-flex; align-items: center; gap: 6px; max-width: 176px; height: 34px; padding: 0 12px; border-radius: 999px; color: var(--ws-sage); background: rgba(255, 255, 255, 0.05); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.world-mvp__save-pill::before { content: ''; width: 7px; height: 7px; flex: none; border-radius: 50%; background: currentColor; opacity: 0.85; }
.world-mvp__save-pill.is-saved { color: #9be6c8; }
.world-mvp__save-pill.is-unsaved { color: #f0c97a; }
.world-mvp__save-pill.is-error { color: #ff9c8c; }
.world-mvp__save-button { height: 34px; padding: 0 16px; border: 0; border-radius: 9px; color: #073b2e; background: var(--ws-mint); cursor: pointer; font: inherit; font-size: 12px; font-weight: 700; white-space: nowrap; box-shadow: 0 6px 16px rgba(53, 201, 155, 0.24); transition: filter 0.15s; }
.world-mvp__save-button:hover:not(:disabled) { filter: brightness(1.05); }
.world-mvp__save-button:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }
.world-mvp__collab-dot { width: 8px; height: 8px; flex: none; border-radius: 50%; background: var(--ws-sage-dim); box-shadow: 0 0 0 3px rgba(126, 149, 134, 0.14); }
.world-mvp__collab-dot.is-synced { background: #8fd39a; box-shadow: 0 0 0 3px rgba(143, 211, 154, 0.16); }
.world-mvp__collab-dot.is-connecting, .world-mvp__collab-dot.is-syncing { background: #e6c47a; animation: world-mvp-pulse 1.4s ease-in-out infinite; }
.world-mvp__collab-dot.is-locked { background: #e6a35e; }
.world-mvp__collab-dot.is-conflict, .world-mvp__collab-dot.is-error { background: #e07a68; }
@keyframes world-mvp-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
.world-mvp__user-menu { position: relative; flex: none; }
.world-mvp__avatar { display: grid; place-items: center; width: 34px; height: 34px; padding: 0; border: 1px solid rgba(127, 240, 200, 0.35); border-radius: 50%; color: #073b2e; background: var(--ws-mint); cursor: pointer; font: inherit; font-size: 13px; font-weight: 800; }
.world-mvp__avatar:hover { filter: brightness(1.05); }
.world-mvp__user-dropdown { position: absolute; z-index: 35; top: calc(100% + 9px); right: 0; width: 196px; display: grid; gap: 2px; padding: 7px; border: 1px solid var(--ws-line); border-radius: 12px; color: var(--ws-ink); background: var(--ws-paper); box-shadow: 0 18px 44px rgba(4, 18, 13, 0.28); }
.world-mvp__user-name { padding: 7px 10px 8px; margin-bottom: 3px; border-bottom: 1px solid var(--ws-line); color: var(--ws-ink-soft); font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.world-mvp__user-dropdown a, .world-mvp__user-dropdown .world-mvp__user-dropdown-item { display: block; width: 100%; padding: 8px 10px; border: 0; border-radius: 8px; color: var(--ws-ink); background: transparent; text-align: left; text-decoration: none; cursor: pointer; font: inherit; font-size: 13px; }
.world-mvp__user-dropdown a:hover, .world-mvp__user-dropdown .world-mvp__user-dropdown-item:hover { background: #eef4f0; }

/* ---------- 左右侧栏 ---------- */
.world-mvp__sidebar { position: absolute; z-index: 14; top: 64px; left: 0; bottom: 30px; width: 300px; }
.world-mvp__inspector { position: absolute; z-index: 14; top: 64px; right: 0; bottom: 30px; width: 332px; }

/* ---------- 环境胶囊 / 场景抽屉 ---------- */
.world-mvp__env-pill { position: absolute; z-index: 15; top: 78px; right: 346px; display: inline-flex; align-items: center; gap: 8px; height: 36px; padding: 0 14px; border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 999px; color: var(--ws-chalk); background: rgba(15, 42, 34, 0.9); cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; box-shadow: 0 8px 24px rgba(4, 18, 13, 0.22); backdrop-filter: blur(10px); }
.world-mvp__env-pill:hover, .world-mvp__env-pill.active { border-color: rgba(127, 240, 200, 0.55); color: var(--ws-mint); }
.world-mvp__env-dot { width: 7px; height: 7px; flex: none; border-radius: 50%; background: var(--ws-mint); box-shadow: 0 0 0 3px rgba(127, 240, 200, 0.18); }
.world-mvp__drawer { position: absolute; z-index: 17; top: 122px; right: 346px; width: 340px; max-height: calc(100vh - 166px); }

/* ---------- 视口上下文工具条 / 选址卡 ---------- */
.world-mvp__context { position: absolute; z-index: 12; left: 300px; right: 332px; bottom: 42px; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 0 16px; pointer-events: none; }
.world-mvp__context > * { pointer-events: auto; }
.ctx__bar { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px; max-width: 100%; padding: 6px; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 14px; background: rgba(15, 42, 34, 0.95); box-shadow: 0 12px 34px rgba(4, 18, 13, 0.3); backdrop-filter: blur(12px); }
.ctx__bar button { height: 34px; padding: 0 14px; border: 1px solid rgba(242, 239, 227, 0.15); border-radius: 10px; color: var(--ws-chalk); background: rgba(255, 255, 255, 0.05); cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; transition: background 0.15s, border-color 0.15s; }
.ctx__bar button:hover:not(:disabled) { border-color: rgba(127, 240, 200, 0.45); background: rgba(127, 240, 200, 0.1); }
.ctx__bar button.active { border-color: rgba(127, 240, 200, 0.55); color: var(--ws-mint); background: rgba(127, 240, 200, 0.12); }
.ctx__bar button.ctx__primary { border-color: transparent; color: #073b2e; background: var(--ws-mint); font-weight: 700; }
.ctx__bar button.ctx__primary:hover:not(:disabled) { background: var(--ws-mint); filter: brightness(1.05); }
.ctx__bar button:disabled { opacity: 0.4; cursor: not-allowed; }
.ctx__label { padding: 0 7px 0 5px; color: var(--ws-sage); font-size: 12px; font-weight: 600; white-space: nowrap; }
.ctx__hint { max-width: 640px; padding: 7px 12px; border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 10px; color: var(--ws-chalk); background: rgba(15, 42, 34, 0.86); font-size: 12px; line-height: 1.55; text-align: center; box-shadow: 0 8px 22px rgba(4, 18, 13, 0.22); backdrop-filter: blur(10px); }
.ctx__placement { width: min(446px, 100%); max-height: 46vh; overflow-y: auto; padding: 13px 14px; border: 1px solid var(--ws-line); border-radius: 14px; color: var(--ws-ink); background: var(--ws-paper); box-shadow: 0 18px 48px rgba(4, 18, 13, 0.26); font-size: 12px; line-height: 1.6; }
.ctx__placement header { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.ctx__placement header span { color: var(--ws-ink-dim); font-size: 12px; }
.ctx__placement header strong { color: var(--ws-ink); font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ctx__placement > p { margin: 8px 0; color: var(--ws-ink-soft); }
.ctx__facts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 9px 0; }
.ctx__facts > div { display: grid; gap: 2px; padding: 8px 10px; border-radius: 10px; background: var(--ws-paper-2); }
.ctx__facts span { color: var(--ws-ink-dim); font-size: 12px; }
.ctx__facts b { color: var(--ws-ink); font-size: 13px; font-variant-numeric: tabular-nums; }
.ctx__facts small { color: var(--ws-ink-dim); font-size: 11px; }
.ctx__status { margin: 8px 0 0 !important; color: #1d6b54 !important; font-weight: 600; }
.ctx__status.is-blocked { color: #b33a24 !important; }
.ctx__expand { margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--ws-line); display: grid; gap: 7px; }
.ctx__expand > span { color: var(--ws-ink-soft); font-size: 12px; }
.ctx__note { margin: 8px 0 0 !important; color: var(--ws-ink-dim) !important; }
.world-mvp__expand-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 5px; align-items: center; }
.world-mvp__expand-grid button { height: 30px; border: 1px solid var(--ws-line); border-radius: 8px; color: var(--ws-ink); background: #ffffff; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; }
.world-mvp__expand-grid button:hover { background: var(--ws-paper-2); }
.world-mvp__world-center { text-align: center; color: var(--ws-ink-dim); font-size: 12px; }

/* ---------- 协作面板 ---------- */
.world-mvp__collab-panel { position: absolute; z-index: 22; top: 76px; right: 16px; width: min(360px, calc(100vw - 32px)); max-height: min(70vh, 580px); overflow: auto; padding: 14px; border: 1px solid var(--ws-line); border-radius: 16px; color: var(--ws-ink); background: #fdfcf8; box-shadow: 0 22px 56px rgba(4, 18, 13, 0.3); font-size: 12px; scrollbar-width: thin; scrollbar-color: rgba(15, 42, 34, 0.24) transparent; }
.world-mvp__collab-panel > header { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding-bottom: 10px; border-bottom: 1px solid var(--ws-line); }
.world-mvp__collab-panel > header div { display: grid; gap: 4px; }
.world-mvp__collab-panel > header b { color: var(--ws-ink); font-size: 15px; font-weight: 700; }
.world-mvp__collab-state { color: var(--ws-ink-dim); font-size: 12px; }
.world-mvp__collab-state.is-synced { color: #1d7a5d; }
.world-mvp__collab-state.is-locked { color: #a2671c; }
.world-mvp__collab-state.is-conflict, .world-mvp__collab-state.is-error { color: #b33a24; }
.world-mvp__collab-close { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 8px; color: var(--ws-ink-soft); background: transparent; cursor: pointer; font-size: 19px; line-height: 1; }
.world-mvp__collab-close:hover { background: rgba(15, 42, 34, 0.07); }
.world-mvp__collab-error { margin: 10px 0 0; padding: 9px 10px; border: 1px solid #efc2b8; border-radius: 9px; color: #8c2f20; background: #fff0ec; font-size: 12px; line-height: 1.55; }
.world-mvp__collab-meta { padding: 10px 0; border-bottom: 1px solid var(--ws-line); color: var(--ws-ink-soft); font-size: 12px; font-variant-numeric: tabular-nums; }
.world-mvp__collab-section { display: grid; gap: 6px; padding: 10px 0; border-bottom: 1px solid var(--ws-line); }
.world-mvp__collab-section > strong { color: var(--ws-ink); font-size: 12px; font-weight: 700; }
.world-mvp__collab-empty { color: var(--ws-ink-dim); font-size: 12px; }
.world-mvp__collab-member, .world-mvp__collab-lock { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 9px; border: 1px solid var(--ws-line); border-radius: 9px; background: #f5f4ee; font-size: 12px; }
.world-mvp__collab-member span, .world-mvp__collab-lock span { display: flex; align-items: baseline; gap: 4px; color: var(--ws-ink); }
.world-mvp__collab-member small, .world-mvp__collab-lock small { color: var(--ws-ink-dim); font-size: 11px; }
.world-mvp__collab-member em { color: var(--ws-ink-soft); font-style: normal; font-variant-numeric: tabular-nums; }
.world-mvp__collab-lock b { color: var(--ws-ink); font-variant-numeric: tabular-nums; }
.world-mvp__collab-lock button { height: 26px; padding: 0 9px; border: 1px solid #efc2b8; border-radius: 7px; color: #9a3322; background: #fff; cursor: pointer; font: inherit; font-size: 12px; }
.world-mvp__collab-lock button:hover { background: #fff0ec; }
.world-mvp__collab-actions { display: flex; flex-wrap: wrap; gap: 8px; padding-top: 11px; }
.world-mvp__collab-actions button { flex: 1; min-width: 120px; height: 34px; border: 1px solid var(--ws-line); border-radius: 9px; color: var(--ws-ink); background: #fff; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; }
.world-mvp__collab-actions button:hover:not(:disabled) { background: #eef4f0; }
.world-mvp__collab-actions button:disabled { opacity: 0.5; cursor: not-allowed; }
.world-mvp__collab-hint { margin: 10px 0 0; color: var(--ws-ink-dim); font-size: 12px; line-height: 1.6; }

/* ---------- 地块管理 ---------- */
.world-mvp__chunk-manager { position: absolute; z-index: 21; top: 76px; right: 346px; width: min(450px, calc(100vw - 380px)); max-height: 52vh; overflow: auto; padding: 14px; border: 1px solid var(--ws-line); border-radius: 16px; color: var(--ws-ink); background: #fdfcf8; box-shadow: 0 22px 56px rgba(4, 18, 13, 0.3); font-size: 12px; scrollbar-width: thin; scrollbar-color: rgba(15, 42, 34, 0.24) transparent; }
.world-mvp__chunk-manager-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.world-mvp__chunk-manager-head > div:first-child { display: grid; gap: 4px; flex: 1 1 100%; }
.world-mvp__chunk-manager-head b { color: var(--ws-ink); font-size: 14px; font-weight: 700; }
.world-mvp__chunk-manager-head span { color: var(--ws-ink-soft); font-size: 12px; line-height: 1.55; }
.world-mvp__chunk-manager-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; width: 100%; }
.world-mvp__chunk-manager-actions > span { margin-right: auto; color: var(--ws-ink-soft); font-size: 12px; }
.world-mvp__chunk-manager-actions button { height: 30px; padding: 0 11px; border: 1px solid var(--ws-line); border-radius: 8px; color: var(--ws-ink); background: #fff; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; }
.world-mvp__chunk-manager-actions button:hover:not(:disabled) { background: #f2f4f1; }
.world-mvp__chunk-manager-actions button.primary { border-color: transparent; color: #073b2e; background: var(--ws-mint); }
.world-mvp__chunk-manager-actions button.danger { border-color: #efc2b8; color: #a53c28; }
.world-mvp__chunk-manager-actions button:disabled { opacity: 0.4; cursor: not-allowed; }
.world-mvp__chunk-manager-selected { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--ws-line); color: var(--ws-ink-soft); font-size: 12px; }
.world-mvp__chunk-manager-selected b { color: var(--ws-ink); }
.world-mvp__chunk-manager-selected span { padding: 3px 7px; border: 1px solid var(--ws-line); border-radius: 7px; background: #f5f4ee; }
.world-mvp__chunk-manager-selected small { color: var(--ws-ink-dim); }
.world-mvp__chunk-manager-expand { margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--ws-line); display: grid; gap: 6px; }
.world-mvp__chunk-manager-size { display: flex; align-items: baseline; gap: 8px; color: var(--ws-ink-soft); font-size: 12px; }
.world-mvp__chunk-manager-size strong { color: var(--ws-ink); font-size: 13px; font-variant-numeric: tabular-nums; }
.world-mvp__chunk-manager-expand-actions span { color: var(--ws-ink-dim); font-size: 12px; line-height: 1.55; }
.world-mvp__reclaim-feedback { margin-top: 10px; padding: 10px 11px; border: 1px solid var(--ws-line); border-radius: 10px; font-size: 12px; line-height: 1.55; }
.world-mvp__reclaim-feedback.error { border-color: #efc2b8; background: #fff0ec; color: #8c2f20; }
.world-mvp__reclaim-feedback.success { border-color: #b9e6d5; background: #ecf9f3; color: #145c46; }
.world-mvp__reclaim-feedback p { margin: 5px 0; }
.world-mvp__reclaim-feedback ul { margin: 5px 0 0; padding-left: 17px; color: #a53c28; }

/* ---------- 添加模型面板 ---------- */
.world-mvp__add-panel { position: absolute; z-index: 18; top: 78px; left: 314px; bottom: 42px; width: 372px; max-width: calc(100vw - 334px); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--ws-line); border-radius: 16px; color: var(--ws-ink); background: #fdfcf8; box-shadow: 0 22px 56px rgba(4, 18, 13, 0.3); font-size: 12px; }
.world-mvp__add-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 15px 16px 11px; }
.world-mvp__add-head strong { display: block; color: var(--ws-ink); font-size: 16px; font-weight: 700; }
.world-mvp__add-head span { display: block; margin-top: 2px; color: var(--ws-ink-dim); font-size: 12px; }
.world-mvp__icon-btn { display: grid; place-items: center; width: 28px; height: 28px; flex: none; padding: 0; border: 0; border-radius: 8px; color: var(--ws-ink-soft); background: transparent; cursor: pointer; font-size: 20px; line-height: 1; }
.world-mvp__icon-btn:hover { background: rgba(15, 42, 34, 0.07); }
.world-mvp__add-tabs { display: flex; gap: 4px; padding: 0 12px; border-bottom: 1px solid var(--ws-line); overflow-x: auto; scrollbar-width: none; }
.world-mvp__add-tabs::-webkit-scrollbar { display: none; }
.world-mvp__add-tabs button { position: relative; flex: none; padding: 8px 9px 10px; border: 0; color: var(--ws-ink-dim); background: transparent; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; }
.world-mvp__add-tabs button:hover { color: var(--ws-ink); }
.world-mvp__add-tabs button.active { color: var(--ws-ink); }
.world-mvp__add-tabs button.active::after { content: ''; position: absolute; left: 8px; right: 8px; bottom: -1px; height: 2px; border-radius: 2px; background: var(--ws-mint-strong); }
.world-mvp__add-body { flex: 1; min-height: 0; overflow-y: auto; padding: 13px 16px; display: grid; gap: 12px; align-content: start; scrollbar-width: thin; scrollbar-color: rgba(15, 42, 34, 0.24) transparent; }
.world-mvp__add-body::-webkit-scrollbar { width: 8px; }
.world-mvp__add-body::-webkit-scrollbar-thumb { background: rgba(15, 42, 34, 0.2); border-radius: 8px; }
.world-mvp__form-section { display: grid; gap: 10px; }
.world-mvp__form-label { margin: 0; color: var(--ws-ink); font-size: 13px; font-weight: 700; }
.world-mvp__command { display: flex; gap: 6px; }
.world-mvp__command input { flex: 1; min-width: 0; height: 34px; padding: 0 10px; border: 1px solid var(--ws-line); border-radius: 9px; outline: none; color: var(--ws-ink); background: #fff; font: inherit; font-size: 12px; }
.world-mvp__command input:focus-visible { border-color: var(--ws-mint-strong); box-shadow: 0 0 0 3px rgba(53, 201, 155, 0.15); }
.world-mvp__command button { flex: none; height: 34px; padding: 0 13px; border: 0; border-radius: 9px; color: #073b2e; background: var(--ws-mint); cursor: pointer; font: inherit; font-size: 12px; font-weight: 700; }
.world-mvp__command button:hover:not(:disabled) { filter: brightness(1.04); }
.world-mvp__command button:disabled { opacity: 0.45; cursor: not-allowed; }
.world-mvp__file-row input { width: 100%; padding: 6px; border: 1px solid var(--ws-line); border-radius: 9px; color: var(--ws-ink-soft); background: #fff; font: inherit; font-size: 12px; }
.world-mvp__file-row input::file-selector-button { margin-right: 8px; padding: 4px 9px; border: 1px solid var(--ws-line); border-radius: 7px; color: var(--ws-ink); background: var(--ws-paper-2); cursor: pointer; font: inherit; font-size: 12px; }
.world-mvp__toggle { display: flex; align-items: flex-start; gap: 8px; color: var(--ws-ink); font-size: 12px; line-height: 1.55; cursor: pointer; }
.world-mvp__toggle input { width: 15px; height: 15px; margin-top: 2px; flex: none; accent-color: #1f9d78; }
.world-mvp__field-row select { width: 100%; height: 34px; padding: 0 10px; border: 1px solid var(--ws-line); border-radius: 9px; color: var(--ws-ink); background: #fff; font: inherit; font-size: 12px; }
.world-mvp__tools-inline { display: flex; flex-wrap: wrap; gap: 6px; }
.world-mvp__tools-inline button { height: 30px; padding: 0 11px; border: 1px solid var(--ws-line); border-radius: 8px; color: var(--ws-ink); background: #fff; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; }
.world-mvp__tools-inline button:hover:not(:disabled) { background: var(--ws-paper-2); }
.world-mvp__tools-inline button.primary { border-color: transparent; color: #073b2e; background: var(--ws-mint); }
.world-mvp__tools-inline button.danger { border-color: #efc2b8; color: #a53c28; }
.world-mvp__tools-inline button:disabled { opacity: 0.45; cursor: not-allowed; }
.world-mvp__hint-line { display: block; margin: 0; color: var(--ws-ink-soft); font-size: 12px; line-height: 1.6; }
.world-mvp__warn-line { display: block; margin: 0; color: #a53c28; font-size: 12px; line-height: 1.6; }
.world-mvp__asset-group { border: 1px solid var(--ws-line); border-radius: 10px; background: #fff; padding: 0 10px 10px; }
.world-mvp__asset-group > summary { padding: 9px 0; color: var(--ws-ink); cursor: pointer; font-size: 12px; font-weight: 700; }
.world-mvp__asset-group[open] > summary { margin-bottom: 4px; }
.world-mvp__model-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.world-mvp__model-grid button { min-height: 34px; padding: 7px 10px; border: 1px solid var(--ws-line); border-radius: 9px; color: var(--ws-ink); background: #fff; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; text-align: left; }
.world-mvp__model-grid button:hover:not(:disabled) { border-color: rgba(53, 201, 155, 0.55); background: #f1fbf7; }
.world-mvp__model-grid button:disabled { opacity: 0.45; cursor: not-allowed; }
.world-mvp__model-note { display: block; margin-top: 3px; color: var(--ws-ink-dim); font-size: 11px; font-weight: 400; line-height: 1.45; }
.world-mvp__demo-button { width: 100%; height: 36px; border: 1px solid rgba(53, 201, 155, 0.45); border-radius: 9px; color: #145c46; background: #eef9f4; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; }
.world-mvp__demo-button:hover { background: #e2f5ec; }
.world-mvp__assets-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.world-mvp__assets-head p { margin: 0; color: var(--ws-ink-soft); font-size: 12px; }
.world-mvp__mini-btn { height: 28px; padding: 0 10px; border: 1px solid var(--ws-line); border-radius: 8px; color: var(--ws-ink); background: #fff; cursor: pointer; font: inherit; font-size: 12px; font-weight: 600; }
.world-mvp__mini-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.world-mvp__empty-card { display: grid; gap: 5px; padding: 20px 14px; border: 1px dashed rgba(15, 42, 34, 0.2); border-radius: 10px; color: var(--ws-ink-soft); text-align: center; font-size: 12px; line-height: 1.6; }
.world-mvp__empty-card strong { color: var(--ws-ink); font-size: 13px; }
.world-mvp__asset-list { display: grid; gap: 8px; }
.world-mvp__asset-card { display: grid; gap: 8px; padding: 10px; border: 1px solid var(--ws-line); border-radius: 10px; background: #fff; }
.world-mvp__asset-info { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.world-mvp__asset-info strong { color: var(--ws-ink); font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.world-mvp__asset-info span { flex: none; color: var(--ws-ink-dim); font-size: 12px; max-width: 55%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.world-mvp__asset-badge { margin-left: 6px; padding: 1px 6px; border-radius: 999px; color: #145c46; background: #dff7ee; font-size: 10px; font-style: normal; font-weight: 700; vertical-align: middle; }
.world-mvp__add-foot { flex: none; border-top: 1px solid var(--ws-line); padding: 9px 14px 11px; background: #f7f6f1; }
.world-mvp__command-toggle { display: inline-flex; align-items: center; gap: 7px; padding: 2px 0; border: 0; color: var(--ws-ink); background: transparent; cursor: pointer; font: inherit; font-size: 12px; font-weight: 700; }
.world-mvp__command-toggle span { width: 0; height: 0; border-top: 5px solid transparent; border-bottom: 5px solid transparent; border-left: 6px solid var(--ws-ink-soft); transition: transform 0.15s; }
.world-mvp__command-toggle span.open { transform: rotate(90deg); }
.world-mvp__command-box { display: grid; gap: 8px; margin-top: 8px; }
.world-mvp__examples { display: flex; flex-wrap: wrap; gap: 5px; }
.world-mvp__examples button { height: 26px; padding: 0 9px; border: 1px solid var(--ws-line); border-radius: 999px; color: var(--ws-ink-soft); background: #fff; cursor: pointer; font: inherit; font-size: 12px; }
.world-mvp__examples button:hover { border-color: rgba(53, 201, 155, 0.55); color: var(--ws-ink); }

/* ---------- AI 任务浮窗 ---------- */
.world-mvp__tasks-dock { position: absolute; z-index: 19; right: 346px; bottom: 44px; width: min(600px, calc(100vw - 300px - 332px - 28px)); min-width: min(320px, calc(100vw - 28px)); }

/* ---------- 发布弹窗 / 通用模态 ---------- */
.world-mvp__modal-backdrop { position: fixed; z-index: 64; inset: 0; display: grid; place-items: center; padding: 20px; background: rgba(4, 18, 13, 0.56); backdrop-filter: blur(3px); }
.world-mvp__modal { width: min(540px, 100%); max-height: calc(100dvh - 40px); overflow: hidden; display: flex; flex-direction: column; border: 1px solid var(--ws-line); border-radius: 18px; color: var(--ws-ink); background: #fdfcf8; box-shadow: 0 28px 80px rgba(3, 16, 11, 0.36); font-size: 13px; }
.world-mvp__modal-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 18px 22px 14px; border-bottom: 1px solid var(--ws-line); }
.world-mvp__modal-head h2 { margin: 0; color: var(--ws-ink); font-size: 19px; font-weight: 700; }
.world-mvp__modal-head p { margin: 4px 0 0; color: var(--ws-ink-soft); font-size: 12px; }
.world-mvp__modal-close { width: 30px; height: 30px; flex: none; padding: 0; border: 0; border-radius: 8px; color: var(--ws-ink-soft); background: transparent; cursor: pointer; font-size: 21px; line-height: 1; }
.world-mvp__modal-close:hover { background: rgba(15, 42, 34, 0.07); }
.world-mvp__modal-body { min-height: 0; overflow-y: auto; padding: 16px 22px 20px; display: grid; gap: 12px; }
.world-mvp__form-field { display: grid; gap: 7px; color: var(--ws-ink); font-size: 13px; font-weight: 700; }
.world-mvp__form-field textarea { width: 100%; padding: 10px 11px; border: 1px solid var(--ws-line); border-radius: 10px; outline: none; color: var(--ws-ink); background: #fff; font: inherit; font-size: 13px; font-weight: 400; line-height: 1.6; resize: vertical; }
.world-mvp__form-field textarea:focus-visible { border-color: var(--ws-mint-strong); box-shadow: 0 0 0 3px rgba(53, 201, 155, 0.15); }
.world-mvp__primary-btn { height: 38px; padding: 0 17px; border: 0; border-radius: 10px; color: #073b2e; background: var(--ws-mint); cursor: pointer; font: inherit; font-size: 13px; font-weight: 700; box-shadow: 0 8px 18px rgba(53, 201, 155, 0.2); }
.world-mvp__primary-btn:hover:not(:disabled) { filter: brightness(1.04); }
.world-mvp__primary-btn:disabled { opacity: 0.5; cursor: not-allowed; box-shadow: none; }
.world-mvp__publish-submit { width: 100%; }
.world-mvp__publish-status { margin: 0; padding: 9px 11px; border-radius: 9px; color: #145c46; background: #e9f8f2; font-size: 12px; line-height: 1.55; }
.world-mvp__publish-state { display: grid; gap: 3px; padding: 10px 11px; border: 1px solid var(--ws-line); border-radius: 10px; color: var(--ws-ink-soft); background: var(--ws-paper-2); font-size: 12px; line-height: 1.55; }
.world-mvp__publish-state b { color: var(--ws-ink); }
.world-mvp__modal-note { margin: 0; color: var(--ws-ink-soft); font-size: 12px; line-height: 1.65; }

/* ---------- 状态栏 / 诊断浮层 ---------- */
.world-mvp__statusbar { position: absolute; z-index: 30; left: 0; right: 0; bottom: 0; height: 30px; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 14px; color: var(--ws-sage-dim); background: var(--ws-pine-950); border-top: 1px solid rgba(255, 255, 255, 0.08); font-size: 12px; white-space: nowrap; overflow: hidden; }
.world-mvp__status-msg { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: #d7e2db; }
.world-mvp__status-help { flex: none; color: var(--ws-sage-dim); }
.world-mvp__physics-debug { position: absolute; z-index: 26; left: 314px; top: 78px; display: flex; flex-direction: column; gap: 4px; max-width: min(520px, calc(100vw - 660px)); padding: 10px 12px; border: 1px solid rgba(194, 85, 60, 0.45); border-radius: 12px; color: #f6ead9; background: rgba(35, 25, 16, 0.92); font: 11px/1.45 ui-monospace, monospace; overflow-wrap: anywhere; pointer-events: none; }
.world-mvp__physics-debug strong { color: #ffc27d; }
.world-mvp__water-status { position: absolute; z-index: 9; left: 314px; bottom: 42px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 8px 11px; border: 1px solid rgba(142, 215, 232, 0.35); border-radius: 10px; color: #d8f4fa; background: rgba(9, 32, 42, 0.88); font-size: 12px; pointer-events: none; }
.world-mvp__water-status strong { color: #8ed7e8; }

@media (max-width: 1320px) {
  .world-mvp__sidebar { width: 268px; }
  .world-mvp__inspector { width: 300px; }
  .world-mvp__viewport { inset: 64px 300px 30px 268px; }
  .world-mvp__env-pill { right: 314px; }
  .world-mvp__drawer { right: 314px; width: 320px; }
  .world-mvp__context { left: 268px; right: 300px; }
  .world-mvp__tasks-dock { right: 314px; width: min(560px, calc(100vw - 268px - 300px - 28px)); }
  .world-mvp__add-panel { left: 280px; width: 350px; max-width: calc(100vw - 300px); }
  .world-mvp__chunk-manager { right: 314px; width: min(420px, calc(100vw - 344px)); }
  .world-mvp__physics-debug, .world-mvp__water-status { left: 280px; }
  .world-mvp__crumb { display: none; }
  .world-mvp__crumb-sep { display: none; }
}
@media (max-width: 1080px) {
  .world-mvp__sidebar { width: 238px; }
  .world-mvp__inspector { width: 286px; }
  .world-mvp__viewport { inset: 64px 286px 30px 238px; }
  .world-mvp__env-pill { right: 300px; }
  .world-mvp__drawer { right: 300px; width: 300px; }
  .world-mvp__context { left: 238px; right: 286px; }
  .world-mvp__tasks-dock { right: 300px; width: min(500px, calc(100vw - 238px - 286px - 28px)); }
  .world-mvp__add-panel { left: 250px; width: 330px; max-width: calc(100vw - 270px); }
  .world-mvp__chunk-manager { right: 300px; width: min(390px, calc(100vw - 318px)); }
  .world-mvp__physics-debug, .world-mvp__water-status { left: 250px; }
  .world-mvp__save-pill { max-width: 116px; }
  .world-mvp__status-help { display: none; }
}
@media (max-width: 860px) {
  .world-mvp__brand span { display: none; }
  .world-mvp__view-switch button { padding: 0 9px; }
  .world-mvp__sidebar { width: 220px; }
  .world-mvp__inspector { width: 250px; }
  .world-mvp__viewport { inset: 64px 250px 30px 220px; }
  .world-mvp__env-pill { right: 262px; }
  .world-mvp__drawer { right: 262px; width: min(290px, calc(100vw - 280px)); }
  .world-mvp__context { left: 220px; right: 250px; padding: 0 8px; }
  .world-mvp__tasks-dock { right: 264px; width: min(440px, calc(100vw - 220px - 250px - 20px)); }
  .world-mvp__add-panel { left: 232px; width: 310px; max-width: calc(100vw - 250px); }
  .world-mvp__chunk-manager { right: 264px; width: min(360px, calc(100vw - 280px)); }
  .world-mvp__save-pill { display: none; }
  .world-mvp__physics-debug, .world-mvp__water-status { left: 232px; }
}
@media (prefers-reduced-motion: reduce) {
  .world-mvp__header-spinner, .world-mvp__collab-dot { animation: none; }
}
.world-mvp__global-ai-button { border-color: rgba(92, 190, 148, 0.55); color: #d7f3e4; background: rgba(25, 104, 75, 0.42); }
.world-mvp__global-ai-button.active { color: #073b2e; background: #bce8d0; }

/* Collapsible side panels and adaptive viewport. */
.world-mvp { --ws-left-panel-width: 300px; --ws-right-panel-width: 332px; }
.world-mvp__viewport { inset: 64px var(--ws-right-panel-width) 30px var(--ws-left-panel-width) !important; transition: inset 220ms ease; }
.world-mvp__sidebar, .world-mvp__inspector { transition: transform 220ms ease; overflow: hidden; }
.world-mvp__sidebar { width: var(--ws-left-panel-width); }
.world-mvp__inspector { width: var(--ws-right-panel-width); }
.world-mvp__context { left: var(--ws-left-panel-width); right: var(--ws-right-panel-width); transition: left 220ms ease, right 220ms ease; }
.world-mvp__env-pill, .world-mvp__drawer { right: calc(var(--ws-right-panel-width) + 14px); transition: right 220ms ease; }
.world-mvp__sidebar-toggle { position: absolute; z-index: 16; top: 50%; display: grid; place-items: center; width: 24px; height: 64px; padding: 0; transform: translateY(-50%); border: 1px solid rgba(15,42,34,.18); color: #e8f4ed; background: rgba(15,42,34,.88); box-shadow: 0 4px 16px rgba(0,0,0,.18); cursor: pointer; font-size: 25px; line-height: 1; }
.world-mvp__sidebar-toggle--left { left: var(--ws-left-panel-width); border-radius: 0 9px 9px 0; transition: left 220ms ease, background 160ms ease; }
.world-mvp__sidebar-toggle--right { right: var(--ws-right-panel-width); border-radius: 9px 0 0 9px; transition: right 220ms ease, background 160ms ease; }
.world-mvp__sidebar-toggle:hover { background: #1f4a3d; }
.world-mvp.is-left-sidebar-collapsed { --ws-left-panel-width: 0px; }
.world-mvp.is-right-sidebar-collapsed { --ws-right-panel-width: 0px; }
.world-mvp.is-left-sidebar-collapsed .world-mvp__sidebar { transform: translateX(-100%); pointer-events: none; }
.world-mvp.is-right-sidebar-collapsed .world-mvp__inspector { transform: translateX(100%); pointer-events: none; }
@media (max-width: 1320px) { .world-mvp { --ws-left-panel-width: 268px; --ws-right-panel-width: 300px; } }
@media (max-width: 1080px) { .world-mvp { --ws-left-panel-width: 238px; --ws-right-panel-width: 286px; } }
@media (max-width: 860px) { .world-mvp { --ws-left-panel-width: 220px; --ws-right-panel-width: 250px; } .world-mvp__sidebar-toggle { width: 22px; height: 56px; } }
@media (prefers-reduced-motion: reduce) { .world-mvp__viewport, .world-mvp__sidebar, .world-mvp__inspector, .world-mvp__context, .world-mvp__env-pill, .world-mvp__drawer, .world-mvp__sidebar-toggle { transition: none; } }

/* AI assistant collapses into a persistent floating launcher without unmounting its conversation. */
.world-mvp__global-ai-fab {
  position: absolute;
  z-index: 43;
  right: calc(var(--ws-right-panel-width, 332px) + 20px);
  bottom: 48px;
  display: inline-flex;
  align-items: center;
  gap: 9px;
  height: 48px;
  padding: 0 16px 0 8px;
  border: 1px solid rgba(53, 201, 155, .55);
  border-radius: 999px;
  color: #eaf8f0;
  background: #123d30;
  box-shadow: 0 10px 30px rgba(4, 22, 15, .28);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
}
.world-mvp__global-ai-fab:hover { background: #1d624a; transform: translateY(-1px); }
.world-mvp__global-ai-fab-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  color: #073b2e;
  background: #7ff0c8;
  font-size: 11px;
  font-weight: 900;
}

/* ---------- 窄屏 / 手机端：侧栏改为抽屉，画布与弹层适应视口 ---------- */
.world-mvp__drawer-backdrop {
  position: absolute;
  z-index: 23;
  top: 64px;
  right: 0;
  bottom: 30px;
  left: 0;
  padding: 0;
  border: 0;
  background: rgba(4, 18, 13, 0.38);
  cursor: pointer;
}
@media (max-width: 900px) {
  .world-mvp {
    --ws-left-panel-width: 0px;
    --ws-right-panel-width: 0px;
    --ws-mobile-drawer-width: min(340px, calc(100vw - 44px));
    --ws-header-height: 56px;
  }
  .world-mvp__header {
    height: var(--ws-header-height);
    gap: 8px;
    padding: 0 8px;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }
  .world-mvp__header::-webkit-scrollbar { display: none; }
  .world-mvp__brand-wrap { flex: 1 0 auto; gap: 8px; }
  .world-mvp__brand { gap: 8px; }
  .world-mvp__brand span { display: none; }
  .world-mvp__mark { width: 30px; height: 30px; border-radius: 8px; }
  .world-mvp__view-switch { flex: none; }
  .world-mvp__view-switch button { padding: 0 8px; }
  .world-mvp__header-actions { flex: none; gap: 6px; }
  .world-mvp__tasks-button,
  .world-mvp__header-btn { padding: 0 9px; height: 36px; }
  .world-mvp__save-button { height: 36px; padding: 0 12px; }
  .world-mvp__avatar { width: 36px; height: 36px; }
  .world-mvp__viewport { inset: var(--ws-header-height) 0 30px 0 !important; transition: none; }
  .world-mvp__sidebar,
  .world-mvp__inspector {
    top: var(--ws-header-height);
    bottom: 30px;
    width: var(--ws-mobile-drawer-width);
    z-index: 25;
    transition: transform 220ms ease;
    box-shadow: 0 18px 48px rgba(4, 18, 13, 0.36);
  }
  .world-mvp__sidebar { left: 0; }
  .world-mvp__inspector { right: 0; }
  .world-mvp.is-left-sidebar-collapsed .world-mvp__sidebar,
  .world-mvp.is-right-sidebar-collapsed .world-mvp__inspector { box-shadow: none; }
  .world-mvp__sidebar-toggle { width: 32px; height: 64px; top: 50%; z-index: 26; font-size: 24px; }
  .world-mvp__sidebar-toggle--left { left: var(--ws-mobile-drawer-width); transition: left 220ms ease, background 160ms ease; }
  .world-mvp.is-left-sidebar-collapsed .world-mvp__sidebar-toggle--left { left: 0; }
  .world-mvp__sidebar-toggle--right { right: var(--ws-mobile-drawer-width); transition: right 220ms ease, background 160ms ease; }
  .world-mvp.is-right-sidebar-collapsed .world-mvp__sidebar-toggle--right { right: 0; }
  .world-mvp:not(.is-left-sidebar-collapsed) .world-mvp__sidebar-toggle--right,
  .world-mvp:not(.is-right-sidebar-collapsed) .world-mvp__sidebar-toggle--left { display: none; }
  .world-mvp__drawer-backdrop { top: var(--ws-header-height); }
  .world-mvp__env-pill {
    top: calc(var(--ws-header-height) + 8px);
    right: 10px;
    max-width: calc(100vw - 76px);
    height: 34px;
    padding: 0 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 11px;
  }
  .world-mvp__drawer {
    z-index: 27;
    top: calc(var(--ws-header-height) + 10px);
    right: 10px;
    left: auto;
    width: min(420px, calc(100vw - 20px));
    max-width: none;
    max-height: calc(100dvh - var(--ws-header-height) - 52px);
  }
  .world-mvp__drawer :deep(.sd) { max-height: calc(100dvh - var(--ws-header-height) - 64px); }
  .world-mvp__context { left: 0; right: 0; bottom: 38px; padding: 0 8px; }
  .ctx__bar button { height: 40px; padding: 0 12px; }
  .ctx__placement { width: 100%; max-height: 42dvh; }
  .world-mvp__collab-panel {
    z-index: 27;
    top: calc(var(--ws-header-height) + 8px);
    right: 8px;
    width: min(360px, calc(100vw - 16px));
    max-height: calc(100dvh - var(--ws-header-height) - 48px);
  }
  .world-mvp__chunk-manager {
    z-index: 27;
    top: calc(var(--ws-header-height) + 8px);
    right: 8px;
    left: auto;
    width: min(450px, calc(100vw - 16px));
    max-height: 56dvh;
  }
  .world-mvp__add-panel {
    z-index: 27;
    top: calc(var(--ws-header-height) + 8px);
    right: auto;
    bottom: 38px;
    left: 8px;
    width: min(420px, calc(100vw - 16px));
    max-width: none;
    border-radius: 14px;
  }
  .world-mvp__tasks-dock {
    z-index: 27;
    right: 8px;
    bottom: 38px;
    left: auto;
    width: min(600px, calc(100vw - 16px));
    min-width: 0;
  }
  .world-mvp:has(.world-mvp__add-panel, .world-mvp__drawer, .world-mvp__collab-panel, .world-mvp__tasks-dock, .world-mvp__chunk-manager, .global-scene-assistant) .world-mvp__sidebar-toggle { display: none; }
  .world-mvp__global-ai-fab { right: 12px; bottom: 42px; }
  .world-mvp__physics-debug,
  .world-mvp__water-status { right: 8px; left: 8px; max-width: none; bottom: 38px; }
  .world-mvp__statusbar { padding: 0 8px; font-size: 11px; }
  .world-mvp__header-btn,
  .world-mvp__tasks-button,
  .world-mvp__save-button,
  .world-mvp__view-switch button { touch-action: manipulation; }
}
@media (max-width: 720px) {
  .world-mvp { --ws-header-height: 96px; }
  .world-mvp__header {
    flex-wrap: wrap;
    align-content: center;
    align-items: center;
    row-gap: 6px;
    padding: 6px 8px;
    overflow: visible;
  }
  .world-mvp__brand-wrap { flex: 1 1 auto; }
  .world-mvp__header-actions {
    flex: 1 0 100%;
    justify-content: flex-start;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }
  .world-mvp__header-actions::-webkit-scrollbar { display: none; }
  .world-mvp__tasks-button,
  .world-mvp__header-btn { height: 38px; }
  .world-mvp__save-button { height: 38px; }
  .world-mvp__avatar { width: 38px; height: 38px; }
  .world-mvp__save-pill { display: none; }
  .world-mvp__brand strong { font-size: 14px; }
  .world-mvp__sidebar-toggle { top: 46%; }
}
@media (pointer: coarse) {
  .world-mvp__sidebar-toggle { width: 44px; }
  .world-mvp__header-btn,
  .world-mvp__tasks-button,
  .world-mvp__save-button,
  .world-mvp__avatar { min-height: 40px; }
  .world-mvp__sidebar-toggle:active { background: #1f4a3d; }
}
@media (max-height: 460px) and (max-width: 900px) {
  .world-mvp__sidebar,
  .world-mvp__inspector { top: var(--ws-header-height); }
  .world-mvp__env-pill { height: 32px; }
}
@media (max-width: 480px) {
  .world-mvp__modal-backdrop { padding: 12px; }
  .world-mvp__modal { max-height: calc(100dvh - 24px); border-radius: 14px; }
  .world-mvp__modal-head { padding: 14px 16px 12px; }
  .world-mvp__modal-body { padding: 14px 16px 16px; }
}
@media (max-width: 400px) {
  .world-mvp__header { padding: 6px 6px; }
  .world-mvp__header-actions { gap: 3px; }
  .world-mvp__tasks-button,
  .world-mvp__header-btn { padding: 0 6px; font-size: 11px; }
  .world-mvp__save-button { padding: 0 8px; font-size: 11px; }
  .world-mvp__avatar { width: 34px; height: 34px; }
  .world-mvp__badge { min-width: 17px; height: 17px; font-size: 10px; }
}
</style>

