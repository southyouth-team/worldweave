import { buildSandboxModelAsset } from './sandbox-model-asset.util';

const lib = require('../../../scripts/road-relayout-lib.cjs');
const migrationLib = require('../../../scripts/model-assets-migration-lib.cjs');

function roadAsset(options: {
  widthM: number;
  objectType?: string;
  isBridge?: boolean;
  samples: number[][];
  controlPoints?: number[][];
  typeLabel?: string;
}) {
  return migrationLib.buildAssetRecord({
    assetType: 'recipe',
    payload: {
      recipeKind: 'road',
      recipe: {
        kind: 'road',
        isBridge: options.isBridge === true,
        widthM: options.widthM,
        objectType: options.objectType || 'concrete-road',
        samples: options.samples.map(([x, z]) => ({ x, z })),
        controlPoints: (options.controlPoints || options.samples).map(([x, z]) => ({ x, z })),
        footprint: [],
        surfaceColor: '#999999',
        curbColor: '#cccccc',
        typeLabel: options.typeLabel || (options.isBridge ? '道路（桥）' : '道路'),
      },
    },
    metadata: {
      recipeKind: 'road',
      objectType: options.objectType || 'concrete-road',
      isBridge: options.isBridge === true,
      featureType: 'road',
    },
  });
}

function serializedAsset() {
  return migrationLib.buildAssetRecord({
    assetType: 'serialized',
    payload: {
      object: {
        metadata: { version: 4.7 },
        object: { uuid: 'gate-uuid', type: 'Group', name: '东门', children: [] },
      },
    },
    metadata: { typeLabel: '模型' },
  });
}

function roadModel(id: string, name: string, asset: any, kind: string) {
  return {
    id,
    name,
    assetRef: { assetId: asset.assetId, hash: asset.hash, version: 1 },
    object: { position: [0, 0, 0] },
    info: {
      featureId: id,
      name,
      featureType: 'road',
      objectType: 'road',
      kind,
      typeLabel: asset.payload.recipe.typeLabel,
      metrics: { widthM: asset.payload.recipe.widthM, lengthM: 0 },
    },
  };
}

function buildFixture() {
  const main = roadAsset({
    widthM: 10,
    objectType: 'asphalt-road',
    samples: [[-60, 0], [-20, 0], [20, 0], [60, 0]],
    controlPoints: [[-60, 0], [60, 0]],
  });
  const side = roadAsset({
    widthM: 4,
    objectType: 'concrete-road',
    samples: [[0, -25], [0, -8]],
  });
  const gate = serializedAsset();
  const assetMap = new Map([
    [main.assetId, main],
    [side.assetId, side],
    [gate.assetId, gate],
  ]);
  const models = [
    roadModel('ref_main', '主干测试路', main, 'road'),
    roadModel('ref_side', '接入步道', side, 'path'),
    {
      id: 'east-gate',
      name: '东门',
      assetRef: { assetId: gate.assetId, hash: gate.hash, version: 1 },
      object: { position: [5, 0, 5] },
      info: { featureId: 'east-gate', name: '东门', featureType: 'building', objectType: 'model', typeLabel: '模型' },
    },
  ];
  const snapshot = {
    version: 5,
    sceneType: 'campus-reference',
    assetFormatVersion: 1,
    world: { version: 1, sceneType: 'campus-reference', chunks: [{ x: 0, z: 0 }] },
    environment: { time: 14, weather: 'clear' },
    models,
    assets: Array.from(assetMap.values())
      .map((asset: any) => ({
        assetId: asset.assetId,
        hash: asset.hash,
        version: asset.version,
        assetType: asset.assetType,
      }))
      .sort((a: any, b: any) => a.assetId.localeCompare(b.assetId)),
  };
  return { snapshot, assetMap };
}

describe('road relayout lib', () => {
  it('relayouts road recipes, dedupes hashed assets and matches server asset hashing', () => {
    const { snapshot, assetMap } = buildFixture();
    const result = lib.relayoutSnapshotRoads({ snapshot, assetsById: assetMap });
    expect(result.alreadyRelayout).toBe(false);
    expect(result.validation).toEqual({ ok: true, errors: [], warnings: [] });
    expect(result.stats.roadInstanceCount).toBe(2);
    expect(result.assets).toHaveLength(2);
    expect(result.snapshot.version).toBe(5);
    expect(result.snapshot.assetFormatVersion).toBe(1);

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

    const mainModel = result.snapshot.models.find((model: any) => model.id === 'ref_main');
    const sideModel = result.snapshot.models.find((model: any) => model.id === 'ref_side');
    const gateModel = result.snapshot.models.find((model: any) => model.id === 'east-gate');
    expect(mainModel.name).toBe('主干测试路');
    expect(sideModel.name).toBe('接入步道');
    expect(gateModel).toEqual(snapshot.models.find((model: any) => model.id === 'east-gate'));
    expect(mainModel.assetRef.assetId).not.toBe(snapshot.models[0].assetRef.assetId);
    expect(new Set(result.snapshot.assets.map((entry: any) => entry.assetId))).toEqual(
      new Set(result.snapshot.models.map((model: any) => model.assetRef.assetId)),
    );

    const sideRecipe = result.assets.find((asset: any) => asset.assetId === sideModel.assetRef.assetId).payload.recipe;
    expect(sideRecipe.relayoutVersion).toBe(1);
    expect(sideRecipe.widthProfile.length).toBe(sideRecipe.controlPoints.length);
    expect(Math.max(...sideRecipe.widthProfile)).toBeCloseTo(4.6, 3);
  });

  it('is idempotent once relayouted and rejects partially relayouted snapshots', () => {
    const { snapshot, assetMap } = buildFixture();
    const first = lib.relayoutSnapshotRoads({ snapshot, assetsById: assetMap });
    const nextMap = new Map(assetMap);
    for (const asset of first.assets) nextMap.set(asset.assetId, asset);
    const again = lib.relayoutSnapshotRoads({ snapshot: first.snapshot, assetsById: nextMap });
    expect(again.alreadyRelayout).toBe(true);
    expect(again.assets).toEqual([]);

    const mixed = JSON.parse(JSON.stringify(first.snapshot));
    mixed.models[0].assetRef = snapshot.models[0].assetRef;
    expect(() => lib.relayoutSnapshotRoads({ snapshot: mixed, assetsById: nextMap }))
      .toThrow(/混合重铺状态/);
  });
});
