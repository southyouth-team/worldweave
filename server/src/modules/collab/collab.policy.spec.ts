import {
  diffSnapshotChunks,
  findDuplicateModelIds,
  findPublishedModelViolations,
  mergeSnapshotChunks,
  modelChunkKey,
  normalizeChunkKeys,
  normalizeReturningRows,
  type SnapshotModel,
} from './collab.policy';

function snapshot(models: SnapshotModel[], extra: Record<string, any> = {}) {
  return {
    version: 4,
    world: {
      version: 1,
      chunkSize: { width: 54, depth: 42 },
      chunks: [{ x: 0, z: 0 }],
    },
    environment: { time: 12, weather: 'clear' },
    models,
    ...extra,
  };
}

function model(id: string, x: number, z: number, name = id): SnapshotModel {
  return {
    id,
    name,
    object: {
      metadata: { version: 4.6 },
      object: { name, position: [x, 0, z] },
    },
  };
}

describe('collab policy', () => {
  it('maps model positions to ground chunk keys, including negative coordinates', () => {
    const world = { chunkSize: { width: 54, depth: 42 } };
    expect(modelChunkKey(model('a', 0, 0), world)).toBe('0:0');
    expect(modelChunkKey(model('b', 27.1, 0), world)).toBe('1:0');
    expect(modelChunkKey(model('c', -27.1, 0), world)).toBe('-1:0');
    expect(modelChunkKey(model('d', 0, -21.1), world)).toBe('0:-1');
  });

  it('rejects malformed chunk keys and keeps the world lock key', () => {
    expect(normalizeChunkKeys(['0:0', '__world__', '2:-3'])).toEqual(['0:0', '2:-3', '__world__']);
    expect(() => normalizeChunkKeys([])).toThrow();
    expect(() => normalizeChunkKeys(['0:0', '0:0'])).toThrow();
    expect(() => normalizeChunkKeys(['0:0 ', 'x:y'])).toThrow();
  });

  it('detects model additions, removals, edits, and global changes', () => {
    const before = snapshot([model('keep', 0, 0), model('move', 1, 1), model('edit', 30, 0)]);
    const after = snapshot(
      [model('keep', 0, 0), model('move', -30, 1), model('edit', 30, 0, 'renamed'), model('new', 60, 0)],
      { environment: { time: 18, weather: 'clear' } },
    );

    const diff = diffSnapshotChunks(before, after);
    expect(diff.chunks).toEqual(['-1:0', '0:0', '1:0', '__world__']);
    expect(diff.modelChanges.added).toEqual(['new']);
    expect(diff.modelChanges.removed).toEqual([]);
    expect(diff.modelChanges.modified.sort()).toEqual(['edit', 'move']);
    expect(diff.worldChanged).toBe(false);
    expect(diff.environmentChanged).toBe(true);
  });

  it('merges only the changed chunks into the server snapshot', () => {
    const current = snapshot([model('maple', 0, 0), model('pine', 60, 0)]);
    const incoming = snapshot([
      model('maple', 0, 0, 'maple-renamed'),
      model('pine', 60, 0),
      model('oak', 0, 10),
    ]);

    const merged = mergeSnapshotChunks(current, incoming, ['0:0']);
    expect(merged.models.map((item: any) => item.id)).toEqual(['pine', 'maple', 'oak']);
    expect(merged.models.find((item: any) => item.id === 'maple')!.name).toBe('maple-renamed');
    expect(merged.models.find((item: any) => item.id === 'oak')!.name).toBe('oak');

    const global = mergeSnapshotChunks(current, incoming, ['__world__'], {
      environmentChanged: true,
      worldChanged: true,
    });
    expect(global.environment?.time).toBe(incoming.environment.time);
    expect(global.models).toHaveLength(2);
  });

  it('detects duplicate model ids after a cross-chunk merge', () => {
    const current = snapshot([model('a', 0, 0), model('b', 60, 0)]);
    const incoming = snapshot([model('a', 60, 0), model('b', 60, 0)]);
    const merged = mergeSnapshotChunks(current, incoming, ['1:0']);
    expect(findDuplicateModelIds(merged)).toEqual(['a']);
  });

  it('unwraps TypeORM DELETE/UPDATE RETURNING results without losing rows', () => {
    expect(normalizeReturningRows([[{ chunk_key: '1:0' }], 1])).toEqual([{ chunk_key: '1:0' }]);
    expect(normalizeReturningRows([{ chunk_key: '1:0' }])).toEqual([{ chunk_key: '1:0' }]);
    expect(normalizeReturningRows(null)).toEqual([]);
  });

  it('ignores client-derived capability documents when comparing published models', () => {
    const published = snapshot([model('published-a', 0, 0)]);
    const base = model('published-a', 0, 0);
    const withDerived = snapshot([{
      ...base,
      object: {
        metadata: { version: 4.6 },
        object: {
          name: 'published-a',
          position: [0, 0, 0],
          userData: { proceduralModelCapabilityControlDocument: { version: 1, controls: [] } },
        },
      },
    }]);
    expect(findPublishedModelViolations(published, withDerived)).toEqual([]);

    const derivedModel: any = withDerived.models[0];
    const publishedWithDoc = snapshot([derivedModel]);
    const editedDoc = snapshot([{
      ...derivedModel,
      object: {
        ...derivedModel.object,
        object: {
          ...derivedModel.object.object,
          userData: { proceduralModelCapabilityControlDocument: { version: 2, controls: [{ id: 'changed' }] } },
        },
      },
    }]);
    expect(findPublishedModelViolations(publishedWithDoc, editedDoc)).toEqual([
      { modelId: 'published-a', name: 'published-a', reason: 'modified' },
    ]);
  });

  it('protects published models from deletion and modification by members', () => {
    const published = snapshot([model('published-a', 0, 0), model('published-b', 60, 0)]);
    const untouched = snapshot([model('published-a', 0, 0), model('published-b', 60, 0), model('new', 10, 10)]);
    expect(findPublishedModelViolations(published, untouched)).toEqual([]);

    const modified = snapshot([model('published-a', 0, 0, 'changed'), model('new', 10, 10)]);
    expect(findPublishedModelViolations(published, modified)).toEqual([
      { modelId: 'published-a', name: 'published-a', reason: 'modified' },
      { modelId: 'published-b', name: 'published-b', reason: 'deleted' },
    ]);
  });

  it('keeps GLB reference entries intact across chunk diff/merge and published protection', () => {
    const assetId = 'sglb-12345678-1234-4123-8123-123456789abc';
    const glbModel = (id: string, x: number, z: number, extra: Record<string, any> = {}): SnapshotModel => ({
      id,
      name: id,
      object: { position: [x, 0, z], rotation: [0, 0, 0], scale: [1, 1, 1] },
      sandboxGlb: {
        assetId,
        originalName: `${id}.glb`,
        contentUrl: `/api/v1/assets/sandbox-glb/${assetId}/content`,
      },
      ...extra,
    });
    const world = { chunkSize: { width: 54, depth: 42 } };
    expect(modelChunkKey(glbModel('glb-a', 30, 0), world)).toBe('1:0');

    const before = snapshot([glbModel('glb-a', 0, 0), glbModel('glb-b', 60, 0)]);
    const moved = glbModel('glb-a', 30, 0, { name: 'glb-a-moved' });
    const incoming = snapshot([moved, glbModel('glb-c', 0, 10)]);
    const diff = diffSnapshotChunks(before, incoming);
    expect(diff.chunks).toEqual(['0:0', '1:0']);
    expect(diff.modelChanges).toEqual({
      added: ['glb-c'],
      removed: ['glb-b'],
      modified: ['glb-a'],
    });

    const merged = mergeSnapshotChunks(before, incoming, ['0:0', '1:0']);
    expect(merged.models.map((item) => item.id).sort()).toEqual(['glb-a', 'glb-c']);
    expect(merged.models.find((item) => item.id === 'glb-a')).toMatchObject({
      name: 'glb-a-moved',
      object: { position: [30, 0, 0] },
      sandboxGlb: { assetId, originalName: 'glb-a.glb' },
    });
    expect(merged.models.find((item) => item.id === 'glb-c')?.sandboxGlb?.assetId).toBe(assetId);

    // 缺少 object 的 GLB 条目默认归入 0:0，不因缺字段或额外字段抛错。
    const bare: SnapshotModel = {
      id: 'glb-bare',
      name: 'bare',
      sandboxGlb: { assetId, originalName: 'bare.glb' },
    };
    expect(modelChunkKey(bare, world)).toBe('0:0');
    expect(() => diffSnapshotChunks(snapshot([]), snapshot([bare]))).not.toThrow();

    // 已发布 GLB 的位置或资源引用变化都算修改，删除算删除。
    expect(findPublishedModelViolations(before, snapshot([glbModel('glb-a', 30, 0), glbModel('glb-b', 60, 0)]))).toEqual([
      { modelId: 'glb-a', name: 'glb-a', reason: 'modified' },
    ]);
    const replaced = glbModel('glb-a', 0, 0, {
      sandboxGlb: { assetId: 'sglb-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', originalName: 'glb-a.glb' },
    });
    expect(findPublishedModelViolations(before, snapshot([replaced, glbModel('glb-b', 60, 0)]))).toEqual([
      { modelId: 'glb-a', name: 'glb-a', reason: 'modified' },
    ]);
    expect(findPublishedModelViolations(before, snapshot([glbModel('glb-a', 0, 0)]))).toEqual([
      { modelId: 'glb-b', name: 'glb-b', reason: 'deleted' },
    ]);
  });
});

describe('GLB 编辑层协作保留', () => {
  const assetId = 'sglb-12345678-1234-4123-8123-123456789abc';
  const edits = {
    version: 1,
    parts: { Body: { hidden: true, deleted: false, position: [1, 0, 0] } },
    materials: { Metal: { color: '#ff0000', roughness: 0.2 } },
    colliders: { bounds: false, parts: { Body: true } },
    additions: [{
      id: 'awning-1',
      kind: 'primitive',
      name: '雨棚',
      shape: 'box',
      dimensions: { width: 2, height: 0.2, depth: 1 },
      position: [0, 2, 0],
      color: '#888888',
    }],
  };
  const glb = (id: string, x: number, z: number, withEdits: boolean): SnapshotModel => ({
    id,
    name: 'GLB 模型',
    object: { position: [x, 0, z], rotation: [0, 0, 0], scale: [1, 1, 1] },
    sandboxGlb: {
      assetId,
      originalName: 'chair.glb',
      ...(withEdits ? { edits } : {}),
    },
  });

  it('diff 将编辑字段变化视为修改，merge 按地块保留完整 GLB 编辑数据', () => {
    const before = snapshot([glb('glb-a', 0, 0, false)]);
    const incoming = snapshot([glb('glb-a', 0, 0, true)]);
    const diff = diffSnapshotChunks(before, incoming);
    expect(diff.chunks).toEqual(['0:0']);
    expect(diff.modelChanges).toEqual({ added: [], removed: [], modified: ['glb-a'] });

    const merged = mergeSnapshotChunks(before, incoming, ['0:0']);
    expect(merged.models[0].sandboxGlb).toMatchObject({ assetId, originalName: 'chair.glb', edits });
    // 旧快照无 edits 仍然兼容且分块一致
    expect(modelChunkKey(glb('old', 0, 0, false), before.world)).toBe('0:0');
    // 已发布 GLB 的编辑数据变化会被保护检测为 modified
    expect(findPublishedModelViolations(before, incoming)).toEqual([
      { modelId: 'glb-a', name: 'GLB 模型', reason: 'modified' },
    ]);
  });
});

describe('collab policy: model asset references and frozen manifest', () => {
  const HASH_A = 'a'.repeat(64);
  const HASH_B = 'b'.repeat(64);
  const HASH_C = 'c'.repeat(64);

  function assetInstance(id: string, x: number, assetId: string, hash: string, extra: Record<string, any> = {}) {
    return {
      id,
      name: id,
      assetRef: { assetId, hash, version: 1 },
      object: { position: [x, 0, 0], scale: [1, 1, 1] },
      ...extra,
    };
  }

  function assetSnapshot(models: any[], assets: any[], extra: Record<string, any> = {}) {
    return snapshot(models, {
      version: 5,
      assetFormatVersion: 1,
      assets,
      ...extra,
    });
  }

  it('按实例位置分块并识别 assetRef / 实例覆盖变化为修改', () => {
    const before = assetSnapshot(
      [assetInstance('tree-a', 0, 'sma_a', HASH_A), assetInstance('tree-b', 60, 'sma_a', HASH_A)],
      [{ assetId: 'sma_a', hash: HASH_A, version: 1, assetType: 'recipe' }],
    );
    const after = assetSnapshot(
      [
        assetInstance('tree-a', 0, 'sma_a', HASH_A, { overrides: { appearance: { crownColor: '#ff0000' } } }),
        assetInstance('tree-b', 80, 'sma_a', HASH_A, { object: { position: [80, 0, 0], scale: [2, 5, 2] } }),
      ],
      [{ assetId: 'sma_a', hash: HASH_A, version: 1, assetType: 'recipe' }],
    );
    const diff = diffSnapshotChunks(before, after);
    expect(diff.modelChanges).toEqual({ added: [], removed: [], modified: ['tree-a', 'tree-b'] });
    expect(diff.chunks).toEqual(['0:0', '1:0']);
    expect(modelChunkKey(assetInstance('tree-b', 80, 'sma_a', HASH_A), before.world)).toBe('1:0');
    expect(diffSnapshotChunks(after, structuredClone(after)).chunks).toEqual([]);
  });

  it('合并地块时保留当前资产并合并新引用资产清单（不要求 __world__ 锁）', () => {
    const current = assetSnapshot(
      [
        assetInstance('a', 0, 'sma_a', HASH_A),
        assetInstance('keep-b', 60, 'sma_b', HASH_B),
      ],
      [
        { assetId: 'sma_a', hash: HASH_A, version: 1, assetType: 'recipe' },
        { assetId: 'sma_b', hash: HASH_B, version: 1, assetType: 'serialized' },
      ],
    );
    const incoming = assetSnapshot(
      [
        assetInstance('a', 0, 'sma_a', HASH_A),
        assetInstance('new-c', 0, 'sma_c', HASH_C),
      ],
      [
        { assetId: 'sma_a', hash: HASH_A, version: 1, assetType: 'recipe' },
        { assetId: 'sma_c', hash: HASH_C, version: 1, assetType: 'recipe' },
      ],
    );
    const merged = mergeSnapshotChunks(current, incoming, ['0:0']);
    expect(merged.models.map((model: any) => model.id)).toEqual(['keep-b', 'a', 'new-c']);
    expect(merged.assetFormatVersion).toBe(1);
    expect(merged.assets).toEqual([
      { assetId: 'sma_a', hash: HASH_A, version: 1, assetType: 'recipe' },
      { assetId: 'sma_b', hash: HASH_B, version: 1, assetType: 'serialized' },
      { assetId: 'sma_c', hash: HASH_C, version: 1, assetType: 'recipe' },
    ]);

    // 仅更新世界字段（__world__ 锁）时资产清单也不能被 deletedFields 删除。
    const withWorld = assetSnapshot(
      [assetInstance('a', 0, 'sma_a', HASH_A)],
      [{ assetId: 'sma_a', hash: HASH_A, version: 1, assetType: 'recipe' }],
      { world: { version: 1, chunkSize: { width: 54, depth: 42 }, chunks: [{ x: 0, z: 0 }, { x: 1, z: 0 }] } },
    );
    const worldMerged = mergeSnapshotChunks(current, withWorld, ['__world__']);
    expect((worldMerged.assets || []).map((asset: any) => asset.assetId)).toEqual(['sma_a', 'sma_b']);
  });

  it('同一 assetId 哈希不一致时拒绝合并', () => {
    const current = assetSnapshot(
      [assetInstance('a', 0, 'sma_a', HASH_A)],
      [{ assetId: 'sma_a', hash: HASH_A, version: 1 }],
    );
    const conflicting = assetSnapshot(
      [assetInstance('b', 60, 'sma_a', HASH_B)],
      [{ assetId: 'sma_a', hash: HASH_B, version: 1 }],
    );
    expect(() => mergeSnapshotChunks(current, conflicting, ['1:0'])).toThrow(/ASSET_HASH_CONFLICT/);
  });
});
