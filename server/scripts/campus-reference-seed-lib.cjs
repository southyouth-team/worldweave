const crypto = require('node:crypto');

const DEFAULT_DATASET_ID = 'reference-campus-v2';
const DATASET_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * 接受完整 FeatureCollection、{ dataset: FeatureCollection } 或 { payload: FeatureCollection }。
 * 返回实际入库的 FeatureCollection payload。
 */
function normalizeDatasetPayload(input) {
  let payload = input;
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    if (payload.type === 'FeatureCollection') {
      // 已是 FeatureCollection，直接使用。
    } else if (payload.dataset && typeof payload.dataset === 'object') {
      payload = payload.dataset;
    } else if (payload.payload && typeof payload.payload === 'object') {
      payload = payload.payload;
    }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('dataset 必须是 JSON 对象');
  }
  if (payload.type !== 'FeatureCollection' || !Array.isArray(payload.features)) {
    throw new Error('dataset 必须是包含 features 数组的 GeoJSON FeatureCollection');
  }
  if (!payload.metadata || typeof payload.metadata !== 'object' || Array.isArray(payload.metadata)) {
    throw new Error('dataset 缺少 metadata 对象');
  }
  return payload;
}

function computePayloadChecksum(payload) {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function resolveDatasetMeta(payload) {
  const metadata = payload && typeof payload.metadata === 'object' ? payload.metadata : {};
  const version = typeof metadata.version === 'string' && metadata.version.trim()
    ? metadata.version.trim().slice(0, 128)
    : null;
  return {
    id: DEFAULT_DATASET_ID,
    version,
    checksum: computePayloadChecksum(payload),
  };
}

function validateDatasetId(id) {
  const value = String(id || DEFAULT_DATASET_ID).trim();
  if (!DATASET_ID_PATTERN.test(value)) {
    throw new Error('dataset id 仅允许字母、数字及 . _ : -，长度 1-128');
  }
  return value;
}

function buildUpsertSql() {
  return `INSERT INTO campus_reference_dataset (id, version, checksum, payload, updated_at)
          VALUES ($1, $2, $3, $4::jsonb, now())
          ON CONFLICT (id) DO UPDATE SET
            version = EXCLUDED.version,
            checksum = EXCLUDED.checksum,
            payload = EXCLUDED.payload,
            updated_at = now()
          RETURNING id, version, checksum, updated_at`;
}

async function upsertCampusReferenceDataset(client, { id = DEFAULT_DATASET_ID, payload, version, checksum } = {}) {
  const datasetId = validateDatasetId(id);
  const normalized = normalizeDatasetPayload(payload);
  const meta = resolveDatasetMeta(normalized);
  const resolvedVersion = version === undefined ? meta.version : (version || null);
  const resolvedChecksum = checksum || meta.checksum;
  const result = await client.query(buildUpsertSql(), [
    datasetId,
    resolvedVersion,
    resolvedChecksum,
    JSON.stringify(normalized),
  ]);
  const row = result && Array.isArray(result.rows) ? result.rows[0] : null;
  return {
    id: datasetId,
    version: resolvedVersion,
    checksum: resolvedChecksum,
    featureCount: normalized.features.length,
    updatedAt: row && row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
  };
}

module.exports = {
  DEFAULT_DATASET_ID,
  normalizeDatasetPayload,
  computePayloadChecksum,
  resolveDatasetMeta,
  validateDatasetId,
  buildUpsertSql,
  upsertCampusReferenceDataset,
};
