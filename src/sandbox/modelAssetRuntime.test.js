import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import {
  buildAssetBackedSnapshot,
  collectAssetSnapshotEntries,
  createModelsFromAssetSnapshot,
  featureInfoIndexFromAssetSnapshot,
  resolveCampusSceneContext,
  restoreAssetSnapshotIntoEngine,
} from './modelAssetRuntime.js'

const HASH = 'a'.repeat(64)
const REF = { assetId: 'sma_' + HASH, hash: HASH, version: 1 }

function assetFor(hash = HASH) {
  return {
    assetId: 'sma_' + hash,
    assetType: 'serialized',
    version: 1,
    hash,
    payload: {
      schemaVersion: 1,
      object: {
        metadata: { version: 4.7 },
        object: {
          uuid: 'u1', type: 'Group', name: '测试模型',
          matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          children: [],
        },
      },
    },
    metadata: { typeLabel: '完整模型' },
  }
}

function snapshot(extra = {}) {
  return {
    version: 5,
    sceneType: 'campus-reference',
    assetFormatVersion: 1,
    world: { version: 1, chunkSize: { width: 320, depth: 337 }, chunks: [{ x: 0, z: 0 }], bounds: { minX: -800, maxX: 800, minZ: -505, maxZ: 505 } },
    assets: [{ ...REF, assetType: 'serialized' }],
    models: [
      {
        id: 'inst-1', name: '测试实例', assetRef: REF,
        object: { position: [10, 0, 20], scale: [1, 1, 1] },
        info: { featureId: 'bld-1', name: '测试楼', featureType: 'building', typeLabel: '建筑' },
      },
      {
        id: 'inst-2', name: '第二个', assetRef: REF,
        object: { position: [30, 0, 40] },
      },
    ],
    ...extra,
  }
}

describe('model snapshot runtime helpers', () => {
  it('resolves campus scene context from stored metadata or world bounds fallback', () => {
    const context = resolveCampusSceneContext({
      world: { bounds: { minX: -800, maxX: 800, minZ: -505, maxZ: 505 } },
      campusScene: {
        contentBounds: { minX: -799, maxX: 799, minZ: -504, maxZ: 504 },
        walkableBounds: { minX: -820, maxX: 820, minZ: -525, maxZ: 525 },
        spawn: { x: -305, z: -193 },
        environment: { sky: '#b9d1d9' },
      },
    })
    expect(context.contentBounds).toEqual({ minX: -799, maxX: 799, minZ: -504, maxZ: 504 })
    expect(context.walkableBounds).toEqual({ minX: -820, maxX: 820, minZ: -525, maxZ: 525 })
    expect(context.spawn).toEqual({ x: -305, z: -193 })
    expect(context.isMetricReference).toBe(true)
    const fallback = resolveCampusSceneContext({ world: { bounds: { minX: -800, maxX: 800, minZ: -505, maxZ: 505 } } })
    expect(fallback.contentBounds).toEqual({ minX: -800, maxX: 800, minZ: -505, maxZ: 505 })
    expect(fallback.walkableBounds.minX).toBeCloseTo(-823.65, 5)
    expect(fallback.spawn).toEqual({ x: -305, z: -193 })
  })

  it('builds new-format snapshot with deduped frozen asset manifest and no legacy reference fields', () => {
    const built = buildAssetBackedSnapshot({
      world: { version: 1, chunkSize: { width: 320, depth: 337 }, chunks: [{ x: 0, z: 0 }] },
      environment: { time: 14, weather: 'clear' },
      models: [
        { id: 'a', name: 'A', assetRef: REF, object: { position: [0, 0, 0] } },
        { id: 'b', name: 'B', assetRef: REF, object: { position: [1, 0, 0] } },
        { id: 'glb', name: 'GLB', sandboxGlb: { assetId: 'sglb-x' } },
      ],
      campusScene: { contentBounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 } },
      selectedModelId: 'a',
      savedAt: '2026-12-21T00:00:00.000Z',
    })
    expect(built.version).toBe(5)
    expect(built.assetFormatVersion).toBe(1)
    expect(built.assets).toEqual([{ ...REF, assetType: undefined }].map(item => {
      const cleaned = { ...item }
      if (cleaned.assetType === undefined) delete cleaned.assetType
      return cleaned
    }))
    expect(built.referenceFeatureOverrides).toBeUndefined()
    expect(built.referenceCampusEditableBuildings).toBeUndefined()
    expect(built.campusScene).toBeTruthy()
  })

  it('builds feature info index from instance info for resource categories', () => {
    const index = featureInfoIndexFromAssetSnapshot(snapshot())
    expect(index.get('bld-1')).toMatchObject({
      featureId: 'bld-1', name: '测试楼', typeLabel: '建筑', featureType: 'building',
    })
    expect(index.size).toBe(1)
  })

  it('builds models from asset snapshot, reports missing assets and rejects legacy referenceModel entries', async () => {
    const snap = snapshot()
    const built = await createModelsFromAssetSnapshot(THREE, snap, [assetFor()])
    expect(built.failures).toEqual([])
    expect(built.models).toHaveLength(2)
    expect(built.models[0].model.position.toArray()).toEqual([10, 0, 20])
    expect(built.models[0].model.userData.assetRef).toEqual(REF)
    expect(built.models[0].model.userData.referenceFeatureId).toBe('bld-1')
    expect(built.models[1].model.position.toArray()).toEqual([30, 0, 40])

    const missing = await createModelsFromAssetSnapshot(THREE, snap, new Map(), {
      apiBase: 'http://api.local/api/v1',
      fetchImpl: async () => new Response(JSON.stringify({ assets: [], missing: ['sma_' + HASH] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    })
    expect(missing.models).toEqual([])
    expect(missing.failures).toHaveLength(2)
    expect(missing.failures[0].error).toMatch(/模型资产不存在/)

    const legacy = {
      version: 4,
      models: [{ id: 'old', referenceModel: { version: 1, featureId: 'bld-a' }, object: { position: [0, 0, 0] } }],
    }
    const legacyBuilt = await createModelsFromAssetSnapshot(THREE, legacy, [])
    expect(legacyBuilt.models).toEqual([])
    expect(legacyBuilt.failures[0].error).toMatch(/referenceModel/)
  })

  it('collects asset/glb/legacy entries from an engine scene', () => {
    const assetModel = new THREE.Group()
    assetModel.name = '资产实例'
    assetModel.position.set(5, 0, 6)
    assetModel.userData = { sandboxModelId: 'asset-1' }
    const glbModel = new THREE.Group()
    glbModel.name = 'GLB'
    glbModel.position.set(1, 0, 2)
    glbModel.userData = {
      sandboxModelId: 'glb-1',
      sandboxGlbAssetId: 'sglb-12345678-1234-4123-8123-123456789abc',
      sandboxGlbOriginalName: 'bench.glb',
    }
    const fullModel = new THREE.Group()
    fullModel.name = '普通模型'
    fullModel.userData = { sandboxModelId: 'full-1' }
    const engine = {
      getSandboxModels: () => [
        { id: 'asset-1', name: '资产实例' },
        { id: 'glb-1', name: 'GLB' },
        { id: 'full-1', name: '普通模型' },
      ],
      getSandboxModel: id => ({ 'asset-1': assetModel, 'glb-1': glbModel, 'full-1': fullModel }[id] || null),
      serializeSandboxModel: id => {
        if (id === 'asset-1') {
          return { assetRef: REF, object: { position: [5, 0, 6] }, overrides: { appearance: { crownColor: '#719c61' } }, info: { featureId: 'tree-1' } }
        }
        return { metadata: { version: 4.7 }, object: { type: 'Group', name: '普通模型', children: [] } }
      },
    }
    const entries = collectAssetSnapshotEntries(engine)
    expect(entries).toHaveLength(3)
    expect(entries[0]).toMatchObject({
      id: 'asset-1', assetRef: REF, object: { position: [5, 0, 6] },
      overrides: { appearance: { crownColor: '#719c61' } },
      info: { featureId: 'tree-1' },
    })
    expect(entries[1]).toMatchObject({
      id: 'glb-1',
      sandboxGlb: { assetId: 'sglb-12345678-1234-4123-8123-123456789abc', originalName: 'bench.glb' },
    })
    expect(entries[2].object.metadata.version).toBe(4.7)
  })

  it('restores snapshot into engine: world, models, GLB failures, selection and callbacks', async () => {
    const worldCalls = []
    const added = []
    const removed = []
    const existing = new THREE.Group()
    existing.userData = { sandboxModelId: 'old' }
    const models = new Map([['old', existing]])
    const callbacks = { modelsChange: 0 }
    const engine = {
      restoreSandboxWorld: world => { worldCalls.push(world); return true },
      getSandboxModels: () => Array.from(models.keys()).map(id => ({ id, name: id })),
      removeSandboxModel: id => { removed.push(id); models.delete(String(id)); return true },
      addSandboxModel: (model, options) => {
        const id = String(options.id)
        model.userData = { ...(model.userData || {}), sandboxModelId: id }
        models.set(id, model)
        added.push(id)
        return id
      },
      getSandboxModel: id => models.get(String(id)) || null,
      selectSandboxModel: vi.fn(),
      rebuildReferenceTreeBatch: vi.fn(),
      notifySandboxModelsChange: () => { callbacks.modelsChange += 1 },
    }
    const snap = snapshot()
    snap.selectedModelId = 'inst-2'
    // 注入资产避免网络请求；GLB 条目因无真实服务在测试中只验证失败记录。
    snap.models.push({
      id: 'glb-missing',
      name: 'GLB 缺失',
      sandboxGlb: { assetId: 'sglb-12345678-1234-4123-8123-123456789abc', originalName: 'missing.glb' },
    })
    const result = await restoreAssetSnapshotIntoEngine(engine, snap, {
      assets: [assetFor()],
      apiBase: 'http://127.0.0.1:1/api/v1',
    })
    expect(worldCalls).toHaveLength(1)
    expect(removed).toEqual(['old'])
    expect(added).toEqual(['inst-1', 'inst-2'])
    expect(result.restored).toBe(2)
    expect(result.failures).toHaveLength(1)
    expect(result.failures[0].id).toBe('glb-missing')
    expect(engine.rebuildReferenceTreeBatch).toHaveBeenCalledTimes(1)
    expect(callbacks.modelsChange).toBe(1)
    expect(engine.selectSandboxModel).toHaveBeenCalledWith('inst-2')
    expect(models.get('inst-1').position.toArray()).toEqual([10, 0, 20])
    expect(models.get('inst-1').userData.assetInstance).toBe(true)
  })

  it('streams restore progress with instance counts, yields during bulk restore and rebuilds roads once', async () => {
    const roadAsset = {
      ...assetFor(),
      payload: {
        schemaVersion: 1,
        object: {
          metadata: { version: 4.7 },
          object: {
            uuid: 'road', type: 'Group', name: '道路',
            matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
            children: [],
            userData: { proceduralRoad: { version: 2, objectType: 'asphalt-road', points: [] } },
          },
        },
      },
    }
    const snap = snapshot()
    snap.models.push({ id: 'inst-3', name: '第三个', assetRef: REF, object: { position: [50, 0, 60] } })
    const models = new Map()
    const addOptions = []
    const engine = {
      restoreSandboxWorld: vi.fn(() => true),
      getSandboxModels: vi.fn(() => Array.from(models.keys()).map(id => ({ id, name: id }))),
      removeSandboxModel: vi.fn(id => { models.delete(String(id)); return true }),
      addSandboxModel: vi.fn((model, options) => {
        addOptions.push(options)
        const id = String(options.id)
        model.userData = { ...(model.userData || {}), sandboxModelId: id }
        models.set(id, model)
        return id
      }),
      getSandboxModel: vi.fn(id => models.get(String(id)) || null),
      selectSandboxModel: vi.fn(),
      rebuildReferenceTreeBatch: vi.fn(),
      rebuildSandboxRoadJunctions: vi.fn(),
      notifySandboxModelsChange: vi.fn(),
    }
    const progress = []
    const yields = []
    let tick = 0
    const result = await restoreAssetSnapshotIntoEngine(engine, snap, {
      assets: [roadAsset],
      onProgress: entry => progress.push(entry),
      yieldControl: vi.fn(async () => { yields.push(progress.length) }),
      yieldIntervalMs: 0,
      now: () => { tick += 100; return tick },
    })
    expect(result.restored).toBe(3)
    expect(result.failures).toEqual([])
    expect(progress.map(item => [item.phase, item.processed, item.total, item.added])).toEqual([
      ['restore', 1, 3, 1],
      ['restore', 2, 3, 2],
      ['restore', 3, 3, 3],
    ])
    expect(yields).toEqual([1, 2])
    expect(addOptions.every(options => options.deferRoadJunctionRebuild === true)).toBe(true)
    expect(addOptions.every(options => options.deferCallback === true && options.select === false)).toBe(true)
    expect(engine.rebuildReferenceTreeBatch).toHaveBeenCalledTimes(1)
    expect(engine.rebuildSandboxRoadJunctions).toHaveBeenCalledTimes(1)
    expect(engine.notifySandboxModelsChange).toHaveBeenCalledTimes(1)
  })

  it('does not refetch missing assets already known from prefetch', async () => {
    const snap = snapshot()
    const fetchImpl = vi.fn()
    const built = await createModelsFromAssetSnapshot(THREE, snap, new Map(), {
      apiBase: 'http://api.local/api/v1',
      fetchImpl,
      knownMissingAssets: ['sma_' + HASH],
    })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(built.models).toEqual([])
    expect(built.missingAssets).toEqual(['sma_' + HASH])
    expect(built.failures).toHaveLength(2)
    expect(built.failures[0].error).toMatch(/模型资产不存在/)
  })
})
