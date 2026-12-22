import { buildSandboxModelAsset } from './sandbox-model-asset.util';

const lib = require('../../../scripts/model-assets-migration-lib.cjs');

function referenceDataset() {
  return {
    type: 'FeatureCollection',
    metadata: {
      id: 'reference-campus-v2',
      bounds: { left: 153, top: 49, right: 844, bottom: 466 },
      coordinateTransform: { worldUnitsPerPixel: 1, worldUnitsPerMeter: 1, scalePxPerMeter: 1 },
      spawnPixel: [372.5743, 177.8158],
      isReferenceData: true,
      surveyed: false,
    },
    features: [
      {
        type: 'Feature',
        id: 'bld-a',
        geometry: { type: 'Polygon', coordinates: [[[153, 49], [253, 49], [253, 149], [153, 149], [153, 49]]] },
        properties: {
          id: 'bld-a', name: '示例楼 A', featureType: 'building', kind: 'culture', originalKind: 'culture',
          template: '庭院楼', height: 12, height_m: 12, floors: 3, confidence: 'high', referenceData: true,
        },
      },
      {
        type: 'Feature',
        id: 'bld-b',
        geometry: { type: 'Polygon', coordinates: [[[500, 49], [600, 49], [600, 149], [500, 149], [500, 49]]] },
        properties: {
          id: 'bld-b', name: '示例楼 B', featureType: 'building', kind: 'culture', originalKind: 'culture',
          template: '庭院楼', height: 12, height_m: 12, floors: 3, confidence: 'high', referenceData: true,
        },
      },
      {
        type: 'Feature',
        id: 'road-a',
        geometry: { type: 'LineString', coordinates: [[200, 200], [400, 220], [600, 200]] },
        properties: { id: 'road-a', name: '示例路', featureType: 'road', originalKind: 'arterial', width_m: 12, confidence: 'medium', referenceData: true },
      },
      {
        type: 'Feature',
        id: 'water-a',
        geometry: { type: 'Polygon', coordinates: [[[300, 300], [500, 300], [500, 400], [300, 400], [300, 300]]] },
        properties: { id: 'water-a', name: '示例湖', featureType: 'water', kind: 'lake', confidence: 'medium', referenceData: true },
      },
      ...[0, 1, 2].map(index => ({
        type: 'Feature',
        id: `tree-000${index + 1}`,
        geometry: { type: 'Point', coordinates: [index === 1 ? 210 : 200, index === 2 ? 310 : 300] },
        properties: {
          id: `tree-000${index + 1}`, name: '阔叶树', featureType: 'object', objectType: 'tree',
          treeType: 'b', treeTypeName: '阔叶树', treeGroup: 'scatter', crownRadiusM: 3 + index, heightM: 8 + index,
          confidence: 'medium', referenceData: true,
        },
      })),
    ],
  };
}

function legacySnapshot() {
  return {
    version: 4,
    sceneType: 'campus-reference',
    world: {
      version: 1,
      sceneType: 'campus-reference',
      chunkSize: { width: 320, depth: 337 },
      chunks: [{ x: 0, z: 0 }],
      bounds: { minX: -800, maxX: 800, minZ: -505, maxZ: 505 },
    },
    environment: { time: 14, weather: 'clear' },
    referenceCampusEditableBuildings: true,
    models: [
      { id: 'ref_bld-a', name: '示例楼 A', object: { position: [0, 0, 0] }, referenceModel: { version: 1, featureId: 'bld-a' } },
      { id: 'ref_bld-b', name: '示例楼 B', object: { position: [250, 0, 0] }, referenceModel: { version: 1, featureId: 'bld-b' } },
      { id: 'ref_road-a', name: '示例路', object: { position: [100, 0, 50] }, referenceModel: { version: 1, featureId: 'road-a' } },
      { id: 'ref_water-a', name: '示例湖', object: { position: [0, 0, 200] }, referenceModel: { version: 1, featureId: 'water-a' } },
      { id: 'ref_tree-0001', name: '阔叶树', object: { position: [-50, 0, 100] }, referenceModel: { version: 1, featureId: 'tree-0001' } },
      { id: 'ref_tree-0002', name: '阔叶树', object: { position: [-40, 0, 100] }, referenceModel: { version: 1, featureId: 'tree-0002' } },
      { id: 'ref_tree-0003', name: '阔叶树', object: { position: [-30, 0, 100] }, referenceModel: { version: 1, featureId: 'tree-0003' } },
      {
        id: 'ref_bld-full',
        name: '完整模型',
        object: {
          metadata: { version: 4.7 },
          object: {
            uuid: 'root-1',
            type: 'Group',
            name: '完整模型',
            userData: { referenceFeatureId: 'bld-a', sandboxModelId: 'ref_bld-full' },
            matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 12, 0, 34, 1],
            children: [],
          },
        },
        referenceFeatureOverrides: [],
      },
      {
        id: 'glb-1',
        name: '长椅',
        object: { position: [10, 0, 10], rotation: [0, 0, 0], scale: [1, 1, 1] },
        sandboxGlb: { assetId: 'sglb-12345678-1234-4123-8123-123456789abc', originalName: 'bench.glb' },
      },
    ],
  };
}

describe('model assets migration lib', () => {
  it('converts lightweight reference entries into deduped recipe assets + instances', () => {
    const result = lib.migrateSnapshotToModelAssets({
      referenceDataset: referenceDataset(),
      snapshot: legacySnapshot(),
    });
    expect(result.alreadyMigrated).toBe(false);
    expect(result.warnings).toEqual([]);
    expect(result.snapshot.version).toBe(5);
    expect(result.snapshot.assetFormatVersion).toBe(1);
    expect(result.snapshot.models).toHaveLength(9);
    expect(result.snapshot.referenceFeatureOverrides).toBeUndefined();

    const byId = new Map(result.snapshot.models.map((model: any) => [model.id, model]));
    const trees = [1, 2, 3].map(index => byId.get(`ref_tree-000${index}`) as any);
    // 树资产按树形变体归一化：同变体（0001/0003）共享同一资产，不同变体（0002）另一份；
    // 实例通过 scale 与外观覆盖还原各自冠幅/树高/颜色。
    expect(trees[0].assetRef.assetId).toBe(trees[2].assetRef.assetId);
    expect(trees[1].assetRef.assetId).not.toBe(trees[0].assetRef.assetId);
    expect(trees[0].object.scale).toEqual([3, 8, 3]);
    expect(trees[1].object.scale).toEqual([4, 9, 4]);
    expect(trees[0].overrides.appearance.crownColor).toMatch(/^#[0-9a-f]{6}$/i);
    expect(new Set(trees.map(tree => tree.overrides.appearance.crownColor)).size).toBeGreaterThan(1);
    expect(trees[0].info).toMatchObject({ featureId: 'tree-0001', objectType: 'tree', typeLabel: '树木 · 阔叶树' });

    // 两栋相同配方建筑共享同一资产；位置保留在实例 transform 中。
    const buildingA = byId.get('ref_bld-a') as any;
    const buildingB = byId.get('ref_bld-b') as any;
    expect(buildingA.assetRef.assetId).toBe(buildingB.assetRef.assetId);
    expect(buildingA.object.position).toEqual([0, 0, 0]);
    expect(buildingB.object.position).toEqual([250, 0, 0]);

    // 道路/水体资产保留自身几何与碰撞配方描述。
    const water = byId.get('ref_water-a') as any;
    const waterAsset = result.assets.find((asset: any) => asset.assetId === water.assetRef.assetId);
    expect(waterAsset.assetType).toBe('recipe');
    expect(waterAsset.payload.recipeKind).toBe('area');
    expect(waterAsset.payload.recipe.polygon.length).toBeGreaterThanOrEqual(3);

    // 完整模型归一化为 serialized 资产：根节点变换移入实例，uuid/sandboxModelId 去掉。
    const full = byId.get('ref_bld-full') as any;
    const fullAsset = result.assets.find((asset: any) => asset.assetId === full.assetRef.assetId);
    expect(fullAsset.assetType).toBe('serialized');
    expect(full.object.position).toEqual([12, 0, 34]);
    expect(fullAsset.payload.object.object.matrix).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    expect(fullAsset.payload.object.object.uuid).toBeUndefined();
    expect(fullAsset.payload.object.object.userData.referenceFeatureId).toBe('bld-a');

    // GLB 轻量引用保持兼容。
    expect(byId.get('glb-1')).toMatchObject({ sandboxGlb: { assetId: 'sglb-12345678-1234-4123-8123-123456789abc' } });

    // 冻结资产清单覆盖所有 assetRef。
    const referenced = new Set(result.snapshot.models.filter((model: any) => model.assetRef).map((model: any) => model.assetRef.assetId));
    const manifestIds = new Set(result.snapshot.assets.map((asset: any) => asset.assetId));
    expect(Array.from(referenced).every(id => manifestIds.has(id))).toBe(true);
    expect(result.stats.treeAssetCount).toBe(2);
    expect(result.stats.instanceCount).toBe(9);
    expect(result.stats.assetCount).toBe(result.assets.length);
    expect(result.stats.snapshotBytesAfter).toBeLessThan(25 * 1024 * 1024);

    // 迁移幂等：对新格式快照重复执行直接返回。
    const again = lib.migrateSnapshotToModelAssets({ referenceDataset: referenceDataset(), snapshot: result.snapshot });
    expect(again.alreadyMigrated).toBe(true);
    expect(again.snapshot).toBe(result.snapshot);
  });

  it('dedupes identical serialized full models regardless of uuid and transforms', () => {
    const base = legacySnapshot();
    const makeFull = (id: string, x: number, uuid: string) => ({
      id,
      name: '东门',
      object: {
        metadata: { version: 4.7 },
        object: {
          uuid,
          type: 'Group',
          name: '东门',
          userData: { referenceFeatureId: 'bld-b', sandboxModelId: id },
          matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1],
          children: [],
        },
      },
    });
    const snapshot = {
      ...base,
      models: [makeFull('full-a', 10, 'uuid-a'), makeFull('full-b', 20, 'uuid-b')],
    };
    const result = lib.migrateSnapshotToModelAssets({ referenceDataset: referenceDataset(), snapshot });
    const [a, b] = result.snapshot.models as any[];
    expect(a.assetRef.assetId).toBe(b.assetRef.assetId);
    expect(a.object.position).toEqual([10, 0, 0]);
    expect(b.object.position).toEqual([20, 0, 0]);
    expect(result.assets.filter((asset: any) => asset.assetType === 'serialized')).toHaveLength(1);
  });

  it('produces content hashes identical to the server asset service', () => {
    const result = lib.migrateSnapshotToModelAssets({
      referenceDataset: referenceDataset(),
      snapshot: legacySnapshot(),
    });
    for (const asset of result.assets) {
      const serverBuilt = buildSandboxModelAsset({
        assetType: asset.assetType,
        payload: asset.payload,
        metadata: asset.metadata,
      });
      expect(serverBuilt.assetId).toBe(asset.assetId);
      expect(serverBuilt.hash).toBe(asset.hash);
      expect(serverBuilt.byteSize).toBe(asset.byteSize);
    }
  });
});
