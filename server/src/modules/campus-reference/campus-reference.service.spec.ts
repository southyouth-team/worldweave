import { CampusReferenceService, CAMPUS_REFERENCE_V2_DATASET_ID } from './campus-reference.service';

describe('CampusReferenceService', () => {
  const payload = {
    type: 'FeatureCollection',
    name: 'reference-campus-v2',
    metadata: { id: 'reference-campus-v2', version: '2.0.0', counts: { buildings: 1, totalFeatures: 1 } },
    features: [{ type: 'Feature', id: 'example-building', properties: {}, geometry: { type: 'Point', coordinates: [100, 100] } }],
  };

  it('返回数据库中的参考校园 v2 完整 dataset 与元数据', async () => {
    const query = jest.fn().mockResolvedValue([{
      id: CAMPUS_REFERENCE_V2_DATASET_ID,
      version: '2.0.0',
      checksum: 'a'.repeat(64),
      payload,
      updated_at: new Date('2026-01-02T03:04:05.000Z'),
    }]);
    const service = new CampusReferenceService({ query } as any);

    const result = await service.loadV2();

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('campus_reference_dataset');
    expect(params).toEqual([CAMPUS_REFERENCE_V2_DATASET_ID]);
    expect(result).toEqual({
      id: CAMPUS_REFERENCE_V2_DATASET_ID,
      dataset: payload,
      version: '2.0.0',
      checksum: 'a'.repeat(64),
      updatedAt: '2026-01-02T03:04:05.000Z',
    });
  });

  it('表中没有数据时返回 dataset: null，不抛错', async () => {
    const query = jest.fn().mockResolvedValue([]);
    const service = new CampusReferenceService({ query } as any);

    await expect(service.loadV2()).resolves.toEqual({
      id: CAMPUS_REFERENCE_V2_DATASET_ID,
      dataset: null,
      version: null,
      checksum: null,
      updatedAt: null,
    });
  });

  it('行存在但 payload 为空时同样返回 dataset: null', async () => {
    const query = jest.fn().mockResolvedValue([{
      id: CAMPUS_REFERENCE_V2_DATASET_ID,
      version: '2.0.0',
      checksum: null,
      payload: null,
      updated_at: null,
    }]);
    const service = new CampusReferenceService({ query } as any);

    const result = await service.loadV2();
    expect(result.dataset).toBeNull();
    expect(result.updatedAt).toBeNull();
  });

  it('数据库异常时向上抛出，不吞掉服务端错误', async () => {
    const query = jest.fn().mockRejectedValue(new Error('connection refused'));
    const service = new CampusReferenceService({ query } as any);

    await expect(service.loadV2()).rejects.toThrow('connection refused');
  });
});
