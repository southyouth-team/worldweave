import { describe, expect, it, vi } from 'vitest'
import {
  createCollabClient,
  diffSnapshotChunks,
  modelChunkKey,
  presenceChunkForModel,
} from './sharedWorkspace.js'

function model(id, x, z, name = id) {
  return {
    id,
    name,
    object: { metadata: {}, object: { name, position: [x, 0, z] } },
  }
}

function snapshot(models, extra = {}) {
  return {
    version: 4,
    world: { version: 1, chunkSize: { width: 54, depth: 42 }, chunks: [{ x: 0, z: 0 }] },
    environment: { time: 12, weather: 'clear' },
    models,
    ...extra,
  }
}

describe('共享世界快照差异', () => {
  it('按模型位置计算地块，并把世界与环境变化归到 __world__', () => {
    const before = snapshot([model('keep', 0, 0), model('move', 1, 1), model('edit', 30, 0)])
    const after = snapshot(
      [model('keep', 0, 0), model('move', -30, 1), model('edit', 30, 0, 'renamed'), model('new', 60, 0)],
      { environment: { time: 18, weather: 'clear' } },
    )

    expect(modelChunkKey(model('negative', -27.1, 0), before.world)).toBe('-1:0')
    const diff = diffSnapshotChunks(before, after)
    expect(diff.chunks).toEqual(['-1:0', '0:0', '1:0', '__world__'])
    expect(diff.modelChanges).toEqual({
      added: ['new'],
      removed: [],
      modified: ['edit', 'move'],
    })
  })

  it('没有差异时不产生待同步地块', () => {
    const value = snapshot([model('same', 0, 0)])
    expect(diffSnapshotChunks(value, structuredClone(value))).toMatchObject({
      chunks: [],
      worldChanged: false,
      environmentChanged: false,
      referenceFeatureOverridesChanged: false,
    })
  })

  it('参考底景覆盖记录变化会绑定到对应模型地块，缺失模型时落到 __world__', () => {
    const keep = model('keep', 0, 0)
    const before = snapshot([keep])
    const after = snapshot([keep], {
      referenceFeatureOverrides: [{
        featureId: 'bld-museum',
        modelId: 'keep',
        mode: 'converted',
        name: '博物馆（可编辑）',
        featureName: '中国工艺美术大师博物馆',
        createdAt: '2026-12-20T00:00:00.000Z',
      }],
    })
    const diff = diffSnapshotChunks(before, after)
    expect(diff).toMatchObject({
      chunks: ['0:0'],
      referenceFeatureOverridesChanged: true,
      modelChanges: { added: [], removed: [], modified: [] },
      worldChanged: false,
      environmentChanged: false,
    })

    const orphan = snapshot([keep], {
      referenceFeatureOverrides: [{ featureId: 'bld-museum', modelId: 'missing', mode: 'ai' }],
    })
    expect(diffSnapshotChunks(before, orphan).chunks).toEqual(['__world__'])
    expect(diffSnapshotChunks(after, structuredClone(after)).chunks).toEqual([])
  })

  it('为选中的模型给出在线状态地块，没有模型时退回当前地块', () => {
    const value = snapshot([model('a', 0, 0)])
    expect(presenceChunkForModel(value, 'a')).toBe('0:0')
    expect(presenceChunkForModel(value, 'missing')).toBe('0:0')
    expect(presenceChunkForModel(value, 'missing', '3:4')).toBe('3:4')
  })

  it('three r180 仅含 matrix 的序列化模型按矩阵平移分量归入参考校园粗粒度地块', () => {
    const world = {
      version: 1,
      sceneType: 'campus-reference',
      chunkSize: { width: 320, depth: 337 },
      chunks: [{ x: 0, z: 0 }],
    }
    const matrixOnly = {
      id: 'sandbox_1',
      name: '立方体 1',
      // 平移分量 x=205, y=0.012, z=348 写入列主序 matrix[12]/matrix[14]。
      object: {
        metadata: { version: 4.7 },
        object: { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 205, 0.012, 348, 1] },
      },
    }
    expect(modelChunkKey(matrixOnly, world)).toBe('1:1')
    const withPosition = {
      ...matrixOnly,
      object: { ...matrixOnly.object, object: { ...matrixOnly.object.object, position: [205, 0.012, 348] } },
    }
    expect(modelChunkKey(withPosition, world)).toBe('1:1')
  })

  it('未修改参考模型的轻量描述（只有 ID/位置/featureId）仍按位置分块，修改后升级为完整模型触发对应地块同步', () => {
    const world = {
      version: 1,
      sceneType: 'campus-reference',
      chunkSize: { width: 320, depth: 337 },
      chunks: [{ x: 0, z: 0 }],
    }
    const lightweight = {
      id: 'ref_tree-0001',
      name: '阔叶树',
      object: { position: [205, 0, 348] },
      referenceModel: { version: 1, featureId: 'tree-0001' },
    }
    expect(modelChunkKey(lightweight, world)).toBe('1:1')
    const before = snapshot([lightweight], { world, sceneType: 'campus-reference', referenceCampusEditableBuildings: true })
    expect(diffSnapshotChunks(before, structuredClone(before)).chunks).toEqual([])
    const modified = {
      id: 'ref_tree-0001',
      name: '阔叶树',
      object: { metadata: { version: 4.7 }, object: { name: '阔叶树', position: [210, 0, 348], userData: { referenceFeatureId: 'tree-0001' } } },
    }
    const after = snapshot([modified], { world, sceneType: 'campus-reference', referenceCampusEditableBuildings: true })
    const diff = diffSnapshotChunks(before, after)
    expect(diff.chunks).toEqual(['1:1'])
    expect(diff.modelChanges).toEqual({ added: [], removed: [], modified: ['ref_tree-0001'] })
  })

  it('带扩建地块的参考世界仍按 chunkSize 归属模型地块，扩建/回收世界变更归到 __world__', () => {
    const baseWorld = {
      version: 1,
      sceneType: 'campus-reference',
      chunkSize: { width: 320, depth: 337 },
      chunks: [{ x: 0, z: 0 }],
      bounds: { minX: -800, maxX: 800, minZ: -505, maxZ: 505 },
    }
    const expandedWorld = {
      ...baseWorld,
      chunks: [...baseWorld.chunks, { x: 3, z: 0 }],
      bounds: { minX: -800, maxX: 1120, minZ: -505, maxZ: 505 },
    }
    const addedOnExtension = model('added', 900, 10, '扩建地块模型')
    expect(modelChunkKey(addedOnExtension, expandedWorld)).toBe('3:0')
    const before = snapshot([], { world: baseWorld, sceneType: 'campus-reference' })
    const after = snapshot([addedOnExtension], { world: expandedWorld, sceneType: 'campus-reference' })
    const diff = diffSnapshotChunks(before, after)
    expect(diff.chunks).toEqual(['3:0', '__world__'])
    expect(diff.worldChanged).toBe(true)
    expect(diff.modelChanges).toEqual({ added: ['added'], removed: [], modified: [] })
    expect(presenceChunkForModel(after, 'added')).toBe('3:0')

    // 仅回收新增地块（无模型变化）仍通过 __world__ 锁同步世界结构。
    const reclaimed = diffSnapshotChunks(after, snapshot([addedOnExtension], {
      world: baseWorld,
      sceneType: 'campus-reference',
    }))
    expect(reclaimed.chunks).toEqual(['__world__'])
    expect(reclaimed.worldChanged).toBe(true)
    expect(reclaimed.modelChanges).toEqual({ added: [], removed: [], modified: [] })
  })

  it('回收初始参考地块后的世界仍按 __world__ 同步，快照保留收缩后的地块列表与 bounds', () => {
    const worldWithBaseChunks = {
      version: 1,
      sceneType: 'campus-reference',
      chunkSize: { width: 320, depth: 337 },
      chunks: [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: -1 }],
      bounds: { minX: -160, maxX: 480, minZ: -505, maxZ: 168.5 },
    }
    const reclaimedBaseWorld = {
      ...worldWithBaseChunks,
      chunks: [{ x: 0, z: 0 }],
      bounds: { minX: -160, maxX: 160, minZ: -168.5, maxZ: 168.5 },
    }
    const keptModel = model('center-model', 0, 0)
    const before = snapshot([keptModel], { world: worldWithBaseChunks, sceneType: 'campus-reference' })
    const after = snapshot([keptModel], { world: reclaimedBaseWorld, sceneType: 'campus-reference' })
    const diff = diffSnapshotChunks(before, after)
    expect(diff.chunks).toEqual(['__world__'])
    expect(diff.worldChanged).toBe(true)
    expect(diff.modelChanges).toEqual({ added: [], removed: [], modified: [] })
    expect(after.world.chunks).toEqual([{ x: 0, z: 0 }])
    expect(after.world.bounds).toEqual(reclaimedBaseWorld.bounds)
    // 模型仍归属锚点地块，不随初始地块回收漂移。
    expect(presenceChunkForModel(after, 'center-model')).toBe('0:0')
  })
})

describe('共享世界 GLB 轻量条目协作', () => {
  const ASSET_ID = 'sglb-12345678-1234-4123-8123-123456789abc'

  function glbModel(id, x, z, { assetId = ASSET_ID, withObject = true } = {}) {
    return {
      id,
      name: id,
      ...(withObject
        ? { object: { position: [x, 0, z], rotation: [0, 0, 0], scale: [1, 1, 1] } }
        : {}),
      sandboxGlb: {
        assetId,
        originalName: `${id}.glb`,
        contentUrl: `/api/v1/assets/sandbox-glb/${assetId}/content`,
      },
    }
  }

  it('按 object.position 计算地块，新增/移动/删除 GLB 条目都进入正确分块', () => {
    const before = snapshot([glbModel('keep', 0, 0), glbModel('move', 1, 1), glbModel('gone', 30, 0)])
    const after = snapshot([
      glbModel('keep', 0, 0),
      glbModel('move', -30, 1),
      glbModel('added', 60, 0),
    ])
    expect(modelChunkKey(glbModel('glb-a', 30, 0), before.world)).toBe('1:0')
    const diff = diffSnapshotChunks(before, after)
    expect(diff.chunks).toEqual(['-1:0', '0:0', '1:0'])
    expect(diff.modelChanges).toEqual({
      added: ['added'],
      removed: ['gone'],
      modified: ['move'],
    })
  })

  it('GLB 资源引用变化会判定为修改，重复快照保持零差异', () => {
    const before = snapshot([glbModel('a', 0, 0)])
    const replaced = snapshot([glbModel('a', 0, 0, { assetId: 'sglb-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' })])
    const diff = diffSnapshotChunks(before, replaced)
    expect(diff.modelChanges).toEqual({ added: [], removed: [], modified: ['a'] })
    expect(diff.chunks).toEqual(['0:0'])
    expect(diffSnapshotChunks(before, structuredClone(before)).chunks).toEqual([])
  })

  it('缺少 object 字段或带额外字段的 GLB 条目不会抛错，默认归入 0:0', () => {
    const item = {
      ...glbModel('bare', 0, 0, { withObject: false }),
      extraField: { retained: true },
    }
    expect(() => modelChunkKey(item, { chunkSize: { width: 54, depth: 42 } })).not.toThrow()
    expect(modelChunkKey(item, { chunkSize: { width: 54, depth: 42 } })).toBe('0:0')
    expect(presenceChunkForModel(snapshot([item]), 'bare')).toBe('0:0')
    const diff = diffSnapshotChunks(snapshot([]), snapshot([item]))
    expect(diff.modelChanges.added).toEqual(['bare'])
    expect(diff.chunks).toEqual(['0:0'])
  })
})

describe('协作 API 客户端', () => {
  const BASE = 'http://api.local/api/v1'
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

  it('读取工作区与状态时使用 Cookie 会话', async () => {
    const fetchImpl = vi.fn(async () => json({ workspace: { revision: 1 } }))
    const client = createCollabClient({ baseUrl: BASE, fetchImpl })

    await client.fetchWorkspace()
    await client.fetchStatus()

    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      `${BASE}/collab/workspace`,
      `${BASE}/collab/status`,
    ])
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ credentials: 'include', method: 'GET' })
  })

  it('保存时发送快照、改动地块与期望版本', async () => {
    const fetchImpl = vi.fn(async () => json({ ok: true, revision: 2, chunkVersions: { '0:0': 2 } }))
    const client = createCollabClient({ baseUrl: BASE, fetchImpl })
    const value = snapshot([model('a', 0, 0)])

    await client.saveWorkspace({
      snapshot: value,
      changedChunks: ['0:0', '__world__'],
      expectedVersions: { '0:0': 1, __world__: 3 },
    })

    const [url, options] = fetchImpl.mock.calls[0]
    expect(url).toBe(`${BASE}/collab/workspace`)
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toMatchObject({
      snapshot: value,
      changedChunks: ['0:0', '__world__'],
      expectedVersions: { '0:0': 1, __world__: 3 },
    })
  })

  it('409 响应保留错误码、状态和冲突详情', async () => {
    const fetchImpl = vi.fn(async () => json({
      code: 'CHUNK_LOCKED',
      message: '地块 0:0 正由其他成员编辑',
      conflicts: [{ chunkKey: '0:0', displayName: '小林' }],
    }, 409))
    const client = createCollabClient({ baseUrl: BASE, fetchImpl })

    const error = await client.acquireLocks({ chunkKeys: ['0:0'] }).catch(value => value)
    expect(error).toMatchObject({
      name: 'CollabRequestError',
      status: 409,
      code: 'CHUNK_LOCKED',
      message: '地块 0:0 正由其他成员编辑',
    })
    expect(error.payload.conflicts[0].displayName).toBe('小林')
  })

  it('心跳和释放锁都发到对应路径', async () => {
    const fetchImpl = vi.fn(async () => json({ ok: true }))
    const client = createCollabClient({ baseUrl: BASE, fetchImpl })

    await client.heartbeatLocks({ chunkKeys: ['0:0'], currentChunk: '0:0' })
    await client.releaseLocks({ chunkKeys: ['0:0'] })
    await client.forceUnlock({ chunkKeys: ['0:0'] })

    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      `${BASE}/collab/locks/heartbeat`,
      `${BASE}/collab/locks/release`,
      `${BASE}/admin/collab/force-unlock`,
    ])
  })
})

describe('共享世界 GLB 编辑数据协作兼容', () => {
  const ASSET_ID = 'sglb-12345678-1234-4123-8123-123456789abc'
  function glbItem(edits) {
    return {
      id: 'glb-edit',
      name: 'GLB 编辑模型',
      object: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      sandboxGlb: {
        assetId: ASSET_ID,
        originalName: 'chair.glb',
        contentUrl: `/api/v1/assets/sandbox-glb/${ASSET_ID}/content`,
        ...(edits ? { edits } : {}),
      },
    }
  }

  it('GLB 编辑字段（材质/部件/碰撞/新增部件）变化触发同地块修改，并在合并快照中完整保留', () => {
    const before = snapshot([glbItem(null)])
    const edits = {
      version: 1,
      parts: { Body: { hidden: true, position: [1, 0, 0] } },
      materials: { Metal: { color: '#ff0000' } },
      colliders: { bounds: false, parts: { Body: true } },
      additions: [{ id: 'awning-1', kind: 'primitive', name: '雨棚', shape: 'box', dimensions: { width: 2, height: 0.2, depth: 1 }, position: [0, 2, 0], color: '#888888' }],
    }
    const after = snapshot([glbItem(edits)])
    const diff = diffSnapshotChunks(before, after)
    expect(diff.chunks).toEqual(['0:0'])
    expect(diff.modelChanges).toEqual({ added: [], removed: [], modified: ['glb-edit'] })
    expect(diffSnapshotChunks(after, structuredClone(after)).chunks).toEqual([])
    // 旧 GLB 条目（无 edits）与新条目在同一位置分块归属一致
    expect(modelChunkKey(glbItem(null), before.world)).toBe(modelChunkKey(glbItem(edits), before.world))
    expect(JSON.parse(JSON.stringify(after.models[0].sandboxGlb.edits))).toEqual(edits)
  })
})

describe('共享世界 模型资产实例条目', () => {
  const HASH_A = 'a'.repeat(64)
  const HASH_B = 'b'.repeat(64)
  const world = {
    version: 1,
    sceneType: 'campus-reference',
    chunkSize: { width: 320, depth: 337 },
    chunks: [{ x: 0, z: 0 }],
    bounds: { minX: -800, maxX: 800, minZ: -505, maxZ: 505 },
  }
  function assetInstance(id, x, z, hash = HASH_A, extra = {}) {
    return {
      id,
      name: id,
      assetRef: { assetId: 'sma_' + hash, hash, version: 1 },
      object: { position: [x, 0, z], scale: [1, 1, 1] },
      ...extra,
    }
  }
  function assetSnapshot(models, extra = {}) {
    return snapshot(models, {
      version: 5,
      assetFormatVersion: 1,
      world,
      assets: [{ assetId: 'sma_' + HASH_A, hash: HASH_A, version: 1, assetType: 'recipe' }],
      ...extra,
    })
  }

  it('按实例位置分块，覆写/资产引用/变换变化都触发对应地块同步，重复快照零差异', () => {
    const before = assetSnapshot([
      assetInstance('tree-a', 0, 0),
      assetInstance('tree-b', 300, -200),
    ])
    expect(modelChunkKey(assetInstance('tree-a', 0, 0), world)).toBe('0:0')
    expect(modelChunkKey(assetInstance('tree-b', 300, -200), world)).toBe('1:-1')
    expect(diffSnapshotChunks(before, structuredClone(before)).chunks).toEqual([])

    const after = assetSnapshot([
      assetInstance('tree-a', 0, 0, HASH_A, { overrides: { appearance: { crownColor: '#ff0000' } } }),
      assetInstance('tree-b', 300, -200, HASH_A, { object: { position: [300, 0, -200], scale: [4, 9, 4] } }),
      assetInstance('building-c', 10, 10, HASH_B),
    ])
    const diff = diffSnapshotChunks(before, after)
    expect(diff.modelChanges).toEqual({ added: ['building-c'], removed: [], modified: ['tree-a', 'tree-b'] })
    expect(diff.chunks).toEqual(['0:0', '1:-1'])
    expect(presenceChunkForModel(after, 'building-c')).toBe('0:0')

    // 替换实例引用的资产也算修改。
    const replacedAsset = assetSnapshot([
      assetInstance('tree-a', 0, 0, HASH_B),
      assetInstance('tree-b', 300, -200),
    ])
    expect(diffSnapshotChunks(before, replacedAsset).modelChanges).toEqual({
      added: [], removed: [], modified: ['tree-a'],
    })
  })
})
