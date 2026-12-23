import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = require('../../../scripts/migrate-road-relayout.cjs');
const migrationLib = require('../../../scripts/model-assets-migration-lib.cjs');

type AnyRow = Record<string, any>;

class FakePgClient {
  assets = new Map<string, AnyRow>();
  workspace: AnyRow | null = null;
  chunks = new Map<string, AnyRow>();
  publishRequests = new Map<string, AnyRow>();
  users: AnyRow[] = [];
  auditLogs: AnyRow[] = [];
  writeCount = 0;
  private txBackup: any = null;

  private snapshotState() {
    return JSON.parse(JSON.stringify({
      assets: Array.from(this.assets.entries()),
      workspace: this.workspace,
      chunks: Array.from(this.chunks.entries()),
      publishRequests: Array.from(this.publishRequests.entries()),
      auditLogs: this.auditLogs,
    }));
  }

  private restoreState(backup: any) {
    this.assets = new Map(backup.assets);
    this.workspace = backup.workspace;
    this.chunks = new Map(backup.chunks);
    this.publishRequests = new Map(backup.publishRequests);
    this.auditLogs = backup.auditLogs;
  }

  private rowForAsset(row: AnyRow) {
    return {
      asset_id: row.asset_id,
      asset_type: row.asset_type,
      schema_version: row.schema_version,
      version: row.version,
      content_hash: row.content_hash,
      byte_size: row.byte_size,
      payload: row.payload,
      metadata: row.metadata,
      created_at: row.created_at,
    };
  }

  seedAsset(asset: any) {
    this.assets.set(asset.assetId, {
      asset_id: asset.assetId,
      asset_type: asset.assetType,
      schema_version: asset.schemaVersion || 1,
      version: asset.version || 1,
      content_hash: asset.hash,
      byte_size: asset.byteSize || 0,
      payload: asset.payload,
      metadata: asset.metadata || {},
      created_at: '2026-01-01T00:00:00.000Z',
    });
  }

  async query(sql: string, params: any[] = []): Promise<{ rows: AnyRow[] }> {
    const text = String(sql).replace(/\s+/g, ' ').trim();
    if (text === 'BEGIN') {
      this.txBackup = this.snapshotState();
      return { rows: [] };
    }
    if (text === 'COMMIT') {
      this.txBackup = null;
      return { rows: [] };
    }
    if (text === 'ROLLBACK') {
      if (this.txBackup) this.restoreState(this.txBackup);
      this.txBackup = null;
      return { rows: [] };
    }
    if (/^(INSERT|UPDATE|DELETE)/i.test(text)) this.writeCount += 1;

    if (text.startsWith('SELECT snapshot FROM collab_workspace')) {
      return { rows: this.workspace ? [{ snapshot: this.workspace.snapshot }] : [] };
    }
    if (text.startsWith('SELECT id, snapshot, revision, updated_by, updated_at FROM collab_workspace')) {
      return { rows: this.workspace ? [{ ...this.workspace }] : [] };
    }
    if (text.startsWith('SELECT chunk_key, version, updated_by, updated_at FROM collab_chunk_state')) {
      const rows = Array.from(this.chunks.values())
        .filter(row => row.workspace_id === params[0])
        .sort((a, b) => String(a.chunk_key).localeCompare(String(b.chunk_key)));
      return { rows };
    }
    if (text.startsWith('SELECT id, status, reviewed_by, reviewed_at, review_note, published_at FROM publish_request')) {
      const rows = Array.from(this.publishRequests.values())
        .filter(row => row.status === 'pending')
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      return { rows: rows.map(row => ({ ...row })) };
    }
    if (text.startsWith('SELECT asset_id FROM sandbox_model_asset')) {
      const ids: string[] = params[0] || [];
      return { rows: ids.filter(id => this.assets.has(id)).map(id => ({ asset_id: id })) };
    }
    if (text.startsWith('SELECT asset_id, asset_type, schema_version, version, content_hash, byte_size, payload, metadata, created_at FROM sandbox_model_asset')) {
      const ids: string[] = params[0] || [];
      return { rows: ids.filter(id => this.assets.has(id)).map(id => this.rowForAsset(this.assets.get(id)!)) };
    }
    if (text.startsWith("SELECT id FROM app_user WHERE role = 'admin'")) {
      const admin = this.users.find(user => user.role === 'admin');
      return { rows: admin ? [{ id: admin.id }] : [] };
    }
    if (text.startsWith('SELECT id FROM app_user ORDER BY created_at ASC LIMIT 1')) {
      return { rows: this.users.length ? [{ id: this.users[0].id }] : [] };
    }
    if (text.startsWith('INSERT INTO sandbox_model_asset')) {
      const [assetId, assetType, schemaVersion, version, hash, byteSize, payloadJson, metadataJson] = params;
      const existing = Array.from(this.assets.values()).find(row => row.content_hash === hash);
      if (existing) return { rows: [] };
      this.assets.set(assetId, {
        asset_id: assetId,
        asset_type: assetType,
        schema_version: schemaVersion,
        version,
        content_hash: hash,
        byte_size: byteSize,
        payload: JSON.parse(payloadJson),
        metadata: JSON.parse(metadataJson),
        created_at: new Date().toISOString(),
      });
      return { rows: [{ asset_id: assetId }] };
    }
    if (text.startsWith('INSERT INTO publish_request')) {
      const [id, requesterId, note, modelCount, chunkCount, snapshotBytes, snapshotFile, snapshotHash] = params;
      const row = {
        id,
        requester_id: requesterId,
        status: 'pending',
        note,
        model_count: modelCount,
        chunk_count: chunkCount,
        snapshot_bytes: snapshotBytes,
        snapshot_file: snapshotFile,
        snapshot_hash: snapshotHash,
        reviewed_by: null,
        reviewed_at: null,
        review_note: null,
        published_at: null,
        created_at: new Date().toISOString(),
      };
      this.publishRequests.set(String(id), row);
      return { rows: [row] };
    }
    if (text.startsWith("UPDATE publish_request SET status = 'stale'")) {
      const rows: AnyRow[] = [];
      for (const row of this.publishRequests.values()) {
        if (row.id !== params[0] && row.status === 'pending') {
          row.status = 'stale';
          row.reviewed_by = params[1];
          row.reviewed_at = new Date().toISOString();
          row.review_note = '已有更新的版本发布到首页，请基于最新版本重新提交';
          rows.push({ id: row.id });
        }
      }
      return { rows };
    }
    if (text.startsWith("UPDATE publish_request SET status = 'approved'")) {
      const row = this.publishRequests.get(String(params[0]));
      if (row) {
        row.status = 'approved';
        row.reviewed_by = params[1];
        row.reviewed_at = new Date().toISOString();
        row.published_at = new Date().toISOString();
      }
      return { rows: [] };
    }
    if (text.startsWith('UPDATE publish_request SET status = $2')) {
      const row = this.publishRequests.get(String(params[0]));
      if (row) {
        row.status = params[1];
        row.reviewed_by = params[2] || null;
        row.reviewed_at = params[3] || null;
        row.review_note = params[4] || null;
        row.published_at = params[5] || null;
      }
      return { rows: [] };
    }
    if (text.startsWith('DELETE FROM publish_request WHERE id = $1')) {
      this.publishRequests.delete(String(params[0]));
      return { rows: [] };
    }
    if (text.startsWith('INSERT INTO collab_workspace')) {
      if (text.includes('collab_workspace.revision + 1')) {
        const existing = this.workspace;
        this.workspace = {
          id: params[0],
          snapshot: JSON.parse(params[1]),
          revision: existing ? Number(existing.revision) + 1 : 1,
          updated_by: params[2],
          updated_at: new Date().toISOString(),
        };
      } else {
        this.workspace = {
          id: params[0],
          snapshot: params[1] ? JSON.parse(params[1]) : null,
          revision: Number(params[2]) || 0,
          updated_by: params[3] || null,
          updated_at: params[4] || new Date().toISOString(),
        };
      }
      return { rows: [] };
    }
    if (text.startsWith('INSERT INTO collab_chunk_state')) {
      if (text.includes('ON CONFLICT (workspace_id, chunk_key)')) {
        const key = String(params[1]);
        const existing = this.chunks.get(key);
        this.chunks.set(key, {
          workspace_id: params[0],
          chunk_key: key,
          version: existing ? Number(existing.version) + 1 : 1,
          updated_by: params[2],
          updated_at: new Date().toISOString(),
        });
      } else {
        const key = String(params[1]);
        this.chunks.set(key, {
          workspace_id: params[0],
          chunk_key: key,
          version: params[2],
          updated_by: params[3] || null,
          updated_at: params[4] || new Date().toISOString(),
        });
      }
      return { rows: [] };
    }
    if (text.startsWith('DELETE FROM collab_chunk_state WHERE workspace_id = $1')) {
      for (const [key, row] of Array.from(this.chunks.entries())) {
        if (row.workspace_id === params[0]) this.chunks.delete(key);
      }
      return { rows: [] };
    }
    if (text.startsWith('INSERT INTO audit_log')) {
      this.auditLogs.push({
        actor_id: params[0],
        action: 'migration.road_relayout',
        target_type: 'workspace',
        target_id: params[1],
        detail: JSON.parse(params[2]),
      });
      return { rows: [] };
    }
    if (text.startsWith('DELETE FROM sandbox_model_asset WHERE asset_id = ANY($1::text[])')) {
      const ids: string[] = params[0] || [];
      for (const id of ids) this.assets.delete(id);
      return { rows: [] };
    }
    throw new Error('Unhandled SQL in fake client: ' + text.slice(0, 140));
  }
}

function roadAsset(options: {
  widthM: number;
  objectType?: string;
  samples: number[][];
}) {
  return migrationLib.buildAssetRecord({
    assetType: 'recipe',
    payload: {
      recipeKind: 'road',
      recipe: {
        kind: 'road',
        isBridge: false,
        widthM: options.widthM,
        objectType: options.objectType || 'concrete-road',
        samples: options.samples.map(([x, z]) => ({ x, z })),
        controlPoints: options.samples.map(([x, z]) => ({ x, z })),
        footprint: [],
        surfaceColor: '#999999',
        curbColor: '#cccccc',
        typeLabel: '道路',
      },
    },
    metadata: {
      recipeKind: 'road',
      objectType: options.objectType || 'concrete-road',
      isBridge: false,
      featureType: 'road',
      typeLabel: '道路',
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

function buildFixture() {
  const main = roadAsset({ widthM: 10, objectType: 'asphalt-road', samples: [[-60, 0], [-20, 0], [20, 0], [60, 0]] });
  const side = roadAsset({ widthM: 4, objectType: 'concrete-road', samples: [[0, -25], [0, -8]] });
  const dead = roadAsset({ widthM: 4, objectType: 'concrete-road', samples: [[50, 60], [50, 90]] });
  const gate = serializedAsset();
  const assets = [main, side, dead, gate];
  const models = [
    {
      id: 'ref_main',
      name: '主干测试路',
      assetRef: { assetId: main.assetId, hash: main.hash, version: 1 },
      object: { position: [0, 0, 0] },
      info: {
        featureId: 'ref_main', name: '主干测试路', featureType: 'road', objectType: 'road',
        kind: 'road', typeLabel: '道路', metrics: { widthM: 10, lengthM: 120 },
      },
    },
    {
      id: 'ref_side',
      name: '接入步道',
      assetRef: { assetId: side.assetId, hash: side.hash, version: 1 },
      object: { position: [0, 0, 0] },
      info: {
        featureId: 'ref_side', name: '接入步道', featureType: 'road', objectType: 'road',
        kind: 'path', typeLabel: '道路', metrics: { widthM: 4, lengthM: 17 },
      },
    },
    {
      id: 'ref_dead',
      name: '合法尽端路',
      assetRef: { assetId: dead.assetId, hash: dead.hash, version: 1 },
      object: { position: [0, 0, 0] },
      info: {
        featureId: 'ref_dead', name: '合法尽端路', featureType: 'road', objectType: 'road',
        kind: 'road', typeLabel: '道路', metrics: { widthM: 4, lengthM: 30 },
      },
    },
    {
      id: 'east-gate',
      name: '东门',
      assetRef: { assetId: gate.assetId, hash: gate.hash, version: 1 },
      object: { position: [5, 0, 5] },
      info: { featureId: 'east-gate', name: '东门', featureType: 'building', objectType: 'model', typeLabel: '模型' },
    },
  ];
  const manifest = assets
    .map(asset => ({ assetId: asset.assetId, hash: asset.hash, version: 1, assetType: asset.assetType }))
    .sort((a, b) => a.assetId.localeCompare(b.assetId));
  const snapshot = {
    version: 5,
    sceneType: 'campus-reference',
    assetFormatVersion: 1,
    world: { version: 1, sceneType: 'campus-reference', chunks: [{ x: 0, z: 0 }, { x: 0, z: 1 }] },
    environment: { time: 14, weather: 'clear' },
    models,
    assets: manifest,
  };
  return { snapshot, assets };
}

function makeSilentLogger() {
  return { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
}

function setupStorage(snapshot: any, workspaceSnapshot: any) {
  const root = mkdtempSync(join(tmpdir(), 'ww-road-relayout-'));
  const publishedAt = '2026-01-01T00:00:00.000Z';
  mkdirSync(join(root, 'homepage-snapshots'), { recursive: true });
  const publishedPath = join(root, 'homepage-snapshots', '__published__.json');
  writeFileSync(publishedPath, JSON.stringify({ ...snapshot, publishedAt }), 'utf8');
  const client = new FakePgClient();
  client.users = [{ id: 'admin-1', role: 'admin', created_at: '2026-01-01T00:00:00.000Z' }];
  client.workspace = {
    id: 'default',
    snapshot: workspaceSnapshot || snapshot,
    revision: 3,
    updated_by: 'admin-1',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
  client.chunks.set('__world__', { workspace_id: 'default', chunk_key: '__world__', version: 2, updated_by: 'admin-1', updated_at: '2026-01-01T00:00:00.000Z' });
  client.chunks.set('0:0', { workspace_id: 'default', chunk_key: '0:0', version: 2, updated_by: 'admin-1', updated_at: '2026-01-01T00:00:00.000Z' });
  client.publishRequests.set('existing-pending', {
    id: 'existing-pending',
    requester_id: 'admin-1',
    status: 'pending',
    note: '旧待审申请',
    model_count: 4,
    chunk_count: 2,
    snapshot_bytes: 100,
    snapshot_file: 'existing.json',
    snapshot_hash: 'oldhash',
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    published_at: null,
    created_at: '2025-12-31T00:00:00.000Z',
  });
  return { root, publishedPath, client, publishedAt };
}

function baseOptions(publishedPath: string, extra: AnyRow = {}) {
  return {
    ...cli.parseArgs([]),
    snapshotPath: publishedPath,
    output: null,
    ...extra,
  };
}

describe('migrate-road-relayout CLI (fake DB + temp storage)', () => {
  it('dry-run reports plan without writing database or snapshot files', async () => {
    const { snapshot, assets } = buildFixture();
    const { root, publishedPath, client } = setupStorage(snapshot, snapshot);
    for (const asset of assets) client.seedAsset(asset);
    const beforeFile = readFileSync(publishedPath, 'utf8');
    const beforeAssets = client.assets.size;
    const beforeRequests = client.publishRequests.size;

    const output = await cli.runRoadRelayoutMigration({
      client,
      options: baseOptions(publishedPath, { dryRun: true }),
      storageDir: root,
      logger: makeSilentLogger(),
    });

    expect(output.ok).toBe(true);
    expect(output.dryRun).toBe(true);
    expect(output.alreadyRelayout).toBe(false);
    expect(output.validation.published.ok).toBe(true);
    expect(output.plan.roads).toHaveLength(3);
    expect(output.stats.roadInstanceCount).toBe(3);
    expect(output.stats.snappedEndpointCount).toBe(1);
    expect(output.stats.keptDeadEndCount).toBeGreaterThanOrEqual(2);
    expect(client.writeCount).toBe(0);
    expect(readFileSync(publishedPath, 'utf8')).toBe(beforeFile);
    expect(client.assets.size).toBe(beforeAssets);
    expect(client.publishRequests.size).toBe(beforeRequests);
    expect(existsSync(join(root, 'migration-backups'))).toBe(false);
    rmSync(root, { recursive: true, force: true });
  });

  it('executes migration, backs up state, updates snapshot/workspace/publish request, and is idempotent', async () => {
    const { snapshot, assets } = buildFixture();
    const { root, publishedPath, client } = setupStorage(snapshot, snapshot);
    for (const asset of assets) client.seedAsset(asset);
    const originalFile = readFileSync(publishedPath, 'utf8');
    const logger = makeSilentLogger();

    const output = await cli.runRoadRelayoutMigration({
      client,
      options: baseOptions(publishedPath, { dryRun: false }),
      storageDir: root,
      logger,
    });

    expect(output.ok).toBe(true);
    expect(output.dryRun).toBe(false);
    expect(output.alreadyRelayout).toBe(false);
    expect(output.assetsInserted).toBe(3);
    expect(output.assetsExisting).toBe(0);
    expect(output.backupDir).toBeTruthy();
    expect(existsSync(join(output.backupDir, 'backup.json'))).toBe(true);
    expect(existsSync(join(output.backupDir, 'published-snapshot.json'))).toBe(true);
    expect(existsSync(join(output.backupDir, 'collab-workspace.json'))).toBe(true);
    expect(existsSync(join(output.backupDir, 'collab-chunk-state.json'))).toBe(true);
    expect(existsSync(join(output.backupDir, 'pending-publish-requests.json'))).toBe(true);
    expect(existsSync(join(root, 'publish-requests', output.publishRequestId + '.json'))).toBe(true);
    expect(readFileSync(join(output.backupDir, 'published-snapshot.json'), 'utf8')).toBe(originalFile);

    const published = JSON.parse(readFileSync(publishedPath, 'utf8'));
    expect(published.version).toBe(5);
    expect(published.assetFormatVersion).toBe(1);
    expect(published.publishedAt).toBe(output.publishedAt);
    expect(published.models).toHaveLength(4);
    expect(published.models.map((model: any) => model.id)).toEqual(snapshot.models.map((model: any) => model.id));
    const main = published.models.find((model: any) => model.id === 'ref_main');
    const side = published.models.find((model: any) => model.id === 'ref_side');
    expect(main.name).toBe('主干测试路');
    expect(main.info.featureId).toBe('ref_main');
    expect(main.info.kind).toBe('road');
    expect(main.info.metrics.widthM).toBe(10);
    expect(main.assetRef.assetId).not.toBe(snapshot.models[0].assetRef.assetId);
    expect(side.assetRef.assetId).not.toBe(snapshot.models[1].assetRef.assetId);
    expect(JSON.stringify(published.models.find((model: any) => model.id === 'east-gate')))
      .toBe(JSON.stringify(snapshot.models.find((model: any) => model.id === 'east-gate')));
    const referenced = new Set(published.models.map((model: any) => model.assetRef.assetId));
    expect(new Set(published.assets.map((entry: any) => entry.assetId))).toEqual(referenced);
    expect(published.assets).toHaveLength(4);
    expect(published.assets.every((entry: any) => entry.assetType)).toBe(true);
    for (const entry of published.assets) {
      const row = client.assets.get(entry.assetId);
      expect(row).toBeTruthy();
      expect(row!.content_hash).toBe(entry.hash);
      expect(row!.asset_type).toBe(entry.assetType);
    }
    // 旧道路资产仍保留在资产库中（不可变资产不删除）。
    expect(client.assets.size).toBe(assets.length + 3);

    // 发布申请：新申请 approved，旧 pending 置 stale；共享工作区 revision +1、chunk version +1。
    const request = client.publishRequests.get(output.publishRequestId)!;
    expect(request.status).toBe('approved');
    expect(request.reviewed_by).toBe('admin-1');
    expect(request.published_at).toBeTruthy();
    expect(request.snapshot_hash).toBe(migrationLib.hashPublishSnapshot(published));
    expect(client.publishRequests.get('existing-pending')!.status).toBe('stale');
    expect(client.workspace!.revision).toBe(4);
    const publishedForWorkspaceCompare = JSON.parse(JSON.stringify(published));
    delete publishedForWorkspaceCompare.publishedAt;
    const workspaceForCompare = JSON.parse(JSON.stringify(client.workspace!.snapshot));
    delete workspaceForCompare.publishedAt;
    expect(workspaceForCompare).toEqual(publishedForWorkspaceCompare);
    expect(client.chunks.get('__world__')!.version).toBe(3);
    expect(client.chunks.get('0:0')!.version).toBe(3);
    expect(client.chunks.get('0:1')!.version).toBe(1);
    expect(client.auditLogs).toHaveLength(1);
    expect(client.auditLogs[0].action).toBe('migration.road_relayout');
    expect(client.auditLogs[0].detail.roadInstanceCount).toBe(3);

    // 幂等：再次执行直接返回 alreadyRelayout，不重复写入、不改文件、不新建备份。
    const publishedAfter = readFileSync(publishedPath, 'utf8');
    const revisionAfter = client.workspace!.revision;
    const assetsAfter = client.assets.size;
    const requestsAfter = client.publishRequests.size;
    const writesBefore = client.writeCount;
    const again = await cli.runRoadRelayoutMigration({
      client,
      options: baseOptions(publishedPath, { dryRun: false }),
      storageDir: root,
      logger: makeSilentLogger(),
    });
    expect(again.alreadyRelayout).toBe(true);
    expect(again.dryRun).toBe(false);
    expect(readFileSync(publishedPath, 'utf8')).toBe(publishedAfter);
    expect(client.assets.size).toBe(assetsAfter);
    expect(client.publishRequests.size).toBe(requestsAfter);
    expect(client.workspace!.revision).toBe(revisionAfter);
    expect(client.writeCount).toBe(writesBefore);

    // 回滚：恢复发布快照文件、共享工作区、chunk、待审申请，删除本次新增发布申请与新增资产。
    await cli.rollbackRoadRelayout({ client, backupDir: output.backupDir, storageDir: root, logger: makeSilentLogger() });
    expect(readFileSync(publishedPath, 'utf8')).toBe(originalFile);
    expect(client.workspace!.revision).toBe(3);
    expect(client.workspace!.snapshot).toEqual(snapshot);
    expect(client.chunks.get('__world__')!.version).toBe(2);
    expect(client.chunks.get('0:0')!.version).toBe(2);
    expect(client.chunks.has('0:1')).toBe(false);
    expect(client.publishRequests.has(output.publishRequestId)).toBe(false);
    expect(client.publishRequests.get('existing-pending')!.status).toBe('pending');
    expect(client.assets.size).toBe(assets.length);
    expect(existsSync(join(root, 'publish-requests', output.publishRequestId + '.json'))).toBe(false);
    rmSync(root, { recursive: true, force: true });
  });

  it('relayouts a different shared workspace snapshot separately and preserves workspace-only edits', async () => {
    const { snapshot, assets } = buildFixture();
    const workspaceSnapshot = JSON.parse(JSON.stringify(snapshot));
    workspaceSnapshot.models.push({
      id: 'east-gate-2',
      name: '东门（工作区）',
      assetRef: { ...snapshot.models[3].assetRef },
      object: { position: [8, 0, 8] },
      info: { featureId: 'east-gate-2', name: '东门（工作区）', featureType: 'building', objectType: 'model', typeLabel: '模型' },
    });
    const { root, publishedPath, client } = setupStorage(snapshot, workspaceSnapshot);
    for (const asset of assets) client.seedAsset(asset);

    const output = await cli.runRoadRelayoutMigration({
      client,
      options: baseOptions(publishedPath, { dryRun: false }),
      storageDir: root,
      logger: makeSilentLogger(),
    });
    expect(output.stats.workspaceMigratedSeparately).toBe(true);
    expect(output.assetsInserted).toBe(3);
    expect(output.workspacePlan).toBeTruthy();

    const published = JSON.parse(readFileSync(publishedPath, 'utf8'));
    expect(published.models.some((model: any) => model.id === 'east-gate-2')).toBe(false);
    expect(client.workspace!.snapshot.models.some((model: any) => model.id === 'east-gate-2')).toBe(true);
    const workspaceRoad = client.workspace!.snapshot.models.find((model: any) => model.id === 'ref_main');
    const publishedRoad = published.models.find((model: any) => model.id === 'ref_main');
    expect(workspaceRoad.assetRef.assetId).toBe(publishedRoad.assetRef.assetId);
    expect(client.workspace!.revision).toBe(4);
    rmSync(root, { recursive: true, force: true });
  });

  it('offline mode writes new snapshot/assets/report and detects alreadyRelayout on rerun', async () => {
    const { snapshot, assets } = buildFixture();
    const root = mkdtempSync(join(tmpdir(), 'ww-road-relayout-offline-'));
    const publishedFile = join(root, 'published-homepage.json');
    const assetsFile = join(root, 'assets.json');
    writeFileSync(publishedFile, JSON.stringify({ snapshot, publishedAt: '2026-01-01T00:00:00.000Z' }), 'utf8');
    writeFileSync(assetsFile, JSON.stringify({ assets }), 'utf8');
    const outDir = join(root, 'out');
    const logger = makeSilentLogger();

    const output = await cli.runOfflineRoadRelayout({
      options: { ...cli.parseArgs([]), publishedFile, assetsFile, dryRun: false, writeOutputDir: outDir },
      logger,
    });
    expect(output.ok).toBe(true);
    expect(output.alreadyRelayout).toBe(false);
    expect(output.validation.ok).toBe(true);
    expect(existsSync(join(outDir, 'snapshot.json'))).toBe(true);
    expect(existsSync(join(outDir, 'assets.json'))).toBe(true);
    expect(existsSync(join(outDir, 'report.json'))).toBe(true);
    const newSnapshot = JSON.parse(readFileSync(join(outDir, 'snapshot.json'), 'utf8'));
    const newAssets = JSON.parse(readFileSync(join(outDir, 'assets.json'), 'utf8')).assets;
    expect(newAssets).toHaveLength(3);
    expect(newSnapshot.models.find((model: any) => model.id === 'ref_main').assetRef.assetId)
      .not.toBe(snapshot.models[0].assetRef.assetId);

    // 以离线输出作为新输入再跑一次：识别 alreadyRelayout。
    const publishedFile2 = join(root, 'published-homepage-2.json');
    const assetsFile2 = join(root, 'assets-2.json');
    writeFileSync(publishedFile2, JSON.stringify({ snapshot: newSnapshot }), 'utf8');
    writeFileSync(assetsFile2, JSON.stringify({ assets: [...assets, ...newAssets] }), 'utf8');
    const again = await cli.runOfflineRoadRelayout({
      options: { ...cli.parseArgs([]), publishedFile: publishedFile2, assetsFile: assetsFile2, dryRun: true },
      logger: makeSilentLogger(),
    });
    expect(again.alreadyRelayout).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });
});
