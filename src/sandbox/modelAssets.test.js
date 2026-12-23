import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import {
  applyInstanceTransform,
  applyTreeInstanceColliderManifest,
  buildAssetManifestFromModels,
  buildModelFromAsset,
  buildModelFromAssetAsync,
  clearModelAssetCache,
  collectSnapshotAssetRefs,
  fetchModelAssets,
  isAssetBackedSnapshot,
  loadSnapshotAssets,
  normalizeModelAssetRef,
  readInstanceTransform,
} from './modelAssets.js'

const HASH = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

function buildingRecipe(overrides = {}) {
  return {
    kind: 'building',
    featureId: 'bld-test',
    name: '测试楼',
    template: '庭院楼',
    footprint: [{ x: -5, y: 4 }, { x: 5, y: 4 }, { x: 5, y: -4 }, { x: -5, y: -4 }],
    hasFootprintShape: true,
    width: 10,
    depth: 8,
    height: 12,
    floors: 3,
    roofStyle: 'flat',
    roofRise: 0.4,
    roofGlass: false,
    wallRoughness: 0.82,
    wallMetalness: 0,
    roofRoughness: 0.84,
    roofMetalness: 0,
    windowDensity: 1,
    windowWidthRatio: 0.5 / 0.62,
    metricWindowHeightRatio: 0.42,
    doorWidth: 0.9,
    entranceEdgeIndex: null,
    buildingBaseY: 0.16,
    foundationY: 0.08,
    colors: {
      wall: '#d8c9b6', roof: '#e3ded1', window: '#6f9ca5', trim: '#f0ece1',
      door: '#7b6a58', roofDark: '#bab6ab', stone: '#cfc8b8', stoneLight: '#e6e0d3',
    },
    ...overrides,
  }
}

function treeRecipe(overrides = {}) {
  return {
    kind: 'tree',
    variant: 0,
    treeType: 'b',
    treeTypeName: '阔叶树',
    crownRadiusM: 1,
    heightM: 1,
    trunkColor: '#6e5641',
    crownDarkColor: '#5d8f5a',
    crownColor: '#5d8f5a',
    crownLightColor: '#5d8f5a',
    ...overrides,
  }
}

function recipeAsset(recipeKind, recipe, metadata = {}, hash = HASH) {
  return {
    assetId: 'sma_' + hash,
    assetType: 'recipe',
    schemaVersion: 1,
    version: 1,
    hash,
    payload: { schemaVersion: 1, recipeKind, recipe },
    metadata,
  }
}

function assetRef(hash = HASH, assetId = 'sma_' + hash) {
  return { assetId, hash, version: 1 }
}

describe('model asset snapshot helpers', () => {
  it('detects new-format snapshots and collects/freeze asset refs', () => {
    const legacy = { version: 4, models: [{ id: 'a', referenceModel: { featureId: 'bld-a' }, object: { position: [0, 0, 0] } }] }
    expect(isAssetBackedSnapshot(legacy)).toBe(false)
    const assetSnapshot = {
      version: 5,
      assetFormatVersion: 1,
      assets: [{ ...assetRef(HASH), assetType: 'recipe' }],
      models: [
        { id: 'a', assetRef: assetRef(HASH), object: { position: [1, 0, 2] } },
        { id: 'b', assetRef: assetRef(HASH), object: { position: [3, 0, 4] } },
        { id: 'c', assetRef: assetRef(HASH_B, 'sma_b'), object: { position: [5, 0, 6] } },
      ],
    }
    expect(isAssetBackedSnapshot(assetSnapshot)).toBe(true)
    expect(isAssetBackedSnapshot({ models: [{ id: 'x', assetRef: assetRef(HASH) }] })).toBe(true)
    const collected = collectSnapshotAssetRefs(assetSnapshot)
    expect(collected.issues).toEqual([])
    expect(collected.refs.map(ref => ref.assetId)).toEqual(['sma_' + HASH, 'sma_b'])

    const conflict = collectSnapshotAssetRefs({
      assetFormatVersion: 1,
      assets: [{ assetId: 'sma_' + HASH, hash: HASH, version: 1 }],
      models: [{ id: 'a', assetRef: { assetId: 'sma_' + HASH, hash: HASH_B, version: 1 } }],
    })
    expect(conflict.issues[0]).toMatch(/不一致/)
    expect(normalizeModelAssetRef({ assetId: 'sma_x', version: 1 })).toEqual({ assetId: 'sma_x', version: 1 })
    expect(normalizeModelAssetRef({ assetId: 'sma_x', hash: 'bad' })).toBeNull()
  })

  it('builds a deduped frozen asset manifest from instances', () => {
    const manifest = buildAssetManifestFromModels([
      { id: 'a', assetRef: assetRef(HASH) },
      { id: 'b', assetRef: assetRef(HASH) },
      { id: 'c', assetRef: { ...assetRef(HASH_B, 'sma_b'), assetType: 'serialized' } },
    ], [{ assetId: 'sma_extra', hash: 'c'.repeat(64), version: 1 }])
    expect(manifest).toEqual([
      { assetId: 'sma_' + HASH, hash: HASH, version: 1 },
      { assetId: 'sma_b', hash: HASH_B, version: 1, assetType: 'serialized' },
      { assetId: 'sma_extra', hash: 'c'.repeat(64), version: 1 },
    ].sort((a, b) => a.assetId.localeCompare(b.assetId)))
  })

  it('reads and applies instance transforms in compact array/object forms', () => {
    expect(readInstanceTransform({ object: { position: [1, 2, 3], scale: [2, 4, 2] } })).toEqual({
      position: [1, 2, 3], rotation: [0, 0, 0], scale: [2, 4, 2],
    })
    expect(readInstanceTransform({ object: { position: { x: 1, y: 0, z: 2 }, rotation: { x: 0, y: 1.5, z: 0 }, scale: { x: 1, y: 1, z: 1 } } })).toEqual({
      position: [1, 0, 2], rotation: [0, 1.5, 0], scale: [1, 1, 1],
    })
    const node = new THREE.Group()
    applyInstanceTransform(node, { object: { position: [4, 0, 5], rotation: [0, 1, 0], scale: [2, 3, 2] } })
    expect(node.position.toArray()).toEqual([4, 0, 5])
    expect(node.rotation.y).toBe(1)
    expect(node.scale.toArray()).toEqual([2, 3, 2])
  })
})

describe('model asset client', () => {
  it('fetches assets in batch, validates hashes, caches results and reports missing', async () => {
    clearModelAssetCache()
    const assets = [
      recipeAsset('building', buildingRecipe(), { recipeKind: 'building' }, HASH),
      recipeAsset('building', buildingRecipe({ height: 8 }), {}, HASH_B),
    ]
    const fetchImpl = vi.fn(async (url, options = {}) => {
      expect(url).toBe('http://api.local/api/v1/assets/sandbox-model-assets/batch')
      const body = JSON.parse(options.body)
      return new Response(JSON.stringify({
        assets: assets.filter(asset => body.ids.includes(asset.assetId)),
        missing: body.ids.filter(id => !assets.some(asset => asset.assetId === id)),
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const first = await fetchModelAssets([assetRef(HASH), assetRef(HASH_B), assetRef('d'.repeat(64), 'sma_d')], {
      apiBase: 'http://api.local/api/v1',
      fetchImpl,
    })
    expect(first.assets.size).toBe(2)
    expect(first.missing).toEqual(['sma_d'])
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    // 第二次命中内存缓存，不再请求。
    const second = await fetchModelAssets([assetRef(HASH)], { apiBase: 'http://api.local/api/v1', fetchImpl })
    expect(second.assets.get('sma_' + HASH).hash).toBe(HASH)
    expect(fetchImpl).toHaveBeenCalledTimes(1)

    // 哈希不一致必须拒绝。
    await expect(fetchModelAssets([{ assetId: 'sma_' + HASH, hash: HASH_B, version: 1 }], {
      apiBase: 'http://api.local/api/v1',
      fetchImpl,
      useCache: false,
    })).rejects.toThrow(/哈希不一致/)

    // 批量接口失败时退回逐个 GET。
    clearModelAssetCache()
    const fallbackFetch = vi.fn(async (url) => {
      if (url.endsWith('/batch')) return new Response(JSON.stringify({ message: 'not found' }), { status: 404 })
      return new Response(JSON.stringify({ asset: assets[0] }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const fallback = await fetchModelAssets([assetRef(HASH)], {
      apiBase: 'http://api.local/api/v1',
      fetchImpl: fallbackFetch,
    })
    expect(fallback.assets.get('sma_' + HASH).assetId).toBe('sma_' + HASH)
  })

  it('loads snapshot assets from injected maps and rejects hash mismatch', async () => {
    const snapshot = {
      assetFormatVersion: 1,
      assets: [assetRef(HASH)],
      models: [{ id: 'a', assetRef: assetRef(HASH) }],
    }
    const asset = recipeAsset('building', buildingRecipe(), {}, HASH)
    const loaded = await loadSnapshotAssets(snapshot, { assets: [asset] })
    expect(loaded.assets.get('sma_' + HASH)).toBe(asset)
    expect(loaded.missing).toEqual([])
    await expect(loadSnapshotAssets({
      ...snapshot,
      models: [{ id: 'a', assetRef: { assetId: 'sma_' + HASH, hash: HASH_B, version: 1 } }],
    }, { assets: [asset] })).rejects.toThrow(/不一致的哈希/)
  })
})

describe('buildModelFromAsset', () => {
  it('builds building recipe instances with reference metadata and collision manifest', () => {
    const asset = recipeAsset('building', buildingRecipe(), {
      recipeKind: 'building',
      featureGeometry: {
        footprintLocal: [{ x: -5, z: -4 }, { x: 5, z: -4 }, { x: 5, z: 4 }, { x: -5, z: 4 }],
        size: { width: 10, depth: 8, height: 13, wallHeight: 12, floors: 3 },
      },
      indoorEntrance: { x: 0, z: 6, radius: 2.25, edgeIndex: 0 },
    })
    const instance = {
      id: 'inst-b',
      name: '实例测试楼',
      assetRef: assetRef(HASH),
      object: { position: [10, 0, 20], rotation: [0, 0.5, 0], scale: [1, 1, 1] },
      info: { featureId: 'bld-test', name: '测试楼', featureType: 'building', typeLabel: '建筑' },
    }
    const built = buildModelFromAsset(THREE, asset, instance)
    expect(built.treeProxy).toBe(false)
    const { model } = built
    expect(model.name).toBe('实例测试楼')
    expect(model.position.toArray()).toEqual([10, 0, 20])
    expect(model.rotation.y).toBe(0.5)
    expect(model.userData.assetInstance).toBe(true)
    expect(model.userData.assetInstanceOverride).toBe(false)
    expect(model.userData.assetRef).toEqual(assetRef(HASH))
    expect(model.userData.referenceFeatureId).toBe('bld-test')
    expect(model.userData.referenceFeatureName).toBe('测试楼')
    expect(model.userData.indoorEntrance).toMatchObject({ radius: 2.25 })
    expect(model.userData.proceduralModelSource).toContain('createModel')
    expect(model.userData.sandboxFootprintPolygon.points).toHaveLength(4)
    expect(model.userData.buildings).toBeUndefined()
    expect(model.userData.floorCount).toBe(3)
    expect(new THREE.Box3().setFromObject(model).isEmpty()).toBe(false)
  })

  it('builds canonical tree recipe instances as lightweight proxy with scaled collider', () => {
    const asset = recipeAsset('tree', treeRecipe(), { recipeKind: 'tree' })
    const instance = {
      id: 'inst-tree',
      name: '阔叶树',
      assetRef: assetRef(HASH),
      object: { position: [1, 0, 2], scale: [3, 8, 3] },
      overrides: { appearance: { crownColor: '#719c61' } },
      info: { featureId: 'tree-0001', name: '阔叶树', objectType: 'tree', featureType: 'object', typeLabel: '树木 · 阔叶树' },
    }
    const built = buildModelFromAsset(THREE, asset, instance)
    expect(built.treeProxy).toBe(true)
    const { model } = built
    expect(model.userData.referenceTreeProxy).toBe(true)
    expect(model.userData.assetInstance).toBe(true)
    expect(model.position.toArray()).toEqual([1, 0, 2])
    expect(model.scale.toArray()).toEqual([3, 8, 3])
    expect(model.userData.referenceTreeRecipe.crownColor).toBe('#719c61')
    expect(model.userData.treeVegetation).toMatchObject({ crownRadiusM: 1, heightM: 1 })
    const collider = model.userData.proceduralModelCapabilityManifest.capabilities.spatial.colliders[0]
    // 世界空间碰撞：x/z = 2 * max(0.26, min(0.6, 3*0.11)*0.75) = 0.52；高度 = 8，中心 y=4。
    expect(collider.center.y * model.scale.y).toBeCloseTo(4, 5)
    expect(collider.size.y * model.scale.y).toBeCloseTo(8, 5)
    expect(collider.size.x * model.scale.x).toBeCloseTo(0.52, 3)
    expect(collider.size.z * model.scale.z).toBeCloseTo(0.52, 3)
    // 全量物化后仍是同一实例缩放/颜色。
    const full = buildModelFromAsset(THREE, asset, instance, { treeProxy: false })
    expect(full.treeProxy).toBe(false)
    expect(full.model.scale.toArray()).toEqual([3, 8, 3])
    expect(new THREE.Box3().setFromObject(full.model).isEmpty()).toBe(false)
  })

  it('supports serialized assets, instance override objects and legacy full entries', () => {
    const group = new THREE.Group()
    group.name = '门楼'
    group.add(new THREE.Mesh(new THREE.BoxGeometry(2, 3, 1), new THREE.MeshStandardMaterial({ color: '#8b6d57' })))
    const serializedObject = group.toJSON()
    const asset = {
      assetId: 'sma_' + HASH,
      assetType: 'serialized',
      version: 1,
      hash: HASH,
      payload: { schemaVersion: 1, object: serializedObject },
      metadata: { typeLabel: '完整模型' },
    }
    const instance = {
      id: 'gate-1',
      name: '东门',
      assetRef: assetRef(HASH),
      object: { position: [5, 0, 6], scale: [1, 1, 1] },
      info: { featureId: 'bld-gate', name: '东门', featureType: 'building', typeLabel: '建筑' },
    }
    const built = buildModelFromAsset(THREE, asset, instance)
    expect(built.model.position.toArray()).toEqual([5, 0, 6])
    expect(built.model.userData.assetInstance).toBe(true)
    expect(built.model.userData.assetInstanceOverride).toBe(false)
    expect(built.model.userData.referenceFeatureId).toBe('bld-gate')
    expect(built.model.userData.proceduralModelSource).toBeUndefined()

    // 实例 override 优先于共享资产，但不影响 assetRef 关系。
    const overrideGroup = new THREE.Group()
    overrideGroup.name = '覆盖门楼'
    overrideGroup.add(new THREE.Mesh(new THREE.BoxGeometry(4, 5, 4), new THREE.MeshStandardMaterial({ color: '#333333' })))
    const overrideInstance = {
      ...instance,
      overrides: { object: overrideGroup.toJSON(), appearance: { crownColor: '#000000' } },
    }
    const overridden = buildModelFromAsset(THREE, asset, overrideInstance)
    expect(overridden.model.userData.assetInstanceOverride).toBe(true)
    expect(overridden.model.userData.assetRef).toEqual(assetRef(HASH))
    expect(overridden.model.position.toArray()).toEqual([5, 0, 6])
    expect(overridden.model.userData.assetInstanceOverrides.appearance).toEqual({ crownColor: '#000000' })
  })

  it('throws async-required for procedural/glb and builds procedural asynchronously via injected executor', async () => {
    const procedural = {
      assetId: 'sma_' + HASH,
      assetType: 'procedural',
      version: 1,
      hash: HASH,
      payload: { schemaVersion: 1, sourceCode: 'export function createModel() {}' },
      metadata: {},
    }
    expect(() => buildModelFromAsset(THREE, procedural, { assetRef: assetRef(HASH) })).toThrow(/异步/  )
    await expect(buildModelFromAssetAsync(THREE, { assetType: 'glb', payload: {} }, {})).rejects.toThrow()
  })

  it('recomputes tree collider manifest for materialized instance dimensions', () => {
    const node = new THREE.Group()
    node.scale.set(4, 9, 4)
    const collider = applyTreeInstanceColliderManifest(node, { crownRadiusM: 4, heightM: 9 })
    expect(collider.center.y).toBeCloseTo(0.5, 5)
    expect(collider.size.y).toBeCloseTo(1, 5)
    expect(node.userData.proceduralModelCapabilityManifest.capabilities.spatial.colliders[0]).toBe(collider)
  })

  it('reuses persistent content-addressed cache, ignores stale hashes and stores newly fetched assets', async () => {
    clearModelAssetCache()
    const cachedAsset = recipeAsset('building', buildingRecipe(), {}, HASH)
    const stored = new Map([['sma_' + HASH, { assetId: 'sma_' + HASH, hash: HASH, asset: cachedAsset }]])
    const persistentCache = {
      getMany: vi.fn(async ids => new Map(ids.filter(id => stored.has(id)).map(id => [id, stored.get(id)]))),
      putMany: vi.fn(records => {
        for (const record of records) stored.set(record.assetId, record)
      }),
    }
    const fetchImpl = vi.fn()
    const cached = await fetchModelAssets([assetRef(HASH)], {
      apiBase: 'http://api.local/api/v1', fetchImpl, persistentCache,
    })
    expect(cached.assets.get('sma_' + HASH)).toBe(cachedAsset)
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(persistentCache.getMany).toHaveBeenCalledWith(['sma_' + HASH])

    // 缓存中 hash 不一致：视为陈旧数据丢弃并走网络，成功后写回新记录。
    clearModelAssetCache()
    stored.set('sma_' + HASH, {
      assetId: 'sma_' + HASH,
      hash: HASH_B,
      asset: recipeAsset('building', buildingRecipe(), {}, HASH_B),
    })
    const networkAsset = recipeAsset('building', buildingRecipe(), {}, HASH)
    fetchImpl.mockImplementationOnce(async (url, options) => {
      expect(JSON.parse(options.body).ids).toEqual(['sma_' + HASH])
      return new Response(JSON.stringify({ assets: [networkAsset], missing: [] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      })
    })
    const refreshed = await fetchModelAssets([assetRef(HASH)], {
      apiBase: 'http://api.local/api/v1', fetchImpl, persistentCache,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(refreshed.assets.get('sma_' + HASH)).toEqual(networkAsset)
    expect(persistentCache.putMany).toHaveBeenCalledWith([
      expect.objectContaining({ assetId: 'sma_' + HASH, hash: HASH }),
    ])
    expect(persistentCache.putMany.mock.calls[0][0][0].asset).toEqual(networkAsset)
    expect(stored.get('sma_' + HASH).hash).toBe(HASH)

    // 再次读取直接命中内存缓存，不重复访问持久缓存或网络。
    const memoryHit = await fetchModelAssets([assetRef(HASH)], {
      apiBase: 'http://api.local/api/v1', fetchImpl, persistentCache,
    })
    expect(memoryHit.assets.get('sma_' + HASH)).toEqual(networkAsset)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(persistentCache.getMany).toHaveBeenCalledTimes(2)
  })

  it('skips known-missing assets when loading snapshot assets after prefetch', async () => {
    const asset = recipeAsset('building', buildingRecipe(), {}, HASH)
    const snapshot = {
      assetFormatVersion: 1,
      assets: [assetRef(HASH), assetRef(HASH_B, 'sma_b')],
      models: [
        { id: 'a', assetRef: assetRef(HASH) },
        { id: 'b', assetRef: assetRef(HASH_B, 'sma_b') },
      ],
    }
    const fetchImpl = vi.fn()
    const loaded = await loadSnapshotAssets(snapshot, {
      assets: [asset],
      knownMissing: ['sma_b'],
      apiBase: 'http://api.local/api/v1',
      fetchImpl,
    })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(loaded.assets.get('sma_' + HASH)).toBe(asset)
    expect(loaded.missing).toEqual(['sma_b'])
  })

  it('clones serialized asset payloads so instance metadata never mutates cached asset data', () => {
    const group = new THREE.Group()
    group.name = '门楼'
    group.userData = { keep: 'yes' }
    group.add(new THREE.Mesh(new THREE.BoxGeometry(2, 3, 1), new THREE.MeshStandardMaterial({ color: '#8b6d57' })))
    const asset = {
      assetId: 'sma_' + HASH,
      assetType: 'serialized',
      version: 1,
      hash: HASH,
      payload: { schemaVersion: 1, object: group.toJSON() },
      metadata: { typeLabel: '完整模型' },
    }
    const originalRootUserData = JSON.parse(JSON.stringify(asset.payload.object.object.userData))
    const built = buildModelFromAsset(THREE, asset, {
      id: 'gate-1', name: '东门', assetRef: assetRef(HASH), object: { position: [1, 0, 2] },
      info: { featureId: 'bld-gate', name: '东门' },
    })
    expect(built.model.userData.assetInstance).toBe(true)
    expect(asset.payload.object.object.userData).toEqual(originalRootUserData)
    expect(asset.payload.object.object.userData.assetInstance).toBeUndefined()
  })
})
