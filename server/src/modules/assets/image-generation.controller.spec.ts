import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import { SessionService } from '../auth/session.service';
import { ImageGenerationController } from './image-generation.controller';
import { ImageGenerationService } from './image-generation.service';

const USER_ID = '44444444-4444-4444-8444-444444444444';

describe('ImageGenerationController modify-glb-object (auth + HTTP contract)', () => {
  let apps: INestApplication[] = [];

  afterEach(async () => {
    await Promise.all(apps.map((app) => app.close()));
    apps = [];
  });

  async function createApp(env: Record<string, string | undefined>) {
    const service = {
      modifyGlbObjectFromInstruction: jest.fn(async () => ({
        reply: '已隐藏螺丝',
        changeSummary: '隐藏螺丝',
        operations: [{ op: 'setVisibility', partId: 'Screw', visible: false }],
        generatedAt: '2026-12-22T00:00:00.000Z',
      })),
    };
    const sessions = {
      resolve: jest.fn(async (token: string) => (
        token === 'valid-session-token' ? { user: { id: USER_ID }, sessionId: 'session-1' } : null
      )),
    };
    const config = {
      get: (key: string, fallback?: string) => {
        if (Object.prototype.hasOwnProperty.call(env, key)) return env[key];
        return fallback;
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [ImageGenerationController],
      providers: [
        DevIdentityGuard,
        { provide: ConfigService, useValue: config },
        { provide: SessionService, useValue: sessions },
        { provide: ImageGenerationService, useValue: service },
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    apps.push(app);
    return { app, service };
  }

  it('rejects unauthenticated requests and never trusts X-Dev-User-Id in production', async () => {
    const dev = await createApp({ NODE_ENV: 'test', AUTH_ALLOW_DEV_HEADER: 'true' });
    await request(dev.app.getHttpServer())
      .post('/api/v1/assets/ai-image/modify-glb-object')
      .send({ instruction: '隐藏螺丝' })
      .expect(401);
    expect(dev.service.modifyGlbObjectFromInstruction).not.toHaveBeenCalled();

    const prod = await createApp({ NODE_ENV: 'production', AUTH_ALLOW_DEV_HEADER: 'false' });
    await request(prod.app.getHttpServer())
      .post('/api/v1/assets/ai-image/modify-glb-object')
      .set('X-Dev-User-Id', 'forged-user')
      .send({ instruction: '隐藏螺丝' })
      .expect(401);
    await request(prod.app.getHttpServer())
      .post('/api/v1/assets/ai-image/modify-glb-object')
      .set('Cookie', 'ncgxy_session=invalid-token')
      .send({ instruction: '隐藏螺丝' })
      .expect(401);
    expect(prod.service.modifyGlbObjectFromInstruction).not.toHaveBeenCalled();
  });

  it('passes the authenticated user to the service and returns structured operations only', async () => {
    const { app, service } = await createApp({ NODE_ENV: 'test', AUTH_ALLOW_DEV_HEADER: 'true' });
    const body = {
      assetId: 'sglb-12345678-1234-4123-8123-123456789abc',
      instruction: '隐藏螺丝',
      parts: [{ id: 'Screw', name: '螺丝', source: 'glb', materialIds: [] }],
      materials: [],
      bounds: { width: 1, height: 1, depth: 1 },
    };
    const response = await request(app.getHttpServer())
      .post('/api/v1/assets/ai-image/modify-glb-object')
      .set('X-Dev-User-Id', 'dev-local-user')
      .send(body)
      .expect(201);

    expect(service.modifyGlbObjectFromInstruction).toHaveBeenCalledWith(body, 'dev-local-user');
    expect(response.body).toMatchObject({
      reply: '已隐藏螺丝',
      changeSummary: '隐藏螺丝',
      operations: [{ op: 'setVisibility', partId: 'Screw', visible: false }],
    });
    expect(response.body).not.toHaveProperty('userId');
    expect(response.body).not.toHaveProperty('apiKey');

    const prod = await createApp({ NODE_ENV: 'production', AUTH_ALLOW_DEV_HEADER: 'false' });
    const prodResponse = await request(prod.app.getHttpServer())
      .post('/api/v1/assets/ai-image/modify-glb-object')
      .set('Cookie', 'ncgxy_session=valid-session-token')
      .send(body)
      .expect(201);
    expect(prod.service.modifyGlbObjectFromInstruction).toHaveBeenCalledWith(body, USER_ID);
    expect(prodResponse.body.operations).toHaveLength(1);
  });
});
