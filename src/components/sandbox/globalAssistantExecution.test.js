import * as THREE from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearGlobalAssistantAssetCache,
  executeGlobalAssistantOperation,
  runGlobalAssistantOperations,
  undoGlobalAssistantSnapshots,
} from './globalAssistantExecution.js'

function makeSerializedAsset({
  hashChar = 'a',
  name = '围墙墙段',
  size = { x: 6, y: 2.5, z: 0.36 },
  color = '#c9bfa8',
} = {}) {
  const group = new THREE.Group()
  group.name = name
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(size.x, size.y, size.z),
    new THREE.MeshStandardMaterial({ color }),
  )
  mesh.name = '墙体'
  mesh.position.y = size.y / 2
  group.add(mesh)
  const object = JSON.parse(JSON.stringify(group.toJSON()))
  const hash = hashChar.repeat(64)
  return {
    assetId: 'sma_' + hash,
    assetType: 'serialized',
    schemaVersion: 1,
    version: 1,
    hash,
    byteSize: 256,
    payload: { schemaVersion: 1, object },
    metadata: {
      name,
      category: 'wall',
      typeLabel: '围墙',
      dimensions: size,
    },
  }
}

function makePlainModel(name = '普通模型', color = '#aabbcc') {
  const group = new THREE.Group()
  group.name = name
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.MeshStandardMaterial({ color }),
  )
  mesh.name = '主体'
  mesh.position.y = 1
  group.add(mesh)
  return group
}

function createFakeEngine() {
  const models = new Map()
  let sequence = 0
  const events = { notify: 0, rebuild: 0 }
  const engine = {
    models,
    events,
    getSandboxModel(id) {
      return models.get(String(id)) || null
    },
    getSandboxModels() {
      return [...models.entries()].map(([id, model]) => ({ id, name: model.name, spec: null }))
    },
    addSandboxModel(model, options = {}) {
      if (!model?.isObject3D || model.parent) throw new TypeError('addSandboxModel 需要未挂载的 Object3D')
      const id = options.id ? String(options.id) : 'sandbox_' + (++sequence)
      if (models.has(id)) throw new Error('模型 ID 已存在：' + id)
      model.userData = { ...(model.userData || {}), sandboxModelId: id, isSandboxModel: true }
      if (options.name) model.name = options.name
      if (options.position) model.position.set(Number(options.position.x) || 0, Number(options.position.y) || 0, Number(options.position.z) || 0)
      model.updateMatrixWorld?.(true)
      models.set(id, model)
      return id
    },
    removeSandboxModel(id) {
      const key = String(id)
      if (!models.has(key)) return false
      models.delete(key)
      return true
    },
    setSandboxModelTransform(id, transform = {}) {
      const model = models.get(String(id))
      if (!model) return false
      for (const key of ['position', 'rotation', 'scale']) {
        const values = transform[key]
        if (!values || typeof values !== 'object') continue
        for (const axis of ['x', 'y', 'z']) {
          if (Object.prototype.hasOwnProperty.call(values, axis)) {
            const value = Number(values[axis])
            if (Number.isFinite(value)) model[key][axis] = value
          }
        }
      }
      model.updateMatrixWorld?.(true)
      return true
    },
    setSandboxModelState(id, patch = {}) {
      const model = models.get(String(id))
      if (!model) return false
      model.userData.worldState = { ...(model.userData.worldState || {}), ...patch }
      return model.userData.worldState
    },
    setSandboxModelEnvironmentOverride(id, variable, value) {
      const model = models.get(String(id))
      if (!model) return false
      model.userData.environmentOverrides = { ...(model.userData.environmentOverrides || {}), [variable]: value }
      return true
    },
    serializeSandboxModel(id) {
      const model = models.get(String(id))
      if (!model) return null
      if (model.userData?.assetInstance === true && model.userData?.assetRef) {
        const transform = { position: model.position.toArray() }
        const rotation = [model.rotation.x, model.rotation.y, model.rotation.z]
        if (rotation.some(value => Math.abs(Number(value)) > 1e-9)) transform.rotation = rotation
        const scale = model.scale.toArray()
        if (scale.some(value => Math.abs(Number(value) - 1) > 1e-9)) transform.scale = scale
        const overrides = model.userData.assetInstanceOverrides && Object.keys(model.userData.assetInstanceOverrides).length
          ? JSON.parse(JSON.stringify(model.userData.assetInstanceOverrides))
          : {}
        if (model.userData.assetInstanceOverride === true) {
          overrides.object = JSON.parse(JSON.stringify(model.toJSON()))
        }
        return {
          assetRef: { ...model.userData.assetRef },
          object: transform,
          ...(Object.keys(overrides).length ? { overrides } : {}),
        }
      }
      return JSON.parse(JSON.stringify(model.toJSON()))
    },
    notifySandboxModelsChange() {
      events.notify += 1
    },
    rebuildReferenceTreeBatch() {
      events.rebuild += 1
    },
  }
  return engine
}

function pathPlacementOperation(id, assetId, extra = {}) {
  return {
    id,
    action: 'place_instances',
    params: {
      assetId,
      paths: [{ points: [{ x: 0, z: 0 }, { x: 12, z: 0 }], spacing: 6, offset: 2 }],
      namePrefix: '围墙',
      ...extra,
    },
  }
}

describe('全局 AI 助手新动作执行', () => {
  beforeEach(() => {
    clearGlobalAssistantAssetCache()
    vi.restoreAllMocks()
  })

  it('place_instances 引用资产沿路径创建实例：assetRef/实例元数据正确，可撤销', async () => {
    const engine = createFakeEngine()
    const asset = makeSerializedAsset({ hashChar: '1' })
    const assetLoader = vi.fn(async () => asset)
    const outcome = await executeGlobalAssistantOperation(pathPlacementOperation('place-1', asset.assetId), {
      engine,
      assetLoader,
    })
    expect(outcome.result).toMatchObject({ action: 'place_instances', success: true, status: 'success', count: 3 })
    expect(outcome.applied).toBe(true)
    expect(assetLoader).toHaveBeenCalledWith(asset.assetId)
    const createdIds = outcome.result.createdIds
    expect(createdIds).toHaveLength(3)
    const models = createdIds.map(id => engine.getSandboxModel(id))
    expect(models.map(model => model.position.toArray())).toEqual([
      [0, 0, 2],
      [6, 0, 2],
      [12, 0, 2],
    ])
    expect(models.map(model => model.name)).toEqual(['围墙 1', '围墙 2', '围墙 3'])
    for (const model of models) {
      expect(model.userData.assetInstance).toBe(true)
      expect(model.userData.assetRef).toMatchObject({ assetId: asset.assetId, hash: asset.hash, version: 1 })
      expect(model.userData.assetId).toBe(asset.assetId)
      expect(model.userData.assetInstanceOverride).toBe(false)
      expect(model.children[0].isMesh).toBe(true)
    }
    expect(engine.events.notify).toBeGreaterThan(0)

    const undo = await undoGlobalAssistantSnapshots({
      snapshots: [outcome.snapshot],
      engine,
      assetLoader,
    })
    expect(undo.failedSnapshots).toEqual([])
    expect(undo.results).toHaveLength(1)
    expect(undo.results[0]).toMatchObject({ success: true, action: 'undo_instances' })
    expect(engine.models.size).toBe(0)
  })

  it('create_asset + place_instances 依赖链：成功时用动作 id 引用新资产；创建失败时依赖 place 明确失败不产生半成品', async () => {
    const engine = createFakeEngine()
    const asset = makeSerializedAsset({ hashChar: '2', name: '新围墙资产' })
    const requestAction = vi.fn(async () => ({
      action: 'create_asset',
      mode: 'parametric',
      assetId: asset.assetId,
      assetType: asset.assetType,
      hash: asset.hash,
      version: 1,
      name: '新围墙资产',
      summary: '已生成并入库模型资产「新围墙资产」',
      asset,
    }))
    const successBatch = await runGlobalAssistantOperations({
      operations: [
        { id: 'wall-asset', action: 'create_asset', params: { mode: 'parametric', name: '新围墙资产', generator: 'wall' } },
        pathPlacementOperation('place-1', 'wall-asset'),
      ],
      engine,
      requestAction,
    })
    expect(successBatch.results.map(item => item.status)).toEqual(['success', 'success'])
    expect(requestAction).toHaveBeenCalledTimes(1)
    expect(successBatch.results[1].createdIds).toHaveLength(3)
    expect(successBatch.results[1].assetId).toBe(asset.assetId)
    expect(engine.getSandboxModel(successBatch.results[1].createdIds[0]).userData.assetRef.assetId).toBe(asset.assetId)
    // create_asset 没有场景快照，undo 只撤销 place 创建的实例
    expect(successBatch.snapshots).toHaveLength(1)
    const undoSuccess = await undoGlobalAssistantSnapshots({ snapshots: successBatch.snapshots, engine })
    expect(undoSuccess.failedSnapshots).toEqual([])
    expect(engine.models.size).toBe(0)

    // 创建失败：依赖它的 place 必须明确失败且不创建任何实例
    const engine2 = createFakeEngine()
    const failingRequest = vi.fn(async () => { throw new Error('视觉模型生成超时') })
    const failedBatch = await runGlobalAssistantOperations({
      operations: [
        { id: 'wall-asset', action: 'create_asset', params: { mode: 'ai', name: '围墙', prompt: '一段围墙' } },
        pathPlacementOperation('place-1', 'wall-asset'),
      ],
      engine: engine2,
      requestAction: failingRequest,
    })
    expect(failedBatch.results.map(item => item.status)).toEqual(['failed', 'failed'])
    expect(failedBatch.results[0].error).toContain('视觉模型生成超时')
    expect(failedBatch.results[1].error).toMatch(/依赖的 create_asset|未创建成功/)
    expect(failedBatch.failedOperations).toHaveLength(2)
    expect(engine2.models.size).toBe(0)
  })

  it('place_instances 执行后校验：覆盖建筑/校门给出警告；超出边界安全范围整动作拒绝', async () => {
    const engine = createFakeEngine()
    const asset = makeSerializedAsset({ hashChar: '3' })
    const assetLoader = async () => asset
    const sceneObjects = [
      { id: 'bld-1', name: '教学楼', category: 'building', isGate: false, bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 } },
      { id: 'gate-1', name: '东门', category: 'building', isGate: true, bounds: { minX: 20, maxX: 30, minZ: 0, maxZ: 5 } },
    ]
    const warned = await executeGlobalAssistantOperation({
      id: 'place-warn',
      action: 'place_instances',
      params: {
        assetId: asset.assetId,
        placements: [
          { position: { x: 0, y: 0, z: 0 } },
          { position: { x: 25, y: 0, z: 2 } },
        ],
      },
    }, {
      engine,
      assetLoader,
      sceneBounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
      sceneObjects,
    })
    expect(warned.result.success).toBe(true)
    expect(warned.result.warnings.join('；')).toContain('建筑')
    expect(warned.result.warnings.join('；')).toContain('校门')
    expect(engine.models.size).toBe(2)

    const engine2 = createFakeEngine()
    const rejected = await executeGlobalAssistantOperation({
      id: 'place-out',
      action: 'place_instances',
      params: {
        assetId: asset.assetId,
        placements: [{ position: { x: 500, y: 0, z: 0 } }],
      },
    }, {
      engine: engine2,
      assetLoader,
      sceneBounds: { minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
    })
    expect(rejected.result.success).toBe(false)
    expect(rejected.result.error).toContain('超出场景边界')
    expect(engine2.models.size).toBe(0)
  })

  it('transform_instances：相对偏移/旋转/缩放、fromAction 引用前序创建实例、撤销恢复', async () => {
    const engine = createFakeEngine()
    const asset = makeSerializedAsset({ hashChar: '4' })
    const assetLoader = async () => asset
    const batch = await runGlobalAssistantOperations({
      operations: [
        pathPlacementOperation('place-1', asset.assetId),
        {
          id: 'move-1',
          action: 'transform_instances',
          target: { fromAction: 'place-1' },
          params: { offset: { x: 0, y: 0.5, z: 4 }, rotYDelta: Math.PI / 2, scaleFactor: 1.5 },
        },
      ],
      engine,
      assetLoader,
    })
    expect(batch.results.map(item => item.status)).toEqual(['success', 'success'])
    const createdIds = batch.results[0].createdIds
    const first = engine.getSandboxModel(createdIds[0])
    expect(first.position.toArray()).toEqual([0, 0.5, 6])
    expect(first.rotation.y).toBeCloseTo(Math.PI / 2, 6)
    expect(first.scale.toArray()).toEqual([1.5, 1.5, 1.5])

    const undo = await undoGlobalAssistantSnapshots({ snapshots: batch.snapshots, engine })
    expect(undo.failedSnapshots).toEqual([])
    expect(engine.models.size).toBe(0)

    // 单独测试变换 + 撤销
    const engine2 = createFakeEngine()
    const sourceId = engine2.addSandboxModel(makePlainModel('原始模型'), { name: '原始模型', position: { x: 10, y: 0, z: 20 } })
    engine2.getSandboxModel(sourceId).rotation.y = 0.5
    const moved = await executeGlobalAssistantOperation({
      id: 'move-2',
      action: 'transform_instances',
      target: { ids: [sourceId] },
      params: { offset: { x: 1, y: 0, z: 2 }, rotYDelta: 0.25, scaleFactor: 2 },
    }, { engine: engine2 })
    expect(moved.result.success).toBe(true)
    expect(moved.result.targetIds).toEqual([sourceId])
    expect(engine2.getSandboxModel(sourceId).position.toArray()).toEqual([11, 0, 22])
    expect(engine2.getSandboxModel(sourceId).rotation.y).toBeCloseTo(0.75, 6)
    expect(engine2.getSandboxModel(sourceId).scale.toArray()).toEqual([2, 2, 2])
    const undoMove = await undoGlobalAssistantSnapshots({ snapshots: [moved.snapshot], engine: engine2 })
    expect(undoMove.failedSnapshots).toEqual([])
    expect(engine2.getSandboxModel(sourceId).position.toArray()).toEqual([10, 0, 20])
    expect(engine2.getSandboxModel(sourceId).rotation.y).toBeCloseTo(0.5, 6)
    expect(engine2.getSandboxModel(sourceId).scale.toArray()).toEqual([1, 1, 1])

    const missing = await executeGlobalAssistantOperation({
      id: 'move-missing',
      action: 'transform_instances',
      target: { ids: ['missing-id'] },
      params: { offset: { x: 1, y: 0, z: 0 } },
    }, { engine: engine2 })
    expect(missing.result.success).toBe(false)
    expect(missing.result.error).toContain('不存在')
  })

  it('duplicate_instances：复制实例引用同一资产、独立变换/覆盖，不复制资产本体；可撤销', async () => {
    const engine = createFakeEngine()
    const asset = makeSerializedAsset({ hashChar: '5' })
    const sourceId = engine.addSandboxModel(makeSerializedAssetGroupClone(asset), {
      name: '围墙 源实例',
      position: { x: 10, y: 0, z: 20 },
    })
    const source = engine.getSandboxModel(sourceId)
    source.rotation.y = 0.5
    source.userData = {
      ...source.userData,
      assetInstance: true,
      assetId: asset.assetId,
      assetType: asset.assetType,
      assetRef: { assetId: asset.assetId, hash: asset.hash, version: 1 },
      assetInstanceOverrides: {},
      assetInstanceOverride: false,
    }
    const outcome = await executeGlobalAssistantOperation({
      id: 'dup-1',
      action: 'duplicate_instances',
      target: { ids: [sourceId] },
      params: { count: 2, offset: { x: 12, y: 0, z: 0 } },
    }, { engine })
    expect(outcome.result).toMatchObject({ success: true, count: 2, action: 'duplicate_instances' })
    const copyIds = outcome.result.createdIds
    expect(copyIds).toHaveLength(2)
    const copies = copyIds.map(id => engine.getSandboxModel(id))
    expect(copies.map(model => model.position.toArray())).toEqual([[22, 0, 20], [34, 0, 20]])
    expect(copies.every(model => model.rotation.y === 0.5)).toBe(true)
    for (const copy of copies) {
      expect(copy.userData.assetRef).toEqual(source.userData.assetRef)
      expect(copy.userData.assetInstance).toBe(true)
      expect(copy.userData.assetRef).not.toBe(source.userData.assetRef)
      expect(copy.userData.assetInstanceOverrides).not.toBe(source.userData.assetInstanceOverrides)
      expect(copy.children[0].geometry).not.toBe(source.children[0].geometry)
      expect(copy.name).toContain('围墙 源实例 副本')
    }
    // 单实例覆盖互不影响
    copies[0].userData.assetInstanceOverrides.appearance = { color: '#ffffff' }
    expect(copies[1].userData.assetInstanceOverrides.appearance).toBeUndefined()
    expect(source.userData.assetInstanceOverrides.appearance).toBeUndefined()

    const undo = await undoGlobalAssistantSnapshots({ snapshots: [outcome.snapshot], engine })
    expect(undo.failedSnapshots).toEqual([])
    expect(engine.models.size).toBe(1)
    expect(engine.getSandboxModel(sourceId)).toBe(source)
  })

  it('delete_instances：只删实例不删共享资产；资产实例与普通模型均可撤销恢复原 ID/位置/资产引用', async () => {
    const engine = createFakeEngine()
    const asset = makeSerializedAsset({ hashChar: '6' })
    const assetLoader = vi.fn(async () => asset)
    const placed = await executeGlobalAssistantOperation(pathPlacementOperation('place-1', asset.assetId), { engine, assetLoader })
    const instanceId = placed.result.createdIds[1]
    const plainId = engine.addSandboxModel(makePlainModel('普通雕塑'), { name: '普通雕塑', position: { x: -5, y: 0, z: 7 } })

    const deleted = await executeGlobalAssistantOperation({
      id: 'del-1',
      action: 'delete_instances',
      target: { ids: [instanceId, plainId] },
    }, { engine, assetLoader })
    expect(deleted.result).toMatchObject({ success: true, count: 2 })
    expect(engine.getSandboxModel(instanceId)).toBeNull()
    expect(engine.getSandboxModel(plainId)).toBeNull()
    // 共享资产本体仍存在（内容寻址不可变对象）
    expect(asset.assetId).toBeTruthy()
    expect(asset.payload.object).toBeTruthy()

    const undo = await undoGlobalAssistantSnapshots({
      snapshots: [deleted.snapshot],
      engine,
      assetLoader,
    })
    expect(undo.failedSnapshots).toEqual([])
    const restoredAssetInstance = engine.getSandboxModel(instanceId)
    expect(restoredAssetInstance).toBeTruthy()
    expect(restoredAssetInstance.position.toArray()).toEqual([6, 0, 2])
    expect(restoredAssetInstance.userData.assetRef).toMatchObject({ assetId: asset.assetId, hash: asset.hash })
    const restoredPlain = engine.getSandboxModel(plainId)
    expect(restoredPlain).toBeTruthy()
    expect(restoredPlain.position.toArray()).toEqual([-5, 0, 7])
    expect(restoredPlain.children[0].isMesh).toBe(true)
  })

  it('set_instance_override：设置实例外观颜色并持久化为实例 override，撤销恢复原材质', async () => {
    const engine = createFakeEngine()
    const asset = makeSerializedAsset({ hashChar: '7', color: '#c9bfa8' })
    const assetLoader = vi.fn(async () => asset)
    const placed = await executeGlobalAssistantOperation(pathPlacementOperation('place-1', asset.assetId), { engine, assetLoader })
    const id = placed.result.createdIds[0]
    const before = engine.getSandboxModel(id)
    expect(before.children[0].material.color.getHexString()).toBe('c9bfa8')

    const outcome = await executeGlobalAssistantOperation({
      id: 'override-1',
      action: 'set_instance_override',
      target: { ids: [id] },
      params: { materialColor: '#336699' },
    }, { engine, assetLoader })
    expect(outcome.result).toMatchObject({ success: true, action: 'set_instance_override' })
    const overridden = engine.getSandboxModel(id)
    expect(overridden.children[0].material.color.getHexString()).toBe('336699')
    expect(overridden.userData.assetInstanceOverride).toBe(true)
    expect(overridden.userData.assetInstanceOverrides).toMatchObject({ appearance: { color: '#336699' } })
    // 序列化条目保留 assetRef + 实例 override object
    const serialized = engine.serializeSandboxModel(id)
    expect(serialized.assetRef.assetId).toBe(asset.assetId)
    expect(serialized.overrides.object).toBeTruthy()

    const undo = await undoGlobalAssistantSnapshots({
      snapshots: [outcome.snapshot],
      engine,
      assetLoader,
    })
    expect(undo.failedSnapshots).toEqual([])
    const restored = engine.getSandboxModel(id)
    expect(restored).toBeTruthy()
    expect(restored.children[0].material.color.getHexString()).toBe('c9bfa8')
    expect(restored.userData.assetInstanceOverride).toBe(false)
    expect(restored.position.toArray()).toEqual([0, 0, 2])
  })

  it('未注册动作明确失败不静默丢弃；query_scene 为只读成功；执行可取消并保留已完成项', async () => {
    const engine = createFakeEngine()
    const asset = makeSerializedAsset({ hashChar: '8' })
    const assetLoader = async () => asset
    const unknown = await executeGlobalAssistantOperation({
      id: 'future-1',
      action: 'teleport_moon',
    }, { engine })
    expect(unknown.result.success).toBe(false)
    expect(unknown.result.error).toContain('未注册/不支持的动作')
    expect(engine.models.size).toBe(0)

    const query = await executeGlobalAssistantOperation({ id: 'q1', action: 'query_scene' }, { engine })
    expect(query.result.success).toBe(true)
    expect(query.applied).toBe(false)

    let cancel = false
    const batch = await runGlobalAssistantOperations({
      operations: [
        pathPlacementOperation('place-1', asset.assetId),
        pathPlacementOperation('place-2', asset.assetId, { namePrefix: '第二段' }),
      ],
      engine,
      assetLoader,
      onProgress: ({ processed }) => { if (processed >= 1) cancel = true },
      shouldCancel: () => cancel,
    })
    expect(batch.cancelled).toBe(true)
    expect(batch.results).toHaveLength(1)
    expect(batch.results[0].createdIds).toHaveLength(3)
    expect(engine.models.size).toBe(3)
  })

  it('旧 modify 操作与新 modify_model 动作保持兼容（targetId 列表 / 旧字段）', async () => {
    const engine = createFakeEngine()
    const source = 'export function createModel(THREE) { return new THREE.Group(); }'
    const group = makePlainModel('旧程序化模型')
    group.userData = {
      proceduralModelSource: source,
      proceduralModelParameters: [],
      proceduralModelParameterValues: {},
    }
    const id = engine.addSandboxModel(group, { name: '旧程序化模型' })
    // 旧执行器需要 replaceSandboxModelVerified；这里仅验证缺少该 API 时仍给出明确错误而非崩溃
    const outcome = await executeGlobalAssistantOperation({ targetId: id, instruction: '换颜色' }, {
      engine,
      executeSource: vi.fn(),
      requestModification: vi.fn(async () => ({ generatedCode: source })),
    })
    expect(outcome.result.success).toBe(false)
    expect(outcome.result.error).toBeTruthy()
    expect(outcome.result.action).toBe('modify_model')
  })
})

function makeSerializedAssetGroupClone(asset) {
  // 从 serialized 资产数据构建一个新 Group（模拟从资产构建的实例）
  const loader = new THREE.ObjectLoader()
  const wrapper = JSON.parse(JSON.stringify(asset.payload.object))
  const model = loader.parse(wrapper)
  model.name = '围墙 源实例'
  return model
}
