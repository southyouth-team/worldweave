import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SandboxModelAssetsService } from './sandbox-model-assets.service';

interface Row {
  asset_id: string;
  asset_type: string;
  schema_version: number;
  version: number;
  content_hash: string;
  byte_size: number;
  payload: any;
  metadata: any;
  created_at: string;
}

function createFakeDataSource() {
  const rows: Row[] = [];
  const clone = (value: any) => JSON.parse(JSON.stringify(value));
  const query = jest.fn(async (sql: string, params: any[] = []) => {
    const text = String(sql).replace(/\s+/g, ' ').trim();
    if (text.startsWith('INSERT INTO sandbox_model_asset')) {
      const [assetId, assetType, schemaVersion, version, hash, byteSize, payload, metadata] = params;
      if (rows.some(row => row.content_hash === hash)) return [];
      const row: Row = {
        asset_id: assetId,
        asset_type: assetType,
        schema_version: Number(schemaVersion),
        version: Number(version),
        content_hash: hash,
        byte_size: Number(byteSize),
        payload: JSON.parse(String(payload)),
        metadata: JSON.parse(String(metadata)),
        created_at: new Date().toISOString(),
      };
      rows.push(row);
      return [{ ...row, payload: clone(row.payload), metadata: clone(row.metadata) }];
    }
    if (text.includes('FROM sandbox_model_asset WHERE content_hash = $1')) {
      const row = rows.find(item => item.content_hash === params[0]);
      return row ? [{ ...row, payload: clone(row.payload), metadata: clone(row.metadata) }] : [];
    }
    if (text.includes('FROM sandbox_model_asset WHERE asset_id = $1')) {
      const row = rows.find(item => item.asset_id === params[0]);
      return row ? [{ ...row, payload: clone(row.payload), metadata: clone(row.metadata) }] : [];
    }
    if (text.includes('FROM sandbox_model_asset WHERE asset_id = ANY($1::text[])')) {
      const ids = new Set(params[0] || []);
      return rows
        .filter(row => ids.has(row.asset_id))
        .map(row => ({ ...row, payload: clone(row.payload), metadata: clone(row.metadata) }));
    }
    if (text.startsWith('SELECT count(*)::int AS total FROM sandbox_model_asset')) {
      const type = text.includes('WHERE asset_type = $1') ? params[0] : null;
      return [{ total: rows.filter(row => !type || row.asset_type === type).length }];
    }
    if (text.startsWith('SELECT asset_id, asset_type')) {
      const hasWhere = text.includes('WHERE asset_type = $1');
      const type = hasWhere ? params[0] : null;
      const limit = Number(params[hasWhere ? 1 : 0]) || 1000;
      return rows
        .filter(row => !type || row.asset_type === type)
        .slice(0, limit)
        .map(row => ({ ...row, payload: clone(row.payload), metadata: clone(row.metadata) }));
    }
    throw new Error('Unexpected SQL in fake data source: ' + text);
  });
  return { rows, query, dataSource: { query } as any };
}

const RECIPE_A = {
  assetType: 'recipe',
  payload: {
    recipeKind: 'tree',
    recipe: {
      kind: 'tree',
      featureId: 'tree-1',
      name: '树 A',
      crownRadiusM: 1,
      heightM: 1,
      variant: 0,
      treeType: 'b',
      crownColor: '#5d8f5a',
    },
  },
  metadata: { recipeKind: 'tree', uploadedBy: 'should-not-leak' },
};

const RECIPE_A_SAME_CONTENT = {
  ...RECIPE_A,
  payload: {
    recipeKind: 'tree',
    recipe: { ...RECIPE_A.payload.recipe, featureId: 'tree-2', name: '树 B' },
  },
};

const SERIALIZED = {
  assetType: 'serialized',
  payload: {
    object: {
      metadata: { version: 4.7 },
      object: { uuid: 'u1', type: 'Group', name: '东门', userData: { sandboxModelId: 'ref_gate' }, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] },
    },
  },
  metadata: { name: '东门', sourceFeatureId: 'bld-east-gate' },
};

describe('SandboxModelAssetsService', () => {
  it('deduplicates identical content and keeps assets immutable', async () => {
    const fake = createFakeDataSource();
    const service = new SandboxModelAssetsService(fake.dataSource);
    const first = await service.create(RECIPE_A);
    expect(first.deduplicated).toBe(false);
    expect(first.asset.assetId).toMatch(/^sma_[a-f0-9]{64}$/);
    expect(first.asset.metadata.uploadedBy).toBeUndefined();

    const second = await service.create(RECIPE_A_SAME_CONTENT);
    expect(second.deduplicated).toBe(true);
    expect(second.asset.assetId).toBe(first.asset.assetId);
    expect(second.asset.metadata).toEqual(first.asset.metadata);
    expect(fake.rows).toHaveLength(1);

    const third = await service.create(SERIALIZED);
    expect(third.deduplicated).toBe(false);
    expect(third.asset.assetType).toBe('serialized');
    expect(fake.rows).toHaveLength(2);

    await expect(service.create({ assetType: 'bad', payload: {} })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('reads single assets, batches with missing ids, and lists metadata without payloads', async () => {
    const fake = createFakeDataSource();
    const service = new SandboxModelAssetsService(fake.dataSource);
    const recipe = await service.create(RECIPE_A);
    const full = await service.create(SERIALIZED);

    const loaded = await service.get(recipe.asset.assetId);
    expect(loaded.payload).toMatchObject({ recipeKind: 'tree' });
    await expect(service.get('sma_missing')).rejects.toBeInstanceOf(NotFoundException);

    const batch = await service.getMany([recipe.asset.assetId, full.asset.assetId, 'sma_missing', recipe.asset.assetId]);
    expect(batch.assets.map(asset => asset.assetId)).toEqual([recipe.asset.assetId, full.asset.assetId].sort());
    expect(batch.missing).toEqual(['sma_missing']);

    const listed = await service.list();
    expect(listed.total).toBe(2);
    expect((listed.assets[0] as any).payload).toBeUndefined();
    const trees = await service.list({ assetType: 'recipe' });
    expect(trees.assets).toHaveLength(1);
  });

  it('verifies and freezes referenced assets for new-format snapshots, while keeping legacy snapshots compatible', async () => {
    const fake = createFakeDataSource();
    const service = new SandboxModelAssetsService(fake.dataSource);
    const recipe = await service.create(RECIPE_A);
    const serialized = await service.create(SERIALIZED);

    const legacy = { version: 4, models: [{ id: 'm', name: 'm', object: { position: [0, 0, 0] }, referenceModel: { featureId: 'bld-a' } }] };
    const legacyResult = await service.prepareSnapshotForPublish(legacy);
    expect(legacyResult.legacy).toBe(true);
    expect(legacyResult.snapshot).toBe(legacy);

    const snapshot = {
      version: 5,
      assetFormatVersion: 1,
      world: { version: 1, chunkSize: { width: 320, depth: 337 }, chunks: [{ x: 0, z: 0 }] },
      models: [
        { id: 'tree-1', name: '树', assetRef: { assetId: recipe.asset.assetId, hash: recipe.asset.hash, version: 1 }, object: { position: [1, 0, 2] } },
        { id: 'gate', name: '东门', assetRef: { assetId: serialized.asset.assetId, hash: serialized.asset.hash, version: 1 }, object: { position: [0, 0, 0] } },
      ],
    };
    // 快照缺少 assets 清单时自动补充冻结清单。
    const prepared = await service.prepareSnapshotForPublish(snapshot);
    expect(prepared.legacy).toBe(false);
    expect(prepared.snapshot.assets).toEqual([
      { assetId: recipe.asset.assetId, hash: recipe.asset.hash, version: 1, assetType: 'recipe' },
      { assetId: serialized.asset.assetId, hash: serialized.asset.hash, version: 1, assetType: 'serialized' },
    ].sort((a, b) => a.assetId.localeCompare(b.assetId)));
    expect(prepared.assetRefs).toHaveLength(2);

    await expect(service.prepareSnapshotForPublish({
      ...snapshot,
      models: [{ id: 'x', name: 'x', assetRef: { assetId: 'sma_missing', hash: 'a'.repeat(64), version: 1 } }],
    })).rejects.toBeInstanceOf(BadRequestException);

    await expect(service.prepareSnapshotForPublish({
      ...snapshot,
      models: [{ id: 'x', name: 'x', assetRef: { assetId: recipe.asset.assetId, hash: 'b'.repeat(64), version: 1 } }],
    })).rejects.toBeInstanceOf(BadRequestException);
  });
});
