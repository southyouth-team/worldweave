#!/usr/bin/env node
/**
 * 校园道路「重铺规整」迁移脚本：
 *   - 读取当前已发布快照（homepage-snapshots/__published__.json 或 --snapshot）
 *     与共享工作区快照（collab_workspace）以及资产库（sandbox_model_asset）；
 *   - 对 29 条 recipe 道路执行重铺（见 road-relayout-lib.cjs）：
 *     折线 v4 逐控制点 widthProfile、路口平滑加宽、端点吸附补断点、湖心岛环岛步道闭合；
 *   - 新道路资产按内容哈希去重写入全局资产库（不可变，旧资产保留）；
 *   - 更新已发布快照与共享工作区快照中的道路实例 assetRef（保留实例 id/名称/info/object.position），
 *     同步冻结 assets 清单，并通过正常发布路径（publish_request approved + 首页快照文件）发布；
 *   - 自动备份（快照文件 + 共享工作区 + chunk 状态 + 待审申请 + 资产 ID 清单），支持 --rollback。
 *
 * 用法（生产容器内 114，合并部署后执行；默认读取 server/.env）：
 *   node server/scripts/migrate-road-relayout.cjs --dry-run
 *   node server/scripts/migrate-road-relayout.cjs
 *   node server/scripts/migrate-road-relayout.cjs --rollback <备份目录>
 *
 * 离线校验（不连数据库、不写生产；用于本地用线上公开数据验证）：
 *   node server/scripts/migrate-road-relayout.cjs \
 *     --published-file /tmp/published-homepage.json --assets-file /tmp/assets-all.json \
 *     --dry-run --output /tmp/road-relayout-plan.json
 *   node server/scripts/migrate-road-relayout.cjs \
 *     --published-file /tmp/published-homepage.json --assets-file /tmp/assets-all.json \
 *     --write-output-dir /tmp/road-relayout-out
 *
 * 幂等：所有道路资产已带 relayoutVersion=1 时直接返回 alreadyRelayout=true，不重复写入。
 */
'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const lib = require('./road-relayout-lib.cjs');
const migrationLib = require('./model-assets-migration-lib.cjs');

const SERVER_ROOT = path.resolve(__dirname, '..');
const DEFAULT_WORKSPACE_ID = 'default';
const PUBLISHED_USER = '__published__';
const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024;
const PUBLISH_NOTE = '校园道路重铺规整（折线道路 v4 逐点宽度 + 路口加宽 + 端点连通 + 环岛闭合）';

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
    publishedFile: null,
    assetsFile: null,
    writeOutputDir: null,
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
    else if (arg === '--published-file') options.publishedFile = argv[++index];
    else if (arg === '--assets-file') options.assetsFile = argv[++index];
    else if (arg === '--write-output-dir') options.writeOutputDir = argv[++index];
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
  node server/scripts/migrate-road-relayout.cjs [--dry-run] [--output result.json]
  node server/scripts/migrate-road-relayout.cjs --rollback <backupDir>
  node server/scripts/migrate-road-relayout.cjs --published-file <api.json> --assets-file <assets.json> [--dry-run] [--write-output-dir <dir>]

参数：
  --database-url <url>        直接指定 Postgres 连接串（默认读取 DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME）
  --storage-dir <dir>         上传根目录（默认 server/.env 的 ASSET_STORAGE_DIR，相对路径按 server 目录解析）
  --snapshot <file>           已发布快照 JSON（默认 <storage-dir>/homepage-snapshots/__published__.json）
  --dry-run                   只计算并打印重铺计划/统计，不写数据库与文件
  --backup-dir <dir>          指定备份目录（默认 <storage-dir>/migration-backups/road-relayout-<时间戳>）
  --rollback <backupDir>      按备份回滚（恢复发布快照、共享工作区、chunk、待审申请，删除本次新增资产）
  --requester-user-id <uuid>  发布申请提交人（默认使用数据库中的 admin 用户）
  --output <file>             把统计/结果 JSON 写到文件
  --published-file <file>     离线模式：已发布首页数据（published-homepage 接口返回或快照 JSON）
  --assets-file <file>        离线模式：资产完整 payload 列表（batch 接口返回 {assets:[...]} 或数组）
  --write-output-dir <dir>    离线模式：把重铺后的 snapshot.json / assets.json / report.json 写到本地目录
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

async function readPublishedSnapshotFile(filePath) {
  const parsed = await readJsonFile(filePath);
  if (parsed && parsed.snapshot && Array.isArray(parsed.snapshot.models)) return parsed.snapshot;
  if (parsed && Array.isArray(parsed.models)) return parsed;
  throw new Error('发布快照格式无效（需要包含 models 数组）：' + filePath);
}

async function loadAssetsFile(filePath) {
  const parsed = await readJsonFile(filePath);
  const list = Array.isArray(parsed)
    ? parsed
    : (Array.isArray(parsed?.assets) ? parsed.assets : null);
  if (!list) throw new Error('资产文件格式无效（需要数组或 {assets:[...]}）：' + filePath);
  const map = new Map();
  for (const asset of list) {
    if (asset && asset.assetId) map.set(String(asset.assetId), asset);
  }
  return map;
}

function assetRecordFromRow(row) {
  return {
    assetId: String(row.asset_id),
    assetType: String(row.asset_type),
    schemaVersion: Number(row.schema_version) || 1,
    version: Number(row.version) || 1,
    hash: String(row.content_hash),
    byteSize: Number(row.byte_size) || 0,
    payload: row.payload,
    metadata: row.metadata || {},
    ...(row.created_at ? { createdAt: new Date(row.created_at).toISOString() } : {}),
  };
}

function collectSnapshotAssetIds(snapshot) {
  const ids = new Set();
  if (!snapshot || typeof snapshot !== 'object') return ids;
  for (const entry of Array.isArray(snapshot.assets) ? snapshot.assets : []) {
    if (entry?.assetId) ids.add(String(entry.assetId));
  }
  for (const model of Array.isArray(snapshot.models) ? snapshot.models : []) {
    if (model?.assetRef?.assetId) ids.add(String(model.assetRef.assetId));
  }
  return ids;
}

function chunkKeysCount(snapshot) {
  const chunks = Array.isArray(snapshot?.world?.chunks) ? snapshot.world.chunks.length : 0;
  return chunks + 1;
}

async function emitOutput(output, options, logger = console) {
  logger.log(JSON.stringify(output, null, 2));
  if (options.output) await writeJsonFile(path.resolve(options.output), output, true);
}

// ---------------------------------------------------------------------------
// 离线模式：仅用公开数据文件做规划/本地校验，不连接数据库、不写生产
// ---------------------------------------------------------------------------

async function runOfflineRoadRelayout({ options, logger = console }) {
  if (!options.publishedFile || !options.assetsFile) {
    throw new Error('离线模式需要同时提供 --published-file 与 --assets-file');
  }
  const snapshot = await readPublishedSnapshotFile(path.resolve(options.publishedFile));
  const assetsById = await loadAssetsFile(path.resolve(options.assetsFile));
  const result = lib.relayoutSnapshotRoads({ snapshot, assetsById });
  if (!result.validation.ok) {
    throw new Error('重铺结果校验失败：' + result.validation.errors.join('；'));
  }
  const outputDir = options.writeOutputDir ? path.resolve(options.writeOutputDir) : null;
  const output = {
    ok: true,
    mode: 'offline',
    dryRun: Boolean(options.dryRun || !outputDir),
    alreadyRelayout: result.alreadyRelayout,
    stats: result.stats,
    warnings: result.warnings,
    validation: result.validation,
    plan: result.plan,
    outputDir,
  };
  if (!result.alreadyRelayout && outputDir) {
    await writeJsonFile(path.join(outputDir, 'snapshot.json'), result.snapshot, false);
    await writeJsonFile(path.join(outputDir, 'assets.json'), { assets: result.assets }, false);
    await writeJsonFile(path.join(outputDir, 'report.json'), {
      stats: result.stats,
      plan: result.plan,
      validation: result.validation,
      warnings: result.warnings,
    }, true);
  }
  await emitOutput(output, options, logger);
  return output;
}

// ---------------------------------------------------------------------------
// 数据库模式：备份 / 执行 / 回滚
// ---------------------------------------------------------------------------

async function backupState({
  client,
  snapshotPath,
  snapshot,
  storageDir,
  backupDir,
  candidateAssetIds,
  requesterId,
  workspaceId = DEFAULT_WORKSPACE_ID,
}) {
  await fsp.mkdir(backupDir, { recursive: true });
  // 直接复制磁盘上的原始发布快照文件，回滚时逐字节恢复。
  const copiedSnapshot = await copyFileIfExists(snapshotPath, path.join(backupDir, 'published-snapshot.json'));
  if (!copiedSnapshot && snapshot) {
    await writeJsonFile(path.join(backupDir, 'published-snapshot.json'), snapshot, true);
  }
  const workspaceRows = await client.query(
    'SELECT id, snapshot, revision, updated_by, updated_at FROM collab_workspace WHERE id = $1 LIMIT 1',
    [workspaceId],
  );
  await writeJsonFile(path.join(backupDir, 'collab-workspace.json'), { row: workspaceRows.rows?.[0] || null }, true);
  const chunkRows = await client.query(
    'SELECT chunk_key, version, updated_by, updated_at FROM collab_chunk_state WHERE workspace_id = $1 ORDER BY chunk_key',
    [workspaceId],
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
    preexistingAssetIds = (existing.rows || []).map(row => String(row.asset_id));
  }
  const manifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    storageDir,
    publishedSnapshotPath: snapshotPath,
    workspaceId,
    requesterId: String(requesterId),
    candidateAssetIds,
    preexistingAssetIds,
    insertedPublishRequestId: null,
    insertedPublishSnapshotFile: null,
  };
  await writeJsonFile(path.join(backupDir, 'backup.json'), manifest, true);
  return { backupDir, manifest };
}

async function rollbackRoadRelayout({ client, backupDir, storageDir = null, logger = console }) {
  const resolvedBackupDir = path.resolve(backupDir);
  const manifest = await readJsonFile(path.join(resolvedBackupDir, 'backup.json'));
  const effectiveStorageDir = storageDir || manifest.storageDir || resolveStorageDir({});
  const publishedPath = manifest.publishedSnapshotPath
    || path.join(effectiveStorageDir, 'homepage-snapshots', PUBLISHED_USER + '.json');
  const copied = await copyFileIfExists(path.join(resolvedBackupDir, 'published-snapshot.json'), publishedPath);
  if (!copied) throw new Error('备份中缺少 published-snapshot.json：' + resolvedBackupDir);

  const workspaceBackup = await readJsonFile(path.join(resolvedBackupDir, 'collab-workspace.json'));
  const chunkBackup = await readJsonFile(path.join(resolvedBackupDir, 'collab-chunk-state.json'));
  const pendingBackup = await readJsonFile(path.join(resolvedBackupDir, 'pending-publish-requests.json'));
  const workspaceId = manifest.workspaceId || DEFAULT_WORKSPACE_ID;
  await client.query('BEGIN');
  try {
    const workspaceRow = workspaceBackup?.row || null;
    if (workspaceRow) {
      await client.query(
        `INSERT INTO collab_workspace (id, snapshot, revision, updated_by, updated_at)
         VALUES ($1, $2::jsonb, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE
           SET snapshot = EXCLUDED.snapshot,
               revision = EXCLUDED.revision,
               updated_by = EXCLUDED.updated_by,
               updated_at = EXCLUDED.updated_at`,
        [
          workspaceRow.id || workspaceId,
          workspaceRow.snapshot ? JSON.stringify(workspaceRow.snapshot) : null,
          Number(workspaceRow.revision) || 0,
          workspaceRow.updated_by || null,
          workspaceRow.updated_at || new Date().toISOString(),
        ],
      );
    }
    await client.query('DELETE FROM collab_chunk_state WHERE workspace_id = $1', [workspaceId]);
    for (const row of Array.isArray(chunkBackup?.rows) ? chunkBackup.rows : []) {
      await client.query(
        `INSERT INTO collab_chunk_state (workspace_id, chunk_key, version, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          workspaceId,
          row.chunk_key,
          Number(row.version) || 0,
          row.updated_by || null,
          row.updated_at || new Date().toISOString(),
        ],
      );
    }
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
    const insertedAssetIds = (manifest.candidateAssetIds || []).filter(id => !preexisting.has(id));
    if (insertedAssetIds.length) {
      await client.query('DELETE FROM sandbox_model_asset WHERE asset_id = ANY($1::text[])', [insertedAssetIds]);
    }
    await client.query('COMMIT');
    if (manifest.insertedPublishSnapshotFile) {
      await fsp.rm(path.join(effectiveStorageDir, 'publish-requests', manifest.insertedPublishSnapshotFile), { force: true });
    }
    const output = {
      ok: true,
      rolledBackFrom: resolvedBackupDir,
      restoredPublishedSnapshot: publishedPath,
      restoredCollabRevision: workspaceRow?.revision ?? null,
      removedAssets: (manifest.candidateAssetIds || []).filter(id => !preexisting.has(id)).length,
      removedPublishRequestId: manifest.insertedPublishRequestId || null,
    };
    logger.log(JSON.stringify(output, null, 2));
    return output;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

async function runRoadRelayoutMigration({ client, options, storageDir, logger = console } = {}) {
  const effectiveStorageDir = storageDir || resolveStorageDir(options || {});
  if (options?.rollbackDir) {
    return rollbackRoadRelayout({
      client,
      backupDir: options.rollbackDir,
      storageDir: effectiveStorageDir,
      logger,
    });
  }
  const snapshotPath = path.resolve(
    options.snapshotPath || path.join(effectiveStorageDir, 'homepage-snapshots', PUBLISHED_USER + '.json'),
  );
  let snapshot;
  try {
    snapshot = await readPublishedSnapshotFile(snapshotPath);
  } catch (error) {
    throw new Error('读取发布快照失败：' + snapshotPath + '（' + (error?.message || error) + '）');
  }

  const workspaceRows = await client.query(
    'SELECT snapshot FROM collab_workspace WHERE id = $1 LIMIT 1',
    [DEFAULT_WORKSPACE_ID],
  );
  const workspaceSnapshot = workspaceRows.rows?.[0]?.snapshot
    && Array.isArray(workspaceRows.rows[0].snapshot.models)
    ? workspaceRows.rows[0].snapshot
    : null;

  const assetIds = collectSnapshotAssetIds(snapshot);
  for (const id of collectSnapshotAssetIds(workspaceSnapshot)) assetIds.add(id);
  const assetRows = assetIds.size
    ? await client.query(
      `SELECT asset_id, asset_type, schema_version, version, content_hash, byte_size, payload, metadata, created_at
         FROM sandbox_model_asset WHERE asset_id = ANY($1::text[])`,
      [Array.from(assetIds)],
    )
    : { rows: [] };
  const assetsById = new Map();
  for (const row of assetRows.rows || []) {
    const record = assetRecordFromRow(row);
    assetsById.set(record.assetId, record);
  }

  const pair = lib.relayoutSnapshotPair({
    publishedSnapshot: snapshot,
    workspaceSnapshot,
    assetsById,
  });
  const { publishedResult, workspaceResult, workspaceMatchesPublished } = pair;
  if (!publishedResult.validation.ok) {
    throw new Error('已发布快照重铺校验失败：' + publishedResult.validation.errors.join('；'));
  }
  if (!workspaceMatchesPublished && !workspaceResult.validation.ok) {
    throw new Error('共享工作区快照重铺校验失败：' + workspaceResult.validation.errors.join('；'));
  }
  if (publishedResult.alreadyRelayout && !workspaceMatchesPublished && !workspaceResult.alreadyRelayout) {
    throw new Error('已发布快照已完成道路重铺，但共享工作区快照尚未重铺；请先核对共享工作区状态后再执行');
  }
  if (!publishedResult.alreadyRelayout && !workspaceMatchesPublished && workspaceResult.alreadyRelayout) {
    throw new Error('共享工作区快照已完成道路重铺，但已发布快照尚未重铺；请先核对快照状态后再执行');
  }

  const duplicateWarnings = Array.from(new Set([
    ...(publishedResult.warnings || []),
    ...(workspaceResult.warnings || []),
  ]));
  const outputBase = {
    ok: true,
    mode: 'database',
    dryRun: Boolean(options.dryRun),
    alreadyRelayout: pair.alreadyRelayout,
    snapshotPath,
    stats: {
      ...publishedResult.stats,
      workspaceMigratedSeparately: Boolean(workspaceSnapshot && !workspaceMatchesPublished),
      workspace: workspaceSnapshot && !workspaceMatchesPublished
        ? {
          ...workspaceResult.stats,
          warnings: workspaceResult.warnings,
        }
        : null,
      assetsTotalNew: pair.assets.length,
    },
    warnings: duplicateWarnings,
    validation: {
      published: publishedResult.validation,
      workspace: workspaceSnapshot && !workspaceMatchesPublished ? workspaceResult.validation : null,
    },
  };

  if (pair.alreadyRelayout) {
    const output = { ...outputBase, plan: publishedResult.plan };
    await emitOutput(output, options, logger);
    return output;
  }
  if (options.dryRun) {
    const output = {
      ...outputBase,
      dryRun: true,
      plan: publishedResult.plan,
      workspacePlan: workspaceSnapshot && !workspaceMatchesPublished ? workspaceResult.plan : null,
    };
    await emitOutput(output, options, logger);
    return output;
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
  const backupDir = path.resolve(
    options.backupDir || path.join(effectiveStorageDir, 'migration-backups', 'road-relayout-' + timestamp),
  );
  const candidateAssetIds = pair.assets.map(asset => asset.assetId);
  const { manifest } = await backupState({
    client,
    snapshotPath,
    snapshot,
    storageDir: effectiveStorageDir,
    backupDir,
    candidateAssetIds,
    requesterId: String(requesterId),
  });
  logger.log('已备份发布快照/共享世界状态：' + (path.relative(process.cwd(), backupDir) || backupDir));

  const publishedAt = new Date().toISOString();
  const publishRequestId = randomUUID();
  const publishRequestFile = publishRequestId + '.json';
  manifest.insertedPublishRequestId = publishRequestId;
  manifest.insertedPublishSnapshotFile = publishRequestFile;
  await writeJsonFile(path.join(backupDir, 'backup.json'), manifest, true);

  const publishedSnapshot = publishedResult.snapshot;
  let workspaceFinalSnapshot = workspaceResult.snapshot;
  if (workspaceMatchesPublished) {
    workspaceFinalSnapshot = JSON.parse(JSON.stringify(publishedSnapshot));
    // 共享工作区快照不携带发布文件的 publishedAt（与首页保存逻辑一致，避免写入旧发布时间）。
    delete workspaceFinalSnapshot.publishedAt;
  }
  const snapshotHash = migrationLib.hashPublishSnapshot(publishedSnapshot);
  const snapshotBytes = Buffer.byteLength(JSON.stringify(publishedSnapshot), 'utf8');
  const workspaceSnapshotBytes = Buffer.byteLength(JSON.stringify(workspaceFinalSnapshot), 'utf8');
  if (snapshotBytes > MAX_SNAPSHOT_BYTES || workspaceSnapshotBytes > MAX_SNAPSHOT_BYTES) {
    throw new Error('重铺后快照超过 25 MB 上限：published=' + snapshotBytes + ' workspace=' + workspaceSnapshotBytes);
  }
  const chunkCount = Array.isArray(publishedSnapshot?.world?.chunks) ? publishedSnapshot.world.chunks.length : 0;
  const requestFilePath = path.join(effectiveStorageDir, 'publish-requests', publishRequestFile);
  await writeJsonFile(requestFilePath, publishedSnapshot, false);

  const insertedAssetIds = [];
  const existingAssetIds = [];
  let insertedWorkspaceRows = null;
  try {
    await client.query('BEGIN');
    for (const asset of pair.assets) {
      const inserted = await client.query(
        `INSERT INTO sandbox_model_asset
           (asset_id, asset_type, schema_version, version, content_hash, byte_size, payload, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)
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
       VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7, $8)`,
      [
        publishRequestId,
        requesterId,
        PUBLISH_NOTE,
        publishedSnapshot.models.length,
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
         VALUES ($1, $2, 1, $3, now())
         ON CONFLICT (workspace_id, chunk_key) DO UPDATE
           SET version = collab_chunk_state.version + 1,
               updated_by = EXCLUDED.updated_by,
               updated_at = now()`,
        [DEFAULT_WORKSPACE_ID, key, requesterId],
      );
    }
    insertedWorkspaceRows = await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, detail)
       VALUES ($1, 'migration.road_relayout', 'workspace', $2, $3::jsonb)`,
      [
        requesterId,
        DEFAULT_WORKSPACE_ID,
        JSON.stringify({
          publishRequestId,
          assetCount: pair.assets.length,
          roadInstanceCount: publishedResult.stats.roadInstanceCount,
          closedLoopCount: publishedResult.stats.closedLoopCount,
          snappedEndpointCount: publishedResult.stats.snappedEndpointCount,
          keptDeadEndCount: publishedResult.stats.keptDeadEndCount,
          junctionCount: publishedResult.stats.junctionCount,
          workspaceMigratedSeparately: !workspaceMatchesPublished,
          snapshotBytes,
          workspaceSnapshotBytes,
        }),
      ],
    ).catch(() => undefined);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    await fsp.rm(requestFilePath, { force: true }).catch(() => undefined);
    throw error;
  }

  await writeJsonFile(snapshotPath, { ...publishedSnapshot, publishedAt }, false);
  await writeJsonFile(path.join(backupDir, 'backup.json'), manifest, true);

  const output = {
    ...outputBase,
    dryRun: false,
    alreadyRelayout: false,
    backupDir,
    publishRequestId,
    publishedAt,
    assetsInserted: insertedAssetIds.length,
    assetsExisting: existingAssetIds.length,
    stats: {
      ...outputBase.stats,
      snapshotBytesAfter: snapshotBytes,
      publishedFileBytes: Buffer.byteLength(JSON.stringify({ ...publishedSnapshot, publishedAt }), 'utf8'),
      chunksUpdated: chunkKeysCount(workspaceFinalSnapshot),
    },
    plan: publishedResult.plan,
    workspacePlan: workspaceSnapshot && !workspaceMatchesPublished ? workspaceResult.plan : null,
  };
  await emitOutput(output, options, logger);
  return output;
}

async function main() {
  loadEnv();
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.publishedFile || options.assetsFile) {
    await runOfflineRoadRelayout({ options });
    return;
  }
  const storageDir = resolveStorageDir(options);
  const client = createClient(options);
  await client.connect();
  try {
    await runRoadRelayoutMigration({ client, options, storageDir });
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  printHelp,
  loadEnv,
  resolveStorageDir,
  createClient,
  readJsonFile,
  writeJsonFile,
  readPublishedSnapshotFile,
  loadAssetsFile,
  assetRecordFromRow,
  collectSnapshotAssetIds,
  runOfflineRoadRelayout,
  runRoadRelayoutMigration,
  backupState,
  rollbackRoadRelayout,
};
