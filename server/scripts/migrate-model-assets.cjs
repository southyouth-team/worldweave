#!/usr/bin/env node
/**
 * 校园发布快照迁移：旧格式（参考校园 v2 轻量 referenceModel + 完整模型）
 *   -> 模型资产库（sandbox_model_asset，按内容哈希去重、不可变）
 *   -> 新格式场景快照（实例引用 assetRef + 冻结 assets 清单）
 *   -> 通过正常发布路径写入正式发布版本 + 同步共享工作区快照。
 *
 * 用法（在 server 目录或任意目录执行均可，默认读取 server/.env）：
 *   node server/scripts/migrate-model-assets.cjs --dry-run
 *   node server/scripts/migrate-model-assets.cjs
 *   node server/scripts/migrate-model-assets.cjs --database-url postgres://... --storage-dir /data/uploads
 *   node server/scripts/migrate-model-assets.cjs --rollback <备份目录>
 *
 * 生产容器内（114）示例：
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec server \
 *     node scripts/migrate-model-assets.cjs --dry-run
 *   docker compose --env-file .env.production -f docker-compose.prod.yml exec server \
 *     node scripts/migrate-model-assets.cjs
 *
 * 说明：
 * - 执行前自动备份旧发布快照文件、collab_workspace/collab_chunk_state、待审发布申请与资产表；
 *   备份目录默认在 ASSET_STORAGE_DIR/migration-backups/model-assets-<时间戳>/。
 * - 重复执行是幂等的：检测到发布快照已是新格式（assetFormatVersion=1）时直接返回，不重复写入。
 * - --dry-run 只读取数据集/快照并输出统计结果，不写数据库与文件。
 */
'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const lib = require('./model-assets-migration-lib.cjs');

const SERVER_ROOT = path.resolve(__dirname, '..');
const DEFAULT_DATASET_ID = 'reference-campus-v2';
const DEFAULT_WORKSPACE_ID = 'default';
const PUBLISHED_USER = '__published__';
const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024;

function loadEnv() {
  try {
    const dotenv = require('dotenv');
    dotenv.config({ path: path.join(SERVER_ROOT, '.env'), quiet: true });
  } catch (error) {
    if (error && error.code !== 'MODULE_NOT_FOUND') throw error;
  }
}

function parseArgs(argv) {
  const options = {
    databaseUrl: null,
    storageDir: null,
    snapshotPath: null,
    datasetId: DEFAULT_DATASET_ID,
    datasetFile: null,
    dryRun: false,
    backupDir: null,
    rollbackDir: null,
    output: null,
    requesterUserId: null,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--database-url') options.databaseUrl = argv[++index];
    else if (arg === '--storage-dir') options.storageDir = argv[++index];
    else if (arg === '--snapshot') options.snapshotPath = argv[++index];
    else if (arg === '--dataset-id') options.datasetId = argv[++index];
    else if (arg === '--dataset-file') options.datasetFile = argv[++index];
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--backup-dir') options.backupDir = argv[++index];
    else if (arg === '--rollback') options.rollbackDir = argv[++index];
    else if (arg === '--output') options.output = argv[++index];
    else if (arg === '--requester-user-id') options.requesterUserId = argv[++index];
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error('未知参数：' + arg);
  }
  return options;
}

function printHelp() {
  console.log(`用法：
  node server/scripts/migrate-model-assets.cjs [--dry-run] [--output result.json]
  node server/scripts/migrate-model-assets.cjs --rollback <backupDir>

参数：
  --database-url <url>        直接指定 Postgres 连接串（默认读取 DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME）
  --storage-dir <dir>         上传根目录（默认 server/.env 的 ASSET_STORAGE_DIR，相对路径按 server 目录解析）
  --snapshot <file>           旧发布快照 JSON（默认 <storage-dir>/homepage-snapshots/__published__.json）
  --dataset-id <id>           campus_reference_dataset 中的数据集 ID（默认 reference-campus-v2）
  --dataset-file <file>       从 JSON 文件读取参考数据集（离线/演练）
  --dry-run                   只计算并打印迁移统计，不写数据库/文件
  --backup-dir <dir>          指定备份目录（默认 <storage-dir>/migration-backups/model-assets-<时间戳>）
  --rollback <backupDir>      按备份回滚（恢复旧发布快照、共享工作区与发布申请，删除本次新增资产）
  --requester-user-id <uuid>  发布申请提交人（默认使用数据库中的 admin 用户）
  --output <file>             把统计/结果 JSON 写到文件
  --help                      显示帮助`);
}

function resolveStorageDir(options) {
  const raw = options.storageDir || process.env.ASSET_STORAGE_DIR || './uploads';
  return path.isAbsolute(raw) ? raw : path.resolve(SERVER_ROOT, raw);
}

function createClient(options) {
  if (options.databaseUrl) return new Client({ connectionString: options.databaseUrl });
  const ssl = String(process.env.DB_SSL || '').toLowerCase() === 'true' ? { rejectUnauthorized: true } : false;
  return new Client({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'ncgxy_campus_map',
    ssl,
  });
}

async function readJsonFile(filePath) {
  return JSON.parse(await fsp.readFile(filePath, 'utf8'));
}

async function writeJsonFile(filePath, value, pretty = false) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, JSON.stringify(value, null, pretty ? 2 : 0), 'utf8');
}

async function copyFileIfExists(source, target) {
  try {
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.copyFile(source, target);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

function summarizeBackupPath(backupDir) {
  return path.relative(process.cwd(), backupDir) || backupDir;
}

async function backupState({ client, snapshot, storageDir, backupDir, candidateAssetIds, requesterId }) {
  await fsp.mkdir(backupDir, { recursive: true });
  await writeJsonFile(path.join(backupDir, 'published-snapshot.json'), snapshot, true);
  const workspaceRows = await client.query(
    'SELECT id, snapshot, revision, updated_by, updated_at FROM collab_workspace WHERE id = $1 LIMIT 1',
    [DEFAULT_WORKSPACE_ID],
  );
  await writeJsonFile(path.join(backupDir, 'collab-workspace.json'), { row: workspaceRows.rows[0] || null }, true);
  const chunkRows = await client.query(
    'SELECT chunk_key, version, updated_by, updated_at FROM collab_chunk_state WHERE workspace_id = $1 ORDER BY chunk_key',
    [DEFAULT_WORKSPACE_ID],
  );
  await writeJsonFile(path.join(backupDir, 'collab-chunk-state.json'), { rows: chunkRows.rows || [] }, true);
  const pendingRows = await client.query(
    `SELECT id, status, reviewed_by, reviewed_at, review_note, published_at
       FROM publish_request WHERE status = 'pending' ORDER BY created_at ASC`,
  );
  await writeJsonFile(path.join(backupDir, 'pending-publish-requests.json'), { rows: pendingRows.rows || [] }, true);
  let preexistingAssetIds = [];
  if (candidateAssetIds.length) {
    const existing = await client.query(
      'SELECT asset_id FROM sandbox_model_asset WHERE asset_id = ANY($1::text[])',
      [candidateAssetIds],
    );
    preexistingAssetIds = (existing.rows || []).map((row) => String(row.asset_id));
  }
  const manifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    snapshotPath: path.join(storageDir, 'homepage-snapshots', 'published-snapshot-backup-unused.json'),
    storageDir,
    workspaceId: DEFAULT_WORKSPACE_ID,
    requesterId,
    candidateAssetIds,
    preexistingAssetIds,
    insertedPublishRequestId: null,
    insertedPublishSnapshotFile: null,
  };
  await writeJsonFile(path.join(backupDir, 'backup.json'), manifest, true);
  return { backupDir, manifest };
}

async function performRollback(client, options, storageDir) {
  const backupDir = path.resolve(options.rollbackDir);
  const manifest = await readJsonFile(path.join(backupDir, 'backup.json'));
  const publishedPath = path.join(storageDir, 'homepage-snapshots', PUBLISHED_USER + '.json');
  await copyFileIfExists(path.join(backupDir, 'published-snapshot.json'), publishedPath);
  await client.query('BEGIN');
  try {
    const workspaceBackup = await readJsonFile(path.join(backupDir, 'collab-workspace.json'));
    const workspaceRow = workspaceBackup?.row || null;
    if (workspaceRow) {
      await client.query(
        `INSERT INTO collab_workspace (id, snapshot, revision, updated_by, updated_at)
         VALUES ($1,$2::jsonb,$3,$4,$5)
         ON CONFLICT (id) DO UPDATE
           SET snapshot = EXCLUDED.snapshot,
               revision = EXCLUDED.revision,
               updated_by = EXCLUDED.updated_by,
               updated_at = EXCLUDED.updated_at`,
        [
          workspaceRow.id || manifest.workspaceId || DEFAULT_WORKSPACE_ID,
          workspaceRow.snapshot ? JSON.stringify(workspaceRow.snapshot) : null,
          Number(workspaceRow.revision) || 0,
          workspaceRow.updated_by || null,
          workspaceRow.updated_at || new Date().toISOString(),
        ],
      );
    }
    const chunkBackup = await readJsonFile(path.join(backupDir, 'collab-chunk-state.json'));
    await client.query('DELETE FROM collab_chunk_state WHERE workspace_id = $1', [manifest.workspaceId || DEFAULT_WORKSPACE_ID]);
    for (const row of Array.isArray(chunkBackup?.rows) ? chunkBackup.rows : []) {
      await client.query(
        `INSERT INTO collab_chunk_state (workspace_id, chunk_key, version, updated_by, updated_at)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          manifest.workspaceId || DEFAULT_WORKSPACE_ID,
          row.chunk_key,
          Number(row.version) || 0,
          row.updated_by || null,
          row.updated_at || new Date().toISOString(),
        ],
      );
    }
    const pendingBackup = await readJsonFile(path.join(backupDir, 'pending-publish-requests.json'));
    for (const row of Array.isArray(pendingBackup?.rows) ? pendingBackup.rows : []) {
      await client.query(
        `UPDATE publish_request
            SET status = $2, reviewed_by = $3, reviewed_at = $4, review_note = $5, published_at = $6
          WHERE id = $1`,
        [row.id, row.status, row.reviewed_by || null, row.reviewed_at || null, row.review_note || null, row.published_at || null],
      );
    }
    if (manifest.insertedPublishRequestId) {
      await client.query('DELETE FROM publish_request WHERE id = $1', [manifest.insertedPublishRequestId]);
    }
    const preexisting = new Set(manifest.preexistingAssetIds || []);
    const insertedAssetIds = (manifest.candidateAssetIds || []).filter((id) => !preexisting.has(id));
    if (insertedAssetIds.length) {
      await client.query('DELETE FROM sandbox_model_asset WHERE asset_id = ANY($1::text[])', [insertedAssetIds]);
    }
    await client.query('COMMIT');
    if (manifest.insertedPublishSnapshotFile) {
      const requestFile = path.join(storageDir, 'publish-requests', manifest.insertedPublishSnapshotFile);
      await fsp.rm(requestFile, { force: true });
    }
    console.log(JSON.stringify({
      ok: true,
      rolledBackFrom: backupDir,
      restoredPublishedSnapshot: publishedPath,
      removedAssets: (manifest.candidateAssetIds || []).filter((id) => !preexisting.has(id)).length,
      removedPublishRequestId: manifest.insertedPublishRequestId || null,
      restoredCollabRevision: workspaceBackup?.row?.revision ?? null,
    }, null, 2));
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

async function main() {
  loadEnv();
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  const storageDir = resolveStorageDir(options);
  const client = createClient(options);
  await client.connect();
  try {
    if (options.rollbackDir) {
      await performRollback(client, options, storageDir);
      return;
    }

    const snapshotPath = path.resolve(options.snapshotPath || path.join(storageDir, 'homepage-snapshots', PUBLISHED_USER + '.json'));
    let snapshot;
    try {
      snapshot = await readJsonFile(snapshotPath);
    } catch (error) {
      throw new Error('读取发布快照失败：' + snapshotPath + '（' + (error?.message || error) + '）');
    }

    let dataset;
    if (options.datasetFile) {
      dataset = await readJsonFile(path.resolve(options.datasetFile));
    } else {
      const rows = await client.query(
        'SELECT payload FROM campus_reference_dataset WHERE id = $1 LIMIT 1',
        [options.datasetId],
      );
      dataset = rows.rows?.[0]?.payload || null;
    }
    if (!dataset || !Array.isArray(dataset.features)) {
      throw new Error('找不到参考校园数据集（' + options.datasetId + '）；请先灌库或通过 --dataset-file 提供');
    }

    const start = Date.now();
    const result = lib.migrateSnapshotToModelAssets({ referenceDataset: dataset, snapshot });
    // 共享工作区可能包含尚未发布的编辑（例如刚调整的材质/模型）：若与发布快照不同，单独迁移并保留，
    // 避免迁移把编辑台当前共享世界状态回退成已发布版本。
    const workspaceRows = await client.query(
      'SELECT snapshot FROM collab_workspace WHERE id = $1 LIMIT 1',
      [DEFAULT_WORKSPACE_ID],
    );
    const workspaceSnapshot = workspaceRows.rows?.[0]?.snapshot
      && Array.isArray(workspaceRows.rows[0].snapshot.models)
      ? workspaceRows.rows[0].snapshot
      : null;
    const workspaceMatchesPublished = Boolean(workspaceSnapshot)
      && lib.hashPublishSnapshot(workspaceSnapshot) === lib.hashPublishSnapshot(snapshot);
    const workspaceResult = workspaceSnapshot && !workspaceMatchesPublished
      ? lib.migrateSnapshotToModelAssets({ referenceDataset: dataset, snapshot: workspaceSnapshot })
      : result;
    const workspaceFinalSnapshot = workspaceResult.snapshot;
    const assetsById = new Map();
    for (const asset of [...(result.assets || []), ...(workspaceResult.assets || [])]) {
      const existing = assetsById.get(asset.assetId);
      if (existing && existing.hash !== asset.hash) {
        throw new Error('同一资产 ID 出现不一致哈希：' + asset.assetId);
      }
      if (!existing) assetsById.set(asset.assetId, asset);
    }
    const allAssets = Array.from(assetsById.values()).sort((a, b) => a.assetId.localeCompare(b.assetId));
    const snapshotBytes = Buffer.byteLength(JSON.stringify(result.snapshot), 'utf8');
    const workspaceSnapshotBytes = Buffer.byteLength(JSON.stringify(workspaceFinalSnapshot), 'utf8');
    if (snapshotBytes > MAX_SNAPSHOT_BYTES || workspaceSnapshotBytes > MAX_SNAPSHOT_BYTES) {
      throw new Error('迁移后快照超过 25 MB 上限：published=' + snapshotBytes + ' workspace=' + workspaceSnapshotBytes);
    }
    const stats = {
      ...result.stats,
      snapshotPath,
      storageDir,
      durationMs: Date.now() - start,
      warnings: result.warnings,
      workspaceMigratedSeparately: Boolean(workspaceSnapshot && !workspaceMatchesPublished),
      workspace: workspaceSnapshot && !workspaceMatchesPublished
        ? {
            ...workspaceResult.stats,
            warnings: workspaceResult.warnings,
            snapshotBytesAfter: workspaceSnapshotBytes,
          }
        : null,
      assetsTotalAfterMerge: allAssets.length,
    };
    const allAlreadyMigrated = result.alreadyMigrated
      && (!workspaceResult || workspaceMatchesPublished || workspaceResult.alreadyMigrated);
    if (allAlreadyMigrated) {
      const output = { ok: true, dryRun: Boolean(options.dryRun), alreadyMigrated: true, stats };
      console.log(JSON.stringify(output, null, 2));
      if (options.output) await writeJsonFile(path.resolve(options.output), output, true);
      return;
    }
    if (options.dryRun) {
      const output = { ok: true, dryRun: true, alreadyMigrated: false, stats };
      console.log(JSON.stringify(output, null, 2));
      if (options.output) await writeJsonFile(path.resolve(options.output), output, true);
      return;
    }

    const requesterId = options.requesterUserId
      || (await client.query(
        "SELECT id FROM app_user WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1",
      )).rows?.[0]?.id
      || (await client.query('SELECT id FROM app_user ORDER BY created_at ASC LIMIT 1')).rows?.[0]?.id;
    if (!requesterId) {
      throw new Error('数据库中没有可用的发布申请人（请先初始化 admin 用户或使用 --requester-user-id）');
    }

    const timestamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
    const backupDir = path.resolve(options.backupDir || path.join(storageDir, 'migration-backups', 'model-assets-' + timestamp));
    const candidateAssetIds = allAssets.map((asset) => asset.assetId);
    const { manifest } = await backupState({
      client,
      snapshot,
      storageDir,
      backupDir,
      candidateAssetIds,
      requesterId: String(requesterId),
    });
    console.log('已备份旧发布快照/共享世界状态：' + summarizeBackupPath(backupDir));

    const publishedAt = new Date().toISOString();
    const publishRequestId = randomUUID();
    const publishRequestFile = publishRequestId + '.json';
    manifest.insertedPublishRequestId = publishRequestId;
    manifest.insertedPublishSnapshotFile = publishRequestFile;
    await writeJsonFile(path.join(backupDir, 'backup.json'), manifest, true);
    const snapshotHash = lib.hashPublishSnapshot(result.snapshot);
    const chunkCount = Array.isArray(result.snapshot?.world?.chunks) ? result.snapshot.world.chunks.length : 0;

    const requestFilePath = path.join(storageDir, 'publish-requests', publishRequestFile);
    await writeJsonFile(requestFilePath, result.snapshot, false);

    const insertedAssetIds = [];
    const existingAssetIds = [];
    try {
      await client.query('BEGIN');
      for (const asset of allAssets) {
        const inserted = await client.query(
          `INSERT INTO sandbox_model_asset
             (asset_id, asset_type, schema_version, version, content_hash, byte_size, payload, metadata)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb)
           ON CONFLICT (content_hash) DO NOTHING
           RETURNING asset_id`,
          [
            asset.assetId,
            asset.assetType,
            asset.schemaVersion,
            asset.version,
            asset.hash,
            asset.byteSize,
            JSON.stringify(asset.payload),
            JSON.stringify(asset.metadata),
          ],
        );
        if (inserted.rows?.length) insertedAssetIds.push(asset.assetId);
        else existingAssetIds.push(asset.assetId);
      }

      await client.query(
        `INSERT INTO publish_request
           (id, requester_id, status, note, model_count, chunk_count, snapshot_bytes, snapshot_file, snapshot_hash)
         VALUES ($1,$2,'pending',$3,$4,$5,$6,$7,$8)`,
        [
          publishRequestId,
          requesterId,
          '模型资产库 + 场景实例迁移（参考校园数据去重与资产版本冻结）',
          result.snapshot.models.length,
          chunkCount,
          snapshotBytes,
          publishRequestFile,
          snapshotHash,
        ],
      );
      // 与管理员审核通过同等语义：旧 pending 申请标记 stale，本申请 approved 并冻结发布。
      await client.query(
        `UPDATE publish_request
            SET status = 'stale', reviewed_by = $2, reviewed_at = now(),
                review_note = '已有更新的版本发布到首页，请基于最新版本重新提交'
          WHERE id <> $1 AND status = 'pending'`,
        [publishRequestId, requesterId],
      );
      await client.query(
        `UPDATE publish_request
            SET status = 'approved', reviewed_by = $2, reviewed_at = now(), published_at = now()
          WHERE id = $1`,
        [publishRequestId, requesterId],
      );

      await client.query(
        `INSERT INTO collab_workspace (id, snapshot, revision, updated_by, updated_at)
         VALUES ($1, $2::jsonb, 1, $3, now())
         ON CONFLICT (id) DO UPDATE
           SET snapshot = EXCLUDED.snapshot,
               revision = collab_workspace.revision + 1,
               updated_by = EXCLUDED.updated_by,
               updated_at = now()`,
        [DEFAULT_WORKSPACE_ID, JSON.stringify(workspaceFinalSnapshot), requesterId],
      );
      const chunkKeys = new Set(['__world__']);
      for (const chunk of Array.isArray(workspaceFinalSnapshot?.world?.chunks) ? workspaceFinalSnapshot.world.chunks : []) {
        chunkKeys.add(Number(chunk.x) + ':' + Number(chunk.z));
      }
      for (const key of chunkKeys) {
        await client.query(
          `INSERT INTO collab_chunk_state (workspace_id, chunk_key, version, updated_by, updated_at)
           VALUES ($1,$2,1,$3,now())
           ON CONFLICT (workspace_id, chunk_key) DO UPDATE
             SET version = collab_chunk_state.version + 1,
                 updated_by = EXCLUDED.updated_by,
                 updated_at = now()`,
          [DEFAULT_WORKSPACE_ID, key, requesterId],
        );
      }
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, detail)
         VALUES ($1,'migration.model_assets','workspace',$2,$3::jsonb)`,
        [
          requesterId,
          DEFAULT_WORKSPACE_ID,
          JSON.stringify({
            publishRequestId,
            assetCount: allAssets.length,
            publishedAssetCount: result.assets.length,
            workspaceMigratedSeparately: stats.workspaceMigratedSeparately,
            instanceCount: result.snapshot.models.length,
            snapshotBytes,
            workspaceSnapshotBytes,
            treeAssetCount: stats.treeAssetCount,
          }),
        ],
      ).catch(() => undefined);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      await fsp.rm(requestFilePath, { force: true }).catch(() => undefined);
      throw error;
    }

    await writeJsonFile(
      path.join(storageDir, 'homepage-snapshots', PUBLISHED_USER + '.json'),
      { ...result.snapshot, publishedAt },
      false,
    );
    await writeJsonFile(path.join(backupDir, 'backup.json'), manifest, true);

    const output = {
      ok: true,
      dryRun: false,
      alreadyMigrated: false,
      backupDir,
      publishRequestId,
      publishedAt,
      assetsInserted: insertedAssetIds.length,
      assetsExisting: existingAssetIds.length,
      stats: {
        ...stats,
        snapshotBytesAfter: snapshotBytes,
        publishedFileBytes: Buffer.byteLength(JSON.stringify({ ...result.snapshot, publishedAt }), 'utf8'),
        chunksUpdated: chunkKeysCount(result.snapshot),
      },
    };
    console.log(JSON.stringify(output, null, 2));
    if (options.output) await writeJsonFile(path.resolve(options.output), output, true);
  } finally {
    await client.end().catch(() => undefined);
  }
}

function chunkKeysCount(snapshot) {
  const chunks = Array.isArray(snapshot?.world?.chunks) ? snapshot.world.chunks.length : 0;
  return chunks + 1;
}

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
