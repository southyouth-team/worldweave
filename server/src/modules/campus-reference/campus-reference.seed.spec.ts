const seedLib = require('../../../scripts/campus-reference-seed-lib.cjs');

describe('campus-reference seed script library', () => {
  const dataset = {
    type: 'FeatureCollection',
    name: 'reference-campus-v2',
    metadata: { id: 'reference-campus-v2', version: '2.0.0', counts: { buildings: 0, totalFeatures: 0 } },
    features: [],
  };

  it('接受完整 FeatureCollection 以及 { dataset } / { payload } 包装', () => {
    expect(seedLib.normalizeDatasetPayload(dataset)).toBe(dataset);
    expect(seedLib.normalizeDatasetPayload({ dataset })).toBe(dataset);
    expect(seedLib.normalizeDatasetPayload({ payload: dataset })).toBe(dataset);
  });

  it('拒绝非 FeatureCollection 或缺少 metadata 的输入', () => {
    expect(() => seedLib.normalizeDatasetPayload(null)).toThrow('dataset 必须是 JSON 对象');
    expect(() => seedLib.normalizeDatasetPayload({ type: 'FeatureCollection', features: {} })).toThrow('features 数组');
    expect(() => seedLib.normalizeDatasetPayload({ type: 'Feature', features: [] })).toThrow('FeatureCollection');
    expect(() => seedLib.normalizeDatasetPayload({ type: 'FeatureCollection', features: [] })).toThrow('metadata');
  });

  it('checksum 是稳定的 SHA-256，version 从 metadata 读取', () => {
    const meta = seedLib.resolveDatasetMeta(dataset);
    expect(meta.version).toBe('2.0.0');
    expect(meta.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(seedLib.computePayloadChecksum(dataset)).toBe(meta.checksum);
    expect(seedLib.resolveDatasetMeta({ ...dataset, metadata: { version: 2 } }).version).toBeNull();
  });

  it('校验 dataset id 格式', () => {
    expect(seedLib.validateDatasetId('reference-campus-v2')).toBe('reference-campus-v2');
    expect(seedLib.validateDatasetId(undefined)).toBe('reference-campus-v2');
    expect(() => seedLib.validateDatasetId('bad id with spaces')).toThrow('dataset id');
  });

  it('upsert 使用 ON CONFLICT (id) 更新 payload 并返回入库摘要', async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [{ id: 'reference-campus-v2', version: '2.0.0', checksum: 'c'.repeat(64), updated_at: '2026-01-02T03:04:05.000Z' }],
    });
    const result = await seedLib.upsertCampusReferenceDataset({ query }, {
      id: 'reference-campus-v2',
      payload: dataset,
    });

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('INSERT INTO campus_reference_dataset');
    expect(sql).toContain('ON CONFLICT (id) DO UPDATE SET');
    expect(sql).toContain('payload = EXCLUDED.payload');
    expect(params[0]).toBe('reference-campus-v2');
    expect(params[1]).toBe('2.0.0');
    expect(params[2]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(params[3])).toEqual(dataset);
    expect(result).toMatchObject({
      id: 'reference-campus-v2',
      version: '2.0.0',
      featureCount: 0,
      updatedAt: '2026-01-02T03:04:05.000Z',
    });
  });
});
