import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { CampusReferenceController } from './campus-reference.controller';
import { CampusReferenceService } from './campus-reference.service';

describe('CampusReferenceController (GET /api/v1/campus-reference/v2)', () => {
  let app: INestApplication;
  const loadV2 = jest.fn();

  beforeEach(async () => {
    loadV2.mockReset();
    const moduleRef = await Test.createTestingModule({
      controllers: [CampusReferenceController],
      providers: [{ provide: CampusReferenceService, useValue: { loadV2 } }],
    }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
  });

  it('有数据时公开返回完整 dataset 与可缓存响应头（无需登录）', async () => {
    const dataset = {
      type: 'FeatureCollection',
      name: 'reference-campus-v2',
      metadata: { counts: { buildings: 1, totalFeatures: 1 } },
      features: [{ type: 'Feature', id: 'b1', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } }],
    };
    loadV2.mockResolvedValue({
      id: 'reference-campus-v2',
      dataset,
      version: '2.0.0',
      checksum: 'b'.repeat(64),
      updatedAt: '2026-01-02T03:04:05.000Z',
    });

    const response = await request(app.getHttpServer())
      .get('/api/v1/campus-reference/v2')
      .expect(200);

    expect(response.headers['cache-control']).toBe('public, max-age=300, stale-while-revalidate=600');
    expect(response.body).toMatchObject({
      id: 'reference-campus-v2',
      version: '2.0.0',
      checksum: 'b'.repeat(64),
      updatedAt: '2026-01-02T03:04:05.000Z',
    });
    expect(response.body.dataset).toEqual(dataset);
  });

  it('无数据时返回明确空结果 dataset: null 而不是 500', async () => {
    loadV2.mockResolvedValue({
      id: 'reference-campus-v2',
      dataset: null,
      version: null,
      checksum: null,
      updatedAt: null,
    });

    const response = await request(app.getHttpServer())
      .get('/api/v1/campus-reference/v2')
      .expect(200);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      id: 'reference-campus-v2',
      dataset: null,
      version: null,
      checksum: null,
      updatedAt: null,
    });
  });
});
