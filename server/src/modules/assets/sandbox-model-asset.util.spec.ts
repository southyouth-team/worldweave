import {
  buildSandboxModelAsset,
  canonicalJson,
  collectSnapshotAssetRefs,
  freezeSnapshotAssetManifest,
  isAssetBackedSnapshot,
  normalizeSandboxModelAssetPayload,
  sanitizeSandboxModelAssetMetadata,
  sortJsonKeysDeep,
} from './sandbox-model-asset.util';

describe('sandbox model asset util', () => {
  it('sorts keys deeply for stable canonical hashing', () => {
    const left = { b: 1, a: { d: 2, c: [3, { y: 1, x: 2 }] } };
    const right = { a: { c: [3, { x: 2, y: 1 }], d: 2 }, b: 1 };
    expect(canonicalJson(left)).toBe(canonicalJson(right));
    expect(Object.keys(sortJsonKeysDeep(left))).toEqual(['a', 'b']);
  });

  it('normalizes recipes without instance fields so identical models dedupe', () => {
    const recipe = {
      kind: 'area',
      areaType: 'plaza',
      featureId: 'bld-a',
      name: '广场 A',
      polygon: [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: 1 }],
      surfaceColor: '#d9cfb8',
    };
    const left = buildSandboxModelAsset({
      assetType: 'recipe',
      payload: { recipeKind: 'area', recipe },
      metadata: { name: 'A' },
    });
    const right = buildSandboxModelAsset({
      assetType: 'recipe',
      payload: { recipeKind: 'area', recipe: { ...recipe, featureId: 'bld-b', name: '广场 B', position: { x: 9, z: 9 } } },
      metadata: { name: 'B' },
    });
    expect(left.assetId).toBe(right.assetId);
    expect(left.hash).toBe(right.hash);
    expect(left.assetId).toBe('sma_' + left.hash);
    expect((left.payload.recipe as any).featureId).toBeUndefined();
    expect((left.payload.recipe as any).name).toBeUndefined();
    expect((left.payload.recipe as any).surfaceColor).toBe('#d9cfb8');
  });

  it('strips transient serialized fields (uuid/sandboxModelId/control document) before hashing', () => {
    const make = (suffix: string, x: number) => ({
      metadata: { version: 4.7 },
      object: {
        uuid: 'root-' + suffix,
        type: 'Group',
        name: '模型',
        userData: {
          sandboxModelId: 'sandbox_' + suffix,
          isSandboxModel: true,
          staticBatched: true,
          proceduralModelCapabilityControlDocument: { version: 1, suffix },
          referenceFeatureId: 'bld-a',
        },
        matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1],
        children: [{ uuid: 'child-' + suffix, type: 'Mesh', geometry: 'g1', material: 'm1' }],
      },
    });
    const left = buildSandboxModelAsset({ assetType: 'serialized', payload: { object: make('a', 1) } });
    const right = buildSandboxModelAsset({ assetType: 'serialized', payload: { object: make('b', 2) } });
    expect(left.hash).toBe(right.hash);
    const serializedRoot = (left.payload.object as any).object;
    expect(serializedRoot.uuid).toBeUndefined();
    expect(serializedRoot.userData.sandboxModelId).toBeUndefined();
    expect(serializedRoot.userData.proceduralModelCapabilityControlDocument).toBeUndefined();
    expect(serializedRoot.children[0].uuid).toBeUndefined();
    expect(serializedRoot.userData.referenceFeatureId).toBe('bld-a');
  });

  it('validates asset types and cap payload size/missing required fields', () => {
    expect(() => normalizeSandboxModelAssetPayload('unknown', {})).toThrow(/不支持的模型资产类型/);
    expect(() => normalizeSandboxModelAssetPayload('recipe', { recipeKind: 'building' })).toThrow(/缺少 recipe/);
    expect(() => normalizeSandboxModelAssetPayload('serialized', {})).toThrow(/缺少 object/);
    expect(() => normalizeSandboxModelAssetPayload('procedural', {})).toThrow(/缺少程序化源码/);
    expect(() => normalizeSandboxModelAssetPayload('glb', {})).toThrow(/sandboxGlb/);
    expect(normalizeSandboxModelAssetPayload('glb', { sandboxGlb: { assetId: 'sglb-x' } })).toMatchObject({
      sandboxGlb: { assetId: 'sglb-x' },
    });
  });

  it('strips sensitive keys from public metadata', () => {
    const metadata = sanitizeSandboxModelAssetMetadata({
      name: '建筑',
      uploadedBy: 'user-1',
      nested: { email: 'a@b.c', token: 'secret', keep: true },
    });
    expect(metadata).toEqual({ name: '建筑', nested: { keep: true } });
  });

  it('collects and freezes snapshot asset references and detects conflicts', () => {
    const hashA = 'a'.repeat(64);
    const hashB = 'b'.repeat(64);
    const snapshot = {
      assetFormatVersion: 1,
      assets: [{ assetId: 'sma_a', hash: hashA, version: 1, assetType: 'recipe' }],
      models: [
        { id: 'm1', assetRef: { assetId: 'sma_a', hash: hashA, version: 1 } },
        { id: 'm2', assetRef: { assetId: 'sma_b', hash: hashB, version: 1, assetType: 'serialized' } },
      ],
    };
    expect(isAssetBackedSnapshot(snapshot)).toBe(true);
    expect(isAssetBackedSnapshot({ version: 4, models: [] })).toBe(false);
    const { refs, issues } = collectSnapshotAssetRefs(snapshot);
    expect(issues).toEqual([]);
    expect(refs).toEqual([
      { assetId: 'sma_a', hash: hashA, version: 1, assetType: 'recipe' },
      { assetId: 'sma_b', hash: hashB, version: 1, assetType: 'serialized' },
    ]);
    const frozen = freezeSnapshotAssetManifest({
      ...snapshot,
      assets: [],
    });
    expect((frozen.assets as any[]).map(item => item.assetId)).toEqual(['sma_a', 'sma_b']);

    const conflict = collectSnapshotAssetRefs({
      assetFormatVersion: 1,
      assets: [{ assetId: 'sma_a', hash: hashA, version: 1 }],
      models: [{ id: 'm1', assetRef: { assetId: 'sma_a', hash: hashB, version: 1 } }],
    });
    expect(conflict.issues[0]).toMatch(/不一致/);
    expect(() => freezeSnapshotAssetManifest({
      assetFormatVersion: 1,
      assets: [{ assetId: 'sma_a', hash: hashA, version: 1 }],
      models: [{ id: 'm1', assetRef: { assetId: 'sma_a', hash: hashB, version: 1 } }],
    })).toThrow();
  });
});
