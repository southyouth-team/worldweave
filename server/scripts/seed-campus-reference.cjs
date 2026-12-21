#!/usr/bin/env node
/**
 * 把参考校园 dataset JSON upsert 到 campus_reference_dataset 表。
 *
 * 用法：
 *   node server/scripts/seed-campus-reference.cjs --file server/.private-data/reference-campus-v2.json
 *   node server/scripts/seed-campus-reference.cjs --file payload.json --id reference-campus-v2
 *   cat payload.json | node server/scripts/seed-campus-reference.cjs --stdin
 *   node server/scripts/seed-campus-reference.cjs --database-url postgres://user:pass@host:5432/db --file payload.json
 *
 * 环境变量：默认读取 server/.env（DB_HOST / DB_PORT / DB_USER / DB_PASSWORD / DB_NAME / DB_SSL），
 * 已存在的进程环境变量优先于 .env 文件。
 */
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');
const {
  DEFAULT_DATASET_ID,
  normalizeDatasetPayload,
  resolveDatasetMeta,
  validateDatasetId,
  upsertCampusReferenceDataset,
} = require('./campus-reference-seed-lib.cjs');

const SERVER_ROOT = path.resolve(__dirname, '..');

function loadEnv() {
  try {
    const dotenv = require('dotenv');
    dotenv.config({ path: path.join(SERVER_ROOT, '.env'), quiet: true });
  } catch (error) {
    if (error && error.code !== 'MODULE_NOT_FOUND') throw error;
  }
}

function parseArgs(argv) {
  const options = { id: DEFAULT_DATASET_ID, stdin: false, file: null, databaseUrl: null, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--file' || arg === '-f') options.file = argv[++index];
    else if (arg === '--id') options.id = argv[++index];
    else if (arg === '--stdin') options.stdin = true;
    else if (arg === '--database-url') options.databaseUrl = argv[++index];
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (!arg.startsWith('-') && !options.file) options.file = arg;
    else throw new Error('未知参数：' + arg);
  }
  return options;
}

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on('data', chunk => chunks.push(chunk));
    process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', reject);
  });
}

async function readInput(options) {
  if (options.file && options.stdin) throw new Error('--file 与 --stdin 不能同时使用');
  if (options.file) {
    const filePath = path.resolve(process.cwd(), options.file);
    return { label: filePath, text: await fs.promises.readFile(filePath, 'utf8') };
  }
  if (options.stdin || !process.stdin.isTTY) {
    return { label: 'stdin', text: await readStdin() };
  }
  throw new Error('请通过 --file <path> 或 --stdin（管道）提供 dataset JSON');
}

function createClient(options) {
  if (options.databaseUrl) {
    return new Client({ connectionString: options.databaseUrl });
  }
  const ssl = String(process.env.DB_SSL || '').toLowerCase() === 'true'
    ? { rejectUnauthorized: true }
    : false;
  return new Client({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 5432),
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'ncgxy_campus_map',
    ssl,
  });
}

async function main() {
  loadEnv();
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('用法：node server/scripts/seed-campus-reference.cjs --file <dataset.json> [--id reference-campus-v2] [--database-url <url>]');
    console.log('      或：cat dataset.json | node server/scripts/seed-campus-reference.cjs --stdin');
    return;
  }
  const id = validateDatasetId(options.id);
  const input = await readInput(options);
  let parsed;
  try {
    parsed = JSON.parse(input.text);
  } catch (error) {
    throw new Error(`解析 ${input.label} JSON 失败：${error.message}`);
  }
  const payload = normalizeDatasetPayload(parsed);
  const meta = resolveDatasetMeta(payload);

  const client = createClient(options);
  await client.connect();
  try {
    const result = await upsertCampusReferenceDataset(client, {
      id,
      payload,
      version: meta.version,
      checksum: meta.checksum,
    });
    console.log(JSON.stringify({
      ok: true,
      source: input.label,
      id: result.id,
      version: result.version,
      checksum: result.checksum,
      featureCount: result.featureCount,
      updatedAt: result.updatedAt,
    }, null, 2));
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error('[seed-campus-reference] ' + (error && error.message ? error.message : error));
  process.exitCode = 1;
});
