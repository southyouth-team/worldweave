import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { createCampusEngine } from './createCampusEngine.js'
import { createCapabilityControlDocument } from '../sandbox/capabilityControl.js'
import { createSceneAssetGeneratorRegistry } from '../world/campus/sceneAssetGeneratorRegistry.js'
import { createBuiltinSandboxModel, listBuiltinAssets } from '../sandbox/builtinAssetAdapter.js'
import { createPolylineRoadModel } from '../sandbox/proceduralRoadGenerator.js'
import { getRoadEndpoints, getRoadEdgeStations, getRoadStations, ROAD_CURVE_SUBDIVISIONS } from '../sandbox/roadEndpointMath.js'
import { isClosedRoadModel, isPolylineRoadModel } from '../sandbox/roadEndpointMath.js'
import { STATIC_BATCH_MARK, STATIC_BATCH_ROOT_NAME } from '../sandbox/staticModelBatcher.js'
import { applySandboxGlbEditsToModel, normalizeSandboxGlbObject } from '../../components/sandbox/sandboxGlb.js'
import { clearGlobalAssistantAssetCache, executeGlobalAssistantOperation, runGlobalAssistantOperations, undoGlobalAssistantSnapshots } from '../../components/sandbox/globalAssistantExecution.js'
import { getReferenceCampusV2TestCollection } from '../../data/campus/reference-v2/referenceCampusV2.fixture.js'
import { addReferenceSandboxChunk, createReferenceSandboxWorldState } from '../world/campus/campusReferenceSandbox.js'
import { analyzeModelCollisionCompleteness } from '../sandbox/modelCollisionAnalyzer.js'
import { resolveCampusWorldTransform } from '../../data/campus/campusLayout.js'
import { getVirtualSunState } from './solarPosition.js'
import { CameraRig } from '../camera/CameraRig.js'
import { buildReferenceSceneFeatureRecipe } from '../world/campus/referenceSceneFeatureRecipes.js'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { createRequire } from 'node:module'
import {
  buildAssetBackedSnapshot,
  collectAssetSnapshotEntries,
  featureInfoIndexFromAssetSnapshot,
  resolveCampusSceneContext,
  restoreAssetSnapshotIntoEngine,
} from '../../sandbox/modelAssetRuntime.js'

const migrationRequire = createRequire(import.meta.url)
const migrationLib = migrationRequire('../../../server/scripts/model-assets-migration-lib.cjs')

const testHarness = vi.hoisted(() => {
  function createEventTarget() {
    const listeners = new Map()
    const capturedPointers = new Set()
    const entriesFor = type => {
      if (!listeners.has(type)) listeners.set(type, [])
      return listeners.get(type)
    }
    return {
      addEventListener(type, handler, options) {
        if (typeof handler !== 'function') return
        const capture = Boolean(typeof options === 'object' ? options?.capture : options)
        const entries = entriesFor(type)
        if (!entries.some(entry => entry.handler === handler && entry.capture === capture)) {
          entries.push({ handler, capture })
        }
      },
      removeEventListener(type, handler, options) {
        const capture = Boolean(typeof options === 'object' ? options?.capture : options)
        const entries = listeners.get(type)
        if (!entries) return
        const index = entries.findIndex(entry => entry.handler === handler && entry.capture === capture)
        if (index >= 0) entries.splice(index, 1)
      },
      dispatchEvent(event) {
        const entries = [...(listeners.get(event.type) || [])]
        entries.sort((a, b) => Number(b.capture) - Number(a.capture))
        event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true })
        event.stopPropagation = event.stopPropagation || (() => { event.propagationStopped = true })
        event.stopImmediatePropagation = event.stopImmediatePropagation || (() => {
          event.immediatePropagationStopped = true
        })
        for (const entry of entries) {
          if (event.immediatePropagationStopped) break
          entry.handler(event)
        }
        return !event.defaultPrevented
      },
      listenerCount(type) {
        return listeners.get(type)?.length || 0
      },
      setPointerCapture(pointerId) { capturedPointers.add(pointerId) },
      releasePointerCapture(pointerId) { capturedPointers.delete(pointerId) },
      hasPointerCapture(pointerId) { return capturedPointers.has(pointerId) },
    }
  }
  return { createEventTarget }
})

vi.mock('three', async importOriginal => {
  const actual = await importOriginal()
  class TestWebGLRenderer {
    static active = null
    constructor() {
      TestWebGLRenderer.active = this
      this.domElement = {
        ...testHarness.createEventTarget(),
        width: 800,
        height: 600,
        clientWidth: 800,
        clientHeight: 600,
        style: {},
        isConnected: true,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
        remove() {},
      }
      this.shadowMap = {}
      this.info = { render: {}, memory: {} }
      this.renderCalls = 0
      this.lastRenderedScene = null
    }
    render(scene, camera) {
      this.renderCalls += 1
      this.lastRenderedScene = scene
      this.info.render.calls = this.renderCalls
      if (typeof window !== 'undefined') window.__lastRenderedScene = scene
      return undefined
    }
    getContext() { return { drawingBufferWidth: 800, drawingBufferHeight: 600, finish() {} } }
    getPixelRatio() { return 1 }
    setPixelRatio() {}
    setSize(width, height) {
      this.domElement.width = width
      this.domElement.height = height
    }
    dispose() {}
  }
  return { ...actual, WebGLRenderer: TestWebGLRenderer }
})

vi.mock('../camera/CameraRig.js', async () => {
  const THREE = await vi.importActual('three')
  class TestCameraRig {
    static active = null
    constructor() {
      TestCameraRig.active = this
      this.camera = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.5, 3200)
      this.player = new THREE.Vector3()
      this.currentTarget = new THREE.Vector3()
      this.orbit = { target: new THREE.Vector3() }
      this.mode = 'overview'
      this.viewMode = '2.5d'
      this.overviewSpan = 190
      this.orbitInteractionEnabled = true
    }
    setMode(mode) { this.mode = mode }
    setViewMode(mode) {
      this.requestedViewMode = mode
      this.viewMode = mode === 'free' ? '2.5d' : mode
    }
    setOrbitInteractionEnabled(enabled) { this.orbitInteractionEnabled = enabled }
    setObstructionObjects() {}
    focusBounds(width, depth) { this.overviewSpan = Math.max(width, depth) }
    resize() {}
    updateFirstPersonDesired() {}
    updateThirdPersonDesired() {}
    dispose() { TestCameraRig.active = null }
  }
  return { CameraRig: TestCameraRig }
})

vi.mock('../controls/InputController.js', () => ({
  InputController: class TestInputController {
    constructor() { this.mode = 'overview'; this.keys = new Set() }
    setPlayerDimensions() {}
    setPhysicsRuntime() {}
    setFreeCameraMovementEnabled() {}
    exitPointerLock() {}
    attach() {}
    setMode(mode) { this.mode = mode }
    setMovementEnabled(enabled) { this.movementEnabled = enabled }
    resetPosition(position) { this.resetPositionValue = position }
    dispose() {}
  },
}))

vi.mock('three/addons/controls/TransformControls.js', async () => {
  const THREE = await vi.importActual('three')
  class TestTransformControls {
    static active = null
    constructor(camera, domElement) {
      TestTransformControls.active = this
      this.camera = camera
      this.domElement = domElement
      this.helper = new THREE.Object3D()
      this.object = null
      this.mode = null
      this.modes = []
      this.attachments = []
      this.detachCount = 0
      // 忠实模拟 three r180 TransformControls：轴向可见性是布尔属性，
      // 旧版 showX()/hideX() 方法已移除（生产事故 TypeError 的根因）。
      this.showX = true
      this.showY = true
      this.showZ = true
      this.events = new Map()
      this.disposed = false
    }
    setMode(mode) {
      this.mode = mode
      this.modes.push(mode)
    }
    addEventListener(type, handler) {
      if (!this.events.has(type)) this.events.set(type, [])
      this.events.get(type).push(handler)
    }
    dispatchEvent(event) {
      for (const handler of this.events.get(event.type) || []) handler(event)
    }
    attach(object) {
      this.object = object
      this.attachments.push(object)
    }
    detach() {
      this.object = null
      this.detachCount += 1
    }
    getHelper() { return this.helper }
    dispose() { this.disposed = true }
  }
  return { TransformControls: TestTransformControls }
})

const registry = createSceneAssetGeneratorRegistry(THREE)
let engine = null
let onRoadEditChange = null

function getZhiyuanLighting(model) {
  const lights = []
  const tubes = []
  model.traverse(object => {
    if (object.name === 'zhiyuan-light') lights.push(object)
    if (object.name === 'zhiyuan-lamptube') tubes.push(object)
  })
  return { lights, tubes }
}

function createZhiyuanModel() {
  return createBuiltinSandboxModel(THREE, registry, {
    category: 'campus', objectType: 'zhiyuan-building',
  })
}

function createRoad(length) {
  return createBuiltinSandboxModel(THREE, null, {
    category: 'road',
    objectType: 'asphalt-road',
    parameters: { length },
  })
}

async function createCallbackEngine(callbacks) {
  const localEngine = createCampusEngine(
    { clientWidth: 800, clientHeight: 600, appendChild() {} },
    callbacks,
    { sceneType: 'blank-sandbox', worldBounds: { width: 120, depth: 60 } },
  )
  await localEngine.init()
  return localEngine
}

function createBatchableReplacement() {
  const root = new THREE.Group()
  const material = new THREE.MeshStandardMaterial()
  const first = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  first.position.x = -1
  root.add(first)
  const second = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
  second.position.x = 1
  root.add(second)
  return root
}

function activeDomElement() {
  return TransformControls.active.domElement
}

function orientCameraTopDown() {
  const camera = CameraRig.active.camera
  camera.position.set(0, 100, 0)
  camera.up.set(0, 0, 1)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
}

function orientCameraHorizontal() {
  const camera = CameraRig.active.camera
  camera.position.set(0, 0, 100)
  camera.up.set(0, 1, 0)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
}

function projectToClient(point) {
  const camera = CameraRig.active.camera
  const projected = new THREE.Vector3(point.x, point.y ?? 0, point.z).project(camera)
  return {
    clientX: (projected.x + 1) * 400,
    clientY: (1 - projected.y) * 300,
  }
}

function pointerEvent(type, point, overrides = {}) {
  return {
    type,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    pointerId: 1,
    isPrimary: true,
    ...projectToClient(point),
    ...overrides,
  }
}

function dispatchPointer(type, point, overrides = {}) {
  return activeDomElement().dispatchEvent(pointerEvent(type, point, overrides))
}

function enterRoadEndpointMode(targetEngine = engine) {
  const spy = vi.spyOn(THREE.Scene.prototype, 'add')
  const ok = targetEngine.setSandboxTransformMode('road-endpoints')
  const added = spy.mock.calls.map(call => call[0])
  spy.mockRestore()
  return { ok, editor: added.filter(object => object?.name === '_sandboxRoadEditor').at(-1) || null }
}

function findEditorChild(editor, role) {
  let match = null
  editor.traverse(object => {
    if (object.userData.role === role) match = object
  })
  return match
}

function getEditorHandles(editor) {
  const handles = []
  editor.traverse(object => {
    if (object.userData.editorRole === 'road-edge-handle') handles.push(object)
  })
  return handles.sort((a, b) => (
    a.userData.stationIndex - b.userData.stationIndex
    || String(a.userData.side).localeCompare(String(b.userData.side))
  ))
}

function getEdgeHandle(editor, stationIndex, side) {
  return getEditorHandles(editor).find(handle => (
    handle.userData.stationIndex === stationIndex && handle.userData.side === side
  )) || null
}

function getCenterHandle(editor, stationIndex) {
  let match = null
  editor.traverse(object => {
    if (object.userData.editorRole === 'road-center-handle'
      && object.userData.stationIndex === stationIndex) match = object
  })
  return match
}

function geometryIds(root) {
  const ids = []
  root.traverse(object => {
    if (object.isMesh && object.geometry) ids.push(object.geometry.uuid)
  })
  return ids
}

function editPhases(spy) {
  return spy.mock.calls.map(call => call[0].phase)
}

beforeEach(async () => {
  vi.stubGlobal('window', {
    location: { search: '', hash: '' },
    devicePixelRatio: 1,
    ...testHarness.createEventTarget(),
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  onRoadEditChange = vi.fn()
  const container = { clientWidth: 800, clientHeight: 600, appendChild() {} }
  engine = createCampusEngine(container, { onSandboxRoadEditChange: onRoadEditChange }, {
    sceneType: 'blank-sandbox', worldBounds: { width: 120, depth: 60 },
  })
  await engine.init()
  orientCameraTopDown()
})

afterEach(() => {
  engine?.dispose()
  engine = null
  vi.unstubAllGlobals()
})

describe('共享程序化几何生命周期', () => {
  it('删除一个垃圾桶实例不会释放另一个实例仍引用的缓存几何', () => {
    const createBin = () => createBuiltinSandboxModel(THREE, registry, {
      category: 'facility', objectType: 'bin',
    })
    const firstId = engine.addSandboxModel(createBin())
    const secondId = engine.addSandboxModel(createBin())
    const second = engine.getSandboxModel(secondId)
    const sharedGeometries = new Set()
    second.traverse(object => {
      if (object.name === 'bin-body') sharedGeometries.add(object.geometry)
    })
    expect(sharedGeometries.size).toBeGreaterThan(0)
    const spies = [...sharedGeometries].map(geometry => vi.spyOn(geometry, 'dispose'))

    expect(engine.removeSandboxModel(firstId)).toBe(true)
    expect(spies.every(spy => spy.mock.calls.length === 0)).toBe(true)
  })
})

describe('GLB 编辑层引擎接线', () => {
  it('GLB 模型跳过静态合批，保存编辑后刷新外观与碰撞注册', () => {
    const scene = new THREE.Group()
    const shared = new THREE.MeshStandardMaterial({ name: 'Metal', color: '#808080' })
    const first = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), shared)
    first.name = 'A'
    first.position.set(0, 1, 0)
    const second = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), shared)
    second.name = 'B'
    second.position.set(2, 1, 0)
    scene.add(first, second)
    const root = normalizeSandboxGlbObject(scene, {
      name: 'GLB 测试',
      markers: { sandboxGlbAssetId: 'sglb-12345678-1234-4123-8123-123456789abc' },
    })
    const id = engine.addSandboxModel(root, { position: { x: 0, y: 0, z: 0 } })
    const model = engine.getSandboxModel(id)

    expect(model.userData[STATIC_BATCH_MARK]).toBeUndefined()
    expect(model.getObjectByName('A')).toBeTruthy()
    expect(model.getObjectByName('B')).toBeTruthy()

    applySandboxGlbEditsToModel(model, {
      parts: { A: { hidden: true } },
      materials: { Metal: { color: '#ff0000' } },
      colliders: { bounds: false, parts: { B: true } },
    })
    expect(engine.refreshSandboxModelPresentation(id)).toBe(true)
    expect(model.getObjectByName('A').visible).toBe(false)
    expect(model.getObjectByName('B').material.color.getHexString()).toBe('ff0000')
    const spatial = engine.getSandboxModelSpatialState(id)
    expect(spatial.consistent).toBe(true)
    expect(spatial.live.obstacleCount).toBe(1)
  })
})

describe('天气模式引擎接线', () => {
  it('setWeatherMode 切换天气但不覆盖时间与风力', () => {
    engine.setEnvironment({ time: 20, wind: 0.7 })
    const rain = engine.setWeatherMode('rain')
    expect(rain.mode).toBe('rain')
    expect(rain.weather).toBe('rain')
    // 时间与风力保持调用前的值
    expect(rain.time).toBe(20)
    expect(rain.wind).toBe(0.7)
    expect(engine.getWeatherModeState()).toEqual({ mode: 'rain', intensity: 0.5 })
  })

  it('未知模式回退晴天且不抛错', () => {
    const result = engine.setWeatherMode('meteor-strike')
    expect(result.mode).toBe('clear')
    expect(engine.getWeatherModeState().mode).toBe('clear')
  })

  it('阴天/雨/雾携带光照联动系数，晴天强度控制阳光', () => {
    const clearLow = engine.setWeatherMode('clear', 0)
    expect(clearLow.sunScale).toBeCloseTo(0.85)
    expect(clearLow.hemiScale).toBe(1)
    const clearHigh = engine.setWeatherMode('clear', 1)
    expect(clearHigh.sunScale).toBeCloseTo(1.45)
    const overcast = engine.setWeatherMode('overcast')
    expect(overcast.sunScale).toBeLessThan(0.3)
    expect(overcast.hemiScale).toBeGreaterThan(1)
    const fog = engine.setWeatherMode('fog')
    expect(fog.sunScale).toBeLessThan(0.3)
    expect(fog.hemiScale).toBeGreaterThan(1.2)
  })

  it('下雨模式传入强度即自动下雨，强度回传并在状态中保留', () => {
    const rain = engine.setWeatherMode('rain', 1)
    expect(rain.mode).toBe('rain')
    expect(rain.weather).toBe('rain')
    expect(rain.intensity).toBe(1)
    expect(engine.getWeatherModeState()).toEqual({ mode: 'rain', intensity: 1 })

    const lightRain = engine.setWeatherMode('rain', 0.2)
    expect(lightRain.intensity).toBe(0.2)
  })

  it('下雪模式打开雪场，晴天关闭；云量随模式与强度变化', () => {
    engine.setWeatherMode('snow')
    expect(engine.getWeatherModeState().mode).toBe('snow')
    // 晴天强度 0 → 云量 4，强度 1 → 云量 10
    const clearLow = engine.setWeatherMode('clear', 0)
    expect(clearLow.cloudiness).toBe(4)
    const clearHigh = engine.setWeatherMode('clear', 1)
    expect(clearHigh.cloudiness).toBe(10)
  })
})

describe('玩家角色存档往返', () => {
  it('外部角色可序列化并在新引擎中恢复，默认角色序列化为 null', async () => {
    expect(engine.serializePlayerCharacter()).toBeNull()

    const model = new THREE.Group()
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.6, 0.4), new THREE.MeshBasicMaterial())
    body.name = 'player-body'
    model.add(body)
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.7, 0.2), new THREE.MeshBasicMaterial())
    leg.name = 'player-left-leg'
    leg.position.set(-0.2, 0.35, 0)
    model.add(leg)

    const info = engine.setPlayerCharacterModel(model, [], { assetId: 'saved-player', prompt: '测试角色' })
    expect(info.hasExternalModel).toBe(true)
    const snapshot = engine.serializePlayerCharacter()
    expect(snapshot).toBeTruthy()
    expect(snapshot.assetId).toBe('saved-player')
    expect(snapshot.prompt).toBe('测试角色')

    const target = await createCallbackEngine({})
    try {
      const restored = target.restorePlayerCharacterFromSnapshot(snapshot)
      expect(restored?.assetId).toBe('saved-player')
      expect(restored?.hasExternalModel).toBe(true)
      expect(target.getPlayerCharacterInfo()?.assetId).toBe('saved-player')
      // 恢复后的角色仍按原始模型重建，不叠加已绑定的骨架部件
      expect(restored?.dimensions?.height).toBeGreaterThan(1)
    } finally {
      target.dispose()
    }
  })

  it('缺少角色的存档恢复时保持默认角色', async () => {
    expect(engine.serializePlayerCharacter()).toBeNull()
    expect(engine.restorePlayerCharacterFromSnapshot(null)).toBeNull()
    expect(engine.getPlayerCharacterInfo()?.assetId).toBe('builtin-placeholder')
  })

  it('人物预设可切换，并按目标身高微调', async () => {
    const info = engine.setPlayerCharacterPreset('female')
    expect(info?.hasExternalModel).toBe(true)
    expect(info?.assetId).toBe('preset:female')
    expect(info?.dimensions?.height).toBeCloseTo(1.8, 1)
    expect(engine.getPlayerCharacterPresetState()).toMatchObject({ presetId: 'female', gender: 'female' })

    const resized = engine.setPlayerCharacterHeight(1.6)
    expect(resized?.dimensions?.height).toBeCloseTo(1.6, 1)
    expect(engine.getPlayerCharacterPresetState()).toMatchObject({ presetId: 'female', targetHeight: 1.6 })

    // 身高夹取在 1.4–2.6
    const clamped = engine.setPlayerCharacterHeight(9)
    expect(clamped?.dimensions?.height).toBeCloseTo(2.6, 1)

    engine.restorePlayerCharacterFallback()
    expect(engine.getPlayerCharacterPresetState().presetId).toBeNull()
  })

  it('未知预设不生效', () => {
    expect(engine.setPlayerCharacterPreset('nope')).toBeNull()
    expect(engine.getPlayerCharacterInfo()?.assetId).toBe('builtin-placeholder')
  })

  it('性别切换只作用于内置人物预设，状态可查询', () => {
    expect(engine.setPlayerCharacterGender('female')).toBeNull()

    const info = engine.setPlayerCharacterPreset('female')
    expect(info?.hasExternalModel).toBe(true)
    expect(engine.getPlayerCharacterPresetState()).toMatchObject({ presetId: 'female', gender: 'female' })

    const male = engine.setPlayerCharacterGender('male')
    expect(male?.hasExternalModel).toBe(true)
    expect(engine.getPlayerCharacterPresetState()).toMatchObject({ presetId: 'female', gender: 'male' })

    engine.restorePlayerCharacterFallback()
    expect(engine.getPlayerCharacterPresetState().gender).toBe('male')
  })
})

describe('地块管理中的 + 单块扩建标记', () => {
  it('开启地块管理时初始单地块四邻各一个 +，关闭后移除', () => {
    expect(engine.getSandboxExpandMarkers()).toEqual([])
    expect(engine.setSandboxChunkManagement(true)).toBe(true)
    const markers = engine.getSandboxExpandMarkers()
    expect(markers).toHaveLength(4)
    expect(markers.map(marker => marker.chunk.x + ':' + marker.chunk.z).sort())
      .toEqual(['-1:0', '0:-1', '0:1', '1:0'])
    expect(markers.map(marker => marker.direction).sort()).toEqual(['east', 'north', 'south', 'west'])
    engine.setSandboxChunkManagement(false)
    expect(engine.getSandboxExpandMarkers()).toEqual([])
  })

  it('addSandboxWorldChunk 只添加单块，且新地块补齐自己的 + 标记', () => {
    engine.setSandboxChunkManagement(true)
    const before = engine.getSandboxWorldState()
    expect(before.chunks).toHaveLength(1)
    expect(engine.addSandboxWorldChunk(1, 0)).toBe(true)
    const after = engine.getSandboxWorldState()
    expect(after.chunks).toHaveLength(2)
    expect(after.chunks.some(chunk => chunk.x === 1 && chunk.z === 0)).toBe(true)
    // 两块地块共 6 个空缺邻接：(-1,0) (0,1) (0,-1) (2,0) (1,1) (1,-1)
    const markers = engine.getSandboxExpandMarkers()
    expect(markers).toHaveLength(6)
    const occupied = new Set(after.chunks.map(chunk => chunk.x + ':' + chunk.z))
    for (const marker of markers) {
      expect(occupied.has(marker.chunk.x + ':' + marker.chunk.z)).toBe(false)
    }
    engine.setSandboxChunkManagement(false)
  })

  it('不相邻的地块不能凭空添加', () => {
    expect(engine.addSandboxWorldChunk(5, 5)).toBe(false)
    expect(engine.getSandboxWorldState().chunks).toHaveLength(1)
  })
})

describe('沙盒选址预览环境绑定', () => {
  it('总开关已关闭时，新示例图书馆进入选址预览就保持灯光关闭', () => {
    engine.setEnvironment({ artificialLightingEnabled: false })
    const model = createZhiyuanModel()
    const { lights, tubes } = getZhiyuanLighting(model)

    expect(engine.beginSandboxModelPlacement(model)).toBe(true)
    expect(lights).toHaveLength(3)
    expect(tubes).toHaveLength(6)
    expect(lights.every(light => light.intensity === 0)).toBe(true)
    expect(tubes.every(tube => tube.visible === false)).toBe(true)
  })

  it('选址过程中切换总开关，当前预览模型同步更新', () => {
    const model = createZhiyuanModel()
    const { lights, tubes } = getZhiyuanLighting(model)
    expect(engine.beginSandboxModelPlacement(model)).toBe(true)

    engine.setEnvironment({ artificialLightingEnabled: false })
    expect(lights.every(light => light.intensity === 0)).toBe(true)
    expect(tubes.every(tube => tube.visible === false)).toBe(true)

    engine.setEnvironment({ artificialLightingEnabled: true })
    expect(lights.every(light => light.intensity === 1.6)).toBe(true)
    expect(tubes.every(tube => tube.visible === true)).toBe(true)
  })
})

describe('重新选址的占地形状', () => {
  it('折线道路的占地轮廓贴合道路形状，并按形状判定冲突', async () => {
    const onPlacementChange = vi.fn()
    const callbackEngine = await createCallbackEngine({ onSandboxPlacementChange: onPlacementChange })
    engine = callbackEngine
    orientCameraTopDown()
    try {
      callbackEngine.addSandboxModel(createBatchableReplacement(), { position: { x: 0, y: 0.5, z: 12 } })
      callbackEngine.beginSandboxRoadDrawing('asphalt-road')
      callbackEngine.addSandboxRoadDrawingPoint(0, 0)
      callbackEngine.addSandboxRoadDrawingPoint(16, 0)
      callbackEngine.addSandboxRoadDrawingPoint(16, 16)
      callbackEngine.finishSandboxRoadDrawing()
      const roadId = callbackEngine.getSandboxModels().at(-1).id

      const spy = vi.spyOn(THREE.Scene.prototype, 'add')
      expect(callbackEngine.beginSandboxModelPlacement(roadId)).toBe(true)
      const added = spy.mock.calls.map(call => call[0])
      spy.mockRestore()
      const footprint = added.find(object => object?.name === 'sandbox-placement-footprint')
      const outline = added.find(object => object?.name === 'sandbox-placement-footprint-outline')
      expect(footprint).toBeTruthy()
      expect(outline).toBeTruthy()

      orientCameraTopDown()
      dispatchPointer('pointermove', { x: 0, y: 0, z: 0 })
      // 不是矩形平面：填充带按道路分段成三角形，轮廓也不是四条边
      expect(footprint.geometry.attributes.position.count).toBeGreaterThan(6)
      expect(outline.geometry.attributes.position.count / 2).toBeGreaterThan(4)
      // 建筑在道路包围盒角落、但不在道路形状上 → 不冲突
      expect(onPlacementChange.mock.calls.at(-1)[0]).toMatchObject({ active: true, blocked: false })

      // 把道路挪到建筑上，形状真正穿过建筑 → 冲突
      dispatchPointer('pointermove', { x: 0, y: 0, z: 12 })
      expect(onPlacementChange.mock.calls.at(-1)[0]).toMatchObject({ blocked: true })
    } finally {
      callbackEngine.dispose()
      engine = null
    }
  })

  it('选中折线道路时选择轮廓贴合道路形状而不是包围盒', () => {
    engine.beginSandboxRoadDrawing('asphalt-road')
    engine.addSandboxRoadDrawingPoint(0, 0)
    engine.addSandboxRoadDrawingPoint(16, 0)
    engine.addSandboxRoadDrawingPoint(16, 16)
    engine.finishSandboxRoadDrawing()
    const roadId = engine.getSandboxModels().at(-1).id

    const spy = vi.spyOn(THREE.Scene.prototype, 'add')
    engine.selectSandboxModel(roadId)
    const added = spy.mock.calls.map(call => call[0])
    spy.mockRestore()
    const outline = added.find(object => object?.name === 'sandbox-selection-outline')
    expect(outline).toBeTruthy()
    expect(outline.geometry.attributes.position.count / 2).toBeGreaterThan(4)
  })
})

describe('勾绘占地轮廓', () => {
  it('逐点点击地面勾绘，完成后转为可编辑多边形', () => {
    orientCameraTopDown()
    expect(engine.beginSandboxFootprintSketch()).toBe(true)
    expect(engine.getSandboxFootprintDrawingState()).toMatchObject({
      active: true, drawing: true, editing: false, points: [],
    })

    dispatchPointer('pointerdown', { x: -6, y: 0, z: -4 })
    dispatchPointer('pointerdown', { x: 6, y: 0, z: -4 })
    dispatchPointer('pointerdown', { x: 6, y: 0, z: 4 })
    dispatchPointer('pointerdown', { x: -6, y: 0, z: 4 })

    let state = engine.getSandboxFootprintDrawingState()
    expect(state.points).toHaveLength(4)
    expect(state).toMatchObject({ active: true, drawing: true, editing: false })

    expect(engine.finishSandboxFootprintSketch()).toMatchObject({ ok: true, points: 4 })
    state = engine.getSandboxFootprintDrawingState()
    expect(state).toMatchObject({ active: true, drawing: false, editing: true })
    expect(state.points).toHaveLength(4)
  })

  it('少于三个点或轮廓自交时不能完成', () => {
    expect(engine.beginSandboxFootprintSketch()).toBe(true)
    engine.addSandboxFootprintSketchPoint(0, 0)
    engine.addSandboxFootprintSketchPoint(6, 0)
    expect(engine.finishSandboxFootprintSketch()).toMatchObject({ ok: false, reason: 'too-few-points' })
    expect(engine.getSandboxFootprintDrawingState()).toMatchObject({ drawing: true, editing: false })

    expect(engine.cancelSandboxFootprintSketch()).toBe(true)
    expect(engine.beginSandboxFootprintSketch()).toBe(true)
    engine.addSandboxFootprintSketchPoint(0, 0)
    engine.addSandboxFootprintSketchPoint(6, 6)
    engine.addSandboxFootprintSketchPoint(6, 0)
    engine.addSandboxFootprintSketchPoint(0, 6)
    expect(engine.finishSandboxFootprintSketch()).toMatchObject({ ok: false, reason: 'self-intersecting' })
    expect(engine.getSandboxFootprintDrawingState()).toMatchObject({ drawing: true, editing: false })
  })

  it('撤销上一点，取消后清除整块轮廓', () => {
    expect(engine.beginSandboxFootprintSketch()).toBe(true)
    engine.addSandboxFootprintSketchPoint(0, 0)
    engine.addSandboxFootprintSketchPoint(8, 0)
    engine.addSandboxFootprintSketchPoint(8, 5)
    expect(engine.getSandboxFootprintDrawingState().points).toHaveLength(3)

    expect(engine.undoSandboxFootprintSketchPoint()).toBe(true)
    expect(engine.getSandboxFootprintDrawingState().points).toHaveLength(2)
    expect(engine.undoSandboxFootprintSketchPoint()).toBe(true)
    expect(engine.undoSandboxFootprintSketchPoint()).toBe(true)
    expect(engine.undoSandboxFootprintSketchPoint()).toBe(false)
    expect(engine.getSandboxFootprintDrawingState().points).toHaveLength(0)

    expect(engine.cancelSandboxFootprintSketch()).toBe(true)
    expect(engine.getSandboxFootprintDrawingState()).toMatchObject({ active: false, points: [] })
  })
})

describe('占地区域编辑器', () => {
  it('直接给一个矩形区域，添加/删除断点可控（至少保留三个点）', () => {
    expect(engine.beginSandboxFootprintDrawing()).toBe(true)
    const state = engine.getSandboxFootprintDrawingState()
    expect(state).toMatchObject({ active: true, editing: true })
    expect(state.points).toHaveLength(4)
    const xs = state.points.map(point => point.x)
    const zs = state.points.map(point => point.z)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(10, 5)
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(8, 5)

    expect(engine.addSandboxFootprintBreakpoint()).toBe(true)
    const withBreakpoint = engine.getSandboxFootprintDrawingState().points
    expect(withBreakpoint).toHaveLength(5)
    // 断点插在最长边的中点
    let expectedMidpoint = null
    let longest = -1
    for (let index = 0; index < state.points.length; index += 1) {
      const a = state.points[index]
      const b = state.points[(index + 1) % state.points.length]
      const length = Math.hypot(b.x - a.x, b.z - a.z)
      if (length > longest) {
        longest = length
        expectedMidpoint = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }
      }
    }
    expect(withBreakpoint[1]).toEqual(expectedMidpoint)
    expect(engine.removeSandboxFootprintBreakpoint()).toBe(true)
    expect(engine.getSandboxFootprintDrawingState().points).toHaveLength(4)

    expect(engine.removeSandboxFootprintBreakpoint()).toBe(true) // 4 → 3
    expect(engine.removeSandboxFootprintBreakpoint()).toBe(false) // 三个点保底
  })

  it('拖顶点只改该点，拖中心整体平移', () => {
    const spy = vi.spyOn(THREE.Scene.prototype, 'add')
    engine.beginSandboxFootprintDrawing()
    const initialPoints = engine.getSandboxFootprintDrawingState().points.map(point => ({ ...point }))
    const preview = spy.mock.calls.map(call => call[0]).find(object => object?.name === 'sandbox-footprint-drawing')
    spy.mockRestore()
    expect(preview).toBeTruthy()

    const collectVertexHandles = () => {
      const handles = []
      preview.traverse(object => {
        if (object.userData?.footprintHandleRole === 'vertex') handles.push(object)
      })
      return handles.sort((a, b) => a.userData.index - b.userData.index)
    }
    const vertexHandles = collectVertexHandles()
    expect(vertexHandles).toHaveLength(4)
    const vertex = vertexHandles[1]
    const start = vertex.getWorldPosition(new THREE.Vector3())
    dispatchPointer('pointerdown', start)
    dispatchPointer('pointermove', { x: start.x + 2, y: 0, z: start.z + 3 })
    dispatchPointer('pointerup', { x: start.x + 2, y: 0, z: start.z + 3 })

    let region = engine.getSandboxFootprintDrawingState()
    expect(region.points[1].x).toBeCloseTo(start.x + 2, 1)
    expect(region.points[1].z).toBeCloseTo(start.z + 3, 1)
    expect(region.points[0]).toEqual(initialPoints[0])

    // 拖动顶点后手柄会重建，重新取中心手柄
    let centerHandle = null
    preview.traverse(object => {
      if (object.userData?.footprintHandleRole === 'center') centerHandle = object
    })
    expect(centerHandle).toBeTruthy()
    const centerStart = centerHandle.getWorldPosition(new THREE.Vector3())
    const before = region.points.map(point => ({ ...point }))
    dispatchPointer('pointerdown', centerStart)
    dispatchPointer('pointermove', { x: centerStart.x + 1.5, y: 0, z: centerStart.z + 1 })
    dispatchPointer('pointerup', { x: centerStart.x + 1.5, y: 0, z: centerStart.z + 1 })
    region = engine.getSandboxFootprintDrawingState()
    before.forEach((point, index) => {
      expect(region.points[index].x).toBeCloseTo(point.x + 1.5, 1)
      expect(region.points[index].z).toBeCloseTo(point.z + 1, 1)
    })
  })

  it('加断点后拖出凹口；轮廓自交时边界标红', () => {
    const spy = vi.spyOn(THREE.Scene.prototype, 'add')
    engine.beginSandboxFootprintDrawing()
    const preview = spy.mock.calls.map(call => call[0]).find(object => object?.name === 'sandbox-footprint-drawing')
    spy.mockRestore()
    engine.addSandboxFootprintBreakpoint()

    let handle = null
    preview.traverse(object => {
      if (object.userData?.footprintHandleRole === 'vertex' && object.userData.index === 1) handle = object
    })
    expect(handle).toBeTruthy()
    const start = handle.getWorldPosition(new THREE.Vector3())
    dispatchPointer('pointerdown', start)
    dispatchPointer('pointermove', { x: start.x, y: 0, z: start.z + 9 })
    dispatchPointer('pointerup', { x: start.x, y: 0, z: start.z + 9 })

    expect(engine.getSandboxFootprintDrawingState().points[1].z).toBeCloseTo(start.z + 9, 1)
    expect(preview.getObjectByName('footprint-boundary').material.color.getHexString()).toBe('e66b68')
  })

  it('点在区域内部拖动也能整体移动', () => {
    engine.beginSandboxFootprintDrawing()
    const before = engine.getSandboxFootprintDrawingState().points.map(point => ({ ...point }))
    const center = {
      x: before.reduce((sum, point) => sum + point.x, 0) / before.length,
      z: before.reduce((sum, point) => sum + point.z, 0) / before.length,
    }
    // 矩形中心偏 (2,1)，在区域内部且避开中心手柄与角点
    dispatchPointer('pointerdown', { x: center.x + 2, y: 0, z: center.z + 1 })
    dispatchPointer('pointermove', { x: center.x + 4, y: 0, z: center.z + 2 })
    dispatchPointer('pointerup', { x: center.x + 4, y: 0, z: center.z + 2 })
    const after = engine.getSandboxFootprintDrawingState().points
    before.forEach((point, index) => {
      expect(after[index].x).toBeCloseTo(point.x + 2, 1)
      expect(after[index].z).toBeCloseTo(point.z + 1, 1)
    })
  })

  it('清除区域会移除多边形预览与手柄', () => {
    const spy = vi.spyOn(THREE.Scene.prototype, 'add')
    engine.beginSandboxFootprintDrawing()
    const preview = spy.mock.calls.map(call => call[0]).find(object => object?.name === 'sandbox-footprint-drawing')
    spy.mockRestore()
    expect(engine.clearSandboxFootprintRegion()).toBe(true)
    expect(engine.getSandboxFootprintDrawingState()).toMatchObject({ active: false, points: [] })
    expect(preview.parent).toBeNull()
  })
})

describe('勾绘占地的摆放预览', () => {
  it('带勾绘多边形占地时，摆放预览按多边形生成并作为冲突探针', () => {
    const model = createBatchableReplacement()
    model.userData.sandboxFootprintPolygon = {
      mode: 'space',
      points: [
        { x: -5, z: -5 }, { x: 5, z: -5 }, { x: 5, z: 0 },
        { x: -2, z: 0 }, { x: -2, z: 5 }, { x: -5, z: 5 },
      ],
    }
    const spy = vi.spyOn(THREE.Scene.prototype, 'add')
    expect(engine.beginSandboxModelPlacement(model)).toBe(true)
    const added = spy.mock.calls.map(call => call[0])
    spy.mockRestore()
    const footprint = added.find(object => object?.name === 'sandbox-placement-footprint')
    const outline = added.find(object => object?.name === 'sandbox-placement-footprint-outline')
    expect(footprint).toBeTruthy()
    expect(outline).toBeTruthy()

    orientCameraTopDown()
    dispatchPointer('pointermove', { x: 0, y: 0, z: 0 })
    // L 形 6 个顶点 → 4 个三角形 → 12 个顶点；矩形平面只有 6 个
    expect(footprint.geometry.attributes.position.count).toBe(12)
    expect(outline.geometry.attributes.position.count / 2).toBe(6)
    footprint.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(footprint)
    expect(bounds.max.x - bounds.min.x).toBeCloseTo(10, 1)
    expect(bounds.max.z - bounds.min.z).toBeCloseTo(10, 1)
  })
})

describe('道路路口拼接面', () => {
  it('两条道路交叠时生成路口面，删掉其中一条后消失', () => {
    const spy = vi.spyOn(THREE.Scene.prototype, 'add')
    const firstId = engine.addSandboxModel(createRoad(20), { position: { x: 0, y: 0, z: 0 } })
    const group = spy.mock.calls.map(call => call[0]).find(object => object?.name === 'sandbox-road-junctions')
    spy.mockRestore()
    expect(firstId).toBeTruthy()
    expect(group).toBeTruthy()
    expect(group.children).toHaveLength(0)

    const secondId = engine.addSandboxModel(createPolylineRoadModel(THREE, {
      objectType: 'asphalt-road',
      width: 4,
      points: [{ x: 0, z: -10 }, { x: 0, z: 10 }],
    }), { position: { x: 0, y: 0, z: 0 } })

    expect(group.children.length).toBeGreaterThan(0)
    expect(group.children[0].name).toBe('road-junction-patch')
    expect(group.children[0].geometry.getAttribute('position').count).toBeGreaterThan(0)

    engine.removeSandboxModel(secondId)
    expect(group.children).toHaveLength(0)
    expect(engine.getSandboxModel(firstId)).toBeTruthy()
  })

  it('deferRoadJunctionRebuild 批量恢复时不逐条重建，显式重建后生成路口面', () => {
    const addSpy = vi.spyOn(THREE.Scene.prototype, 'add')
    engine.addSandboxModel(createRoad(20), {
      position: { x: 0, y: 0, z: 0 },
      deferRoadJunctionRebuild: true,
    })
    engine.addSandboxModel(createPolylineRoadModel(THREE, {
      objectType: 'asphalt-road',
      width: 4,
      points: [{ x: 0, z: -10 }, { x: 0, z: 10 }],
    }), {
      position: { x: 0, y: 0, z: 0 },
      deferRoadJunctionRebuild: true,
    })
    const groupsDuringBulkAdd = addSpy.mock.calls
      .map(call => call[0])
      .filter(object => object?.name === 'sandbox-road-junctions')
    addSpy.mockRestore()
    expect(groupsDuringBulkAdd).toHaveLength(0)

    const rebuildSpy = vi.spyOn(THREE.Scene.prototype, 'add')
    expect(engine.rebuildSandboxRoadJunctions).toBeTypeOf('function')
    engine.rebuildSandboxRoadJunctions()
    const group = rebuildSpy.mock.calls
      .map(call => call[0])
      .find(object => object?.name === 'sandbox-road-junctions')
    rebuildSpy.mockRestore()
    expect(group).toBeTruthy()
    expect(group.children.length).toBeGreaterThan(0)
    expect(group.children[0].name).toBe('road-junction-patch')
  })
})

describe('replaceSandboxModel 提交变换', () => {
  it('道路替换时在挂载、空间登记和合批前应用新 transform，并保留实例状态', async () => {
    const onModelsChange = vi.fn()
    const onModelSelected = vi.fn()
    const callbackEngine = await createCallbackEngine({
      onSandboxModelsChange: onModelsChange,
      onSandboxModelSelected: onModelSelected,
    })
    try {
      const id = callbackEngine.addSandboxModel(createRoad(12), {
        position: { x: 2, y: 0.04, z: 3 },
      })
      const current = callbackEngine.getSandboxModel(id)
      current.rotation.y = 0.7
      current.scale.set(1.1, 1.1, 1.1)
      current.userData.worldState = { roadState: 'keep' }
      current.userData.environmentOverrides = { 'lighting.artificial.enabled': false }

      const replacement = createRoad(30)
      const transform = {
        position: { x: 10, y: 0.04, z: -4 },
        rotation: { x: 0, y: Math.PI / 2, z: 0 },
        scale: { x: 1, y: 1, z: 1 },
      }
      expect(callbackEngine.replaceSandboxModel(id, replacement, {
        transform,
        name: '拉伸柏油路',
        userData: { editMarker: 'road-endpoint' },
      })).toBe(true)

      const replaced = callbackEngine.getSandboxModel(id)
      expect(replaced).toBe(replacement)
      expect(replaced.userData.sandboxModelId).toBe(id)
      expect(replaced.userData.isSandboxModel).toBe(true)
      expect(replaced.userData.editMarker).toBe('road-endpoint')
      expect(callbackEngine.getSandboxModelState(id)).toEqual({ roadState: 'keep' })
      expect(replaced.userData.environmentOverrides).toEqual({ 'lighting.artificial.enabled': false })
      expect(onModelsChange).toHaveBeenCalled()
      expect(onModelsChange.mock.calls.at(-1)[0]).toEqual([
        { id, name: '拉伸柏油路', spec: null },
      ])
      expect(onModelSelected.mock.calls.at(-1)[0]).toMatchObject({ id, name: '拉伸柏油路' })

      replaced.updateMatrixWorld(true)
      expect(replaced.getWorldPosition(new THREE.Vector3()).toArray())
        .toEqual([10, 0.04, -4])
      const euler = new THREE.Euler().setFromQuaternion(replaced.getWorldQuaternion(new THREE.Quaternion()))
      expect(euler.y).toBeCloseTo(Math.PI / 2, 6)
      expect(replaced.scale.toArray()).toEqual([1, 1, 1])
      const bounds = new THREE.Box3().setFromObject(replaced)
      expect(bounds.getSize(new THREE.Vector3()).x).toBeCloseTo(6, 6)
      expect(bounds.getSize(new THREE.Vector3()).z).toBeCloseTo(30, 6)
    } finally {
      callbackEngine.dispose()
    }
  })

  it('未传 transform 时完整复制旧模型的 position、rotation 和 scale', async () => {
    const callbackEngine = await createCallbackEngine({})
    try {
      const id = callbackEngine.addSandboxModel(createRoad(12), {
        position: { x: -3, y: 0.08, z: 5 },
      })
      const current = callbackEngine.getSandboxModel(id)
      current.rotation.set(0.2, 0.9, -0.3)
      current.scale.set(1.25, 1.25, 1.25)

      const replacement = createRoad(18)
      expect(callbackEngine.replaceSandboxModel(id, replacement)).toBe(true)

      expect(replacement.position.toArray()).toEqual([-3, 0.08, 5])
      expect(replacement.rotation.toArray().slice(0, 3)).toEqual([0.2, 0.9, -0.3])
      expect(replacement.scale.toArray()).toEqual([1.25, 1.25, 1.25])
    } finally {
      callbackEngine.dispose()
    }
  })

  it('静态合批烘焙使用提交后的 transform，而不是旧根 transform', async () => {
    const callbackEngine = await createCallbackEngine({})
    try {
      const id = callbackEngine.addSandboxModel(createBatchableReplacement(), {
        position: { x: 1, y: 0, z: 1 },
      })
      const replacement = createBatchableReplacement()

      expect(callbackEngine.replaceSandboxModel(id, replacement, {
        transform: {
          position: { x: 5, y: 0, z: -2 },
          rotation: { x: 0, y: Math.PI / 2, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      })).toBe(true)

      expect(replacement.getObjectByName(STATIC_BATCH_ROOT_NAME)).toBeTruthy()
      replacement.updateMatrixWorld(true)
      const bounds = new THREE.Box3().setFromObject(replacement)
      const center = bounds.getCenter(new THREE.Vector3())
      const size = bounds.getSize(new THREE.Vector3())
      expect(center.toArray()).toEqual([5, 0, -2])
      expect(size.x).toBeCloseTo(1, 6)
      expect(size.z).toBeCloseTo(3, 6)
    } finally {
      callbackEngine.dispose()
    }
  })
})

describe('道路存档恢复', () => {
  it('合批后的道路与普通模型一起序列化后，可在新引擎中完整恢复而不触发整档回滚', async () => {
    const sourceEngine = await createCallbackEngine({})
    try {
      const normalId = sourceEngine.addSandboxModel(createBatchableReplacement(), {
        position: { x: -20, y: 0, z: 0 },
      })
      const roadId = sourceEngine.addSandboxModel(createRoad(12), {
        position: { x: 0, y: 0.04, z: 0 },
      })
      const snapshot = sourceEngine.getSandboxModels().map(({ id, name }) => ({
        id,
        name,
        object: sourceEngine.serializeSandboxModel(id),
      }))

      const restoreEngine = await createCallbackEngine({})
      const registeredIds = []
      try {
        for (const item of snapshot) {
          const model = new THREE.ObjectLoader().parse(item.object)
          model.name = item.name
          const registeredId = restoreEngine.addSandboxModel(model, {
            id: item.id,
            name: item.name,
            position: { x: model.position.x, y: model.position.y, z: model.position.z },
          })
          registeredIds.push(registeredId)
        }

        expect(restoreEngine.getSandboxModels().map(item => item.id).sort()).toEqual([normalId, roadId].sort())
        const restoredRoad = restoreEngine.getSandboxModel(roadId)
        expect(restoredRoad.userData.proceduralRoad).toMatchObject({ length: 12, width: 6 })
        expect(getRoadEndpoints(restoredRoad).map(point => [point.x, point.z])).toEqual([[-6, 0], [6, 0]])
      } catch (error) {
        registeredIds.forEach(id => restoreEngine.removeSandboxModel(id))
        throw error
      } finally {
        restoreEngine.dispose()
      }
    } finally {
      sourceEngine.dispose()
    }
  })
})

describe('内置素材存档恢复诊断', () => {
  it.each(listBuiltinAssets())('$category/$objectType 合批序列化后可在新引擎中恢复', async (item) => {
    const sourceEngine = await createCallbackEngine({})
    let sourceId = null
    try {
      const model = createBuiltinSandboxModel(THREE, registry, item)
      sourceId = sourceEngine.addSandboxModel(model, {
        position: { x: 0, y: 0, z: 0 },
      })
      const serialized = sourceEngine.serializeSandboxModel(sourceId)

      const restoreEngine = await createCallbackEngine({})
      try {
        const restored = new THREE.ObjectLoader().parse(serialized)
        const restoredId = restoreEngine.addSandboxModel(restored, {
          id: sourceId,
          name: item.label,
          position: { x: restored.position.x, y: restored.position.y, z: restored.position.z },
        })
        expect(restoreEngine.getSandboxModel(restoredId)).toBe(restored)
      } finally {
        restoreEngine.dispose()
      }
    } finally {
      sourceEngine.dispose()
    }
  })
})

describe('沙盒存档恢复分支诊断', () => {
  it('世界区块状态可在同规格新引擎中完整恢复', async () => {
    const source = await createCallbackEngine({})
    try {
      const state = source.getSandboxWorldState()
      expect(state).toBeTruthy()
      const target = await createCallbackEngine({})
      try {
        expect(target.restoreSandboxWorld(JSON.parse(JSON.stringify(state)))).toBe(true)
        const chunkKey = item => item.x + ':' + item.z
        expect(target.getSandboxWorldState().chunks.map(chunkKey).sort())
          .toEqual(state.chunks.map(chunkKey).sort())
      } finally {
        target.dispose()
      }
    } finally {
      source.dispose()
    }
  })

  it('区块尺寸不匹配的旧世界快照恢复返回 false，且不注册任何模型', async () => {
    const source = await createCallbackEngine({})
    try {
      const state = source.getSandboxWorldState()
      const stale = JSON.parse(JSON.stringify(state))
      stale.chunkSize = { width: stale.chunkSize.width + 10, depth: stale.chunkSize.depth }
      const target = await createCallbackEngine({})
      try {
        expect(target.restoreSandboxWorld(stale)).toBe(false)
        expect(target.getSandboxModels()).toEqual([])
      } finally {
        target.dispose()
      }
    } finally {
      source.dispose()
    }
  })

  it('空模型快照路径不抛错：引擎保持零模型列表', async () => {
    const target = await createCallbackEngine({})
    try {
      expect(target.getSandboxModels()).toEqual([])
    } finally {
      target.dispose()
    }
  })

  it('visible=false 模型经序列化与 ObjectLoader 恢复后仍在模型列表但保持不可见', async () => {
    const source = await createCallbackEngine({})
    try {
      const model = createBatchableReplacement()
      const id = source.addSandboxModel(model)
      model.visible = false
      const serialized = source.serializeSandboxModel(id)

      const target = await createCallbackEngine({})
      try {
        const restored = new THREE.ObjectLoader().parse(serialized)
        const restoredId = target.addSandboxModel(restored, { id })
        expect(target.getSandboxModel(restoredId)).toBe(restored)
        expect(restored.visible).toBe(false)
      } finally {
        target.dispose()
      }
    } finally {
      source.dispose()
    }
  })

  it('单个模型 add 抛错时引擎不自动回滚；Vue 层全量回滚后模型列表归零', async () => {
    const target = await createCallbackEngine({})
    try {
      const firstId = target.addSandboxModel(createBatchableReplacement())
      const duplicate = createBatchableReplacement()
      expect(() => target.addSandboxModel(duplicate, { id: firstId })).toThrow()
      // 引擎本身不做全有/全无回滚：第一个模型仍然存在
      expect(target.getSandboxModel(firstId)).toBeTruthy()
      // 模拟 restoreSandbox catch 分支对 registeredIds 的逐个移除
      expect(target.removeSandboxModel(firstId)).toBe(true)
      expect(target.getSandboxModels()).toEqual([])
    } finally {
      target.dispose()
    }
  })
})

describe('真实事故存档重放诊断（仅当 SDD 工作区存在 rescue-snapshot.json 时运行）', () => {
  const rescuePath = '.superpowers/sdd/2026-11-13-stretchable-road-assets-plan/rescue-snapshot.json'
  const hasRescue = existsSync(rescuePath)

  it.skipIf(!hasRescue)('按 Vue restoreSandbox 的精确顺序在 54x42 生产规格引擎中重放两条道路', async () => {
    const snapshot = JSON.parse(readFileSync(rescuePath, 'utf8'))
    const target = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      {},
      { sceneType: 'blank-sandbox', worldBounds: { width: 54, depth: 42 } },
    )
    try {
      await target.init()
      const worldOk = target.restoreSandboxWorld(snapshot.world)
      expect(worldOk).toBe(true)

      const loader = new THREE.ObjectLoader()
      const registeredIds = []
      const failures = []
      for (const item of snapshot.models) {
        try {
          const model = loader.parse(item.object)
          model.name = item.name || model.name || '已保存模型'
          model.userData = {
            ...(model.userData || {}),
            proceduralModelCapabilityControlDocument: model.userData?.proceduralModelCapabilityControlDocument
              || createCapabilityControlDocument({ manifest: model.userData?.proceduralModelCapabilityManifest }),
          }
          const registeredId = target.addSandboxModel(model, {
            name: model.name,
            id: String(item.id),
            position: { x: model.position.x, y: model.position.y, z: model.position.z },
          })
          registeredIds.push(registeredId)
        } catch (error) {
          failures.push({ id: item.id, name: item.name, message: error?.message, stack: (error?.stack || '').split('\n').slice(0, 4).join(' | ') })
        }
      }
      expect(failures).toEqual([])
      expect(target.getSandboxModels().map(item => item.id).sort()).toEqual(snapshot.models.map(item => String(item.id)).sort())

      let meshCount = 0
      let hiddenMeshes = 0
      for (const item of snapshot.models) {
        const model = target.getSandboxModel(String(item.id))
        expect(model).toBeTruthy()
        expect(model.visible).not.toBe(false)
        model.traverse(object => {
          if (object.isMesh) {
            meshCount += 1
            if (!object.visible) hiddenMeshes += 1
          }
        })
      }
      expect(meshCount).toBeGreaterThan(0)
      expect(hiddenMeshes).toBe(0)
    } finally {
      target.dispose()
    }
  })

  it.skipIf(!hasRescue)('同存档在区块尺寸不符的 120x60 引擎中世界恢复返回 false（对应 Vue 整档中断分支）', async () => {
    const snapshot = JSON.parse(readFileSync(rescuePath, 'utf8'))
    const target = await createCallbackEngine({})
    try {
      expect(target.restoreSandboxWorld(snapshot.world)).toBe(false)
      expect(target.getSandboxModels()).toEqual([])
    } finally {
      target.dispose()
    }
  })
})

describe('11-07 道路前幸存快照恢复门控（仅当 recovered 目录存在该快照时运行）', () => {
  const recoveredPath = '.superpowers/sdd/2026-11-13-stretchable-road-assets-plan/recovered/http___localhost_5173__2026_11_07T17_22_18_756Z__1models__776076ec8efc.json'
  const hasRecovered = existsSync(recoveredPath)

  it.skipIf(!hasRecovered)('v3 快照按 restoreSandbox 精确顺序在 54x42 生产规格引擎中重放 SparklingLake 2', async () => {
    const snapshot = JSON.parse(readFileSync(recoveredPath, 'utf8'))
    expect(snapshot.version).toBe(3)
    expect(snapshot.models).toHaveLength(1)
    expect(snapshot.world).toBeUndefined()

    const target = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      {},
      { sceneType: 'blank-sandbox', worldBounds: { width: 54, depth: 42 } },
    )
    try {
      await target.init()
      // v3 快照无 world 字段：Vue restoreSandbox 走 else 分支，仅同步当前世界状态。
      expect(snapshot.world).toBeUndefined()

      const loader = new THREE.ObjectLoader()
      const failures = []
      for (const item of snapshot.models) {
        try {
          const model = loader.parse(item.object)
          model.name = item.name || model.name || '已保存模型'
          model.userData = {
            ...(model.userData || {}),
            proceduralModelCapabilityControlDocument: model.userData?.proceduralModelCapabilityControlDocument
              || createCapabilityControlDocument({ manifest: model.userData?.proceduralModelCapabilityManifest }),
          }
          target.addSandboxModel(model, {
            name: model.name,
            id: String(item.id),
            position: { x: model.position.x, y: model.position.y, z: model.position.z },
          })
        } catch (error) {
          failures.push({ id: item.id, name: item.name, message: error?.message, stack: (error?.stack || '').split('\n').slice(0, 4).join(' | ') })
        }
      }
      expect(failures).toEqual([])
      expect(target.getSandboxModels().map(item => item.id)).toEqual(snapshot.models.map(item => String(item.id)))

      let meshCount = 0
      let hiddenMeshes = 0
      for (const item of snapshot.models) {
        const model = target.getSandboxModel(String(item.id))
        expect(model).toBeTruthy()
        expect(model.visible).not.toBe(false)
        expect(model.name).toBe('SparklingLake 2')
        model.traverse(object => {
          if (object.isMesh) {
            meshCount += 1
            if (!object.visible) hiddenMeshes += 1
          }
        })
      }
      expect(meshCount).toBeGreaterThan(0)
      expect(hiddenMeshes).toBe(0)
    } finally {
      target.dispose()
    }
  })
})

describe('多端点折线道路', () => {
  it('添加断点把直线道路一次升级为四个控制点，删除后回到直线', () => {
    const id = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    expect(isPolylineRoadModel(engine.getSandboxModel(id))).toBe(false)

    expect(engine.addSandboxRoadPoint(id)).toBe(true)
    const polyline = engine.getSandboxModel(id)
    expect(isPolylineRoadModel(polyline)).toBe(true)
    expect(polyline.userData.proceduralRoad.points).toHaveLength(4)

    expect(engine.removeSandboxRoadPoint(id)).toBe(true)
    expect(isPolylineRoadModel(engine.getSandboxModel(id))).toBe(true)
    expect(engine.removeSandboxRoadPoint(id)).toBe(true)
    const straight = engine.getSandboxModel(id)
    expect(straight.userData.proceduralRoad.version).toBe(1)
    expect(straight.userData.proceduralRoad.length).toBeGreaterThan(2)
  })

  it('边缘拖宽后的道路加断点保持路缘形状，不会跳回居中对称', () => {
    const road = createPolylineRoadModel(THREE, {
      objectType: 'asphalt-road',
      width: 9,
      points: [
        { lx: -6, lz: 3, rx: -6, rz: -3 },
        { lx: 6, lz: 6, rx: 6, rz: -3 },
      ],
    })
    const id = engine.addSandboxModel(road, { position: { x: 0, y: 0.04, z: 0 } })
    expect(engine.addSandboxRoadPoint(id)).toBe(true)
    const next = engine.getSandboxModel(id)
    expect(isPolylineRoadModel(next)).toBe(true)
    const points = next.userData.proceduralRoad.points
    expect(points).toHaveLength(4)
    // 内部断点按左右路缘分别插值：lz 依次为 4、5，右缘保持 -3
    expect(points[1].lz).toBeCloseTo(4, 5)
    expect(points[1].rx).toBeCloseTo(points[1].lx, 5)
    expect(points[2].lz).toBeCloseTo(5, 5)
    expect(points.every(point => Math.abs(point.rz + 3) < 1e-6)).toBe(true)
  })

  it('折线可继续添加断点，非道路模型不可添加', () => {
    const id = engine.addSandboxModel(createRoad(20), { position: { x: 0, y: 0.04, z: 0 } })
    expect(engine.addSandboxRoadPoint(id)).toBe(true)
    expect(engine.getSandboxModel(id).userData.proceduralRoad.points).toHaveLength(4)
    expect(engine.addSandboxRoadPoint(id)).toBe(true)
    expect(engine.getSandboxModel(id).userData.proceduralRoad.points).toHaveLength(5)

    const buildingId = engine.addSandboxModel(createZhiyuanModel())
    expect(engine.addSandboxRoadPoint(buildingId)).toBe(false)
    expect(engine.removeSandboxRoadPoint(buildingId)).toBe(false)
  })
})

describe('道路绘制模式', () => {
  it('点击生成端点并创建折线道路', () => {
    expect(engine.beginSandboxRoadDrawing('stone-path')).toBe(true)
    expect(engine.getSandboxRoadDrawingState()).toMatchObject({ active: true, objectType: 'stone-path' })
    engine.addSandboxRoadDrawingPoint(0, 0)
    engine.addSandboxRoadDrawingPoint(10, 0)
    engine.addSandboxRoadDrawingPoint(10, 10)
    const result = engine.finishSandboxRoadDrawing()
    expect(result.ok).toBe(true)
    const roads = engine.getSandboxModels()
    expect(roads).toHaveLength(1)
    const model = engine.getSandboxModel(roads[0].id)
    expect(isPolylineRoadModel(model)).toBe(true)
    expect(model.userData.proceduralRoad.points).toHaveLength(3)
    expect(engine.getSandboxRoadDrawingState().active).toBe(false)
  })

  it('新路端点接上已有道路时自动合并成一条', () => {
    engine.beginSandboxRoadDrawing('asphalt-road')
    engine.addSandboxRoadDrawingPoint(0, 0)
    engine.addSandboxRoadDrawingPoint(10, 0)
    engine.finishSandboxRoadDrawing()
    expect(engine.getSandboxModels()).toHaveLength(1)

    engine.beginSandboxRoadDrawing('asphalt-road')
    engine.addSandboxRoadDrawingPoint(10.4, 0.2)
    engine.addSandboxRoadDrawingPoint(10, 10)
    const result = engine.finishSandboxRoadDrawing()
    expect(result.ok).toBe(true)
    expect(engine.getSandboxModels()).toHaveLength(1)
    const model = engine.getSandboxModel(engine.getSandboxModels()[0].id)
    expect(model.userData.proceduralRoad.points).toHaveLength(3)
  })

  it('取消绘制不产生模型', () => {
    engine.beginSandboxRoadDrawing('concrete-road')
    engine.addSandboxRoadDrawingPoint(0, 0)
    engine.cancelSandboxRoadDrawing()
    expect(engine.getSandboxRoadDrawingState().active).toBe(false)
    expect(engine.getSandboxModels()).toHaveLength(0)
  })
})

describe('道路端点编辑器（边缘手柄）', () => {
  it('选中道路进入端点模式：直线道路给出四个边缘手柄，非道路不能进入', () => {
    expect(engine.setSandboxTransformMode('road-endpoints')).toBe(false)

    const buildingId = engine.addSandboxModel(createZhiyuanModel())
    expect(engine.setSandboxTransformMode('road-endpoints')).toBe(false)
    engine.selectSandboxModel(null)
    engine.removeSandboxModel(buildingId)

    const id = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const road = engine.getSandboxModel(id)
    const detachCount = TransformControls.active.detachCount
    const { ok, editor } = enterRoadEndpointMode()

    expect(ok).toBe(true)
    expect(TransformControls.active.object).toBeNull()
    expect(TransformControls.active.detachCount).toBe(detachCount + 1)
    expect(CameraRig.active.orbitInteractionEnabled).toBe(false)
    expect(editor?.name).toBe('_sandboxRoadEditor')
    expect(editor.parent).toBe(road.parent)
    expect(road.children).not.toContain(editor)

    const handles = getEditorHandles(editor)
    expect(handles).toHaveLength(4)
    expect(handles.map(handle => handle.userData.stationIndex + ':' + handle.userData.side))
      .toEqual(['0:left', '0:right', '1:left', '1:right'])
    // 路长 12、宽 6、沿 +x：四个手柄落在 (±6, ±3) 的路缘
    for (const handle of handles) {
      const position = handle.getWorldPosition(new THREE.Vector3())
      expect(Math.abs(Math.abs(position.x) - 6)).toBeLessThan(0.01)
      expect(Math.abs(Math.abs(position.z) - 3)).toBeLessThan(0.01)
    }
    expect(findEditorChild(editor, 'road-edit-proxy')).toBeTruthy()
    expect(JSON.stringify(road.toJSON())).not.toContain('_sandboxRoadEditor')

    delete road.userData.proceduralRoad
    expect(engine.setSandboxTransformMode('road-endpoints')).toBe(false)
  })

  it('拖动边缘手柄：对面边缘固定，松手提交宽度与形状变化', async () => {
    const onRoadEditChange = vi.fn()
    const onModelsChange = vi.fn()
    const callbackEngine = await createCallbackEngine({
      onSandboxRoadEditChange: onRoadEditChange,
      onSandboxModelsChange: onModelsChange,
    })
    engine = callbackEngine
    orientCameraTopDown()
    try {
      const id = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
      const road = engine.getSandboxModel(id)
      const { editor } = enterRoadEndpointMode()
      const handle = getEdgeHandle(editor, 1, 'left').getWorldPosition(new THREE.Vector3())

      dispatchPointer('pointerdown', handle)
      expect(activeDomElement().hasPointerCapture(1)).toBe(true)
      expect(road.visible).toBe(false)
      dispatchPointer('pointermove', { x: 6, y: 0, z: 6 })

      const proxy = findEditorChild(editor, 'road-edit-proxy')
      proxy.updateMatrixWorld(true)
      // 预览是随控制点连续变形的路面带：x 仍跨 12，z 覆盖固定边 -3 到被拉动的 6
      const previewBounds = new THREE.Box3().setFromObject(proxy)
      expect(previewBounds.min.z).toBeCloseTo(-3, 1)
      expect(previewBounds.max.z).toBeCloseTo(6, 1)
      expect(previewBounds.max.x - previewBounds.min.x).toBeCloseTo(12, 1)
      expect(editPhases(onRoadEditChange)).toContain('dragging')

      dispatchPointer('pointerup', { x: 6, y: 0, z: 6 })
      expect(activeDomElement().hasPointerCapture(1)).toBe(false)
      expect(onRoadEditChange.mock.calls.map(call => call[0]).at(-1)).toMatchObject({ phase: 'committed', id })

      const replaced = engine.getSandboxModel(id)
      expect(replaced).not.toBe(road)
      expect(replaced.userData.proceduralRoad.width).toBeCloseTo(9, 1)
      // 对面边缘 (6,-3) 固定：控制点中心被拉到 (6, 1.5)
      const stations = getRoadStations(replaced)
      expect(stations[0].x).toBeCloseTo(-6, 1)
      expect(stations[1].x).toBeCloseTo(6, 1)
      expect(stations[1].z).toBeCloseTo(1.5, 1)
      expect(stations[1].hw).toBeCloseTo(4.5, 1)
      const freshEditor = enterRoadEndpointMode().editor
      expect(getEditorHandles(freshEditor)).toHaveLength(4)
    } finally {
      callbackEngine.dispose()
      engine = null
    }
  })

  it('拖动中心手柄整体移动控制截面，宽度保持不变', () => {
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const road = engine.getSandboxModel(roadId)
    const { editor } = enterRoadEndpointMode()
    const center = getCenterHandle(editor, 1)
    expect(center).toBeTruthy()
    const start = center.getWorldPosition(new THREE.Vector3())
    expect(start.x).toBeCloseTo(6, 5)
    expect(start.z).toBeCloseTo(0, 5)

    dispatchPointer('pointerdown', start)
    dispatchPointer('pointermove', { x: 6, y: 0, z: 4 })
    dispatchPointer('pointerup', { x: 6, y: 0, z: 4 })

    const replaced = engine.getSandboxModel(roadId)
    expect(replaced).not.toBe(road)
    const edges = getRoadEdgeStations(replaced)
    expect(edges[0].left.z).toBeCloseTo(3, 5)
    expect(edges[0].right.z).toBeCloseTo(-3, 5)
    expect(edges[1].left.z).toBeCloseTo(7, 5)
    expect(edges[1].right.z).toBeCloseTo(1, 5)
    expect(getRoadStations(replaced)[1].hw).toBeCloseTo(3, 5)
  })

  it('开始加断点后点击道路上的位置，只插入一个断点在点击处', () => {
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const { editor } = enterRoadEndpointMode()
    expect(engine.beginSandboxRoadBreakpointPick()).toBe(true)
    dispatchPointer('pointerdown', { x: 2, y: 0, z: 0 })

    const replaced = engine.getSandboxModel(roadId)
    const stations = getRoadStations(replaced)
    expect(stations).toHaveLength(3)
    expect(stations[1].x).toBeCloseTo(2, 0)
    expect(stations[1].hw).toBeCloseTo(3, 5)
    expect(editPhases(onRoadEditChange)).toContain('breakpoint-added')
    expect(editor.parent).toBeNull()
    const freshEditor = enterRoadEndpointMode().editor
    expect(freshEditor.parent).not.toBeNull()
  })

  it('折线道路的端点预览按曲线细分，与正式道路包围盒一致（所见即所得）', () => {
    engine.beginSandboxRoadDrawing('asphalt-road')
    engine.addSandboxRoadDrawingPoint(0, 0)
    engine.addSandboxRoadDrawingPoint(12, 0)
    engine.addSandboxRoadDrawingPoint(12, 12)
    engine.finishSandboxRoadDrawing()
    const roadId = engine.getSandboxModels()[0].id
    const road = engine.getSandboxModel(roadId)
    const roadBounds = new THREE.Box3().setFromObject(road)

    const { editor } = enterRoadEndpointMode()
    expect(getEditorHandles(editor)).toHaveLength(6)
    expect(findEditorChild(editor, 'road-edit-guides')).toBeTruthy()
    const proxy = findEditorChild(editor, 'road-edit-proxy')
    // 两段控制边，每段细分 ROAD_CURVE_SUBDIVISIONS 段，每段 6 个顶点
    expect(proxy.geometry.attributes.position.count / 6).toBe(2 * ROAD_CURVE_SUBDIVISIONS)
    proxy.updateMatrixWorld(true)
    const previewBounds = new THREE.Box3().setFromObject(proxy)
    expect(previewBounds.min.x).toBeCloseTo(roadBounds.min.x, 1)
    expect(previewBounds.max.x).toBeCloseTo(roadBounds.max.x, 1)
    expect(previewBounds.min.z).toBeCloseTo(roadBounds.min.z, 1)
    expect(previewBounds.max.z).toBeCloseTo(roadBounds.max.z, 1)
  })

  it('两点道路的拉伸提交保持预览形状，边缘点不按中心线重算', () => {
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const { editor } = enterRoadEndpointMode()
    const handle = getEdgeHandle(editor, 1, 'left').getWorldPosition(new THREE.Vector3())

    dispatchPointer('pointerdown', handle)
    dispatchPointer('pointermove', { x: 6, y: 0, z: 6 })
    const proxy = findEditorChild(editor, 'road-edit-proxy')
    proxy.updateMatrixWorld(true)
    const previewBounds = new THREE.Box3().setFromObject(proxy).clone()
    dispatchPointer('pointerup', { x: 6, y: 0, z: 6 })

    const replaced = engine.getSandboxModel(roadId)
    const edges = getRoadEdgeStations(replaced)
    // 拖动过的左缘角点停在 (6,6)，对面边缘 (6,-3) 与起点两端保持不动
    expect(edges[1].left.x).toBeCloseTo(6, 5)
    expect(edges[1].left.z).toBeCloseTo(6, 5)
    expect(edges[1].right.x).toBeCloseTo(6, 5)
    expect(edges[1].right.z).toBeCloseTo(-3, 5)
    expect(edges[0].left.z).toBeCloseTo(3, 5)
    expect(edges[0].right.z).toBeCloseTo(-3, 5)
    // 提交后的包围盒与预览一致
    replaced.updateMatrixWorld(true)
    const committedBounds = new THREE.Box3().setFromObject(replaced)
    expect(committedBounds.min.z).toBeCloseTo(previewBounds.min.z, 1)
    expect(committedBounds.max.z).toBeCloseTo(previewBounds.max.z, 1)
  })

  it('附近有模型也允许拉伸：重叠不再阻止提交，松手后形状生效', () => {
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    engine.addSandboxModel(createBatchableReplacement(), { position: { x: 10, y: 0.5, z: 0 } })
    const road = engine.getSandboxModel(roadId)
    engine.selectSandboxModel(roadId)
    const { editor } = enterRoadEndpointMode()
    const handle = getEdgeHandle(editor, 1, 'left').getWorldPosition(new THREE.Vector3())

    dispatchPointer('pointerdown', handle)
    dispatchPointer('pointermove', { x: 10, y: 0, z: 8 })
    const proxy = findEditorChild(editor, 'road-edit-proxy')
    expect(proxy.material.color.getHexString()).toBe('8bd5a5')
    expect(editPhases(onRoadEditChange)).not.toContain('blocked')

    dispatchPointer('pointerup', { x: 10, y: 0, z: 8 })
    expect(editPhases(onRoadEditChange)).toContain('committed')
    const replaced = engine.getSandboxModel(roadId)
    expect(replaced).not.toBe(road)
    expect(replaced.userData.proceduralRoad.width).toBeGreaterThan(10)
    expect(replaced.visible).toBe(true)
    const freshEditor = enterRoadEndpointMode().editor
    expect(freshEditor.parent).not.toBeNull()
  })

  it('超出世界边界时拒绝提交', () => {
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const { editor } = enterRoadEndpointMode()
    const handle = getEdgeHandle(editor, 1, 'left').getWorldPosition(new THREE.Vector3())

    dispatchPointer('pointerdown', handle)
    dispatchPointer('pointermove', { x: 400, y: 0, z: 0 })
    dispatchPointer('pointerup', { x: 400, y: 0, z: 0 })

    expect(editPhases(onRoadEditChange)).toContain('blocked')
    expect(editPhases(onRoadEditChange)).not.toContain('committed')
    expect(engine.getSandboxModel(roadId).userData.proceduralRoad.length).toBe(12)
    expect(editor.parent).not.toBeNull()
  })

  it('拖进已回收地块时返回 occupied 原因且不保存', () => {
    expect(engine.expandSandboxWorld('south', 2)).toBe(true)
    expect(engine.removeSandboxWorldChunk(0, 1).ok).toBe(true)
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const { editor } = enterRoadEndpointMode()
    const handle = getEdgeHandle(editor, 1, 'left').getWorldPosition(new THREE.Vector3())

    dispatchPointer('pointerdown', handle)
    dispatchPointer('pointermove', { x: 6, y: 0, z: 80 })

    const blocked = onRoadEditChange.mock.calls.map(call => call[0]).find(payload => payload.phase === 'blocked')
    expect(blocked.reason).toBe('该位置包含已回收的地块')
    dispatchPointer('pointerup', { x: 6, y: 0, z: 80 })
    expect(engine.getSandboxModel(roadId).userData.proceduralRoad.width).toBe(6)
  })

  it('端面相接允许提交到另一条路', () => {
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    engine.addSandboxModel(createRoad(12), { position: { x: 24, y: 0.04, z: 0 } })
    engine.selectSandboxModel(roadId)
    const { editor } = enterRoadEndpointMode()
    const handle = getEdgeHandle(editor, 1, 'left').getWorldPosition(new THREE.Vector3())

    dispatchPointer('pointerdown', handle)
    dispatchPointer('pointermove', { x: 18, y: 0, z: 3 })
    dispatchPointer('pointerup', { x: 18, y: 0, z: 3 })

    expect(editPhases(onRoadEditChange)).toContain('committed')
    const stations = getRoadStations(engine.getSandboxModel(roadId))
    expect(stations).toHaveLength(2)
    expect(stations[1].x).toBeCloseTo(12, 1)
    expect(stations[1].hw).toBeGreaterThan(4)
    const freshEditor = enterRoadEndpointMode().editor
    expect(freshEditor.parent).not.toBeNull()
  })

  it.each(['escape', 'pointercancel', 'lostpointercapture'])('%s 取消拖动并恢复正式道路，不产生提交', (cancelType) => {
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const road = engine.getSandboxModel(roadId)
    const { editor } = enterRoadEndpointMode()
    const proxy = findEditorChild(editor, 'road-edit-proxy')
    const handle = getEdgeHandle(editor, 1, 'left').getWorldPosition(new THREE.Vector3())

    dispatchPointer('pointerdown', handle)
    dispatchPointer('pointermove', { x: 6, y: 0, z: 8 })
    expect(activeDomElement().hasPointerCapture(1)).toBe(true)

    if (cancelType === 'escape') {
      globalThis.window.dispatchEvent({ type: 'keydown', key: 'Escape' })
    } else {
      dispatchPointer(cancelType, { x: 6, y: 0, z: 8 })
    }

    expect(road.visible).toBe(true)
    expect(road.userData.proceduralRoad.length).toBe(12)
    expect(road.userData.proceduralRoad.width).toBe(6)
    expect(activeDomElement().hasPointerCapture(1)).toBe(false)
    expect(proxy.visible).toBe(false)
    expect(editPhases(onRoadEditChange)).not.toContain('committed')
    expect(editPhases(onRoadEditChange)).toContain('cancelled')
    expect(editor.parent).not.toBeNull()
  })

  it('未拖动时 Escape 退出端点模式', () => {
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const { editor } = enterRoadEndpointMode()
    expect(engine.getSandboxModel(roadId).visible).toBe(true)

    globalThis.window.dispatchEvent({ type: 'keydown', key: 'Escape' })

    expect(editor.parent).toBeNull()
    expect(engine.getSandboxModel(roadId).visible).toBe(true)
  })

  it('射线与地面无交点时保留最后一个有效预览，并可按该预览提交', () => {
    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const { editor } = enterRoadEndpointMode()
    const handle = getEdgeHandle(editor, 1, 'left').getWorldPosition(new THREE.Vector3())

    dispatchPointer('pointerdown', handle)
    dispatchPointer('pointermove', { x: 6, y: 0, z: 6 })
    const proxy = findEditorChild(editor, 'road-edit-proxy')
    proxy.updateMatrixWorld(true)
    const lastBounds = new THREE.Box3().setFromObject(proxy).clone()

    orientCameraHorizontal()
    dispatchPointer('pointermove', { x: 6, y: 0, z: 10 })
    proxy.updateMatrixWorld(true)
    expect(new THREE.Box3().setFromObject(proxy).equals(lastBounds)).toBe(true)
    expect(Number.isFinite(proxy.position.x)).toBe(true)

    orientCameraTopDown()
    dispatchPointer('pointerup', { x: 6, y: 0, z: 6 })
    expect(engine.getSandboxModel(roadId).userData.proceduralRoad.width).toBeCloseTo(9, 1)
  })

  it('模式切换、切换选中、删除和 dispose 清理编辑器监听器、手柄、代理和指针捕获', () => {
    const dom = activeDomElement()
    const pointerTypes = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']
    const baseline = Object.fromEntries(pointerTypes.map(type => [type, dom.listenerCount(type)]))
    const keyBaseline = globalThis.window.listenerCount('keydown')

    const roadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    const first = enterRoadEndpointMode().editor
    expect(pointerTypes.every(type => dom.listenerCount(type) >= baseline[type] + 1)).toBe(true)
    expect(globalThis.window.listenerCount('keydown')).toBe(keyBaseline)

    const second = enterRoadEndpointMode().editor
    expect(first.parent).toBeNull()
    expect(second.parent).not.toBeNull()
    expect(second.parent.children.filter(object => object.name === '_sandboxRoadEditor')).toHaveLength(1)

    engine.selectSandboxModel(null)
    expect(second.parent).toBeNull()
    pointerTypes.forEach(type => expect(dom.listenerCount(type)).toBe(baseline[type]))
    expect(globalThis.window.listenerCount('keydown')).toBe(keyBaseline)

    const thirdEntry = enterRoadEndpointMode()
    expect(thirdEntry.ok).toBe(false)
    engine.selectSandboxModel(roadId)
    const third = enterRoadEndpointMode().editor
    const thirdHandle = getEdgeHandle(third, 1, 'left').getWorldPosition(new THREE.Vector3())
    dispatchPointer('pointerdown', thirdHandle)
    dispatchPointer('pointermove', { x: 6, y: 0, z: 8 })
    expect(dom.hasPointerCapture(1)).toBe(true)
    expect(engine.removeSandboxModel(roadId)).toBe(true)
    expect(dom.hasPointerCapture(1)).toBe(false)
    expect(third.parent).toBeNull()
    pointerTypes.forEach(type => expect(dom.listenerCount(type)).toBe(baseline[type]))

    const nextRoadId = engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })
    expect(nextRoadId).toBeTruthy()
    const fourth = enterRoadEndpointMode().editor
    expect(fourth.parent).not.toBeNull()
    engine.dispose()
    engine = null
    expect(fourth.parent).toBeNull()
    pointerTypes.forEach(type => expect(dom.listenerCount(type)).toBe(0))
    expect(globalThis.window.listenerCount('keydown')).toBe(0)
  })
})

describe('道路通用 gizmo 轴限制', () => {
  it('道路拒绝 scale，translate 仅 XZ，rotate 仅 Y；普通模型恢复三轴', () => {
    engine.addSandboxModel(createRoad(12), { position: { x: 0, y: 0.04, z: 0 } })

    expect(engine.setSandboxTransformMode('scale')).toBe(false)
    expect(TransformControls.active.mode).not.toBe('scale')

    expect(engine.setSandboxTransformMode('translate')).toBe(true)
    expect(TransformControls.active.mode).toBe('translate')
    expect([TransformControls.active.showX, TransformControls.active.showY, TransformControls.active.showZ]).toEqual([true, false, true])

    expect(engine.setSandboxTransformMode('rotate')).toBe(true)
    expect(TransformControls.active.mode).toBe('rotate')
    expect([TransformControls.active.showX, TransformControls.active.showY, TransformControls.active.showZ]).toEqual([false, true, false])

    engine.setSandboxTransformMode('browse')
    expect([TransformControls.active.showX, TransformControls.active.showY, TransformControls.active.showZ]).toEqual([true, true, true])
    engine.selectSandboxModel(null)

    engine.addSandboxModel(createZhiyuanModel())
    engine.setSandboxTransformMode('translate')
    expect([TransformControls.active.showX, TransformControls.active.showY, TransformControls.active.showZ]).toEqual([true, true, true])
    engine.setSandboxTransformMode('rotate')
    expect([TransformControls.active.showX, TransformControls.active.showY, TransformControls.active.showZ]).toEqual([true, true, true])
    engine.setSandboxTransformMode('scale')
    expect(TransformControls.active.mode).toBe('scale')
    expect([TransformControls.active.showX, TransformControls.active.showY, TransformControls.active.showZ]).toEqual([true, true, true])
  })
})

describe('参考校园 v2 作为沙盒底景（sandboxFeatures）', () => {
  async function createReferenceSandboxEngine(callbacks = {}, options = {}) {
    const localEngine = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      callbacks,
      {
        sceneType: 'campus-reference',
        isometricRpg: true,
        viewMode: '3d',
        featureCollection: getReferenceCampusV2TestCollection(),
        sandboxFeatures: true,
        ...options,
      },
    )
    await localEngine.init()
    return localEngine
  }

  function orientReferenceCamera() {
    const camera = CameraRig.active.camera
    camera.left = -1000
    camera.right = 1000
    camera.top = 800
    camera.bottom = -800
    camera.zoom = 1
    camera.near = 0.5
    camera.far = 6000
    camera.updateProjectionMatrix()
    camera.position.set(0, 1100, 1100)
    camera.up.set(0, 1, 0)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld(true)
    return camera
  }

  function referenceFeature(featureId) {
    const feature = getReferenceCampusV2TestCollection().features.find(item => item.id === featureId)
    if (!feature) throw new Error('参考要素不存在：' + featureId)
    return feature
  }

  function pointInRing(x, z, ring) {
    let inside = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]
      const b = ring[j]
      if (((a.z > z) !== (b.z > z)) && (x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x)) inside = !inside
    }
    return inside
  }

  function segmentDistance(x, z, a, b) {
    const dx = b.x - a.x
    const dz = b.z - a.z
    const lengthSq = dx * dx + dz * dz
    const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq)) : 0
    return Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t))
  }

  // 凹多边形/带岛水域的顶点平均值可能落在岛或外部；按网格采样取离边界最远且不在道路上方的内部点。
  const referenceRoadCorridors = (() => {
    const collection = getReferenceCampusV2TestCollection()
    const transform = resolveCampusWorldTransform(collection)
    const corridors = []
    for (const feature of collection.features) {
      if (feature.properties?.featureType !== 'road' || feature.geometry?.type !== 'LineString') continue
      const halfWidth = (Number(feature.properties.width_m) || 6) / 2 + 0.5
      const points = feature.geometry.coordinates.map(([px, py]) => transform.pixelToWorld(px, py))
      for (let index = 0; index < points.length - 1; index += 1) {
        corridors.push({ a: points[index], b: points[index + 1], halfWidth })
      }
    }
    return corridors
  })()

  function polygonInteriorPoint(worldRings) {
    const outer = worldRings[0].slice(0, -1)
    const holes = worldRings.slice(1).map(ring => ring.slice(0, -1))
    const xs = outer.map(point => point.x)
    const zs = outer.map(point => point.z)
    const minX = Math.min(...xs), maxX = Math.max(...xs)
    const minZ = Math.min(...zs), maxZ = Math.max(...zs)
    const clearance = (x, z) => {
      let distance = Infinity
      for (const ring of [outer, ...holes]) {
        for (let index = 0; index < ring.length; index += 1) {
          distance = Math.min(distance, segmentDistance(x, z, ring[index], ring[(index + 1) % ring.length]))
        }
      }
      return distance
    }
    const onRoad = (x, z) => referenceRoadCorridors.some(corridor => (
      segmentDistance(x, z, corridor.a, corridor.b) <= corridor.halfWidth
    ))
    let best = null
    let bestScore = -1
    const samples = 36
    for (let ix = 0; ix < samples; ix += 1) {
      for (let iz = 0; iz < samples; iz += 1) {
        const x = minX + (maxX - minX) * ((ix + 0.5) / samples)
        const z = minZ + (maxZ - minZ) * ((iz + 0.5) / samples)
        if (!pointInRing(x, z, outer) || holes.some(ring => pointInRing(x, z, ring))) continue
        if (onRoad(x, z)) continue
        const score = clearance(x, z)
        if (score > bestScore) {
          bestScore = score
          best = { x, z }
        }
      }
    }
    return best
  }

  function featureWorldPoint(featureId, y = 0) {
    const collection = getReferenceCampusV2TestCollection()
    const transform = resolveCampusWorldTransform(collection)
    const feature = referenceFeature(featureId)
    const geometry = feature.geometry
    const toWorld = ([px, py]) => transform.pixelToWorld(px, py)
    if (geometry.type === 'Point') {
      const point = toWorld(geometry.coordinates)
      return { x: point.x, y, z: point.z }
    }
    if (geometry.type === 'LineString') {
      const points = geometry.coordinates.map(toWorld)
      const mid = points[Math.floor(points.length / 2)]
      return { x: mid.x, y, z: mid.z }
    }
    const rings = geometry.coordinates.map(ring => ring.map(toWorld))
    const point = polygonInteriorPoint(rings)
    if (!point) throw new Error('无法找到要素内部点：' + featureId)
    return { x: point.x, y, z: point.z }
  }

  function featureClickPoint(featureId) {
    const feature = referenceFeature(featureId)
    const properties = feature.properties || {}
    if (properties.objectType === 'tree') {
      const height = Number(properties.heightM) || 8
      const point = featureWorldPoint(featureId, height * 0.5)
      const camera = orientReferenceCamera()
      const projected = new THREE.Vector3(point.x, point.y, point.z).project(camera)
      return { clientX: (projected.x + 1) * 400, clientY: (1 - projected.y) * 300 }
    }
    const height = Number(properties.height) || Number(properties.height_m) || 0
    const point = featureWorldPoint(featureId, feature.geometry.type === 'Polygon' ? height : 0.05)
    const camera = orientReferenceCamera()
    const projected = new THREE.Vector3(point.x, point.y, point.z).project(camera)
    return { clientX: (projected.x + 1) * 400, clientY: (1 - projected.y) * 300 }
  }

  function clickClient(clientX, clientY) {
    const dom = activeDomElement()
    const event = type => ({
      type,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      pointerId: 1,
      isPrimary: true,
      clientX,
      clientY,
    })
    dom.dispatchEvent(event('pointerdown'))
    dom.dispatchEvent(event('pointerup'))
  }

  function clickFeature(featureId) {
    const point = featureClickPoint(featureId)
    clickClient(point.clientX, point.clientY)
  }

  async function buildModelFromReferenceSource(blueprint, params = {}) {
    const url = 'data:text/javascript;base64,' + Buffer.from(blueprint.source, 'utf8').toString('base64')
    const mod = await import(/* @vite-ignore */ url)
    const model = mod.createModel(THREE, params)
    model.userData = {
      ...(model.userData || {}),
      proceduralModelSource: blueprint.source,
      proceduralModelParameters: mod.modelParameters,
      proceduralModelParts: mod.modelParts,
      proceduralModelEnvironmentBindings: mod.environmentBindings,
      proceduralModelCapabilityManifest: mod.modelCapabilityManifest,
    }
    return { model, mod }
  }

  function featureTargets(featureId) {
    const campus = window.__campusScene.getObjectByName('NanchangInstituteCampus')
    return campus.children.filter(object => String(object.userData?.featureId ?? '') === String(featureId))
  }

  function emptyNeighborSpecs(worldState) {
    const existing = new Set(worldState.chunks.map(chunk => chunk.x + ':' + chunk.z))
    const seen = new Set()
    const specs = []
    for (const chunk of worldState.chunks) {
      for (const [dx, dz, direction] of [[1, 0, 'east'], [-1, 0, 'west'], [0, 1, 'south'], [0, -1, 'north']]) {
        const x = chunk.x + dx
        const z = chunk.z + dz
        const key = x + ':' + z
        if (existing.has(key) || seen.has(key)) continue
        if (Math.abs(x) > 50 || Math.abs(z) > 50) continue
        seen.add(key)
        specs.push({ x, z, direction, from: { x: chunk.x, z: chunk.z } })
      }
    }
    return specs
  }

  function pickOuterNeighbor(worldState, direction = 'east') {
    const specs = emptyNeighborSpecs(worldState).filter(spec => spec.direction === direction)
    // 优先选取与 z=0 行接壤、坐标为整行最大/最小的缺口，便于断言边界扩展。
    if (direction === 'east') {
      const row = worldState.chunks.filter(chunk => chunk.z === 0)
      if (row.length) {
        const maxX = Math.max(...row.map(chunk => chunk.x))
        const candidate = specs.find(spec => spec.x === maxX + 1 && spec.z === 0)
        if (candidate) return candidate
      }
    }
    if (!specs.length) throw new Error('fixture 中不存在可扩建的空邻格')
    return specs[0]
  }

  function referenceChunkCenter(chunk, worldState) {
    return {
      x: chunk.x * worldState.chunkSize.width,
      z: chunk.z * worldState.chunkSize.depth,
    }
  }

  function orientReferenceCameraAt(x, z, span = 1600) {
    const camera = CameraRig.active.camera
    camera.left = -span
    camera.right = span
    camera.top = span * 0.75
    camera.bottom = -span * 0.75
    camera.zoom = 1
    camera.near = 0.5
    camera.far = 8000
    camera.updateProjectionMatrix()
    camera.position.set(x, span * 1.6, z + span * 1.25)
    camera.up.set(0, 1, 0)
    camera.lookAt(x, 0, z)
    camera.updateMatrixWorld(true)
    return camera
  }

  it('世界状态为测试 fixture 内容包络粗粒度地块，支持沙盒视图切换与按占用回收', async () => {
    const localEngine = await createReferenceSandboxEngine()
    try {
      const world = localEngine.getSandboxWorldState()
      expect(world).toMatchObject({
        version: 1,
        sceneType: 'campus-reference',
        chunkSize: { width: 400, depth: 333 },
      })
      expect(world.chunks).toHaveLength(30)
      expect(world.chunks).toContainEqual({ x: 0, z: 0 })
      expect(world.bounds.maxX - world.bounds.minX).toBeCloseTo(2000, 0)
      expect(world.bounds.maxZ - world.bounds.minZ).toBeCloseTo(1000, 0)

      // 参考校园沙盒支持自由 / 2.5D / 3D 三档视角；2.5D/3D 进入第三人称跟随。
      expect(localEngine.setViewMode('free')).toBe(true)
      expect(CameraRig.active.mode).toBe('overview')
      expect(CameraRig.active.camera.position).toBeTruthy()
      expect(localEngine.setViewMode('2.5d')).toBe(true)
      expect(CameraRig.active.mode).toBe('thirdPerson')
      expect(localEngine.setViewMode('3d')).toBe(true)
      expect(CameraRig.active.mode).toBe('thirdPerson')

      // 参考世界世界字段可恢复；旧版 54×42 空白沙盒世界字段返回 false。
      expect(localEngine.restoreSandboxWorld(JSON.parse(JSON.stringify(world)))).toBe(true)
      expect(localEngine.restoreSandboxWorld({
        version: 1,
        chunkSize: { width: 54, depth: 42 },
        chunks: [{ x: 0, z: 0 }],
      })).toBe(false)

      // 地块管理可用：锚点受保护，其他底景地块按占用判断，周边空缺邻格显示 + 扩建标记。
      expect(localEngine.setSandboxChunkManagement(true)).toBe(true)
      expect(localEngine.getSandboxExpandMarkers().length).toBeGreaterThan(0)
      expect(localEngine.removeSandboxWorldChunk(0, 0)).toEqual({
        ok: false,
        reason: 'origin-anchor',
        blockers: ['参考校园整校地块受保护'],
      })
      const occupiedInitial = localEngine.removeSandboxWorldChunk(1, 0)
      expect(occupiedInitial).toMatchObject({ ok: false, reason: 'occupied' })
      expect(occupiedInitial.blockers.length).toBeGreaterThan(0)
      expect(localEngine.removeSandboxWorldChunk(9, 9)).toEqual({ ok: false, reason: 'chunk-not-found' })
      expect(localEngine.expandSandboxWorld('east', 1)).toBe(false)
      expect(localEngine.addSandboxWorldChunk(1, 0)).toBe(false)
      expect(localEngine.setSandboxChunkManagement(false)).toBe(true)

      // 沙盒模型仍可叠加到参考校园（1 世界单位 = 1 m）。
      const model = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial())
      const id = localEngine.addSandboxModel(model, { name: '测试参考模型', position: { x: 10, y: 0, z: 20 } })
      expect(localEngine.getSandboxModels().map(item => item.id)).toContain(id)
      expect(localEngine.getSandboxModel(id).position.toArray()).toEqual([10, 0, 20])
      // 序列化结果补充 position 数组，保证协作按真实坐标分块（three r180 默认只写 matrix）。
      const serialized = localEngine.serializeSandboxModel(id)
      const serializedRoot = serialized?.object && !Array.isArray(serialized.object) ? serialized.object : serialized
      expect(serializedRoot.position).toEqual([10, 0, 20])
    } finally {
      localEngine.dispose()
    }
  })

  it('快照序列化前烘焙参数化几何：带 rotateX 烘焙的 ShapeGeometry 保存→ObjectLoader 恢复后仍保持水平', async () => {
    const localEngine = await createReferenceSandboxEngine()
    try {
      const shape = new THREE.Shape([
        new THREE.Vector2(-10, -5), new THREE.Vector2(10, -5),
        new THREE.Vector2(10, 5), new THREE.Vector2(-10, 5),
      ])
      const geometry = new THREE.ShapeGeometry(shape)
      geometry.rotateX(-Math.PI / 2)
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial())
      mesh.name = 'pad'
      const group = new THREE.Group()
      group.add(mesh)
      const id = localEngine.addSandboxModel(group, { name: '测试铺装', position: { x: 50, y: 0, z: 50 } })
      const serialized = localEngine.serializeSandboxModel(id)
      const restored = new THREE.ObjectLoader().parse(serialized)
      let restoredMesh = null
      restored.traverse(object => { if (!restoredMesh && object.isMesh && object.name === 'pad') restoredMesh = object })
      expect(restoredMesh).toBeTruthy()
      restoredMesh.geometry.computeBoundingBox()
      const size = restoredMesh.geometry.boundingBox.getSize(new THREE.Vector3())
      expect(size.y).toBeLessThan(0.01)
      expect(size.x).toBeCloseTo(20, 1)
      expect(size.z).toBeCloseTo(10, 1)
    } finally {
      localEngine.dispose()
    }
  })

  it('点击参考建筑/道路/水体/绿地/运动场/广场/树全部直接选中各自预转换可编辑模型，点空白取消', async () => {
    window.location.search = '?motion-probe=1'
    const onObjectSelected = vi.fn()
    const onSandboxModelSelected = vi.fn()
    const localEngine = await createReferenceSandboxEngine({ onObjectSelected, onSandboxModelSelected })
    try {
      const scene = window.__campusScene
      expect(scene).toBeTruthy()
      const campus = scene.getObjectByName('NanchangInstituteCampus')
      const museum = campus.children.find(child => child.userData?.buildingId === 'bld-museum')
      const museumWall = museum.children.find(child => child.userData?.objectType === 'building-wall')
      const sharedWallMaterial = museumWall.material
      expect(sharedWallMaterial.emissive.getHex()).toBe(0)
      // 原底景节点已因预转换隐藏并停用，点击命中的是原生可编辑沙盒模型。
      expect(museum.visible).toBe(false)
      expect(museum.userData.referenceFeatureDisabled).toBe(true)

      const expected = [
        ['bld-museum', '示例博物馆'],
        ['road-test-arterial', '示例主干道'],
        ['water-example-lake', '示例湖'],
        ['green-example-island', null],
        ['bld-volleyball', null],
        ['bld-example-plaza', null],
        ['tree-0001', '阔叶树'],
      ]
      for (const [featureId, expectedName] of expected) {
        onSandboxModelSelected.mockClear()
        onObjectSelected.mockClear()
        clickFeature(featureId)
        const expectedId = 'ref_' + featureId
        const model = localEngine.getSandboxModel(expectedId)
        expect(model, featureId).toBeTruthy()
        expect(onSandboxModelSelected, featureId).toHaveBeenLastCalledWith(expect.objectContaining({
          id: expectedId,
          ...(expectedName ? { name: expectedName } : {}),
        }))
        expect(onObjectSelected.mock.calls.some(call => call[0]?.featureId === featureId), featureId).toBe(false)
      }
      // 原底景共享材质不再被选中高亮污染。
      expect(museumWall.material).toBe(sharedWallMaterial)
      expect(sharedWallMaterial.emissive.getHex()).toBe(0)

      // 点校园外空白（地面无 featureId / 无模型）取消选中。
      const camera = orientReferenceCamera()
      const blank = new THREE.Vector3(-950, 0, -760).project(camera)
      onSandboxModelSelected.mockClear()
      onObjectSelected.mockClear()
      clickClient((blank.x + 1) * 400, (1 - blank.y) * 300)
      expect(onSandboxModelSelected).toHaveBeenLastCalledWith(null)
      expect(onObjectSelected.mock.calls.some(call => call[0]?.featureId)).toBe(false)
    } finally {
      localEngine.dispose()
    }
  })

  it('沙盒模型优先于重叠的可编辑参考模型；地块管理与 2.5D/3D/第一人称下仍可点选模型', async () => {
    const onObjectSelected = vi.fn()
    const onSandboxModelSelected = vi.fn()
    const onSandboxChunkSelectionChange = vi.fn()
    const localEngine = await createReferenceSandboxEngine({
      onObjectSelected,
      onSandboxModelSelected,
      onSandboxChunkSelectionChange,
    })
    try {
      clickFeature('water-example-lake')
      expect(onSandboxModelSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'ref_water-example-lake' }))

      const museumPoint = featureWorldPoint('bld-museum')
      const model = new THREE.Mesh(new THREE.BoxGeometry(80, 40, 80), new THREE.MeshStandardMaterial({ color: '#88aa99' }))
      model.position.set(museumPoint.x, 0, museumPoint.z)
      const modelId = localEngine.addSandboxModel(model, { name: '覆盖博物馆测试模型', position: { x: museumPoint.x, y: 0, z: museumPoint.z } })
      expect(onSandboxModelSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: modelId, name: '覆盖博物馆测试模型' }))

      onObjectSelected.mockClear()
      onSandboxModelSelected.mockClear()
      clickFeature('bld-museum')
      // 用户模型压在博物馆上方：优先选中用户模型，不误选被遮挡的参考建筑模型。
      expect(onSandboxModelSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: modelId }))
      expect(onObjectSelected.mock.calls.some(call => call[0]?.featureId === 'bld-museum')).toBe(false)

      // 点击另一个可编辑参考模型会切换选中。
      clickFeature('water-example-lake')
      expect(onSandboxModelSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'ref_water-example-lake' }))

      // 地块管理模式优先选择地块，不触发模型选中。
      localEngine.setSandboxChunkManagement(true)
      onObjectSelected.mockClear()
      onSandboxModelSelected.mockClear()
      onSandboxChunkSelectionChange.mockClear()
      clickFeature('bld-museum')
      expect(onSandboxChunkSelectionChange).toHaveBeenCalledTimes(1)
      expect(onSandboxChunkSelectionChange.mock.calls[0][0].chunks).toHaveLength(1)
      expect(onObjectSelected).not.toHaveBeenCalled()
      expect(onSandboxModelSelected).not.toHaveBeenCalled()
      localEngine.setSandboxChunkManagement(false)

      // 2.5D/3D 跟随、第一人称模式下点击仍可选中可编辑模型。
      for (const prepare of [
        () => localEngine.setViewMode('2.5d'),
        () => localEngine.setViewMode('3d'),
        () => { localEngine.setViewMode('3d'); localEngine.setMode('firstPerson') },
      ]) {
        prepare()
        localEngine.clearSelection()
        onSandboxModelSelected.mockClear()
        clickFeature('water-example-lake')
        expect(onSandboxModelSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'ref_water-example-lake' }))
      }
    } finally {
      localEngine.dispose()
    }
  })

  it('首页参考场景（无 sandboxFeatures）点击建筑高亮并回调，点空白取消', async () => {
    const onObjectSelected = vi.fn()
    const homeEngine = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      { onObjectSelected },
      {
        sceneType: 'campus-reference',
        isometricRpg: true,
        viewMode: '2.5d',
        featureCollection: getReferenceCampusV2TestCollection(),
      },
    )
    await homeEngine.init()
    try {
      clickFeature('bld-museum')
      expect(onObjectSelected).toHaveBeenLastCalledWith(expect.objectContaining({
        featureId: 'bld-museum',
        name: '示例博物馆',
        objectType: 'building',
        referenceData: true,
        readonly: true,
      }))
      // 跟随模式下点击同样生效（首页默认总览，切换跟随不应丢失选择）。
      homeEngine.setMode('thirdPerson')
      homeEngine.clearSelection()
      onObjectSelected.mockClear()
      clickFeature('water-example-lake')
      expect(onObjectSelected).toHaveBeenLastCalledWith(expect.objectContaining({ featureId: 'water-example-lake' }))
      const camera = orientReferenceCamera()
      const blank = new THREE.Vector3(-950, 0, -760).project(camera)
      clickClient((blank.x + 1) * 400, (1 - blank.y) * 300)
      expect(onObjectSelected).toHaveBeenLastCalledWith(null)
    } finally {
      homeEngine.dispose()
    }
  })

  it('首页应用发布快照的底景覆盖：隐藏被覆盖的原参考要素与对应树实例，解除时还原', async () => {
    window.location.search = '?motion-probe=1'
    const homeEngine = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      {},
      {
        sceneType: 'campus-reference',
        isometricRpg: true,
        viewMode: '2.5d',
        featureCollection: getReferenceCampusV2TestCollection(),
      },
    )
    await homeEngine.init()
    try {
      const scene = window.__campusScene
      const campus = scene.getObjectByName('NanchangInstituteCampus')
      const stadiumBase = []
      campus.traverse(object => {
        if (object.userData?.featureId === 'bld-ne-stadium') stadiumBase.push(object)
      })
      expect(stadiumBase.length).toBeGreaterThan(0)
      expect(stadiumBase.every(object => object.visible === true)).toBe(true)

      const instancedMeshes = []
      campus.traverse(object => {
        if (object.isInstancedMesh && Array.isArray(object.userData?.instanceFeatureIds)) instancedMeshes.push(object)
      })
      const treeInstance = () => {
        for (const mesh of instancedMeshes) {
          const instanceId = mesh.userData.instanceFeatureIds.indexOf('tree-0002')
          if (instanceId < 0) continue
          const matrix = new THREE.Matrix4()
          mesh.getMatrixAt(instanceId, matrix)
          return { mesh, instanceId, matrix }
        }
        return null
      }
      const before = treeInstance()
      expect(before).toBeTruthy()
      expect(Math.abs(before.matrix.elements[0])).toBeGreaterThan(0.5)

      const stadiumModelId = homeEngine.addSandboxModel(
        new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial()),
        { name: '东北体育场', id: 'ref_bld-ne-stadium', position: { x: 650, y: 0, z: -275 } },
      )
      const treeModelId = homeEngine.addSandboxModel(
        new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()),
        { name: '阔叶树（AI 优化）', id: 'sandbox_2', position: { x: -266, y: 0, z: -268 } },
      )
      expect(stadiumModelId).toBe('ref_bld-ne-stadium')
      expect(treeModelId).toBe('sandbox_2')
      const applied = homeEngine.restoreReferenceFeatureOverrides([
        { featureId: 'bld-ne-stadium', modelId: 'ref_bld-ne-stadium', mode: 'converted' },
        { featureId: 'tree-0002', modelId: 'sandbox_2', mode: 'ai' },
      ])
      expect(applied).toBe(2)
      expect(stadiumBase.every(object => object.visible === false)).toBe(true)
      expect(Math.abs(treeInstance().matrix.elements[0])).toBe(0)

      // 解除覆盖（如换回未修改快照）后，底景原建筑与树实例矩阵要还原。
      homeEngine.restoreReferenceFeatureOverrides([])
      expect(stadiumBase.every(object => object.visible === true)).toBe(true)
      expect(Math.abs(treeInstance().matrix.elements[0])).toBeCloseTo(Math.abs(before.matrix.elements[0]), 5)
    } finally {
      homeEngine.dispose()
    }
  })

  it('首页参考底景与沙盒预转换模型外观一致：建筑墙/屋顶、道路/水面材质与默认 14:00 光照', async () => {
    window.location.search = '?motion-probe=1'
    const summarizeVisibleAppearance = scene => {
      const isVisible = object => {
        for (let node = object; node; node = node.parent) {
          if (node.visible === false) return false
        }
        return true
      }
      const summary = {
        walls: {}, wallCount: 0, texturedWalls: 0,
        roofs: {}, roofCount: 0,
        roads: {}, texturedRoads: 0,
        waters: {}, texturedWaters: 0,
        features: {},
      }
      const featureColorSets = new Map()
      const ownerFeatureId = object => {
        for (let node = object; node; node = node.parent) {
          if (node.userData?.referenceFeatureId) return String(node.userData.referenceFeatureId)
          if (node.userData?.featureId && node.userData?.featureCategory) return String(node.userData.featureId)
        }
        return ''
      }
      const hasDisabledReferenceAncestor = object => {
        for (let node = object; node; node = node.parent) {
          if (node.userData?.referenceFeatureDisabled === true) return true
        }
        return false
      }
      scene.traverse(object => {
        if (!object.isMesh || !object.material) return
        const material = object.material
        const color = material.color?.getHexString?.() || ''
        // 逐要素材质色集合不按 LOD 可见性过滤（LOD 只隐藏细节网格，不改变材质色）；
        // 沙盒中被可编辑模型替换而隐藏的原底景节点不参与。
        if (!hasDisabledReferenceAncestor(object)) {
          const featureId = ownerFeatureId(object)
          if (featureId && color) {
            if (!featureColorSets.has(featureId)) featureColorSets.set(featureId, new Set())
            featureColorSets.get(featureId).add(color)
          }
        }
        if (!isVisible(object)) return
        if (object.userData?.objectType === 'building-wall' || object.parent?.userData?.componentId === 'building-walls') {
          summary.wallCount += 1
          summary.walls[color] = (summary.walls[color] || 0) + 1
          if (material.map) summary.texturedWalls += 1
        }
        if (object.userData?.objectType === 'building-roof' || object.parent?.userData?.componentId === 'building-roof') {
          summary.roofCount += 1
          summary.roofs[color] = (summary.roofs[color] || 0) + 1
        }
        if (String(object.name).includes('pixel-road-surface-') || String(object.name).includes('pixel-road-median-')
          || object.parent?.userData?.componentId === 'road-surface') {
          summary.roads[color] = (summary.roads[color] || 0) + 1
          if (material.map) summary.texturedRoads += 1
        }
        if (String(object.name).endsWith('-water') || object.parent?.userData?.componentId === 'water-surface') {
          summary.waters[color] = (summary.waters[color] || 0) + 1
          if (material.map) summary.texturedWaters += 1
        }
      })
      const directional = scene.children.find(object => object.isDirectionalLight)
      const hemisphere = scene.children.find(object => object.isHemisphereLight)
      summary.directional = {
        color: directional?.color?.getHexString?.() || '',
        intensity: Number(directional?.intensity),
        direction: directional
          ? directional.position.clone().sub(directional.target.position).normalize().toArray()
          : null,
      }
      summary.hemisphere = {
        color: hemisphere?.color?.getHexString?.() || '',
        groundColor: hemisphere?.groundColor?.getHexString?.() || '',
        intensity: Number(hemisphere?.intensity),
      }
      summary.features = Object.fromEntries(
        Array.from(featureColorSets.entries()).map(([featureId, colors]) => [featureId, Array.from(colors).sort()]),
      )
      summary.background = scene.background?.getHexString?.() || ''
      summary.fog = scene.fog
        ? { color: scene.fog.color.getHexString(), near: scene.fog.near, far: scene.fog.far }
        : null
      summary.toneMapping = window.__campusRenderer?.toneMapping
      summary.toneMappingExposure = window.__campusRenderer?.toneMappingExposure
      return summary
    }

    // 沙盒：可见的是测试 fixture 预转换可编辑模型（原底景节点隐藏）。
    const sandbox = await createReferenceSandboxEngine()
    const sandboxAppearance = summarizeVisibleAppearance(window.__campusScene)
    const sandboxTreeBatch = window.__campusScene.getObjectByName('reference-editable-trees')
    const sandboxTreeColorAt = (variant, index) => {
      const mesh = sandboxTreeBatch?.getObjectByName('reference-editable-trees-variant-' + variant)
      return mesh?.instanceColor ? new THREE.Color().fromBufferAttribute(mesh.instanceColor, index).getHexString() : ''
    }
    const sandboxTreeColors = [sandboxTreeColorAt(0, 0), sandboxTreeColorAt(0, 1), sandboxTreeColorAt(1, 0)]
    const sandboxTreeTrunk = sandboxTreeBatch?.getObjectByName('reference-editable-trees-trunk')?.material?.color?.getHexString?.() || ''
    sandbox.dispose()

    // 首页：无 sandboxFeatures，直接渲染参考底景。
    const home = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      {},
      {
        sceneType: 'campus-reference',
        isometricRpg: true,
        viewMode: '2.5d',
        featureCollection: getReferenceCampusV2TestCollection(),
      },
    )
    await home.init()
    const homeAppearance = summarizeVisibleAppearance(window.__campusScene)
    const homeTreeCrown0 = window.__campusScene.getObjectByName('metric-tree-instances-variant-0')
    const homeTreeColors = [
      new THREE.Color().fromBufferAttribute(homeTreeCrown0.instanceColor, 0).getHexString(),
      new THREE.Color().fromBufferAttribute(homeTreeCrown0.instanceColor, 1).getHexString(),
    ]
    const homeTreeVariant1 = window.__campusScene.getObjectByName('metric-tree-instances-variant-1')
    homeTreeColors.push(new THREE.Color().fromBufferAttribute(homeTreeVariant1.instanceColor, 0).getHexString())
    const homeTreeTrunk = window.__campusScene.getObjectByName('metric-tree-trunk-instances')?.material?.color?.getHexString?.() || ''
    home.dispose()

    expect(homeAppearance.walls).toEqual(sandboxAppearance.walls)
    // 校园 Demo 墙面色板（同 feature id + originalKind + hashString），首页底景与沙盒预转换模型逐栋一致。
    expect(homeAppearance.walls['5f8792']).toBe(1) // library
    expect(homeAppearance.walls['d8c9b6']).toBe(1) // culture
    expect(homeAppearance.walls['d8c7a7']).toBe(1) // gate
    expect(homeAppearance.wallCount).toBe(4)
    expect(sandboxAppearance.wallCount).toBe(4)
    expect(homeAppearance.texturedWalls).toBe(0)
    expect(sandboxAppearance.texturedWalls).toBe(0)

    expect(homeAppearance.roofs).toEqual(sandboxAppearance.roofs)
    expect(homeAppearance.roofs['8b6d57']).toBe(1)
    expect(homeAppearance.roofs['5d5248']).toBe(1)
    expect(homeAppearance.roofs['c9d3d2']).toBe(1)
    expect(homeAppearance.roofCount).toBe(4)
    expect(sandboxAppearance.roofCount).toBe(4)

    expect(homeAppearance.roads).toEqual(sandboxAppearance.roads)
    expect(homeAppearance.roads['8e8c85']).toBeGreaterThanOrEqual(1)
    expect(homeAppearance.roads['b6b0a1']).toBeGreaterThanOrEqual(1)
    expect(homeAppearance.roads['d8cdb2']).toBeGreaterThanOrEqual(1)
    expect(homeAppearance.roads['bfae8b']).toBeGreaterThanOrEqual(1)
    expect(homeAppearance.texturedRoads).toBe(0)
    expect(sandboxAppearance.texturedRoads).toBe(0)

    expect(homeAppearance.waters).toEqual(sandboxAppearance.waters)
    expect(homeAppearance.waters).toEqual({ '2f849f': 1 })
    expect(homeAppearance.texturedWaters).toBe(0)
    expect(sandboxAppearance.texturedWaters).toBe(0)

    // 逐要素材质色集合一致：建筑（墙/屋顶/门窗线脚/基座）、水体、绿地、广场、运动场。
    const collection = getReferenceCampusV2TestCollection()
    for (const featureType of ['building', 'water', 'green', 'sports', 'plaza']) {
      for (const feature of collection.features.filter(item => item.properties.featureType === featureType)) {
        expect(homeAppearance.features[feature.id], featureType + ' ' + feature.id)
          .toEqual(sandboxAppearance.features[feature.id])
      }
    }
    // 道路：路面/路缘逐条一致；4 条 arterial 主干道在首页底景与沙盒预转换模型中都有中央绿化带 #6f9a5f。
    for (const feature of collection.features.filter(item => item.properties.featureType === 'road')) {
      expect(homeAppearance.features[feature.id], 'road ' + feature.id).toEqual(sandboxAppearance.features[feature.id])
    }
    const arterialRoads = collection.features.filter(feature => feature.properties.featureType === 'road' && feature.properties.originalKind === 'arterial')
    expect(arterialRoads).toHaveLength(1)
    expect(arterialRoads.every(feature => (homeAppearance.features[feature.id] || []).includes('6f9a5f'))).toBe(true)
    expect(arterialRoads.every(feature => (sandboxAppearance.features[feature.id] || []).includes('6f9a5f'))).toBe(true)
    const nonArterialRoads = collection.features.filter(feature => feature.properties.featureType === 'road' && feature.properties.originalKind !== 'arterial' && feature.properties.isBridge !== true)
    expect(nonArterialRoads.every(feature => !(homeAppearance.features[feature.id] || []).includes('6f9a5f'))).toBe(true)
    expect(nonArterialRoads.every(feature => !(sandboxAppearance.features[feature.id] || []).includes('6f9a5f'))).toBe(true)
    // 树木：首页底景实例色与沙盒可编辑树批次一致，且逐棵遵循统一树色规则。
    expect(homeTreeColors[0]).toBe('719c61')
    expect(homeTreeColors.every(color => /^[0-9a-f]{6}$/.test(color))).toBe(true)
    expect(sandboxTreeColors).toEqual(homeTreeColors)
    expect(homeTreeTrunk).toBe('6e5641')
    expect(sandboxTreeTrunk).toBe('6e5641')

    // 默认 14:00 光照（晴天模式强度 0.5，sunScale 1.15）向校园 Demo day 靠拢：
    // 天空/雾 #b9d1d9，半球光 #e7f5ff/#71836c 1.8，太阳光 #fff0d7 2.85，ACESFilmic + exposure 1.08；
    // 太阳方向仍由引擎虚拟太阳轨迹（14:00）给出，时间/天气系统不变。
    const sun = getVirtualSunState(14)
    for (const appearance of [homeAppearance, sandboxAppearance]) {
      expect(appearance.background).toBe('b9d1d9')
      // 远景雾采用 Demo 色 #b9d1d9，距离按总览跨度自适应（不把整座校园糊进雾里）。
      expect(appearance.fog?.color).toBe('b9d1d9')
      expect(appearance.fog.near).toBeGreaterThanOrEqual(1307.7)
      expect(appearance.fog.far / appearance.fog.near).toBeCloseTo(3230.8 / 1307.7, 4)
      expect(appearance.fog.near).toBeGreaterThan(1200)
      expect(appearance.toneMapping).toBe(THREE.ACESFilmicToneMapping)
      expect(appearance.toneMappingExposure).toBeCloseTo(1.08, 5)
      expect(appearance.directional.color).toBe('fff0d7')
      expect(appearance.hemisphere).toEqual({ color: 'e7f5ff', groundColor: '71836c', intensity: 1.8 })
      expect(appearance.directional.intensity).toBeCloseTo(2.85, 4)
      sun.direction.forEach((component, index) => {
        expect(appearance.directional.direction[index]).toBeCloseTo(component, 5)
      })
    }
  })

  it('底景建筑可重建为带源码的可编辑模型并覆盖原底景：外观/碰撞/拾取/复制/替换/删除/快照恢复', async () => {
    window.location.search = '?motion-probe=1'
    const onObjectSelected = vi.fn()
    const onSandboxModelSelected = vi.fn()
    const localEngine = await createReferenceSandboxEngine({ onObjectSelected, onSandboxModelSelected })
    try {
      const featureId = 'bld-museum'
      const geometry = localEngine.getReferenceFeatureGeometry(featureId)
      expect(geometry).toMatchObject({
        featureId,
        name: '示例博物馆',
        buildingId: featureId,
      })
      expect(geometry.footprintLocal.length).toBeGreaterThanOrEqual(4)
      expect(geometry.size.width).toBeGreaterThan(20)
      expect(geometry.size.height).toBeGreaterThan(10)
      // 参考沙盒初始化即把测试 fixture 全部建筑/校门预转换为原生可编辑模型并覆盖底景。
      expect(geometry).toMatchObject({
        overrideMode: 'converted',
        overriddenByModelId: 'ref_bld-museum',
      })
      const initialOverrideCount = localEngine.getReferenceFeatureOverrides().length
      expect(initialOverrideCount).toBe(17)
      const autoModel = localEngine.getSandboxModel('ref_bld-museum')
      expect(autoModel?.userData).toMatchObject({ referenceFeatureAuto: true, referenceFeatureId: featureId })

      const blueprint = localEngine.getReferenceFeatureBuildingSource(featureId)
      expect(blueprint.name).toBe('示例博物馆')
      expect(blueprint.source.length).toBeLessThan(120000)
      expect(blueprint.recipe.colors.wall).toMatch(/^#[0-9a-f]{6}$/i)
      // 博物馆为 culture 建筑：校园 Demo 墙 #d8c9b6 / 屋顶 #5d5248 + Demo 浅色细节，墙/屋顶材质参数同底景。
      expect(blueprint.recipe.colors).toMatchObject({
        wall: '#d8c9b6', roof: '#5d5248', window: '#6f9ca5', trim: '#f0ece1', door: '#7b6a58', stone: '#cfc8b8',
      })
      expect(blueprint.recipe.wallRoughness).toBeCloseTo(0.8, 5)
      expect(blueprint.recipe.roofRoughness).toBeCloseTo(0.84, 5)

      const originalTargets = featureTargets(featureId)
      expect(originalTargets.length).toBeGreaterThanOrEqual(2)
      const originalBounds = new THREE.Box3()
      originalTargets.forEach(object => originalBounds.expandByObject(object))

      const { model, mod } = await buildModelFromReferenceSource(blueprint)
      expect(mod.createModel).toBeTypeOf('function')
      expect(mod.modelParameters.length).toBeGreaterThanOrEqual(4)
      let builtWallMaterial = null
      let builtRoofMaterial = null
      model.traverse(object => {
        if (!object.isMesh) return
        if (!builtWallMaterial && object.parent?.userData?.componentId === 'building-walls') builtWallMaterial = object.material
        if (!builtRoofMaterial && object.parent?.userData?.componentId === 'building-roof') builtRoofMaterial = object.material
      })
      expect(builtWallMaterial?.color?.getHexString()).toBe('d8c9b6')
      expect(builtWallMaterial?.roughness).toBeCloseTo(0.8, 5)
      expect(builtRoofMaterial?.color?.getHexString()).toBe('5d5248')
      expect(builtRoofMaterial?.roughness).toBeCloseTo(0.84, 5)
      const collisionReport = analyzeModelCollisionCompleteness(model)
      expect(collisionReport.status).toBe('complete')

      const attached = localEngine.attachModelToReferenceFeature(featureId, model, {
        mode: 'converted',
        align: false,
        name: '博物馆（可编辑）',
        featureName: '示例博物馆',
      })
      expect(attached.id).toBeTruthy()
      const editable = localEngine.getSandboxModel(attached.id)
      expect(editable).toBe(model)
      expect(editable.name).toBe('博物馆（可编辑）')
      expect(editable.position.x).toBeCloseTo(geometry.center.x, 3)
      expect(editable.position.y).toBe(0)
      expect(editable.position.z).toBeCloseTo(geometry.center.z, 3)
      expect(editable.userData).toMatchObject({
        referenceFeatureId: featureId,
        referenceFeatureOverrideMode: 'converted',
        referenceFeatureName: '示例博物馆',
        proceduralModelSource: blueprint.source,
      })
      expect(editable.userData.proceduralModelParameters.length).toBeGreaterThanOrEqual(4)
      expect(editable.userData.proceduralModelCapabilityManifest.capabilities.spatial.colliders.length).toBeGreaterThan(0)
      expect(editable.userData.referenceFeatureId).not.toBe('')
      expect(localEngine.getSandboxModels().map(item => item.id)).toContain(attached.id)

      // 默认参数下重建模型与底景建筑的世界包围盒一致（位置、朝向、尺寸不变）。
      const rebuiltBounds = new THREE.Box3().setFromObject(editable)
      expect(rebuiltBounds.min.x).toBeCloseTo(originalBounds.min.x, 1)
      expect(rebuiltBounds.max.x).toBeCloseTo(originalBounds.max.x, 1)
      expect(rebuiltBounds.min.z).toBeCloseTo(originalBounds.min.z, 1)
      expect(rebuiltBounds.max.z).toBeCloseTo(originalBounds.max.z, 1)
      expect(rebuiltBounds.min.y).toBeCloseTo(originalBounds.min.y, 1)
      expect(rebuiltBounds.max.y).toBeCloseTo(originalBounds.max.y, 1)

      expect(localEngine.getReferenceFeatureOverrides().filter(entry => entry.featureId === featureId)).toEqual([
        expect.objectContaining({
          featureId,
          modelId: attached.id,
          mode: 'converted',
          featureName: '示例博物馆',
        }),
      ])
      expect(localEngine.getReferenceFeatureOverrides()).toHaveLength(initialOverrideCount)
      expect(localEngine.getSandboxModel('ref_bld-museum')).toBeNull()
      for (const target of originalTargets) {
        expect(target.visible).toBe(false)
        expect(target.userData.referenceFeatureDisabled).toBe(true)
      }
      expect(localEngine.getReferenceFeatureGeometry(featureId)).toMatchObject({
        overriddenByModelId: attached.id,
        overrideMode: 'converted',
      })

      // 点选已覆盖的底景要素 / 建筑区域会选中可编辑模型，不再选中只读底景。
      localEngine.selectSandboxModel(null)
      onObjectSelected.mockClear()
      onSandboxModelSelected.mockClear()
      localEngine.selectObject(featureId)
      expect(onSandboxModelSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: attached.id }))
      expect(onObjectSelected).not.toHaveBeenCalledWith(expect.objectContaining({ featureId }))
      localEngine.selectSandboxModel(null)
      onObjectSelected.mockClear()
      onSandboxModelSelected.mockClear()
      clickFeature(featureId)
      expect(onSandboxModelSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: attached.id }))
      expect(onObjectSelected.mock.calls.some(call => call[0]?.featureId === featureId)).toBe(false)

      // 复制产物是普通沙盒模型，不继承底景覆盖身份。
      const copyId = localEngine.duplicateSandboxModel(attached.id)
      expect(copyId).toBeTruthy()
      const copy = localEngine.getSandboxModel(copyId)
      expect(copy.userData.referenceFeatureId).toBeUndefined()
      expect(copy.userData.proceduralModelSource).toBe(blueprint.source)
      expect(localEngine.getReferenceFeatureOverrides()).toHaveLength(initialOverrideCount)
      expect(localEngine.removeSandboxModel(copyId)).toBe(true)
      expect(originalTargets.every(target => target.visible === false)).toBe(true)

      // AI 对话/参数修改经 replaceSandboxModel 重建几何后仍保留底景覆盖关系。
      const replacement = mod.createModel(THREE, { wallColor: '#ffcc88' })
      replacement.userData.proceduralModelSource = blueprint.source
      expect(localEngine.replaceSandboxModel(attached.id, replacement, { name: '博物馆（可编辑）' })).toBe(true)
      const replaced = localEngine.getSandboxModel(attached.id)
      expect(replaced.userData.referenceFeatureId).toBe(featureId)
      expect(localEngine.getReferenceFeatureOverrides().find(entry => entry.featureId === featureId)).toMatchObject({ featureId, modelId: attached.id })

      // 序列化 -> 删除恢复底景 -> 重新载入模型并恢复覆盖关系。
      const serialized = localEngine.serializeSandboxModel(attached.id)
      const overrides = localEngine.getReferenceFeatureOverrides()
      expect(JSON.parse(JSON.stringify(serialized)).object.userData.referenceFeatureId).toBe(featureId)
      expect(localEngine.removeSandboxModel(attached.id)).toBe(true)
      expect(localEngine.getReferenceFeatureOverrides().filter(entry => entry.featureId === featureId)).toEqual([])
      // 预转换方案：删除模型不会恢复只读底景建筑（原节点永久隐藏），原位置留空。
      for (const target of originalTargets) {
        expect(target.visible).toBe(false)
        expect(target.userData.referenceFeatureDisabled).toBe(true)
      }
      onObjectSelected.mockClear()
      localEngine.selectObject(featureId)
      expect(onObjectSelected.mock.calls.some(call => call[0]?.featureId === featureId)).toBe(false)

      const parsed = new THREE.ObjectLoader().parse(serialized)
      const restoredId = localEngine.addSandboxModel(parsed, {
        name: parsed.name,
        id: attached.id,
        position: { x: parsed.position.x, y: parsed.position.y, z: parsed.position.z },
      })
      expect(restoredId).toBe(attached.id)
      expect(localEngine.restoreReferenceFeatureOverrides(overrides)).toBe(initialOverrideCount)
      expect(localEngine.getReferenceFeatureOverrides()).toHaveLength(initialOverrideCount)
      expect(localEngine.getReferenceFeatureOverrides().find(entry => entry.featureId === featureId)).toMatchObject({ featureId, modelId: restoredId, mode: 'converted' })
      for (const target of originalTargets) {
        expect(target.visible).toBe(false)
        expect(target.userData.referenceFeatureDisabled).toBe(true)
      }
      localEngine.selectSandboxModel(null)
      onSandboxModelSelected.mockClear()
      localEngine.selectObject(featureId)
      expect(onSandboxModelSelected).toHaveBeenLastCalledWith(expect.objectContaining({ id: restoredId }))
    } finally {
      localEngine.dispose()
    }
  })

  it('AI 生成模型可自动对齐到底景建筑原位置/朝向/占地/高度并替换底景与旧模型', async () => {
    window.location.search = '?motion-probe=1'
    const localEngine = await createReferenceSandboxEngine()
    try {
      const featureId = 'bld-admin'
      const geometry = localEngine.getReferenceFeatureGeometry(featureId)
      const originalTargets = featureTargets(featureId)
      const initialOverrideCount = localEngine.getReferenceFeatureOverrides().length
      expect(initialOverrideCount).toBe(17)
      const makeAiModel = (color) => {
        const group = new THREE.Group()
        group.name = 'AI 行政楼'
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(6, 5, 4), new THREE.MeshStandardMaterial({ color }))
        mesh.position.y = 2.5
        group.add(mesh)
        group.userData = {
          proceduralModelSource: 'export function createModel(THREE) { return new THREE.Group() }',
          proceduralModelCapabilityManifest: { version: 1, parameters: [], capabilities: {} },
        }
        return group
      }

      const first = localEngine.attachModelToReferenceFeature(featureId, makeAiModel('#aabbcc'), {
        mode: 'ai',
        align: true,
        name: '行政楼（AI 优化）',
        featureName: '行政楼',
        prompt: '测试提示词',
      })
      expect(first.alignment).toBeTruthy()
      expect(first.alignment.mode).toBe('area')
      expect(first.alignment.heightScale).toBeGreaterThan(0)
      expect(first.replacedModelId).toBe('ref_bld-admin')
      expect(localEngine.getSandboxModel('ref_bld-admin')).toBeNull()
      const firstModel = localEngine.getSandboxModel(first.id)
      const firstBounds = new THREE.Box3().setFromObject(firstModel)
      const firstSize = firstBounds.getSize(new THREE.Vector3())
      expect(firstSize.x).toBeCloseTo(geometry.size.width, 1)
      expect(firstSize.z).toBeCloseTo(geometry.size.depth, 1)
      expect(firstSize.y).toBeCloseTo(geometry.size.height, 1)
      expect(firstBounds.min.y).toBeCloseTo(0, 3)
      expect(firstModel.position.x).toBeCloseTo(geometry.center.x, 3)
      expect(firstModel.position.z).toBeCloseTo(geometry.center.z, 3)
      expect(firstModel.rotation.y).toBeCloseTo(geometry.rotationY || 0, 5)
      expect(firstModel.userData).toMatchObject({
        referenceFeatureId: featureId,
        referenceFeatureOverrideMode: 'ai',
        referenceFeaturePrompt: '测试提示词',
        proceduralModelSource: expect.stringContaining('createModel'),
      })
      expect(localEngine.getReferenceFeatureOverrides()).toHaveLength(initialOverrideCount)
      expect(localEngine.getReferenceFeatureOverrides().filter(entry => entry.featureId === featureId)).toEqual([
        expect.objectContaining({ featureId, modelId: first.id, mode: 'ai', name: '行政楼（AI 优化）' }),
      ])
      for (const target of originalTargets) expect(target.visible).toBe(false)

      // 再次 AI 重做会移除旧模型并以新模型替换，覆盖记录只保留一个。
      const second = localEngine.attachModelToReferenceFeature(featureId, makeAiModel('#ccbbaa'), {
        mode: 'ai',
        align: true,
        name: '行政楼（AI 优化 2）',
        featureName: '行政楼',
      })
      expect(second.id).not.toBe(first.id)
      expect(second.replacedModelId).toBe(first.id)
      expect(localEngine.getSandboxModel(first.id)).toBeNull()
      expect(localEngine.getReferenceFeatureOverrides()).toHaveLength(initialOverrideCount)
      expect(localEngine.getReferenceFeatureOverrides().filter(entry => entry.featureId === featureId)).toEqual([
        expect.objectContaining({ featureId, modelId: second.id, mode: 'ai' }),
      ])
      for (const target of originalTargets) expect(target.visible).toBe(false)

      // 删除 AI 模型后原位置留空（参考沙盒底景建筑不恢复只读节点），其余预转换模型不受影响。
      expect(localEngine.removeSandboxModel(second.id)).toBe(true)
      expect(localEngine.getReferenceFeatureOverrides().filter(entry => entry.featureId === featureId)).toEqual([])
      expect(localEngine.getReferenceFeatureOverrides()).toHaveLength(initialOverrideCount - 1)
      for (const target of originalTargets) {
        expect(target.visible).toBe(false)
        expect(target.userData.referenceFeatureDisabled).toBe(true)
      }
    } finally {
      localEngine.dispose()
    }
  })

  it('参考沙盒初始化即把全部测试 fixture 参考要素预转换为原生可编辑模型（建筑/道路/水体/绿地/运动场/广场/树）', async () => {
    window.location.search = '?motion-probe=1'
    const onObjectSelected = vi.fn()
    const onSandboxModelSelected = vi.fn()
    const localEngine = await createReferenceSandboxEngine({ onObjectSelected, onSandboxModelSelected })
    try {
      const summary = localEngine.getReferenceEditableFeaturesSummary()
      expect(summary.byType).toEqual({ building: 4, road: 4, water: 1, green: 2, sports: 2, plaza: 1, tree: 3 })
      expect(summary.total).toBe(17)
      expect(summary.created).toBe(summary.total)
      expect(summary.failed).toBe(0)
      expect(summary.errors).toEqual([])

      const collection = getReferenceCampusV2TestCollection()
      const autoIds = localEngine.getReferenceFeatureAutoModelIds()
      expect(autoIds).toHaveLength(summary.created)
      const overrides = localEngine.getReferenceFeatureOverrides()
      expect(overrides).toHaveLength(summary.created)

      let checkedBuildings = 0
      let checkedRoads = 0
      let checkedAreas = 0
      let checkedTrees = 0
      for (const feature of collection.features) {
        const props = feature.properties || {}
        const info = { featureType: props.featureType, objectType: props.objectType }
        const isTree = info.objectType === 'tree'
        const isRoad = info.featureType === 'road'
        const isBuilding = info.featureType === 'building'
        const isArea = ['water', 'green', 'sports', 'plaza'].includes(info.featureType)
        if (!isTree && !isRoad && !isBuilding && !isArea) continue
        const featureId = String(feature.id)
        const autoId = 'ref_' + featureId
        expect(autoIds, featureId).toContain(autoId)
        const model = localEngine.getSandboxModel(autoId)
        expect(model, featureId).toBeTruthy()
        expect(model.userData, featureId).toMatchObject({
          referenceFeatureAuto: true,
          referenceFeatureId: featureId,
          referenceFeatureOverrideMode: 'converted',
        })
        expect(model.userData.proceduralModelCollisionAnalysis?.status, featureId).toBe('complete')
        expect(model.userData.proceduralModelCapabilityManifest?.parameters?.length, featureId).toBeGreaterThan(0)
        const parts = model.userData.proceduralModelParts || []
        expect(parts.length, featureId).toBeGreaterThanOrEqual(1)
        expect(parts.every(part => part.id && part.name), featureId).toBe(true)
        const targets = featureTargets(featureId)
        expect(targets.length, featureId).toBeGreaterThanOrEqual(1)
        for (const target of targets) {
          expect(target.visible, featureId + ' 原底景应隐藏').toBe(false)
          expect(target.userData.referenceFeatureDisabled, featureId).toBe(true)
        }
        expect(localEngine.getReferenceFeatureGeometry(featureId), featureId).toMatchObject({
          overriddenByModelId: autoId,
          overrideMode: 'converted',
        })
        expect(overrides.find(entry => entry.featureId === featureId), featureId).toMatchObject({
          modelId: autoId,
          mode: 'converted',
        })

        if (isBuilding) {
          checkedBuildings += 1
          expect(model.userData.proceduralModelSource, featureId).toContain('createModel')
          expect(model.userData.proceduralModelSource.length, featureId).toBeLessThan(120000)
          expect(parts).toHaveLength(6)
          expect(model.userData.proceduralModelCapabilityManifest?.capabilities?.spatial?.colliders?.length, featureId).toBeGreaterThan(0)
          expect(model.userData.sandboxFootprintPolygon?.points?.length, featureId).toBeGreaterThanOrEqual(3)
          const tiers = []
          model.traverse(object => { if (object.isMesh && object.userData?.lodTier) tiers.push(object.userData.lodTier) })
          expect(tiers, featureId).toContain('window')
          expect(tiers, featureId).toContain('detail')
          const entranceTarget = targets.find(target => target.userData?.indoorEntrance)
          if (entranceTarget) expect(model.userData.indoorEntrance, featureId).toEqual(entranceTarget.userData.indoorEntrance)
        } else if (isRoad) {
          checkedRoads += 1
          expect(model.userData.proceduralModelSource, featureId).toContain('createModel')
          expect(model.userData.proceduralRoad, featureId).toMatchObject({ version: 4, objectType: expect.any(String) })
          expect(model.userData.proceduralRoad.points.length, featureId).toBeGreaterThanOrEqual(2)
          expect(model.userData.builtinAssetRef, featureId).toEqual({ category: 'road', objectType: model.userData.proceduralRoad.objectType })
          expect(parts.map(part => part.id), featureId).toEqual(['road-curb', 'road-surface'])
          expect(props.isBridge ? model.userData.referenceRoadIsBridge : !model.userData.referenceRoadIsBridge, featureId).toBe(true)
        } else if (isArea) {
          checkedAreas += 1
          expect(model.userData.proceduralModelSource, featureId).toContain('createModel')
          expect(model.userData.sandboxFootprintPolygon?.points?.length, featureId).toBeGreaterThanOrEqual(3)
          if (info.featureType === 'water') {
            expect(parts.map(part => part.id), featureId).toEqual(['water-bed', 'water-surface', 'water-ripples'])
            const polygonCollider = model.userData.proceduralModelCapabilityManifest?.capabilities?.spatial?.polygonColliders?.[0]
            expect(polygonCollider?.polygon?.length, featureId).toBeGreaterThanOrEqual(3)
            // 原湖水多边形碰撞已停用，由水体模型的多边形碰撞接管（含岛洞），不重复。
            const disabledRefs = targets.flatMap(target => target.userData?.collisionObstacleRefs || []).filter(obstacle => obstacle.disabled)
            expect(disabledRefs.length, featureId).toBeGreaterThan(0)
          }
        } else if (isTree) {
          checkedTrees += 1
          expect(model.userData.referenceTreeProxy, featureId).toBe(true)
          expect(parts.map(part => part.id), featureId).toEqual(['tree-trunk', 'tree-crown'])
          expect(model.userData.proceduralModelCapabilityManifest?.capabilities?.spatial?.colliders?.length, featureId).toBe(1)
          expect(targets.some(target => (target.userData?.collisionObstacleRefs || []).some(obstacle => obstacle.disabled)), featureId).toBe(true)
        }
      }
      expect(checkedBuildings).toBe(4)
      expect(checkedRoads).toBe(4)
      expect(checkedAreas).toBe(6)
      expect(checkedTrees).toBe(3)

      // 测试 fixture 的 3 棵树共享 2 个树冠 InstancedMesh 变体 + 1 个树干实例网格 + 1 个接触阴影。
      const treeBatch = window.__campusScene.getObjectByName('reference-editable-trees')
      expect(treeBatch).toBeTruthy()
      const treeVariants = treeBatch.children.filter(child => child.isInstancedMesh && child.name.includes('variant'))
      expect(treeVariants).toHaveLength(2)
      expect(treeVariants.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(3)
      expect(treeVariants.every(mesh => mesh.instanceColor)).toBe(true)
      const treeTrunk = treeBatch.getObjectByName('reference-editable-trees-trunk')
      expect(treeTrunk?.count).toBe(3)
      expect(treeTrunk?.material?.color?.getHexString()).toBe('6e5641')
      const treeShadow = treeBatch.getObjectByName('reference-editable-trees-shadow')
      expect(treeShadow?.count).toBe(3)

      const debugState = window.__campusDebug.getState()
      expect(debugState.referenceEditableFeatures).toMatchObject({ total: 17, created: 17, failed: 0, byType: summary.byType })
      expect(debugState.sandboxModelCount).toBe(17)
      expect(debugState.referenceAutoModelCount).toBe(17)
      expect(debugState.lod.buildingCount).toBeGreaterThanOrEqual(4)

      // 点击任意类别命中的都是可编辑模型，而非只读底景要素回调；树选中时按需生成源码。
      for (const [featureId, expectedId] of [
        ['bld-museum', 'ref_bld-museum'],
        ['road-test-arterial', 'ref_road-test-arterial'],
        ['water-example-lake', 'ref_water-example-lake'],
        ['green-example-island', 'ref_green-example-island'],
        ['bld-volleyball', 'ref_bld-volleyball'],
        ['bld-example-plaza', 'ref_bld-example-plaza'],
        ['tree-0001', 'ref_tree-0001'],
      ]) {
        onSandboxModelSelected.mockClear()
        onObjectSelected.mockClear()
        clickFeature(featureId)
        expect(onSandboxModelSelected, featureId).toHaveBeenLastCalledWith(expect.objectContaining({ id: expectedId }))
        expect(onObjectSelected.mock.calls.some(call => call[0]?.featureId === featureId), featureId).toBe(false)
      }
      const selectedTree = localEngine.getSandboxModel('ref_tree-0001')
      expect(selectedTree.userData.proceduralModelSource).toContain('createModel')
      expect(selectedTree.userData.proceduralModelSource.length).toBeLessThan(120000)
    } finally {
      localEngine.dispose()
    }
  })

  it('参考模型轻量持久化：未修改只存 ID/位置、修改/复制后存完整对象，各类型重建与重复恢复幂等', async () => {
    window.location.search = '?motion-probe=1'
    const localEngine = await createReferenceSandboxEngine()
    try {
      const featureId = 'bld-library'
      const autoId = 'ref_' + featureId
      const model = localEngine.getSandboxModel(autoId)
      const originalPosition = model.position.clone()
      expect(localEngine.getReferenceFeatureAutoModelIds()).toContain(autoId)

      const lightweight = localEngine.serializeSandboxModel(autoId)
      const lightweightText = JSON.stringify(lightweight)
      expect(lightweight.referenceModel).toEqual({ version: 1, featureId })
      expect(lightweight.object.position).toHaveLength(3)
      expect(lightweight.object.position[0]).toBeCloseTo(originalPosition.x, 5)
      expect(lightweight.object.position[2]).toBeCloseTo(originalPosition.z, 5)
      expect(lightweight.object.userData).toBeUndefined()
      expect(lightweightText.length).toBeLessThan(180)
      expect(lightweightText).not.toContain('proceduralModelSource')

      // 全部未修改参考模型的完整轻量快照 < 400 KB，远低于 localStorage / 服务端 25 MB 限制。
      const lightweightSnapshot = localEngine.getSandboxModels().map(entry => ({
        id: entry.id,
        name: entry.name,
        object: localEngine.serializeSandboxModel(entry.id),
      }))
      expect(lightweightSnapshot.length).toBe(17)
      const lightweightBytes = Buffer.byteLength(JSON.stringify(lightweightSnapshot), 'utf8')
      expect(lightweightBytes).toBeLessThan(400 * 1024)

      // 移动/旋转/缩放后清除轻量标记，序列化升级为完整模型对象。
      expect(localEngine.setSandboxModelTransform(autoId, {
        position: { x: originalPosition.x + 4 },
      })).toBe(true)
      expect(model.userData.referenceFeatureAuto).toBeUndefined()
      const modified = localEngine.serializeSandboxModel(autoId)
      const modifiedRoot = modified?.object?.object ?? modified?.object
      expect(modified.referenceModel).toBeUndefined()
      expect(modifiedRoot.userData.referenceFeatureId).toBe(featureId)
      expect(JSON.stringify(modified).length).toBeGreaterThan(10000)
      expect(localEngine.getReferenceFeatureOverrides().find(entry => entry.featureId === featureId))
        .toMatchObject({ modelId: autoId, mode: 'converted' })

      // 复制产物是普通完整模型：保留源码但不继承底景覆盖/入口/自动标记。
      const copyId = localEngine.duplicateSandboxModel(autoId)
      const copy = localEngine.getSandboxModel(copyId)
      expect(copy.userData.referenceFeatureId).toBeUndefined()
      expect(copy.userData.referenceFeatureAuto).toBeUndefined()
      expect(copy.userData.indoorEntrance).toBeUndefined()
      expect(copy.userData.proceduralModelSource).toBe(model.userData.proceduralModelSource)
      const copySerialized = localEngine.serializeSandboxModel(copyId)
      expect(copySerialized.referenceModel).toBeUndefined()
      expect(JSON.stringify(copySerialized).length).toBeGreaterThan(10000)
      expect(localEngine.removeSandboxModel(copyId)).toBe(true)

      // 删除未修改模型 -> 轻量重建（同 ID、自动标记、覆盖仍有效）；重复恢复幂等不产生重复模型。
      const countBefore = localEngine.getSandboxModels().length
      expect(localEngine.removeSandboxModel(autoId)).toBe(true)
      expect(localEngine.getSandboxModels().length).toBe(countBefore - 1)
      expect(localEngine.getSandboxModel(autoId)).toBeNull()
      const rebuilt = localEngine.restoreReferenceFeatureModel({
        id: autoId,
        featureId,
        mode: 'converted',
        name: '示例图书馆',
        featureName: '示例图书馆',
        createdAt: null,
      })
      expect(rebuilt.id).toBe(autoId)
      expect(localEngine.getSandboxModels().length).toBe(countBefore)
      const rebuiltModel = localEngine.getSandboxModel(autoId)
      expect(rebuiltModel.userData.referenceFeatureAuto).toBe(true)
      expect(rebuiltModel.userData.referenceFeatureId).toBe(featureId)
      expect(rebuiltModel.position.x).toBeCloseTo(originalPosition.x, 5)
      expect(rebuiltModel.position.z).toBeCloseTo(originalPosition.z, 5)
      expect(localEngine.serializeSandboxModel(autoId).referenceModel?.featureId).toBe(featureId)

      const repeated = localEngine.restoreReferenceFeatureModel({ id: autoId, featureId })
      expect(repeated.reused).toBe(true)
      expect(localEngine.getSandboxModels().length).toBe(countBefore)

      // 道路/水体/树都能按轻量描述重建，恢复后保留各自可编辑能力。
      for (const [fid, extraCheck] of [
        ['road-test-main', m => expect(m.userData.proceduralRoad?.version).toBe(4)],
        ['water-example-lake', m => expect(m.userData.proceduralModelCapabilityManifest?.capabilities?.spatial?.polygonColliders?.length).toBe(1)],
        ['tree-0003', m => expect(m.userData.referenceTreeProxy).toBe(true)],
      ]) {
        const id = 'ref_' + fid
        expect(localEngine.removeSandboxModel(id)).toBe(true)
        const restored = localEngine.restoreReferenceFeatureModel({ id, featureId: fid })
        expect(restored?.id, fid).toBe(id)
        const restoredModel = localEngine.getSandboxModel(id)
        expect(restoredModel.userData.referenceFeatureAuto, fid).toBe(true)
        expect(localEngine.serializeSandboxModel(id).referenceModel?.featureId, fid).toBe(fid)
        extraCheck(restoredModel)
      }

      // 参考树逻辑代理：打开编辑前物化为真实网格模型且仍保持未修改轻量快照；复制得到完整普通树模型。
      const treeId = 'ref_tree-0001'
      const treeModel = localEngine.getSandboxModel(treeId)
      expect(localEngine.serializeSandboxModel(treeId).referenceModel?.featureId).toBe('tree-0001')
      const materialized = localEngine.materializeReferenceAutoModel(treeId)
      expect(materialized.materialized).toBe(true)
      expect(materialized.model.userData.referenceFeatureAuto).toBe(true)
      expect(materialized.model.userData.referenceTreeProxy).toBeUndefined()
      expect(materialized.model.userData.proceduralModelSource).toContain('createModel')
      expect(localEngine.serializeSandboxModel(treeId).referenceModel?.featureId).toBe('tree-0001')
      expect(new THREE.Box3().setFromObject(materialized.model).isEmpty()).toBe(false)

      const treeCopyId = localEngine.duplicateSandboxModel('ref_tree-0002')
      const treeCopy = localEngine.getSandboxModel(treeCopyId)
      expect(treeCopy.userData.referenceFeatureId).toBeUndefined()
      expect(treeCopy.userData.referenceFeatureAuto).toBeUndefined()
      expect(treeCopy.userData.proceduralModelSource).toContain('createModel')
      expect(localEngine.serializeSandboxModel(treeCopyId).referenceModel).toBeUndefined()
      expect(new THREE.Box3().setFromObject(treeCopy).isEmpty()).toBe(false)

      // 参考道路：道路端点/断点编辑（内置折线生成器替换几何）后自动补回自包含源码与端点元数据，
      // 道路端点/编辑模型/资产库能力不丢失，并升级为完整快照（不再是未修改轻量描述）。
      const roadId = 'ref_road-test-arterial'
      const roadBefore = localEngine.getSandboxModel(roadId)
      const roadPointCountBefore = roadBefore.userData.proceduralRoad.points.length
      expect(localEngine.addSandboxRoadPoint(roadId)).toBe(true)
      const roadEdited = localEngine.getSandboxModel(roadId)
      expect(roadEdited.userData.proceduralRoad.points.length).toBeGreaterThan(roadPointCountBefore)
      expect(roadEdited.userData.proceduralModelSource).toContain('createModel')
      expect(roadEdited.userData.builtinAssetRef).toEqual({ category: 'road', objectType: roadEdited.userData.proceduralRoad.objectType })
      expect(roadEdited.userData.proceduralModelParts.map(part => part.id)).toEqual(['road-curb', 'road-surface'])
      expect(roadEdited.userData.referenceFeatureAuto).toBeUndefined()
      expect(localEngine.serializeSandboxModel(roadId).referenceModel).toBeUndefined()

      const overridesSnapshot = localEngine.getReferenceFeatureOverrides()
      expect(localEngine.restoreReferenceFeatureOverrides(overridesSnapshot)).toBe(overridesSnapshot.length)
      expect(localEngine.restoreReferenceFeatureOverrides(overridesSnapshot)).toBe(overridesSnapshot.length)
      expect(localEngine.getSandboxModels().length).toBe(countBefore + 1)
      expect(localEngine.getReferenceFeatureOverrides().filter(entry => entry.featureId === featureId)).toHaveLength(1)
    } finally {
      localEngine.dispose()
    }
  })

  it('全部参考校园建筑都能生成 <120KB 可编辑源码、完整碰撞声明，并保持原底景世界包围盒', async () => {
    window.location.search = '?motion-probe=1'
    const localEngine = await createReferenceSandboxEngine()
    try {
      const features = getReferenceCampusV2TestCollection().features
        .filter(feature => feature.properties?.featureType === 'building')
      expect(features.length).toBe(4)
      let maxSourceLength = 0
      for (const feature of features) {
        const blueprint = localEngine.getReferenceFeatureBuildingSource(feature.id)
        expect(blueprint, feature.id).toBeTruthy()
        maxSourceLength = Math.max(maxSourceLength, blueprint.source.length)
        expect(blueprint.source.length, feature.id + ' 源码超长').toBeLessThan(120000)
        expect(blueprint.recipe.footprint.length, feature.id + ' footprint').toBeGreaterThanOrEqual(3)

        const originalBounds = new THREE.Box3()
        featureTargets(feature.id).forEach(object => originalBounds.expandByObject(object))
        const { model } = await buildModelFromReferenceSource(blueprint)
        const report = analyzeModelCollisionCompleteness(model)
        expect(report.status, feature.id + ' 碰撞: ' + JSON.stringify(report.issues)).toBe('complete')
        model.position.set(blueprint.geometry.center.x, 0, blueprint.geometry.center.z)
        model.rotation.set(0, blueprint.geometry.rotationY || 0, 0)
        model.updateMatrixWorld(true)
        const builtBounds = new THREE.Box3().setFromObject(model)
        const tolerance = 0.06
        expect(Math.abs(builtBounds.min.x - originalBounds.min.x), feature.id + ' minX').toBeLessThan(tolerance)
        expect(Math.abs(builtBounds.max.x - originalBounds.max.x), feature.id + ' maxX').toBeLessThan(tolerance)
        expect(Math.abs(builtBounds.min.z - originalBounds.min.z), feature.id + ' minZ').toBeLessThan(tolerance)
        expect(Math.abs(builtBounds.max.z - originalBounds.max.z), feature.id + ' maxZ').toBeLessThan(tolerance)
        expect(Math.abs(builtBounds.min.y - originalBounds.min.y), feature.id + ' minY').toBeLessThan(tolerance)
        expect(Math.abs(builtBounds.max.y - originalBounds.max.y), feature.id + ' maxY').toBeLessThan(tolerance)
      }
      expect(maxSourceLength).toBeLessThan(120000)
    } finally {
      localEngine.dispose()
    }
  })

  it('参考校园可单块扩建四邻空地块：生成地面、扩展边界与 + 标记，重复/不相邻/越界拒绝', async () => {
    window.location.search = '?motion-probe=1'
    const onWorldChange = vi.fn()
    const onChunkSelection = vi.fn()
    const localEngine = await createReferenceSandboxEngine({
      onSandboxWorldChange: onWorldChange,
      onSandboxChunkSelectionChange: onChunkSelection,
    })
    try {
      const initial = localEngine.getSandboxWorldState()
      const initialKeys = new Set(initial.chunks.map(chunk => chunk.x + ':' + chunk.z))
      expect(localEngine.setSandboxChunkManagement(true)).toBe(true)

      const target = pickOuterNeighbor(initial, 'east')
      expect(initialKeys.has(target.x + ':' + target.z)).toBe(false)
      const markersBefore = localEngine.getSandboxExpandMarkers()
      expect(markersBefore.length).toBeGreaterThan(0)
      expect(markersBefore.some(marker => (
        marker.chunk.x === target.x && marker.chunk.z === target.z && marker.direction === 'east'
      ))).toBe(true)
      expect(new Set(markersBefore.map(marker => marker.chunk.x + ':' + marker.chunk.z)).size).toBe(markersBefore.length)
      for (const marker of markersBefore) {
        expect(initialKeys.has(marker.chunk.x + ':' + marker.chunk.z)).toBe(false)
        expect(Math.abs(marker.chunk.x)).toBeLessThanOrEqual(50)
        expect(Math.abs(marker.chunk.z)).toBeLessThanOrEqual(50)
      }

      // 重复、不相邻、越界、非整数坐标都拒绝。
      expect(localEngine.addSandboxWorldChunk(0, 0)).toBe(false)
      expect(localEngine.addSandboxWorldChunk(target.x + 2, target.z + 2)).toBe(false)
      expect(localEngine.addSandboxWorldChunk(51, 0)).toBe(false)
      expect(localEngine.addSandboxWorldChunk(0.5, 0)).toBe(false)
      expect(localEngine.getSandboxWorldState().chunks).toHaveLength(initial.chunks.length)

      expect(localEngine.addSandboxWorldChunk(target.x, target.z)).toBe(true)
      const expanded = localEngine.getSandboxWorldState()
      expect(expanded.chunks).toHaveLength(initial.chunks.length + 1)
      expect(expanded.chunks).toContainEqual({ x: target.x, z: target.z })
      expect(expanded.chunkSize).toEqual(initial.chunkSize)
      expect(expanded.bounds.maxX).toBe((target.x + 0.5) * initial.chunkSize.width)
      expect(expanded.bounds.minX).toBe(initial.bounds.minX)
      expect(onWorldChange).toHaveBeenLastCalledWith(expect.objectContaining({
        chunks: expect.arrayContaining([{ x: target.x, z: target.z }]),
      }))

      const scene = window.__campusScene
      const campus = scene.getObjectByName('NanchangInstituteCampus')
      const ground = campus.getObjectByName('sandbox-reference-ground-chunk-' + target.x + ':' + target.z)
      expect(ground).toBeTruthy()
      expect(ground.userData.supportsStanding).toBe(true)
      expect(ground.userData.walkable).toBe(true)
      expect(ground.userData.supportSurfaceId).toBe('sandbox-reference-chunk:' + target.x + ':' + target.z)
      expect(ground.position.y).toBeGreaterThan(0.015)
      expect(ground.position.x).toBeCloseTo(target.x * initial.chunkSize.width, 3)
      expect(ground.position.z).toBeCloseTo(target.z * initial.chunkSize.depth, 3)
      expect(campus.getObjectByName('sandbox-reference-ground-border-' + target.x + ':' + target.z)).toBeTruthy()

      // 新地块补齐自身四邻 + 标记，且不再为它自身显示 +。
      const markersAfter = localEngine.getSandboxExpandMarkers()
      expect(markersAfter.some(marker => marker.chunk.x === target.x && marker.chunk.z === target.z)).toBe(false)
      expect(markersAfter.some(marker => marker.chunk.x === target.x + 1 && marker.chunk.z === target.z)).toBe(true)
      expect(new Set(markersAfter.map(marker => marker.chunk.x + ':' + marker.chunk.z)).size).toBe(markersAfter.length)
      const expandedKeys = new Set(expanded.chunks.map(chunk => chunk.x + ':' + chunk.z))
      for (const marker of markersAfter) {
        expect(expandedKeys.has(marker.chunk.x + ':' + marker.chunk.z)).toBe(false)
      }

      // 新增地块可被点击选中。
      const center = referenceChunkCenter(target, initial)
      orientReferenceCameraAt(center.x, center.z, 900)
      onChunkSelection.mockClear()
      const projected = projectToClient({ x: center.x, y: 0, z: center.z })
      clickClient(projected.clientX, projected.clientY)
      expect(onChunkSelection).toHaveBeenCalled()
      expect(onChunkSelection.mock.calls.at(-1)[0]).toMatchObject({
        active: true,
        chunks: [{ x: target.x, z: target.z }],
        primary: { x: target.x, z: target.z },
      })

      // 从新增地块继续向外单块扩建第二块。
      expect(localEngine.addSandboxWorldChunk(target.x + 1, target.z)).toBe(true)
      const twice = localEngine.getSandboxWorldState()
      expect(twice.chunks).toHaveLength(initial.chunks.length + 2)
      expect(twice.bounds.maxX).toBe((target.x + 1.5) * initial.chunkSize.width)
      expect(campus.getObjectByName('sandbox-reference-ground-chunk-' + (target.x + 1) + ':' + target.z)).toBeTruthy()

      // 可行走边界扩展；总览相机最远距离与重新进入地块管理时的取景覆盖全部地块。
      const walkable = campus.userData.walkableBounds
      expect(walkable.maxX).toBeGreaterThanOrEqual(twice.bounds.maxX)
      expect(CameraRig.active.orbit.maxDistance).toBeGreaterThanOrEqual(1200)
      expect(CameraRig.active.orbit.maxDistance).toBeGreaterThanOrEqual((twice.bounds.maxX - twice.bounds.minX) * 4 - 1)
      localEngine.setSandboxChunkManagement(false)
      localEngine.setSandboxChunkManagement(true)
      const sampleWidth = campus.userData.sampleBounds.width
      const sampleDepth = campus.userData.sampleBounds.depth
      expect(CameraRig.active.overviewSpan).toBe(Math.max(sampleWidth, sampleDepth))
      expect(sampleWidth).toBeGreaterThanOrEqual(twice.bounds.maxX - twice.bounds.minX)
      localEngine.setSandboxChunkManagement(false)
    } finally {
      localEngine.dispose()
    }
  })

  it('参考校园回收：空新增/初始地块按占用回收，模型/玩家占用拒绝并列出占用者，锚点受保护', async () => {
    window.location.search = '?motion-probe=1'
    const onPlacementChange = vi.fn()
    const localEngine = await createReferenceSandboxEngine({ onSandboxPlacementChange: onPlacementChange })
    try {
      const initial = localEngine.getSandboxWorldState()
      const target = pickOuterNeighbor(initial, 'east')
      const center = referenceChunkCenter(target, initial)
      const scene = window.__campusScene
      const campus = scene.getObjectByName('NanchangInstituteCampus')

      // 参考底图与底板隐藏，初始地块各自生成独立地面；地块管理/回收由各地块地面支撑。
      expect(campus.getObjectByName('campus-ground-plain').visible).toBe(false)
      expect(campus.getObjectByName('campus-ground-soil').visible).toBe(false)
      const anchorGround = campus.getObjectByName('sandbox-reference-ground-chunk-0:0')
      expect(anchorGround).toBeTruthy()
      expect(anchorGround.userData.supportsStanding).toBe(true)
      expect(anchorGround.userData.walkable).toBe(true)

      expect(localEngine.addSandboxWorldChunk(target.x, target.z)).toBe(true)
      expect(campus.getObjectByName('sandbox-reference-ground-chunk-' + target.x + ':' + target.z)).toBeTruthy()

      // 模型占用拒绝回收，并列出占用者。
      const model = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial())
      model.name = '占位模型'
      const modelId = localEngine.addSandboxModel(model, { name: '占位模型', position: { x: center.x, y: 0, z: center.z } })
      expect(modelId).toBeTruthy()
      const occupiedByModel = localEngine.removeSandboxWorldChunk(target.x, target.z)
      expect(occupiedByModel).toMatchObject({ ok: false, reason: 'occupied' })
      expect(occupiedByModel.blockers).toContain('占位模型')
      expect(localEngine.getSandboxWorldState().chunks).toHaveLength(initial.chunks.length + 1)

      expect(localEngine.removeSandboxModel(modelId)).toBe(true)
      const removed = localEngine.removeSandboxWorldChunk(target.x, target.z)
      expect(removed.ok).toBe(true)
      expect(removed.world.chunks).toHaveLength(initial.chunks.length)
      expect(removed.world.bounds).toEqual(initial.bounds)
      expect(localEngine.getSandboxWorldState().chunks).toHaveLength(initial.chunks.length)
      expect(campus.getObjectByName('sandbox-reference-ground-chunk-' + target.x + ':' + target.z)).toBeFalsy()
      expect(campus.getObjectByName('sandbox-reference-ground-border-' + target.x + ':' + target.z)).toBeFalsy()
      expect(localEngine.removeSandboxWorldChunk(target.x, target.z)).toEqual({ ok: false, reason: 'chunk-not-found' })

      // 玩家站在新增地块上拒绝回收。
      expect(localEngine.addSandboxWorldChunk(target.x, target.z)).toBe(true)
      CameraRig.active.player.set(center.x, 1.7, center.z)
      const occupiedByPlayer = localEngine.removeSandboxWorldChunk(target.x, target.z)
      expect(occupiedByPlayer).toMatchObject({ ok: false, reason: 'occupied' })
      expect(occupiedByPlayer.blockers).toContain('玩家当前位置')
      CameraRig.active.player.set(0, 1.7, 0)
      expect(localEngine.removeSandboxWorldChunk(target.x, target.z).ok).toBe(true)
      expect(localEngine.getSandboxWorldState().chunks).toHaveLength(initial.chunks.length)

      // 初始参考底景地块不再有硬保护：有预转换参考模型占用时拒绝并列出占用者。
      const chunkWidth = initial.chunkSize.width
      const chunkDepth = initial.chunkSize.depth
      const intersectsChunk = (box, chunk) => (
        box.min.x < (chunk.x + 0.5) * chunkWidth && box.max.x > (chunk.x - 0.5) * chunkWidth
        && box.min.z < (chunk.z + 0.5) * chunkDepth && box.max.z > (chunk.z - 0.5) * chunkDepth
      )
      const modelEntries = localEngine.getSandboxModels().map(item => {
        const object = localEngine.getSandboxModel(item.id)
        object.updateWorldMatrix(true, true)
        return {
          id: item.id,
          name: object.name || item.name,
          box: new THREE.Box3().setFromObject(object),
        }
      }).filter(entry => !entry.box.isEmpty())
      const populatedChunk = initial.chunks.find(chunk => (
        !(chunk.x === 0 && chunk.z === 0)
        && modelEntries.some(entry => intersectsChunk(entry.box, chunk))
      ))
      expect(populatedChunk).toBeTruthy()
      const occupiedByReferenceModel = localEngine.removeSandboxWorldChunk(populatedChunk.x, populatedChunk.z)
      expect(occupiedByReferenceModel).toMatchObject({ ok: false, reason: 'occupied' })
      const expectedOccupantNames = modelEntries
        .filter(entry => intersectsChunk(entry.box, populatedChunk))
        .map(entry => entry.name)
      expect(occupiedByReferenceModel.blockers.some(name => expectedOccupantNames.includes(name))).toBe(true)
      expect(localEngine.getSandboxWorldState().chunks).toHaveLength(initial.chunks.length)

      // 空置的初始底景地块可直接回收：地面/边框移除、重复回收返回 chunk-not-found。
      const insideInitialBounds = chunk => {
        const centerX = chunk.x * chunkWidth
        const centerZ = chunk.z * chunkDepth
        return centerX > initial.bounds.minX + 30 && centerX < initial.bounds.maxX - 30
          && centerZ > initial.bounds.minZ + 30 && centerZ < initial.bounds.maxZ - 30
      }
      const emptyInitialChunk = initial.chunks.find(chunk => (
        !(chunk.x === 0 && chunk.z === 0)
        && insideInitialBounds(chunk)
        && !modelEntries.some(entry => intersectsChunk(entry.box, chunk))
      ))
      expect(emptyInitialChunk).toBeTruthy()
      const emptyKey = emptyInitialChunk.x + ':' + emptyInitialChunk.z
      const emptyCenter = referenceChunkCenter(emptyInitialChunk, initial)
      // 在空置初始地块内放置模型后被占用拒绝；移走/删除模型后可成功回收。
      const probeModel = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial())
      probeModel.name = '初始块占位模型'
      const probeModelId = localEngine.addSandboxModel(probeModel, {
        name: '初始块占位模型',
        position: { x: emptyCenter.x, y: 0, z: emptyCenter.z },
      })
      expect(probeModelId).toBeTruthy()
      const occupiedByUserModel = localEngine.removeSandboxWorldChunk(emptyInitialChunk.x, emptyInitialChunk.z)
      expect(occupiedByUserModel).toMatchObject({ ok: false, reason: 'occupied' })
      expect(occupiedByUserModel.blockers).toContain('初始块占位模型')
      expect(localEngine.removeSandboxModel(probeModelId)).toBe(true)
      const removedInitial = localEngine.removeSandboxWorldChunk(emptyInitialChunk.x, emptyInitialChunk.z)
      expect(removedInitial.ok).toBe(true)
      expect(removedInitial.world.chunks).toHaveLength(initial.chunks.length - 1)
      expect(removedInitial.world.chunks).not.toContainEqual({ x: emptyInitialChunk.x, z: emptyInitialChunk.z })
      expect(removedInitial.world.chunks).toContainEqual({ x: 0, z: 0 })
      expect(localEngine.getSandboxWorldState().chunks).toHaveLength(initial.chunks.length - 1)
      expect(campus.getObjectByName('sandbox-reference-ground-chunk-' + emptyKey)).toBeFalsy()
      expect(campus.getObjectByName('sandbox-reference-ground-border-' + emptyKey)).toBeFalsy()
      expect(localEngine.removeSandboxWorldChunk(emptyInitialChunk.x, emptyInitialChunk.z)).toEqual({
        ok: false,
        reason: 'chunk-not-found',
      })

      // 被回收的初始地块不能再放置模型。
      const placementModel = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial())
      placementModel.name = '回收块放置测试'
      expect(localEngine.beginSandboxModelPlacement(placementModel)).toBe(true)
      onPlacementChange.mockClear()
      orientReferenceCameraAt(emptyCenter.x, emptyCenter.z, 600)
      dispatchPointer('pointermove', { x: emptyCenter.x, y: 0, z: emptyCenter.z })
      expect(onPlacementChange.mock.calls.at(-1)[0]).toMatchObject({
        active: true,
        blocked: true,
        blockerName: '该位置不在现有地块范围内，请先在地块管理中扩建周边空地块',
      })
      expect(localEngine.cancelSandboxModelPlacement()).toBe(true)

      // 锚点保持 origin-anchor。
      expect(localEngine.removeSandboxWorldChunk(0, 0)).toEqual({
        ok: false,
        reason: 'origin-anchor',
        blockers: ['参考校园整校地块受保护'],
      })
      expect(localEngine.removeSandboxWorldChunk(0.5, 0)).toEqual({ ok: false, reason: 'invalid-chunk' })
      expect(localEngine.removeSandboxWorldChunk(40, 40)).toEqual({ ok: false, reason: 'chunk-not-found' })
      expect(localEngine.getSandboxWorldState().chunks).toHaveLength(initial.chunks.length - 1)
    } finally {
      localEngine.dispose()
    }
  })

  it('参考校园 restoreSandboxWorld 接受合法扩展世界并拒绝各类非法/旧版状态', async () => {
    window.location.search = '?motion-probe=1'
    const localEngine = await createReferenceSandboxEngine()
    try {
      const initial = localEngine.getSandboxWorldState()
      const target = pickOuterNeighbor(initial, 'east')
      expect(localEngine.addSandboxWorldChunk(target.x, target.z)).toBe(true)
      const expanded = localEngine.getSandboxWorldState()
      const scene = window.__campusScene
      const campus = scene.getObjectByName('NanchangInstituteCampus')
      const groundName = 'sandbox-reference-ground-chunk-' + target.x + ':' + target.z
      expect(campus.getObjectByName(groundName)).toBeTruthy()

      // 恢复默认底景世界：移除扩建地面与边界扩展。
      expect(localEngine.restoreSandboxWorld(initial)).toBe(true)
      expect(localEngine.getSandboxWorldState()).toEqual(initial)
      expect(campus.getObjectByName(groundName)).toBeFalsy()

      // 恢复含新增地块的世界：重新生成地面与边界。
      expect(localEngine.restoreSandboxWorld(expanded)).toBe(true)
      const restoredExpanded = localEngine.getSandboxWorldState()
      expect(restoredExpanded.chunks).toHaveLength(expanded.chunks.length)
      expect(restoredExpanded.chunks).toContainEqual({ x: target.x, z: target.z })
      expect(restoredExpanded.bounds).toEqual(expanded.bounds)
      expect(campus.getObjectByName(groundName)).toBeTruthy()

      // 恢复收缩世界时，若玩家原本站在被移除的扩建地块上，会被移回仍可走的地块内而不被留在范围外。
      const center = referenceChunkCenter(target, initial)
      CameraRig.active.player.set(center.x, 1.7, center.z)
      expect(localEngine.restoreSandboxWorld(initial)).toBe(true)
      const shrunkWalkable = campus.userData.walkableBounds
      expect(CameraRig.active.player.x).toBeGreaterThanOrEqual(shrunkWalkable.minX)
      expect(CameraRig.active.player.x).toBeLessThanOrEqual(shrunkWalkable.maxX)
      expect(CameraRig.active.player.z).toBeGreaterThanOrEqual(shrunkWalkable.minZ)
      expect(CameraRig.active.player.z).toBeLessThanOrEqual(shrunkWalkable.maxZ)
      expect(CameraRig.active.player.x).toBeLessThan(center.x - initial.chunkSize.width / 4)
      expect(localEngine.restoreSandboxWorld(expanded)).toBe(true)

      // 允许恢复缺少被回收初始地块的世界：地面移除，bounds / sampleBounds / walkableBounds 按现存地块收缩；
      // 若玩家原本在被回收的初始地块上会被移回仍可走的地块。
      const reclaimedInitialChunks = initial.chunks.filter(chunk => chunk.x !== 2)
      const reclaimedInitial = { ...initial, chunks: reclaimedInitialChunks }
      const reclaimedCenter = referenceChunkCenter({ x: 2, z: 0 }, initial)
      CameraRig.active.player.set(reclaimedCenter.x, 1.7, reclaimedCenter.z)
      expect(localEngine.restoreSandboxWorld(reclaimedInitial)).toBe(true)
      const restoredReclaimed = localEngine.getSandboxWorldState()
      expect(restoredReclaimed.chunks).toHaveLength(reclaimedInitialChunks.length)
      expect(restoredReclaimed.chunks.some(chunk => chunk.x === 2)).toBe(false)
      expect(restoredReclaimed.chunks).toContainEqual({ x: 0, z: 0 })
      expect(restoredReclaimed.bounds.maxX).toBeCloseTo(600, 5)
      expect(restoredReclaimed.bounds.maxX).toBeLessThan(initial.bounds.maxX)
      expect(campus.userData.sampleBounds.width).toBeLessThan(initial.bounds.maxX - initial.bounds.minX)
      expect(campus.userData.walkableBounds.maxX).toBeLessThanOrEqual(600)
      expect(CameraRig.active.player.x).toBeLessThanOrEqual(campus.userData.walkableBounds.maxX)
      expect(CameraRig.active.player.x).toBeLessThan(reclaimedCenter.x - initial.chunkSize.width / 4)
      for (const chunk of initial.chunks.filter(item => item.x === 2)) {
        expect(campus.getObjectByName('sandbox-reference-ground-chunk-' + chunk.x + ':' + chunk.z)).toBeFalsy()
      }
      // 恢复默认底景世界后，被回收初始地块的地面重新生成。
      expect(localEngine.restoreSandboxWorld(initial)).toBe(true)
      expect(campus.getObjectByName('sandbox-reference-ground-chunk-2:0')).toBeTruthy()
      expect(localEngine.restoreSandboxWorld(expanded)).toBe(true)

      const missingAnchor = {
        ...expanded,
        chunks: expanded.chunks.filter(chunk => !(chunk.x === 0 && chunk.z === 0)),
      }
      const duplicate = { ...expanded, chunks: [...expanded.chunks, { x: target.x, z: target.z }] }
      const outOfRange = { ...initial, chunks: [...initial.chunks, { x: 51, z: 0 }] }
      const tooManyChunks = []
      const seen = new Set()
      for (const chunk of initial.chunks) {
        tooManyChunks.push({ x: chunk.x, z: chunk.z })
        seen.add(chunk.x + ':' + chunk.z)
      }
      for (let z = -50; z <= 50 && tooManyChunks.length < 2501; z += 1) {
        for (let x = -50; x <= 50 && tooManyChunks.length < 2501; x += 1) {
          const key = x + ':' + z
          if (seen.has(key)) continue
          seen.add(key)
          tooManyChunks.push({ x, z })
        }
      }
      expect(tooManyChunks).toHaveLength(2501)
      const invalidStates = [
        missingAnchor,
        duplicate,
        outOfRange,
        { ...expanded, chunkSize: { width: 54, depth: 42 } },
        { ...expanded, version: 2 },
        { ...expanded, sceneType: 'blank' },
        { ...initial, chunks: [...initial.chunks, { x: 0.5, z: 0 }] },
        { ...initial, chunks: tooManyChunks },
        { version: 1, chunkSize: { width: 54, depth: 42 }, chunks: [{ x: 0, z: 0 }] },
        null,
      ]
      for (const invalid of invalidStates) {
        expect(localEngine.restoreSandboxWorld(invalid)).toBe(false)
      }
      // 非法恢复不改变当前世界。
      expect(localEngine.getSandboxWorldState()).toEqual(expanded)
      expect(campus.getObjectByName(groundName)).toBeTruthy()
    } finally {
      localEngine.dispose()
    }
  })

  it('含扩建与回收初始地块的参考世界快照可在新引擎恢复，并继续支持回收', async () => {
    const firstEngine = await createReferenceSandboxEngine()
    let snapshot = null
    let target = null
    let reclaimedInitial = null
    try {
      const initial = firstEngine.getSandboxWorldState()
      target = pickOuterNeighbor(initial, 'east')
      expect(firstEngine.addSandboxWorldChunk(target.x, target.z)).toBe(true)
      const chunkWidth = initial.chunkSize.width
      const chunkDepth = initial.chunkSize.depth
      const modelBoxes = firstEngine.getSandboxModels().map(item => {
        const object = firstEngine.getSandboxModel(item.id)
        object.updateWorldMatrix(true, true)
        return new THREE.Box3().setFromObject(object)
      }).filter(box => !box.isEmpty())
      reclaimedInitial = initial.chunks.find(chunk => (
        !(chunk.x === 0 && chunk.z === 0)
        && !modelBoxes.some(box => (
          box.min.x < (chunk.x + 0.5) * chunkWidth && box.max.x > (chunk.x - 0.5) * chunkWidth
          && box.min.z < (chunk.z + 0.5) * chunkDepth && box.max.z > (chunk.z - 0.5) * chunkDepth
        ))
      ))
      expect(reclaimedInitial).toBeTruthy()
      expect(firstEngine.removeSandboxWorldChunk(reclaimedInitial.x, reclaimedInitial.z).ok).toBe(true)
      snapshot = JSON.parse(JSON.stringify({
        version: 4,
        sceneType: 'campus-reference',
        referenceCampusEditableBuildings: true,
        world: firstEngine.getSandboxWorldState(),
        models: [],
      }))
    } finally {
      firstEngine.dispose()
    }
    window.location.search = '?motion-probe=1'
    const secondEngine = await createReferenceSandboxEngine()
    try {
      expect(secondEngine.restoreSandboxWorld(snapshot.world)).toBe(true)
      const restored = secondEngine.getSandboxWorldState()
      expect(restored.chunks).toHaveLength(snapshot.world.chunks.length)
      expect(restored.chunks).toContainEqual({ x: target.x, z: target.z })
      expect(restored.chunks).not.toContainEqual({ x: reclaimedInitial.x, z: reclaimedInitial.z })
      expect(restored.chunks).toContainEqual({ x: 0, z: 0 })
      expect(restored.bounds).toEqual(snapshot.world.bounds)
      const campus = window.__campusScene.getObjectByName('NanchangInstituteCampus')
      expect(campus.getObjectByName('sandbox-reference-ground-chunk-' + target.x + ':' + target.z)).toBeTruthy()
      expect(campus.getObjectByName('sandbox-reference-ground-chunk-' + reclaimedInitial.x + ':' + reclaimedInitial.z)).toBeFalsy()
      const removed = secondEngine.removeSandboxWorldChunk(target.x, target.z)
      expect(removed.ok).toBe(true)
      expect(secondEngine.getSandboxWorldState().chunks).toHaveLength(snapshot.world.chunks.length - 1)
    } finally {
      secondEngine.dispose()
    }
  })

  it('参考校园选址要求位于现存地块内：新增地块可落模型，空缺地块给出清晰提示', async () => {
    const onPlacementChange = vi.fn()
    const localEngine = await createReferenceSandboxEngine({ onSandboxPlacementChange: onPlacementChange })
    try {
      const initial = localEngine.getSandboxWorldState()
      const target = pickOuterNeighbor(initial, 'east')
      expect(localEngine.addSandboxWorldChunk(target.x, target.z)).toBe(true)
      const center = referenceChunkCenter(target, initial)
      const missingNeighbor = { x: target.x, z: target.z + 1 }
      const missingCenter = referenceChunkCenter(missingNeighbor, initial)

      const model = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial())
      model.name = '扩建地块测试模型'
      expect(localEngine.beginSandboxModelPlacement(model)).toBe(true)
      onPlacementChange.mockClear()
      orientReferenceCameraAt(center.x, center.z, 700)
      dispatchPointer('pointermove', { x: center.x, y: 0, z: center.z })
      expect(onPlacementChange.mock.calls.at(-1)[0]).toMatchObject({ active: true, blocked: false })
      expect(onPlacementChange.mock.calls.at(-1)[0].target.x).toBeCloseTo(center.x, 0)
      expect(onPlacementChange.mock.calls.at(-1)[0].target.z).toBeCloseTo(center.z, 0)

      // 仍处于扩建世界包围盒内、但没有对应现存地块的位置应被拒绝并提示。
      orientReferenceCameraAt(missingCenter.x, missingCenter.z, 700)
      dispatchPointer('pointermove', { x: missingCenter.x, y: 0, z: missingCenter.z })
      const blockedPayload = onPlacementChange.mock.calls.at(-1)[0]
      expect(blockedPayload).toMatchObject({ active: true, blocked: true })
      expect(blockedPayload.blockerName).toBe('该位置不在现有地块范围内，请先在地块管理中扩建周边空地块')

      // 回到新增地块上确认落地。
      orientReferenceCameraAt(center.x, center.z, 700)
      dispatchPointer('pointermove', { x: center.x, y: 0, z: center.z })
      expect(onPlacementChange.mock.calls.at(-1)[0]).toMatchObject({ active: true, blocked: false })
      dispatchPointer('pointerdown', { x: center.x, y: 0, z: center.z })
      expect(localEngine.confirmSandboxModelPlacement()).toBe(true)
      expect(localEngine.getSandboxModels().some(item => item.name === '扩建地块测试模型')).toBe(true)
    } finally {
      localEngine.dispose()
    }
  })

  async function createHomeReferenceEngine(callbacks = {}, options = {}) {
    const localEngine = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      callbacks,
      {
        sceneType: 'campus-reference',
        isometricRpg: true,
        viewMode: '2.5d',
        featureCollection: getReferenceCampusV2TestCollection(),
        ...options,
      },
    )
    await localEngine.init()
    return localEngine
  }

  it('首页参考场景恢复发布世界：扩建地块地面/边框、sampleBounds/可行走范围与总览取景生效，无效 world 保持默认场景', async () => {
    window.location.search = '?motion-probe=1'
    const homeEngine = await createHomeReferenceEngine()
    try {
      const campus = window.__campusScene.getObjectByName('NanchangInstituteCampus')
      const initialWalkable = { ...campus.userData.walkableBounds }
      const initialPlainGround = campus.getObjectByName('campus-ground-plain')
      expect(initialPlainGround?.visible).toBe(true)
      expect(campus.userData.sampleBounds).toBeUndefined()
      expect(campus.getObjectByName('sandbox-reference-ground-chunks')).toBeFalsy()
      expect(homeEngine.getSandboxWorldState()).toBeNull()

      // 无效/旧版 54×42 空白沙盒 world 返回 false，默认参考校园世界保持原样。
      expect(homeEngine.restoreSandboxWorld({
        version: 1,
        chunkSize: { width: 54, depth: 42 },
        chunks: [{ x: 0, z: 0 }],
      })).toBe(false)
      expect(campus.getObjectByName('campus-ground-plain')?.visible).toBe(true)
      expect(campus.userData.sampleBounds).toBeUndefined()
      expect(campus.userData.walkableBounds).toEqual(initialWalkable)
      expect(campus.getObjectByName('sandbox-reference-ground-chunks')).toBeFalsy()
      expect(homeEngine.getSandboxWorldState()).toBeNull()

      const contentBounds = campus.userData.contentBounds
      const initialWorld = createReferenceSandboxWorldState(contentBounds)
      const target = pickOuterNeighbor(initialWorld, 'east')
      const expandedWorld = addReferenceSandboxChunk(initialWorld, target.x, target.z, contentBounds)
      expect(expandedWorld).toBeTruthy()

      expect(homeEngine.restoreSandboxWorld(expandedWorld)).toBe(true)
      const restored = homeEngine.getSandboxWorldState()
      expect(restored.chunks).toHaveLength(expandedWorld.chunks.length)
      expect(restored.chunks).toContainEqual({ x: target.x, z: target.z })
      expect(restored.bounds).toEqual(expandedWorld.bounds)

      // 扩建地块生成可站立地面与边框；原整块底图隐藏以露出按地块边界。
      const groundName = 'sandbox-reference-ground-chunk-' + target.x + ':' + target.z
      const borderName = 'sandbox-reference-ground-border-' + target.x + ':' + target.z
      const ground = campus.getObjectByName(groundName)
      const border = campus.getObjectByName(borderName)
      expect(ground).toBeTruthy()
      expect(border).toBeTruthy()
      expect(ground.userData.referenceSandboxChunk).toEqual({ x: target.x, z: target.z })
      expect(ground.userData.walkable).toBe(true)
      expect(ground.position.x).toBeCloseTo(target.x * expandedWorld.chunkSize.width, 4)
      expect(ground.position.z).toBeCloseTo(target.z * expandedWorld.chunkSize.depth, 4)
      expect(campus.getObjectByName('campus-ground-plain')?.visible).toBe(false)
      expect(campus.getObjectByName('campus-horizon-ground')?.userData.walkable).toBe(false)

      // sampleBounds 与可行走边界按扩建后的地块范围更新。
      expect(campus.userData.sampleBounds).toMatchObject({
        width: expandedWorld.bounds.maxX - expandedWorld.bounds.minX,
        depth: expandedWorld.bounds.maxZ - expandedWorld.bounds.minZ,
        centerX: (expandedWorld.bounds.minX + expandedWorld.bounds.maxX) / 2,
        centerZ: (expandedWorld.bounds.minZ + expandedWorld.bounds.maxZ) / 2,
      })
      expect(campus.userData.sampleBounds.width).toBeGreaterThan(initialWorld.bounds.maxX - initialWorld.bounds.minX)
      const xs = expandedWorld.chunks.map(chunk => chunk.x)
      const zs = expandedWorld.chunks.map(chunk => chunk.z)
      expect(campus.userData.walkableBounds.maxX).toBeCloseTo((Math.max(...xs) + 0.5) * expandedWorld.chunkSize.width, 5)
      expect(campus.userData.walkableBounds.minX).toBeCloseTo((Math.min(...xs) - 0.5) * expandedWorld.chunkSize.width, 5)
      expect(campus.userData.walkableBounds.maxZ).toBeCloseTo((Math.max(...zs) + 0.5) * expandedWorld.chunkSize.depth, 5)

      // 总览与重置视角按恢复后的 sampleBounds 取景，而不是停留在参考校园原范围。
      const expectedSpan = Math.max(campus.userData.sampleBounds.width, campus.userData.sampleBounds.depth)
      expect(CameraRig.active.overviewSpan).toBeCloseTo(expectedSpan, 4)
      CameraRig.active.overviewSpan = 1
      homeEngine.resetView()
      expect(CameraRig.active.overviewSpan).toBeCloseTo(expectedSpan, 4)
      CameraRig.active.overviewSpan = 1
      CameraRig.active.mode = 'thirdPerson'
      homeEngine.setMode('overview')
      expect(CameraRig.active.overviewSpan).toBeCloseTo(expectedSpan, 4)

      // 恢复后再次提交无效 world 不破坏已恢复的世界。
      expect(homeEngine.restoreSandboxWorld(null)).toBe(false)
      expect(homeEngine.getSandboxWorldState().chunks).toHaveLength(expandedWorld.chunks.length)
      expect(campus.getObjectByName(groundName)).toBeTruthy()
    } finally {
      homeEngine.dispose()
    }
  })
})

describe('模型修改完成生命周期与结果验收（实际引擎）', () => {
  function createColoredPartModel({
    color = '#a7a295',
    roughness = 0.92,
    size = 2,
    width = size,
    height = size,
    depth = size,
    partId = 'part-a',
    partName = '主体部件',
    spatial = null,
  } = {}) {
    const root = new THREE.Group()
    root.name = '测试模型'
    const part = new THREE.Group()
    part.name = partName
    part.userData = { componentId: partId, collisionPolicy: 'none' }
    const material = new THREE.MeshStandardMaterial({ color, roughness })
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material)
    mesh.name = '主体网格'
    part.add(mesh)
    root.add(part)
    if (spatial) {
      root.userData.proceduralModelCapabilityManifest = {
        version: 1,
        parameters: [],
        capabilities: {
          spatial: {
            colliders: spatial.colliderSize
              ? [{
                  id: 'collider-wall',
                  targetPartId: partId,
                  shape: 'box',
                  center: { x: 0, y: 1, z: 0 },
                  size: { x: spatial.colliderSize, y: 2, z: spatial.colliderSize },
                  blocksMovement: true,
                  enabled: true,
                }]
              : [],
            surfaces: spatial.withSurface === true
              ? [{
                  id: 'surface-wall',
                  targetPartId: partId,
                  shape: 'mesh',
                  supportsStanding: true,
                  walkable: true,
                  enabled: true,
                }]
              : [],
          },
        },
      }
    }
    root.updateMatrixWorld(true)
    return root
  }

  function createBatchableColored(color) {
    const root = new THREE.Group()
    root.name = '合批测试模型'
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.9 })
    const left = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
    left.position.x = -1
    const right = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material)
    right.position.x = 1
    root.add(left, right)
    return root
  }

  function createTestModelSource({
    color = '#a7a295',
    size = 2,
    partId = 'part-a',
    partName = '主体部件',
  } = {}) {
    return `export const modelParameters = [{ id: 'surfaceColor', label: '表面颜色', type: 'color', default: '${color}' }];
export const modelParts = [{ id: '${partId}', name: '${partName}' }];
export const environmentBindings = [];
export const modelCapabilityManifest = { version: 1, parameters: modelParameters, capabilities: { spatial: { colliders: [], surfaces: [] } } };
export function createModel(THREE, params = {}) {
  const root = new THREE.Group();
  root.name = '测试道路';
  const part = new THREE.Group();
  part.name = '${partName}';
  part.userData = { componentId: '${partId}', collisionPolicy: 'none' };
  const material = new THREE.MeshStandardMaterial({ color: params.surfaceColor || '${color}', roughness: 0.92 });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(${size}, 0.4, 2), material);
  mesh.name = '主体网格';
  part.add(mesh);
  root.add(part);
  return root;
}
`
  }

  async function executeTestSource(source, options = {}) {
    const parameters = options.parameters || {}
    const url = 'data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64')
    const mod = await import(/* @vite-ignore */ url)
    const model = mod.createModel(THREE, parameters)
    model.userData = {
      ...(model.userData || {}),
      proceduralModelSource: source,
      proceduralModelParameters: mod.modelParameters || [],
      proceduralModelParts: mod.modelParts || [],
      proceduralModelEnvironmentBindings: mod.environmentBindings || [],
      proceduralModelCapabilityManifest: mod.modelCapabilityManifest || null,
      proceduralModelCapabilityManifestSource: mod.modelCapabilityManifest ? 'module' : 'legacy',
      proceduralModelParameterValues: parameters,
    }
    return model
  }

  function makeModificationResult(source, color, changeSummary = '已更新模型材质') {
    return {
      generatedCode: source,
      parameters: [{ id: 'surfaceColor', label: '表面颜色', type: 'color', default: color }],
      parts: [{ id: 'part-a', name: '主体部件' }],
      modelCapabilityManifest: {
        version: 1,
        parameters: [{ id: 'surfaceColor', label: '表面颜色', type: 'color', default: color }],
        capabilities: { spatial: { colliders: [], surfaces: [] } },
      },
      environmentBindings: [],
      changeSummary,
    }
  }

  it('单个程序化模型材质修改：实际场景 Mesh 材质属性变化并通过验收', async () => {
    const localEngine = await createCallbackEngine({})
    try {
      const original = createColoredPartModel({ color: '#a7a295', roughness: 0.92 })
      const id = localEngine.addSandboxModel(original, { name: '材质测试模型' })
      const beforeState = localEngine.captureSandboxModelVerificationState(id)
      const replacement = createColoredPartModel({ color: '#34363a', roughness: 0.82 })
      const outcome = localEngine.replaceSandboxModelVerified(id, replacement, {
        name: '材质测试模型',
        instruction: '把路面材质改为黑色柏油材质',
        beforeState,
      })
      expect(outcome.ok).toBe(true)
      expect(outcome.status).toBe('success')
      expect(localEngine.getSandboxModel(id)).toBe(replacement)
      let renderedMaterial = null
      replacement.traverse(object => {
        if (!renderedMaterial && object.isMesh) renderedMaterial = object.material
      })
      expect(renderedMaterial.color.getHexString()).toBe('34363a')
      expect(renderedMaterial.roughness).toBeCloseTo(0.82, 4)
      const afterState = localEngine.captureSandboxModelVerificationState(id)
      expect(afterState.model.materials.descriptors[afterState.model.materials.keys[0]].color).toBe('#34363a')
      expect(outcome.verification.checks.every(check => check.passed)).toBe(true)
      expect(original.parent).toBeNull()
    } finally {
      localEngine.dispose()
    }
  })

  it('单个程序化模型几何修改：顶点/边界变化通过，只改材质不能冒充几何修改', async () => {
    const localEngine = await createCallbackEngine({})
    try {
      const original = createColoredPartModel({ width: 2, height: 2, depth: 2 })
      const id = localEngine.addSandboxModel(original, { name: '几何测试模型' })
      const geometryReplacement = createColoredPartModel({ width: 4, height: 2, depth: 2 })
      const passed = localEngine.replaceSandboxModelVerified(id, geometryReplacement, {
        name: '几何测试模型',
        instruction: '调整模型几何尺寸，把宽度加倍',
      })
      expect(passed.ok).toBe(true)
      expect(passed.status).toBe('success')
      const bounds = new THREE.Box3().setFromObject(geometryReplacement)
      expect(bounds.getSize(new THREE.Vector3()).x).toBeCloseTo(4, 5)

      const beforeFailure = localEngine.captureSandboxModelVerificationState(id)
      const colorOnlyReplacement = createColoredPartModel({ width: 4, height: 2, depth: 2, color: '#34363a' })
      const failed = localEngine.replaceSandboxModelVerified(id, colorOnlyReplacement, {
        name: '几何测试模型',
        instruction: '调整模型几何形状，改变几何结构',
        beforeState: beforeFailure,
      })
      expect(failed.ok).toBe(false)
      expect(failed.status).toBe('failed')
      expect(failed.error).toContain('几何')
      expect(localEngine.getSandboxModel(id)).toBe(geometryReplacement)
      expect(colorOnlyReplacement.parent).toBeNull()
    } finally {
      localEngine.dispose()
    }
  })

  it('单个程序化模型位置/旋转/缩放修改：实际实例 Transform 符合预期', async () => {
    const localEngine = await createCallbackEngine({})
    try {
      const original = createColoredPartModel()
      const id = localEngine.addSandboxModel(original, { name: '变换测试模型', position: { x: 0, y: 0, z: 0 } })
      const replacement = createColoredPartModel()
      const outcome = localEngine.replaceSandboxModelVerified(id, replacement, {
        name: '变换测试模型',
        instruction: '移动模型位置并旋转 90 度，然后放大 1.5 倍',
        transform: {
          position: { x: 6, y: 0, z: -2 },
          rotation: { x: 0, y: Math.PI / 2, z: 0 },
          scale: { x: 1.5, y: 1.5, z: 1.5 },
        },
        expected: {
          transform: {
            position: { x: 6, y: 0, z: -2 },
            rotation: { x: 0, y: Math.PI / 2, z: 0 },
            scale: { x: 1.5, y: 1.5, z: 1.5 },
          },
        },
      })
      expect(outcome.ok).toBe(true)
      expect(outcome.status).toBe('success')
      const committed = localEngine.getSandboxModel(id)
      expect(committed.position.toArray()).toEqual([6, 0, -2])
      expect(committed.rotation.y).toBeCloseTo(Math.PI / 2, 6)
      expect(committed.scale.toArray()).toEqual([1.5, 1.5, 1.5])
      expect(localEngine.captureSandboxModelVerificationState(id).spatial.consistent).toBe(true)
    } finally {
      localEngine.dispose()
    }
  })

  it('模型替换后场景索引同步：模型映射、场景列表、选中态与旧实例清理一致', async () => {
    const onModelsChange = vi.fn()
    const onModelSelected = vi.fn()
    const localEngine = await createCallbackEngine({
      onSandboxModelsChange: onModelsChange,
      onSandboxModelSelected: onModelSelected,
    })
    try {
      const original = createColoredPartModel({ color: '#a7a295' })
      const id = localEngine.addSandboxModel(original, { name: '索引用例' })
      const oldGeometry = original.children[0].children[0].geometry
      const disposeSpy = vi.spyOn(oldGeometry, 'dispose')
      const replacement = createColoredPartModel({ color: '#34363a' })
      const outcome = localEngine.replaceSandboxModelVerified(id, replacement, {
        name: '索引用例（新）',
        instruction: '把材质颜色改为深灰柏油',
      })
      expect(outcome.ok).toBe(true)
      expect(localEngine.getSandboxModel(id)).toBe(replacement)
      expect(localEngine.getSandboxModels().find(item => item.id === id)?.name).toBe('索引用例（新）')
      expect(onModelsChange).toHaveBeenCalled()
      expect(onModelsChange.mock.calls.at(-1)[0].find(item => item.id === id)?.name).toBe('索引用例（新）')
      expect(onModelSelected.mock.calls.at(-1)[0]).toMatchObject({ id, name: '索引用例（新）' })
      expect(original.parent).toBeNull()
      expect(disposeSpy).toHaveBeenCalledTimes(1)
      const state = localEngine.captureSandboxModelVerificationState(id)
      expect(state.scene.registered).toBe(true)
      expect(state.scene.inScene).toBe(true)
      expect(state.scene.duplicateModelCount).toBe(1)
    } finally {
      localEngine.dispose()
    }
  })

  it('模型替换后空间注册同步：碰撞/支撑面更新且不遗留旧 Mesh 引用', async () => {
    const localEngine = await createCallbackEngine({})
    try {
      const original = createColoredPartModel({ spatial: { colliderSize: 2, withSurface: true } })
      const id = localEngine.addSandboxModel(original, { name: '空间同步模型', position: { x: 4, y: 0, z: 3 } })
      const beforeState = localEngine.captureSandboxModelVerificationState(id)
      expect(beforeState.spatial.consistent).toBe(true)
      expect(beforeState.spatial.live.obstacleCount).toBe(1)
      expect(beforeState.spatial.live.supportSurfaceCount).toBe(1)

      const replacement = createColoredPartModel({ spatial: { colliderSize: 4, withSurface: false } })
      const outcome = localEngine.replaceSandboxModelVerified(id, replacement, {
        name: '空间同步模型',
        instruction: '修改碰撞体与支撑面空间属性',
        beforeState,
      })
      expect(outcome.ok).toBe(true)
      expect(outcome.status).toBe('success')
      expect(outcome.verification.diff.spatialChanged).toBe(true)
      const afterState = localEngine.captureSandboxModelVerificationState(id)
      expect(afterState.spatial.consistent).toBe(true)
      expect(afterState.spatial.live.obstacleCount).toBe(1)
      expect(afterState.spatial.live.supportSurfaceCount).toBe(0)
      expect(afterState.spatial.liveSignature).not.toBe(beforeState.spatial.liveSignature)
      expect(afterState.spatial.manifestSignature).not.toBe(beforeState.spatial.manifestSignature)
    } finally {
      localEngine.dispose()
    }
  })

  it('静态合批缓存一致性：旧实例 staticBatched 标记不会让新模型跳过合批', async () => {
    const localEngine = await createCallbackEngine({})
    try {
      const original = createBatchableColored('#a7a295')
      const id = localEngine.addSandboxModel(original, { name: '合批测试模型' })
      expect(original.userData.staticBatched).toBe(true)
      expect(original.getObjectByName(STATIC_BATCH_ROOT_NAME)).toBeTruthy()

      const replacement = createBatchableColored('#34363a')
      // 模拟全局 AI 路径 ...userData 展开把旧实例的合批标记带入新实例 userData。
      replacement.userData = { staticBatched: true }
      const outcome = localEngine.replaceSandboxModelVerified(id, replacement, {
        name: '合批测试模型',
        instruction: '把材质颜色改为深灰柏油',
      })
      expect(outcome.ok).toBe(true)
      expect(outcome.status).toBe('success')
      expect(replacement.userData.staticBatched).toBe(true)
      const batchRoot = replacement.getObjectByName(STATIC_BATCH_ROOT_NAME)
      expect(batchRoot).toBeTruthy()
      expect(batchRoot.children).toHaveLength(1)
      expect(batchRoot.children[0].userData.staticBatchSourceCount).toBe(2)
      expect(original.parent).toBeNull()
      expect(localEngine.captureSandboxModelVerificationState(id).spatial.consistent).toBe(true)
    } finally {
      localEngine.dispose()
    }
  })

  it('渲染更新：替换后请求渲染刷新，实际渲染通道收到包含新实例的场景', async () => {
    const localEngine = await createCallbackEngine({})
    try {
      const original = createColoredPartModel({ color: '#a7a295' })
      const id = localEngine.addSandboxModel(original, { name: '渲染测试模型' })
      const beforeCounters = localEngine.getRenderUpdateCounters()
      const replacement = createColoredPartModel({ color: '#34363a' })
      const outcome = localEngine.replaceSandboxModelVerified(id, replacement, {
        name: '渲染测试模型',
        instruction: '把材质颜色改成黑色柏油',
      })
      expect(outcome.ok).toBe(true)
      const afterCounters = localEngine.getRenderUpdateCounters()
      expect(afterCounters.requestCount).toBeGreaterThan(beforeCounters.requestCount)
      const benchmark = window.__campusDebug.benchmark(1)
      expect(benchmark.calls).toBeGreaterThan(0)
      expect(window.__lastRenderedScene).toBeTruthy()
      expect(window.__lastRenderedScene.children.includes(replacement)).toBe(true)
      expect(window.__lastRenderedScene.children.includes(original)).toBe(false)
      expect(localEngine.captureSandboxModelVerificationState(id).render.requestCount)
        .toBeGreaterThan(beforeCounters.requestCount)
    } finally {
      localEngine.dispose()
    }
  })

  it('修改失败回滚：原模型保持可用、无重复实例、空间注册还原、其他模型不受影响', async () => {
    const localEngine = await createCallbackEngine({})
    try {
      const original = createColoredPartModel({ color: '#a7a295', spatial: { colliderSize: 2, withSurface: true } })
      const id = localEngine.addSandboxModel(original, { name: '回滚测试模型', position: { x: 2, y: 0, z: 1 } })
      const other = createColoredPartModel({ color: '#c0392b' })
      const otherId = localEngine.addSandboxModel(other, { name: '其他模型', position: { x: -8, y: 0, z: 5 } })
      localEngine.selectSandboxModel(id)
      const beforeState = localEngine.captureSandboxModelVerificationState(id)
      const replacement = createColoredPartModel({
        color: '#34363a',
        spatial: { colliderSize: 5, withSurface: false },
      })
      const replacementGeometry = replacement.children[0].children[0].geometry
      const disposeSpy = vi.spyOn(replacementGeometry, 'dispose')
      const outcome = localEngine.replaceSandboxModelVerified(id, replacement, {
        name: '回滚测试模型',
        instruction: '调整模型几何形状，改变几何结构',
        beforeState,
      })
      expect(outcome.ok).toBe(false)
      expect(outcome.status).toBe('failed')
      expect(outcome.error).toContain('几何')
      expect(disposeSpy).toHaveBeenCalled()
      expect(replacement.parent).toBeNull()
      expect(localEngine.getSandboxModel(id)).toBe(original)
      expect(localEngine.getSandboxModel(otherId)).toBe(other)
      const afterState = localEngine.captureSandboxModelVerificationState(id)
      expect(afterState.model.geometry.key).toBe(beforeState.model.geometry.key)
      expect(afterState.model.parts.partMaterials).toEqual(beforeState.model.parts.partMaterials)
      expect(afterState.scene.inScene).toBe(true)
      expect(afterState.scene.visibleChain).toBe(true)
      expect(afterState.scene.duplicateModelCount).toBe(1)
      expect(afterState.spatial.consistent).toBe(true)
      expect(afterState.spatial.liveSignature).toBe(beforeState.spatial.liveSignature)
      expect(localEngine.getSandboxModelSpatialState(id).consistent).toBe(true)
      expect(other.children[0].children[0].material.color.getHexString()).toBe('c0392b')
    } finally {
      localEngine.dispose()
    }
  })

  it('旧实例保存的过期参数值不会覆盖新源码默认材质（首次验收失败后按新默认值重试成功）', async () => {
    const localEngine = await createCallbackEngine({})
    try {
      // 复现共享存档中的破损状态：源码默认已是深灰柏油，但实例参数值仍是旧的浅色。
      const darkSource = createTestModelSource({ color: '#3a3d40' })
      const seed = await executeTestSource(darkSource, { parameters: { surfaceColor: '#a7a295' } })
      const id = localEngine.addSandboxModel(seed, { name: '南门大道（西幅）' })
      expect(seed.children[0].children[0].material.color.getHexString()).toBe('a7a295')

      const newSource = createTestModelSource({ color: '#34363a' })
      const outcome = await runGlobalAssistantOperations({
        operations: [{ targetId: id, instruction: '将路面材质改为黑色柏油材质' }],
        engine: localEngine,
        executeSource: executeTestSource,
        requestModification: async () => makeModificationResult(newSource, '#34363a'),
      })
      expect(outcome.results).toHaveLength(1)
      expect(outcome.results[0].status).toBe('success')
      expect(outcome.results[0].success).toBe(true)
      const committed = localEngine.getSandboxModel(id)
      expect(committed.children[0].children[0].material.color.getHexString()).toBe('34363a')
      expect(committed.userData.proceduralModelParameterValues.surfaceColor).toBe('#34363a')
      expect(localEngine.captureSandboxModelVerificationState(id).spatial.consistent).toBe(true)
    } finally {
      localEngine.dispose()
    }
  })

  it('批量执行部分失败/待视觉验收：独立计数、失败回滚、可重试失败项、撤销恢复且通过验收', async () => {
    const localEngine = await createCallbackEngine({})
    try {
      const lightSource = createTestModelSource({ color: '#a7a295' })
      const ids = []
      for (let index = 0; index < 4; index += 1) {
        const seed = await executeTestSource(lightSource, { parameters: { surfaceColor: '#a7a295' } })
        ids.push(localEngine.addSandboxModel(seed, { name: '批量模型 ' + (index + 1), position: { x: index * 6, y: 0, z: 0 } }))
      }
      const beforeStates = Object.fromEntries(ids.map(id => [id, localEngine.captureSandboxModelVerificationState(id)]))
      const originalRefs = ids.map(id => localEngine.getSandboxModel(id))
      let retryFixed = false
      const darkSourceA = createTestModelSource({ color: '#34363a' })
      const darkSourceB = createTestModelSource({ color: '#3a3d40' })
      const largeLightSource = createTestModelSource({ color: '#a7a295', size: 3 })
      const requestModification = async payload => {
        if (payload.targetId === ids[0]) return makeModificationResult(darkSourceA, '#34363a')
        if (payload.targetId === ids[1]) {
          if (!retryFixed) return makeModificationResult(lightSource, '#a7a295', '试图修改但源码未变')
          return makeModificationResult(darkSourceA, '#34363a')
        }
        if (payload.targetId === ids[2]) return makeModificationResult(darkSourceB, '#3a3d40')
        if (payload.targetId === ids[3]) return makeModificationResult(largeLightSource, '#a7a295', '调整整体观感')
        throw new Error('未知目标')
      }
      const operations = [
        { targetId: ids[0], targetName: '批量模型 1', instruction: '将材质改为黑色柏油材质' },
        { targetId: ids[1], targetName: '批量模型 2', instruction: '将材质改为黑色柏油材质' },
        { targetId: ids[2], targetName: '批量模型 3', instruction: '将材质改为黑色柏油材质' },
        { targetId: ids[3], targetName: '批量模型 4', instruction: '让整体看起来更精致自然一些' },
      ]
      const firstBatch = await runGlobalAssistantOperations({
        operations,
        engine: localEngine,
        requestModification,
        executeSource: executeTestSource,
      })
      expect(firstBatch.results.map(item => item.status)).toEqual(['success', 'failed', 'success', 'pending'])
      expect(firstBatch.results.map(item => item.success)).toEqual([true, false, true, false])
      expect(firstBatch.results[1].error).toBeTruthy()
      expect(firstBatch.failedOperations.map(item => item.targetId)).toEqual([ids[1]])
      expect(firstBatch.snapshots.map(item => item.id).sort()).toEqual([ids[0], ids[2], ids[3]].sort())

      // 成功/待视觉项实际生效；失败项已回滚保持原实例与浅色材质。
      expect(localEngine.getSandboxModel(ids[0]).children[0].children[0].material.color.getHexString()).toBe('34363a')
      expect(localEngine.getSandboxModel(ids[2]).children[0].children[0].material.color.getHexString()).toBe('3a3d40')
      expect(localEngine.getSandboxModel(ids[3]).children[0].children[0].geometry.parameters.width).toBe(3)
      expect(localEngine.getSandboxModel(ids[1])).toBe(originalRefs[1])
      expect(localEngine.getSandboxModel(ids[1]).children[0].children[0].material.color.getHexString()).toBe('a7a295')
      expect(firstBatch.results[3].pendingReason).toContain('待视觉验收')

      // 重试失败项：成功后应纳入成功计数并可撤销。
      retryFixed = true
      const retryBatch = await runGlobalAssistantOperations({
        operations: firstBatch.failedOperations,
        engine: localEngine,
        requestModification,
        executeSource: executeTestSource,
      })
      expect(retryBatch.results).toHaveLength(1)
      expect(retryBatch.results[0].status).toBe('success')
      expect(retryBatch.failedOperations).toHaveLength(0)
      expect(localEngine.getSandboxModel(ids[1]).children[0].children[0].material.color.getHexString()).toBe('34363a')

      // 撤销所有已应用项（成功 3 + 待视觉 1）并逐项通过恢复验收。
      const undo = await undoGlobalAssistantSnapshots({
        snapshots: [...firstBatch.snapshots, ...retryBatch.snapshots],
        engine: localEngine,
        executeSource: executeTestSource,
      })
      expect(undo.results.every(item => item.status === 'success')).toBe(true)
      expect(undo.failedSnapshots).toEqual([])
      for (const id of ids) {
        const restored = localEngine.getSandboxModel(id)
        expect(restored).toBeTruthy()
        expect(restored.children[0].children[0].material.color.getHexString()).toBe('a7a295')
        expect(restored.children[0].children[0].geometry.parameters.width).toBe(2)
        const state = localEngine.captureSandboxModelVerificationState(id)
        expect(state.model.geometry.key).toBe(beforeStates[id].model.geometry.key)
        expect(state.model.parts.partMaterials).toEqual(beforeStates[id].model.parts.partMaterials)
        expect(state.spatial.consistent).toBe(true)
      }
    } finally {
      localEngine.dispose()
    }
  })
})

describe('模型资产库 + 场景实例（campus-assets 模式）', () => {
  it('参考校园迁移为去重资产实例后，首页/编辑台可从资产重建、编辑且不互相影响', async () => {
    window.location.search = '?motion-probe=1'
    const referenceEngine = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      {},
      {
        sceneType: 'campus-reference',
        isometricRpg: true,
        viewMode: '3d',
        featureCollection: getReferenceCampusV2TestCollection(),
        sandboxFeatures: true,
      },
    )
    await referenceEngine.init()
    const migratedSnapshotEntries = referenceEngine.getSandboxModels().map(item => {
      const serialized = referenceEngine.serializeSandboxModel(item.id)
      return {
        id: item.id,
        name: item.name,
        object: serialized.object,
        ...(serialized.referenceModel ? { referenceModel: serialized.referenceModel } : {}),
      }
    })
    const legacySnapshot = {
      version: 4,
      sceneType: 'campus-reference',
      world: referenceEngine.getSandboxWorldState(),
      savedAt: '2026-12-20T00:00:00.000Z',
      environment: {
        time: 14, weather: 'clear', weatherIntensity: 50, wind: 20,
        windDirection: { x: 1, z: 0 }, artificialLightingEnabled: true,
      },
      selectedModelId: null,
      models: migratedSnapshotEntries,
      referenceCampusEditableBuildings: true,
      referenceFeatureOverrides: referenceEngine.getReferenceFeatureOverrides(),
    }
    const collection = getReferenceCampusV2TestCollection()
    const migrated = migrationLib.migrateSnapshotToModelAssets({ referenceDataset: collection, snapshot: legacySnapshot })
    expect(migrated.alreadyMigrated).toBe(false)
    expect(migrated.warnings).toEqual([])
    expect(migrated.stats.instanceCount).toBe(migratedSnapshotEntries.length)
    expect(migrated.stats.treeInstances).toBe(3)
    // 合成 fixture 三棵树分别为阔叶/常绿/花树（3 个品种各一份树资产）。
    expect(migrated.stats.treeAssetCount).toBe(3)
    expect(migrated.stats.assetCount).toBeLessThanOrEqual(migrated.stats.instanceCount)

    const assetEngine = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      {},
      {
        sceneType: 'campus-assets',
        isometricRpg: true,
        viewMode: '3d',
        sandboxFeatures: true,
        campusScene: resolveCampusSceneContext(migrated.snapshot),
        campusFeatureInfoById: featureInfoIndexFromAssetSnapshot(migrated.snapshot),
      },
    )
    try {
      await assetEngine.init()
      const restored = await restoreAssetSnapshotIntoEngine(assetEngine, migrated.snapshot, {
        assets: migrated.assets,
      })
      expect(restored.failures).toEqual([])
      expect(restored.missingAssets).toEqual([])
      expect(restored.restored).toBe(migratedSnapshotEntries.length)
      expect(assetEngine.getSandboxModels().length).toBe(migratedSnapshotEntries.length)
      expect(assetEngine.getSandboxModels().length).toBe(referenceEngine.getSandboxModels().length)

      // 逐实例比较：位置保持一致；建筑/道路/水体/树可通过资产配方还原几何与碰撞。
      const originalById = new Map(referenceEngine.getSandboxModels().map(item => [item.id, item]))
      const assetModels = assetEngine.getSandboxModels()
      for (const item of assetModels) {
        const original = referenceEngine.getSandboxModel(item.id)
        const current = assetEngine.getSandboxModel(item.id)
        expect(current, item.id).toBeTruthy()
        expect(originalById.has(item.id), item.id).toBe(true)
        expect(current.position.x, item.id).toBeCloseTo(original.position.x, 2)
        expect(current.position.z, item.id).toBeCloseTo(original.position.z, 2)
        const entry = migrated.snapshot.models.find(model => String(model.id) === String(item.id))
        expect(entry.assetRef, item.id).toBeTruthy()
        expect(current.userData.assetInstance, item.id).toBe(true)
        expect(current.userData.assetRef.assetId, item.id).toBe(entry.assetRef.assetId)
      }

      // 建筑：碰撞/可编辑源码/AI 蓝图几何与原参考建筑一致。
      const buildingId = 'ref_bld-museum'
      const building = assetEngine.getSandboxModel(buildingId)
      expect(building.userData.proceduralModelSource).toContain('createModel')
      expect(building.userData.sandboxFootprintPolygon?.points?.length).toBeGreaterThanOrEqual(4)
      const assetGeometry = assetEngine.getReferenceFeatureGeometry('bld-museum')
      const originalGeometry = referenceEngine.getReferenceFeatureGeometry('bld-museum')
      expect(assetGeometry).toBeTruthy()
      expect(assetGeometry.size.width).toBeCloseTo(originalGeometry.size.width, 1)
      expect(assetGeometry.size.depth).toBeCloseTo(originalGeometry.size.depth, 1)
      expect(assetGeometry.footprintLocal.length).toBe(originalGeometry.footprintLocal.length)
      expect(assetEngine.getReferenceFeatureBuildingSource('bld-museum')?.source).toContain('createModel')
      expect(assetEngine.getReferenceFeatureGeometry('bld-museum').featureInfo).toMatchObject({ featureId: 'bld-museum', name: '示例博物馆' })
      expect(assetEngine.getSandboxModelSpatialState(buildingId).consistent).toBe(true)

      // 道路：保留折线端点编辑元数据与路面支撑面。
      const roadId = 'ref_road-test-arterial'
      const road = assetEngine.getSandboxModel(roadId)
      expect(road.userData.proceduralRoad).toMatchObject({ version: 4, objectType: 'asphalt-road' })
      expect(assetEngine.getSandboxModelSpatialState(roadId).consistent).toBe(true)

      // 水体：保留多边形碰撞声明（含岛洞）。
      const waterId = 'ref_water-example-lake'
      const water = assetEngine.getSandboxModel(waterId)
      expect(water.userData.proceduralModelCapabilityManifest?.capabilities?.spatial?.polygonColliders?.length).toBe(1)

      // 树：共享 InstancedMesh 代理批渲染；树资产按品种/树形归一化，实例保留 scale 与颜色覆盖。
      const tree1 = assetEngine.getSandboxModel('ref_tree-0001')
      const tree2 = assetEngine.getSandboxModel('ref_tree-0002')
      const tree3 = assetEngine.getSandboxModel('ref_tree-0003')
      expect(tree1.userData.referenceTreeProxy).toBe(true)
      expect(tree1.userData.assetRef.assetId).not.toBe(tree2.userData.assetRef.assetId)
      const snapshotTree1 = migrated.snapshot.models.find(model => model.id === 'ref_tree-0001')
      expect(tree1.scale.x).toBeCloseTo(snapshotTree1.object.scale[0], 4)
      expect(tree1.scale.y).toBeCloseTo(snapshotTree1.object.scale[1], 4)
      const tree1Feature = collection.features.find(feature => feature.id === 'tree-0001')
      const tree1Recipe = migrationLib.buildTreeRecipeForFeature(
        tree1Feature,
        { featureId: 'tree-0001', featureType: 'object', objectType: 'tree', typeLabel: '树木 · 阔叶树' },
        { transform: migrationLib.createReferenceTransform(collection), index: 0 },
      )
      expect(snapshotTree1.overrides.appearance.crownColor).toBe(tree1Recipe.appearance.crownColor)
      expect(tree1.userData.referenceTreeRecipe.crownColor).toBe(tree1Recipe.appearance.crownColor)
      const collisionState = assetEngine.getSandboxModelSpatialState('ref_tree-0001')
      expect(collisionState.consistent).toBe(true)
      const treeCollider = tree1.userData.proceduralModelCapabilityManifest.capabilities.spatial.colliders[0]
      expect(treeCollider.center.y * tree1.scale.y).toBeCloseTo(tree1.scale.y / 2, 3)
      expect(treeCollider.size.x * tree1.scale.x).toBeCloseTo(treeCollider.size.z * tree1.scale.z, 5)

      // 点击参考要素 ID 可直接选中对应资产实例。
      expect(assetEngine.selectObject('bld-museum')).toBe(true)
      expect(assetEngine.getSandboxModel('ref_bld-museum')).toBeTruthy()
      expect(assetEngine.getSandboxModel('ref_bld-museum').userData.referenceFeatureId).toBe('bld-museum')

      // 移动实例：仍保持轻量 assetRef 条目，不改共享资产、不影响其他实例。
      expect(assetEngine.setSandboxModelTransform(buildingId, { position: { x: building.position.x + 5, y: 0, z: building.position.z } })).toBe(true)
      const movedSerialized = assetEngine.serializeSandboxModel(buildingId)
      expect(movedSerialized.assetRef?.assetId).toBe(migrated.snapshot.models.find(model => model.id === buildingId).assetRef.assetId)
      expect(movedSerialized.overrides?.object).toBeUndefined()
      expect(movedSerialized.object.position[0]).toBeCloseTo(building.position.x, 4)
      expect(assetEngine.setSandboxModelTransform(buildingId, { position: { x: building.position.x - 5, y: 0, z: building.position.z } })).toBe(true)

      // 物化树代理：得到真实网格，但仍保持轻量 assetRef 快照与正确实例缩放。
      const materialized = assetEngine.materializeReferenceAutoModel('ref_tree-0002')
      expect(materialized.materialized).toBe(true)
      expect(materialized.model.userData.referenceTreeProxy).toBeUndefined()
      expect(materialized.model.userData.assetInstance).toBe(true)
      expect(materialized.model.scale.x).toBeCloseTo(tree2.scale.x, 4)
      expect(new THREE.Box3().setFromObject(materialized.model).isEmpty()).toBe(false)
      const materializedSerialized = assetEngine.serializeSandboxModel('ref_tree-0002')
      expect(materializedSerialized.assetRef?.assetId).toBe(tree2.userData.assetRef.assetId)
      expect(materializedSerialized.overrides?.object).toBeUndefined()

      // 复制实例：共享同一 assetRef，生成新的独立轻量实例。
      const copyId = assetEngine.duplicateSandboxModel('ref_tree-0003')
      expect(copyId).toBeTruthy()
      const copy = assetEngine.getSandboxModel(copyId)
      expect(copy.userData.assetInstance).toBe(true)
      const copySerialized = assetEngine.serializeSandboxModel(copyId)
      expect(copySerialized.assetRef?.assetId).toBe(tree3.userData.assetRef.assetId)
      expect(copySerialized.overrides?.object).toBeUndefined()

      // 实例级覆盖：替换其中一棵树为独立模型，仅该实例保存 override，不影响共享资产、副本与其他实例。
      const replacedTree = new THREE.Group()
      replacedTree.name = '自定义树'
      replacedTree.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial({ color: '#123456' })))
      replacedTree.position.copy(tree3.position)
      replacedTree.userData = {
        proceduralModelCapabilityManifest: { version: 1, parameters: [], capabilities: { spatial: { colliders: [] } } },
      }
      const replaced = assetEngine.replaceSandboxModelVerified('ref_tree-0003', replacedTree, {
        name: '自定义树（实例覆盖）',
        verificationMode: 'sync-only',
      })
      expect(replaced.ok).toBe(true)
      const overriddenSerialized = assetEngine.serializeSandboxModel('ref_tree-0003')
      expect(overriddenSerialized.assetRef?.assetId).toBe(tree3.userData.assetRef.assetId)
      expect(overriddenSerialized.overrides?.object).toBeTruthy()
      const siblingSerialized = assetEngine.serializeSandboxModel(copyId)
      expect(siblingSerialized.overrides?.object).toBeUndefined()
      expect(siblingSerialized.assetRef?.assetId).toBe(overriddenSerialized.assetRef.assetId)

      // AI 优化替换建筑：保留同实例 ID/assetRef，几何以实例 override 保存；几何/蓝图接口持续可用。
      const museumBefore = assetEngine.getSandboxModel(buildingId)
      const optimized = new THREE.Group()
      optimized.name = 'AI 优化博物馆'
      optimized.add(new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshStandardMaterial({ color: '#abcdef' })))
      optimized.userData = {
        proceduralModelCapabilityManifest: { version: 1, parameters: [], capabilities: { spatial: { colliders: [] } } },
      }
      const attached = assetEngine.attachModelToReferenceFeature('bld-museum', optimized, {
        mode: 'ai',
        align: true,
        name: '示例博物馆（AI 优化）',
        featureName: '示例博物馆',
      })
      expect(attached.id).toBe(buildingId)
      const optimizedModel = assetEngine.getSandboxModel(buildingId)
      expect(optimizedModel.name).toBe('示例博物馆（AI 优化）')
      expect(optimizedModel.userData.assetRef.assetId).toBe(museumBefore.userData.assetRef.assetId)
      expect(optimizedModel.position.x).toBeCloseTo(museumBefore.position.x, 2)
      expect(assetEngine.serializeSandboxModel(buildingId).overrides?.object).toBeTruthy()

      // 快照读写：新格式仅保存 assetRef/transform/覆盖 + 冻结资产清单，体积小于旧格式。
      const newSnapshot = buildAssetBackedSnapshot({
        world: assetEngine.getSandboxWorldState(),
        environment: legacySnapshot.environment,
        models: collectAssetSnapshotEntries(assetEngine),
        campusScene: migrated.snapshot.campusScene,
        savedAt: '2026-12-21T00:00:00.000Z',
      })
      expect(newSnapshot.assetFormatVersion).toBe(1)
      expect(newSnapshot.version).toBe(5)
      expect(newSnapshot.models.every(model => model.assetRef || model.sandboxGlb)).toBe(true)
      expect(newSnapshot.assets.length).toBeGreaterThan(0)
      const referencedIds = new Set(newSnapshot.models.filter(model => model.assetRef).map(model => model.assetRef.assetId))
      expect(newSnapshot.assets.every(asset => referencedIds.has(asset.assetId))).toBe(true)
      const newBytes = Buffer.byteLength(JSON.stringify(newSnapshot), 'utf8')
      const oldBytes = Buffer.byteLength(JSON.stringify(legacySnapshot), 'utf8')
      expect(newBytes).toBeLessThan(25 * 1024 * 1024)
      // 测试 fixture 较小，这里比较的是「不内嵌完整模型几何」而不是绝对压缩比。
      expect(JSON.stringify(newSnapshot)).not.toContain('proceduralModelSource')
      expect(newBytes).toBeLessThan(oldBytes + 400 * 1024)

      // 二次恢复幂等：从新格式快照 + 资产库重建同等数量实例。
      const secondEngine = createCampusEngine(
        { clientWidth: 800, clientHeight: 600, appendChild() {} },
        {},
        {
          sceneType: 'campus-assets',
          isometricRpg: true,
          viewMode: '3d',
          sandboxFeatures: true,
          campusScene: resolveCampusSceneContext(newSnapshot),
          campusFeatureInfoById: featureInfoIndexFromAssetSnapshot(newSnapshot),
        },
      )
      try {
        await secondEngine.init()
        const assetMap = new Map(migrated.assets.map(asset => [asset.assetId, asset]))
        const secondRestored = await restoreAssetSnapshotIntoEngine(secondEngine, newSnapshot, { assets: assetMap })
        expect(secondRestored.failures).toEqual([])
        expect(secondRestored.restored).toBe(newSnapshot.models.length)
        expect(secondEngine.getSandboxModels().length).toBe(newSnapshot.models.length)
        const overriddenTree = secondEngine.getSandboxModel('ref_tree-0003')
        expect(overriddenTree.name).toBe('自定义树（实例覆盖）')
        expect(overriddenTree.userData.assetInstanceOverride).toBe(true)
        expect(overriddenTree.userData.assetRef.assetId).toBe(tree3.userData.assetRef.assetId)
        const optimizedBuilding = secondEngine.getSandboxModel(buildingId)
        expect(optimizedBuilding.name).toBe('示例博物馆（AI 优化）')
        expect(optimizedBuilding.userData.assetRef.assetId).toBe(museumBefore.userData.assetRef.assetId)
        const restoredCopy = secondEngine.getSandboxModel(copyId)
        expect(restoredCopy).toBeTruthy()
        expect(restoredCopy.userData.assetRef.assetId).toBe(tree3.userData.assetRef.assetId)
        expect(restoredCopy.userData.referenceTreeProxy).toBe(true)
        expect(restoredCopy.userData.referenceTreeRecipe.crownColor).toBe(migrationLib.buildTreeRecipeForFeature(
          collection.features.find(feature => feature.id === 'tree-0003'),
          { featureId: 'tree-0003', featureType: 'object', objectType: 'tree' },
          { transform: migrationLib.createReferenceTransform(collection), index: 2 },
        ).appearance.crownColor)
      } finally {
        secondEngine.dispose()
      }
    } finally {
      assetEngine.dispose()
      referenceEngine.dispose()
    }
  })
})

describe('真实参考数据配方本地一致性校验', () => {
  const REAL_DATASET_PATH = 'E:/workspace/worldweave/server/.private-data/reference-campus-v2.json'
  const REAL_SNAPSHOT_PATH = 'E:/workspace/worldweave/server/uploads/homepage-snapshots/__published__.json'
  const runIt = existsSync(REAL_DATASET_PATH) && existsSync(REAL_SNAPSHOT_PATH) ? it : it.skip
  runIt('迁移脚本推导的 recipe 与前端引擎原配方一致', async () => {
    const dataset = JSON.parse(readFileSync(REAL_DATASET_PATH, 'utf8'))
    const snapshot = JSON.parse(readFileSync(REAL_SNAPSHOT_PATH, 'utf8'))
    const oldById = new Map(snapshot.models.map(model => [String(model.id), model]))
    const transform = migrationLib.createReferenceTransform(dataset)
    const referenceEngine = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      {},
      { sceneType: 'campus-reference', isometricRpg: true, viewMode: '3d', featureCollection: dataset, sandboxFeatures: true },
    )
    await referenceEngine.init()
    const issues = []
    const pushIssue = (kind, id, detail) => { if (issues.length < 40) issues.push({ kind, id, detail }) }
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    let buildingIndex = 0
    let objectIndex = 0
    try {
      for (const feature of dataset.features) {
        const info = migrationLib.createCompactFeatureInfo(feature, dataset.metadata)
        if (!info) continue
        const props = feature.properties || {}
        const isObject = feature.geometry?.type === 'Point' && !['gate', 'poi'].includes(props.featureType)
        const index = isObject ? objectIndex : (props.featureType === 'building' ? buildingIndex : 0)
        if (isObject) objectIndex += 1
        if (props.featureType === 'building') buildingIndex += 1
        const modelId = 'ref_' + feature.id
        const old = oldById.get(modelId)
        const position = old?.object?.position || old?.object?.object?.position || [0, 0, 0]
        if (props.featureType === 'building') {
          const source = referenceEngine.getReferenceFeatureBuildingSource(feature.id)
          if (!source) { pushIssue('building', feature.id, 'no engine source'); continue }
          const actual = migrationLib.buildBuildingRecipeForFeature(feature, info, {
            origin: { x: position[0], z: position[2] }, index, collectionMetadata: dataset.metadata,
          })
          const e = source.recipe
          const a = actual.recipe
          for (const key of ['template', 'height', 'floors', 'roofStyle', 'roofRise', 'roofGlass', 'wallRoughness', 'wallMetalness', 'roofRoughness', 'roofMetalness', 'windowDensity', 'windowWidthRatio', 'metricWindowHeightRatio', 'doorWidth', 'entranceEdgeIndex', 'buildingBaseY', 'foundationY', 'hasFootprintShape', 'width', 'depth']) {
            if (typeof e[key] === 'number' || typeof a[key] === 'number') {
              if (Math.abs(Number(e[key]) - Number(a[key])) > 1e-4) pushIssue('building', feature.id, key + ': ' + JSON.stringify(e[key]) + ' != ' + JSON.stringify(a[key]))
            } else if (e[key] !== a[key]) pushIssue('building', feature.id, key + ': ' + JSON.stringify(e[key]) + ' != ' + JSON.stringify(a[key]))
          }
          for (const key of ['wall', 'roof', 'window', 'trim', 'door', 'roofDark', 'stone', 'stoneLight']) {
            if (e.colors?.[key] !== a.colors?.[key]) pushIssue('building', feature.id, 'colors.' + key + ': ' + e.colors?.[key] + ' != ' + a.colors?.[key])
          }
          if (e.footprint?.length !== a.footprint?.length) pushIssue('building', feature.id, 'footprint length ' + e.footprint?.length + ' != ' + a.footprint?.length)
          else e.footprint.forEach((point, i) => {
            if (Math.abs(point.x - a.footprint[i].x) > 1e-3 || Math.abs(point.y - a.footprint[i].y) > 1e-3) pushIssue('building', feature.id, 'footprint[' + i + '] ' + JSON.stringify(point) + ' != ' + JSON.stringify(a.footprint[i]))
          })
          const expectedEntrance = referenceEngine.getSandboxModel(modelId)?.userData?.indoorEntrance || null
          if (expectedEntrance) {
            if (!actual.indoorEntrance) pushIssue('building', feature.id, 'missing indoorEntrance')
            else if (Math.abs(expectedEntrance.x - actual.indoorEntrance.x) > 0.02 || Math.abs(expectedEntrance.z - actual.indoorEntrance.z) > 0.02 || expectedEntrance.edgeIndex !== actual.indoorEntrance.edgeIndex) {
              pushIssue('building', feature.id, 'indoorEntrance ' + JSON.stringify(expectedEntrance) + ' != ' + JSON.stringify(actual.indoorEntrance))
            }
          }
        } else if (props.featureType === 'road' || ['water', 'green', 'sports', 'plaza'].includes(props.featureType)) {
          const expected = buildReferenceSceneFeatureRecipe(feature, info, {
            transform, center: { x: position[0], z: position[2] }, index,
          })
          const actual = migrationLib.buildRecipeForFeature(feature, info, {
            origin: { x: position[0], z: position[2] }, index, transform, collectionMetadata: dataset.metadata,
          })
          if (!actual) { pushIssue('scene', feature.id, 'no recipe'); continue }
          for (const key of Object.keys(expected)) {
            if (key === 'featureId' || key === 'name') continue
            if (key === 'samples' || key === 'controlPoints' || key === 'footprint' || key === 'polygon' || key === 'holes') {
              if (!same(expected[key], actual.recipe[key])) {
                const lenOk = Array.isArray(expected[key]) && expected[key].length === actual.recipe[key]?.length
                if (!lenOk) pushIssue(props.featureType, feature.id, key + ' length ' + expected[key]?.length + ' != ' + actual.recipe[key]?.length)
                else {
                  const diff = expected[key].findIndex((pt, i) => Math.abs(Number(pt.x) - Number(actual.recipe[key][i].x)) > 0.01 || Math.abs(Number(pt.z) - Number(actual.recipe[key][i].z)) > 0.01)
                  if (diff >= 0) pushIssue(props.featureType, feature.id, key + '[' + diff + '] ' + JSON.stringify(expected[key][diff]) + ' != ' + JSON.stringify(actual.recipe[key][diff]))
                }
              }
            } else if (!same(expected[key], actual.recipe[key])) {
              pushIssue(props.featureType, feature.id, key + ': ' + JSON.stringify(expected[key]) + ' != ' + JSON.stringify(actual.recipe[key]))
            }
          }
        } else if (props.objectType === 'tree') {
          const expected = buildReferenceSceneFeatureRecipe(feature, info, {
            transform, center: { x: position[0], z: position[2] }, index,
          })
          const actual = migrationLib.buildRecipeForFeature(feature, info, {
            origin: { x: position[0], z: position[2] }, index, transform, collectionMetadata: dataset.metadata,
          })
          if (!actual) { pushIssue('tree', feature.id, 'no recipe'); continue }
          if (actual.recipe.variant !== expected.variant) pushIssue('tree', feature.id, 'variant ' + expected.variant + ' != ' + actual.recipe.variant)
          if (actual.recipe.treeType !== expected.treeType) pushIssue('tree', feature.id, 'treeType')
          if (actual.appearance.crownColor !== expected.crownColor) pushIssue('tree', feature.id, 'crownColor ' + expected.crownColor + ' != ' + actual.appearance.crownColor)
          if (Math.abs(actual.transform.scale[0] - expected.crownRadiusM) > 0.01 || Math.abs(actual.transform.scale[1] - expected.heightM) > 0.01) pushIssue('tree', feature.id, 'scale ' + actual.transform.scale + ' vs ' + [expected.crownRadiusM, expected.heightM])
        }
      }
    } finally {
      referenceEngine.dispose()
    }
    // 本地私有数据缺失时上面的测试在 CI 中自动跳过；存在时要求逐项一致。
    expect(issues).toEqual([])
  }, 120000)
})

describe('全局 AI 管理助手 + 模型资产实例（真实引擎）', () => {
  it('全局 AI 动作接入真实引擎 campus-assets：引用资产批量放置/变换/复制/删除、快照资产引用与整批撤销', async () => {
    window.location.search = '?motion-probe=1'
    clearGlobalAssistantAssetCache()
    const hash = '9'.repeat(64)
    const group = new THREE.Group()
    group.name = '围墙墙段'
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(6, 2.5, 0.36),
      new THREE.MeshStandardMaterial({ color: '#c9bfa8' }),
    )
    mesh.name = '墙体'
    mesh.position.y = 1.25
    group.add(mesh)
    group.userData = {
      proceduralModelCapabilityManifest: { version: 1, parameters: [], capabilities: { spatial: { colliders: [] } } },
    }
    const asset = {
      assetId: 'sma_' + hash,
      assetType: 'serialized',
      schemaVersion: 1,
      version: 1,
      hash,
      byteSize: 4096,
      payload: { schemaVersion: 1, object: JSON.parse(JSON.stringify(group.toJSON())) },
      metadata: { name: '围墙墙段', category: 'wall', typeLabel: '围墙' },
    }
    const snapshot = {
      version: 5,
      assetFormatVersion: 1,
      sceneType: 'campus-reference',
      world: {
        version: 1,
        chunkSize: { width: 320, depth: 337 },
        chunks: [{ x: 0, z: 0 }],
        bounds: { minX: -800, maxX: 800, minZ: -505, maxZ: 505 },
      },
      assets: [{ assetId: asset.assetId, hash, version: 1, assetType: 'serialized' }],
      models: [],
      campusScene: {
        contentBounds: { minX: -800, maxX: 800, minZ: -505, maxZ: 505 },
        walkableBounds: { minX: -823, maxX: 823, minZ: -528, maxZ: 528 },
        spawn: { x: 0, z: 0 },
      },
    }
    const localEngine = createCampusEngine(
      { clientWidth: 800, clientHeight: 600, appendChild() {} },
      {},
      {
        sceneType: 'campus-assets',
        isometricRpg: true,
        viewMode: '3d',
        sandboxFeatures: true,
        campusScene: resolveCampusSceneContext(snapshot),
        campusFeatureInfoById: new Map(),
      },
    )
    try {
      await localEngine.init()
      const restored = await restoreAssetSnapshotIntoEngine(localEngine, snapshot, { assets: [asset] })
      expect(restored.failures).toEqual([])
      const assetLoader = async id => {
        if (id !== asset.assetId) throw new Error('missing asset')
        return asset
      }

      // 放置：沿路径批量创建资产实例（真实 addSandboxModel + 空间注册）
      const placed = await executeGlobalAssistantOperation({
        id: 'place-1',
        action: 'place_instances',
        params: {
          assetId: asset.assetId,
          paths: [{ points: [{ x: -30, z: 0 }, { x: 30, z: 0 }], spacing: 10, offset: 4 }],
          namePrefix: '围墙',
        },
      }, { engine: localEngine, assetLoader })
      expect(placed.result).toMatchObject({ success: true, count: 7, action: 'place_instances' })
      const createdIds = placed.result.createdIds
      expect(createdIds).toHaveLength(7)
      for (const [index, id] of createdIds.entries()) {
        const model = localEngine.getSandboxModel(id)
        expect(model).toBeTruthy()
        expect(model.name).toBe('围墙 ' + (index + 1))
        expect(model.position.x).toBeCloseTo(-30 + index * 10, 3)
        expect(model.position.z).toBeCloseTo(4, 3)
        expect(model.userData.assetInstance).toBe(true)
        expect(model.userData.assetRef).toMatchObject({ assetId: asset.assetId, hash, version: 1 })
        const spatial = localEngine.getSandboxModelSpatialState(id)
        expect(spatial.consistent, id).toBe(true)
        const serialized = localEngine.serializeSandboxModel(id)
        expect(serialized.assetRef).toMatchObject({ assetId: asset.assetId, hash })
        expect(serialized.overrides?.object).toBeUndefined()
      }
      // 保存条目：新实例引用资产，冻结资产清单包含该资产
      const entriesAfterPlace = collectAssetSnapshotEntries(localEngine)
      expect(entriesAfterPlace.filter(entry => createdIds.includes(String(entry.id))).every(entry => entry.assetRef?.assetId === asset.assetId)).toBe(true)
      const snapshotAfterPlace = buildAssetBackedSnapshot({
        world: localEngine.getSandboxWorldState(),
        environment: { time: 14, weather: 'clear' },
        models: entriesAfterPlace,
        campusScene: resolveCampusSceneContext(snapshot),
        savedAt: '2026-12-23T00:00:00.000Z',
      })
      expect(snapshotAfterPlace.assets).toEqual([{ assetId: asset.assetId, hash, version: 1, assetType: 'serialized' }])
      expect(snapshotAfterPlace.models.filter(item => createdIds.includes(String(item.id)))).toHaveLength(7)

      // 变换：走 setSandboxModelTransform，位置/空间注册同步，撤销恢复
      const moved = await executeGlobalAssistantOperation({
        id: 'move-1',
        action: 'transform_instances',
        target: { ids: createdIds.slice(0, 2) },
        params: { offset: { x: 0, y: 0, z: 5 }, rotYDelta: Math.PI / 2 },
      }, { engine: localEngine })
      expect(moved.result).toMatchObject({ success: true, count: 2 })
      expect(localEngine.getSandboxModel(createdIds[0]).position.z).toBeCloseTo(9, 3)
      expect(localEngine.getSandboxModel(createdIds[0]).rotation.y).toBeCloseTo(Math.PI / 2, 5)
      expect(localEngine.getSandboxModelSpatialState(createdIds[0]).consistent).toBe(true)
      const undoMove = await undoGlobalAssistantSnapshots({ snapshots: [moved.snapshot], engine: localEngine })
      expect(undoMove.failedSnapshots).toEqual([])
      expect(localEngine.getSandboxModel(createdIds[0]).position.z).toBeCloseTo(4, 3)
      expect(localEngine.getSandboxModel(createdIds[0]).rotation.y).toBeCloseTo(0, 5)

      // 复制：共享 assetRef、独立变换，撤销移除副本
      const dup = await executeGlobalAssistantOperation({
        id: 'dup-1',
        action: 'duplicate_instances',
        target: { ids: [createdIds[0]] },
        params: { count: 2, offset: { x: 0, y: 0, z: 10 } },
      }, { engine: localEngine })
      expect(dup.result).toMatchObject({ success: true, count: 2 })
      const copyIds = dup.result.createdIds
      expect(localEngine.getSandboxModels().length).toBe(9)
      expect(localEngine.getSandboxModel(copyIds[0]).position.z).toBeCloseTo(14, 3)
      expect(localEngine.serializeSandboxModel(copyIds[0]).assetRef).toMatchObject({ assetId: asset.assetId, hash })
      expect(localEngine.getSandboxModelSpatialState(copyIds[0]).consistent).toBe(true)
      const undoDup = await undoGlobalAssistantSnapshots({ snapshots: [dup.snapshot], engine: localEngine })
      expect(undoDup.failedSnapshots).toEqual([])
      expect(localEngine.getSandboxModels().length).toBe(7)
      expect(localEngine.getSandboxModel(copyIds[0])).toBeNull()

      // 删除：只删实例，共享资产仍可读取；撤销恢复原 ID/位置/assetRef
      const del = await executeGlobalAssistantOperation({
        id: 'del-1',
        action: 'delete_instances',
        target: { ids: [createdIds[2]] },
      }, { engine: localEngine, assetLoader })
      expect(del.result).toMatchObject({ success: true, count: 1 })
      expect(localEngine.getSandboxModel(createdIds[2])).toBeNull()
      expect(localEngine.getSandboxModels().length).toBe(6)
      const undoDel = await undoGlobalAssistantSnapshots({ snapshots: [del.snapshot], engine: localEngine, assetLoader })
      expect(undoDel.failedSnapshots).toEqual([])
      const restoredModel = localEngine.getSandboxModel(createdIds[2])
      expect(restoredModel).toBeTruthy()
      expect(restoredModel.position.x).toBeCloseTo(-10, 3)
      expect(restoredModel.position.z).toBeCloseTo(4, 3)
      expect(restoredModel.userData.assetRef).toMatchObject({ assetId: asset.assetId, hash })
      expect(localEngine.getSandboxModels().length).toBe(7)

      // 撤销放置整批：全部新实例移除
      const undoPlace = await undoGlobalAssistantSnapshots({ snapshots: [placed.snapshot], engine: localEngine })
      expect(undoPlace.failedSnapshots).toEqual([])
      expect(localEngine.getSandboxModels().length).toBe(0)
    } finally {
      localEngine.dispose()
    }
  }, 60000)
})

describe('全局 AI 道路动作 + 真实引擎（create_road / update_road）', () => {
  it('create_road 生成可编辑折线道路并自动重建路口；update_road 改宽/平滑后可撤销；闭合环路可端点编辑', async () => {
    const sceneBounds = { minX: -60, maxX: 60, minZ: -30, maxZ: 30 }
    const spy = vi.spyOn(THREE.Scene.prototype, 'add')
    const existingId = engine.addSandboxModel(createRoad(20), { position: { x: 0, y: 0.04, z: 0 } })
    expect(existingId).toBeTruthy()

    const created = await executeGlobalAssistantOperation({
      id: 'road-1',
      action: 'create_road',
      params: {
        roadType: 'asphalt-road',
        name: 'AI 弯道',
        points: [{ x: 0, z: -20 }, { x: 2, z: 0 }, { x: 0, z: 20 }],
        widths: [5, 7, 5],
      },
    }, { engine, sceneBounds, sceneObjects: [] })
    expect(created.result).toMatchObject({
      action: 'create_road',
      success: true,
      roadType: 'asphalt-road',
      controlPoints: 3,
      widthRange: { min: 5, max: 7 },
    })
    const roadId = created.result.createdIds[0]
    const road = engine.getSandboxModel(roadId)
    expect(road).toBeTruthy()
    expect(road.name).toBe('AI 弯道')
    expect(isPolylineRoadModel(road)).toBe(true)
    expect(road.userData.proceduralRoad).toMatchObject({ version: 4, objectType: 'asphalt-road' })
    expect(road.userData.builtinAssetRef).toEqual({ category: 'road', objectType: 'asphalt-road' })
    expect(engine.getSandboxModelSpatialState(roadId).consistent).toBe(true)
    expect(getRoadStations(road).map(station => Number(station.hw.toFixed(5)))).toEqual([2.5, 3.5, 2.5])
    // 与既有道路相交：自动生成路口拼接面
    const junctionGroup = spy.mock.calls.map(call => call[0]).find(object => object?.name === 'sandbox-road-junctions')
    spy.mockRestore()
    expect(junctionGroup).toBeTruthy()
    expect(junctionGroup.children.length).toBeGreaterThan(0)

    // 选中后可直接进入「道路端点」模式，边缘手柄与路缘站位数一致
    engine.selectSandboxModel(roadId)
    const { ok, editor } = enterRoadEndpointMode()
    expect(ok).toBe(true)
    expect(getEditorHandles(editor)).toHaveLength(6)
    engine.setSandboxTransformMode('browse')

    // 存档序列化往返保留道路元数据
    const serialized = engine.serializeSandboxModel(roadId)
    const restored = new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(serialized)))
    expect(isPolylineRoadModel(restored)).toBe(true)
    expect(restored.userData.proceduralRoad.points).toHaveLength(3)

    // update_road：加宽 + 平滑重采样，ID 不变、路口重建、撤销恢复原控制点与宽度
    const updated = await executeGlobalAssistantOperation({
      id: 'road-2',
      action: 'update_road',
      target: { ids: [roadId] },
      params: { widths: [6, 8, 6], smooth: true, resampleSpacing: 15 },
    }, { engine, sceneBounds, sceneObjects: [] })
    expect(updated.result).toMatchObject({ action: 'update_road', success: true, targetId: roadId, roadId })
    expect(updated.result.controlPoints).toBeGreaterThan(3)
    expect(updated.result.widthRange.max).toBeCloseTo(8, 1)
    const updatedModel = engine.getSandboxModel(roadId)
    expect(updatedModel).toBeTruthy()
    expect(updatedModel.name).toBe('AI 弯道')
    expect(isPolylineRoadModel(updatedModel)).toBe(true)
    expect(engine.getSandboxModelSpatialState(roadId).consistent).toBe(true)
    expect(junctionGroup.children.length).toBeGreaterThan(0)
    engine.selectSandboxModel(roadId)
    const updatedEditor = enterRoadEndpointMode().editor
    expect(getEditorHandles(updatedEditor).length).toBe(updatedModel.userData.proceduralRoad.points.length * 2)
    engine.setSandboxTransformMode('browse')

    const undoUpdate = await undoGlobalAssistantSnapshots({ snapshots: [updated.snapshot], engine })
    expect(undoUpdate.failedSnapshots).toEqual([])
    const restoredOriginal = engine.getSandboxModel(roadId)
    expect(restoredOriginal.userData.proceduralRoad.points).toHaveLength(3)
    expect(getRoadStations(restoredOriginal).map(station => Number(station.hw.toFixed(5)))).toEqual([2.5, 3.5, 2.5])
    expect(junctionGroup.children.length).toBeGreaterThan(0)

    // 闭合环路（绕湖一圈）：闭合元数据、端点手柄可编辑、加断点仍保持闭合
    const loop = await executeGlobalAssistantOperation({
      id: 'road-loop',
      action: 'create_road',
      params: {
        roadType: 'concrete-road',
        name: '环湖路',
        closed: true,
        points: [{ x: -45, z: -20 }, { x: -25, z: -20 }, { x: -25, z: 20 }, { x: -45, z: 20 }],
      },
    }, { engine, sceneBounds, sceneObjects: [] })
    expect(loop.result).toMatchObject({ success: true, closed: true, roadType: 'concrete-road' })
    const loopId = loop.result.createdIds[0]
    const loopModel = engine.getSandboxModel(loopId)
    expect(isClosedRoadModel(loopModel)).toBe(true)
    expect(loopModel.userData.proceduralRoad.closed).toBe(true)
    expect(engine.getSandboxModelSpatialState(loopId).consistent).toBe(true)
    engine.selectSandboxModel(loopId)
    const loopEditor = enterRoadEndpointMode().editor
    expect(getEditorHandles(loopEditor)).toHaveLength(8)
    engine.setSandboxTransformMode('browse')
    expect(engine.addSandboxRoadPoint(loopId)).toBe(true)
    const loopAfterPoint = engine.getSandboxModel(loopId)
    expect(isClosedRoadModel(loopAfterPoint)).toBe(true)
    expect(loopAfterPoint.userData.proceduralRoad.points).toHaveLength(5)
    const loopSerialized = engine.serializeSandboxModel(loopId)
    const loopRestored = new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(loopSerialized)))
    expect(isClosedRoadModel(loopRestored)).toBe(true)
    expect(loopRestored.userData.proceduralRoad.points).toHaveLength(5)

    // 撤销顺序：先移除闭合环路，再移除 AI 弯道
    const undoLoop = await undoGlobalAssistantSnapshots({ snapshots: [loop.snapshot], engine })
    expect(undoLoop.failedSnapshots).toEqual([])
    expect(engine.getSandboxModel(loopId)).toBeNull()
    const undoCreated = await undoGlobalAssistantSnapshots({ snapshots: [created.snapshot], engine })
    expect(undoCreated.failedSnapshots).toEqual([])
    expect(engine.getSandboxModel(roadId)).toBeNull()
    expect(engine.getSandboxModel(existingId)).toBeTruthy()
    expect(engine.getSandboxModels()).toHaveLength(1)
  }, 60000)
})
