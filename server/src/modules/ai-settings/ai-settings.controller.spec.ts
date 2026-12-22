import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request = require('supertest');
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import { SessionService } from '../auth/session.service';
import { AiConnectionTestService } from './ai-connection-test.service';
import { AiSettingsController } from './ai-settings.controller';
import { AiSettingsService } from './ai-settings.service';

const USER_ID = '33333333-3333-4333-8333-333333333333';

const emptyStatus = {
  vision: { configured: false, apiKeyMasked: null, baseUrl: null, model: null, effectiveSource: 'none' },
  image: { configured: false, apiKeyMasked: null, baseUrl: null, model: null, effectiveSource: 'none' },
  siteDefaults: { vision: false, image: false },
  aiDefaultApiEnabled: true,
  isAdmin: false,
};

async function createApp(env: Record<string, string>) {
  const service = {
    getStatus: jest.fn(async () => emptyStatus),
    update: jest.fn(async () => ({
      ...emptyStatus,
      vision: {
        configured: true,
        apiKeyMasked: 'sk-***abcd',
        baseUrl: 'https://user.example.com/v1',
        model: 'user-model',
        effectiveSource: 'user',
      },
    })),
    clear: jest.fn(async () => emptyStatus),
  };
  const connectionTest = {
    testForUser: jest.fn(async (_userId: string, body: any) => ({
      ok: true,
      purpose: body?.purpose || 'vision',
      model: body?.model || 'deepseek-chat',
      baseUrl: body?.baseUrl || 'https://api.deepseek.com',
      latencyMs: 42,
      message: '连接成功，模型可用',
    })),
  };
  const sessions = {
    resolve: jest.fn(async (token: string) => (
      token === 'valid-session-token' ? { user: { id: USER_ID, role: 'admin' }, sessionId: 'session-1' } : null
    )),
  };
  const moduleRef = await Test.createTestingModule({
    controllers: [AiSettingsController],
    providers: [
      DevIdentityGuard,
      { provide: ConfigService, useValue: { get: (key: string) => env[key] } },
      { provide: SessionService, useValue: sessions },
      { provide: AiSettingsService, useValue: service },
      { provide: AiConnectionTestService, useValue: connectionTest },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api/v1');
  await app.init();
  return { app, service, connectionTest };
}

async function createRealServiceApp(options: {
  users: Record<string, { role: string; status?: string }>;
  aiDefaultApiEnabled: boolean;
}) {
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    AUTH_ALLOW_DEV_HEADER: 'true',
    VISION_API_KEY: 'site-vision-key',
    VISION_MODEL: 'site-vision-model',
    IMAGE_API_KEY: 'site-image-key',
  };
  const config = { get: (key: string, fallback?: string) => env[key] ?? fallback };
  const db = {
    query: jest.fn(async (sql: string, params: any[] = []) => {
      if (/FROM user_ai_settings/.test(sql)) return [];
      if (/SELECT role, status FROM app_user WHERE id = \$1/.test(sql)) {
        const user = options.users[String(params[0])];
        return user ? [{ role: user.role, status: user.status || 'active' }] : [];
      }
      return [];
    }),
  };
  const siteSettings = {
    load: jest.fn(async () => ({
      settings: { aiDefaultApiEnabled: options.aiDefaultApiEnabled },
      updatedAt: null,
    })),
  };
  const service = new AiSettingsService(db as never, config as never, siteSettings as never);
  const moduleRef = await Test.createTestingModule({
    controllers: [AiSettingsController],
    providers: [
      DevIdentityGuard,
      { provide: ConfigService, useValue: config },
      { provide: SessionService, useValue: { resolve: jest.fn(async () => null) } },
      { provide: AiSettingsService, useValue: service },
      { provide: AiConnectionTestService, useValue: { testForUser: jest.fn() } },
    ],
  }).compile();
  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api/v1');
  await app.init();
  return { app, db };
}

describe('AiSettingsController (auth + HTTP contract)', () => {
  let apps: INestApplication[] = [];

  afterEach(async () => {
    await Promise.all(apps.map((app) => app.close()));
    apps = [];
  });

  it('rejects unauthenticated requests in development and production', async () => {
    const dev = await createApp({ NODE_ENV: 'test' });
    apps.push(dev.app);
    await request(dev.app.getHttpServer()).get('/api/v1/me/ai-settings').expect(401);
    await request(dev.app.getHttpServer()).put('/api/v1/me/ai-settings').send({ vision: null }).expect(401);
    await request(dev.app.getHttpServer()).delete('/api/v1/me/ai-settings').expect(401);
    await request(dev.app.getHttpServer())
      .post('/api/v1/me/ai-settings/test')
      .send({ purpose: 'vision', apiKey: 'sk-dev', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' })
      .expect(401);
    expect(dev.service.getStatus).not.toHaveBeenCalled();
    expect(dev.connectionTest.testForUser).not.toHaveBeenCalled();

    const prod = await createApp({ NODE_ENV: 'production', AUTH_ALLOW_DEV_HEADER: 'false' });
    apps.push(prod.app);
    await request(prod.app.getHttpServer())
      .get('/api/v1/me/ai-settings')
      .set('X-Dev-User-Id', 'map-editor-local')
      .expect(401);
    await request(prod.app.getHttpServer())
      .get('/api/v1/me/ai-settings')
      .set('Cookie', 'ncgxy_session=invalid-token')
      .expect(401);
    await request(prod.app.getHttpServer())
      .post('/api/v1/me/ai-settings/test')
      .set('X-Dev-User-Id', 'map-editor-local')
      .send({ purpose: 'vision', apiKey: 'sk-dev', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' })
      .expect(401);
    expect(prod.service.getStatus).not.toHaveBeenCalled();
    expect(prod.connectionTest.testForUser).not.toHaveBeenCalled();
  });

  it('uses the real session user in production and dev header only in non-production', async () => {
    const prod = await createApp({ NODE_ENV: 'production', AUTH_ALLOW_DEV_HEADER: 'false' });
    apps.push(prod.app);
    const sessionResponse = await request(prod.app.getHttpServer())
      .get('/api/v1/me/ai-settings')
      .set('Cookie', 'ncgxy_session=valid-session-token')
      .expect(200);
    expect(sessionResponse.body).toEqual(emptyStatus);
    expect(prod.service.getStatus).toHaveBeenCalledWith(USER_ID, 'admin');

    const dev = await createApp({ NODE_ENV: 'test', AUTH_ALLOW_DEV_HEADER: 'true' });
    apps.push(dev.app);
    await request(dev.app.getHttpServer())
      .get('/api/v1/me/ai-settings')
      .set('X-Dev-User-Id', 'dev-local-user')
      .expect(200);
    expect(dev.service.getStatus).toHaveBeenCalledWith('dev-local-user', undefined);
  });

  it('forwards PUT/DELETE for the authenticated user and returns only masked key data', async () => {
    const { app, service } = await createApp({ NODE_ENV: 'production', AUTH_ALLOW_DEV_HEADER: 'false' });
    apps.push(app);

    const put = await request(app.getHttpServer())
      .put('/api/v1/me/ai-settings')
      .set('Cookie', 'ncgxy_session=valid-session-token')
      .send({ vision: { apiKey: 'sk-plaintext-1234abcd', baseUrl: 'https://user.example.com/v1', model: 'user-model' } })
      .expect(200);
    expect(service.update).toHaveBeenCalledWith(USER_ID, {
      vision: { apiKey: 'sk-plaintext-1234abcd', baseUrl: 'https://user.example.com/v1', model: 'user-model' },
    }, 'admin');
    expect(put.body.vision.apiKeyMasked).toBe('sk-***abcd');
    expect(JSON.stringify(put.body)).not.toContain('sk-plaintext-1234abcd');

    await request(app.getHttpServer())
      .delete('/api/v1/me/ai-settings')
      .set('Cookie', 'ncgxy_session=valid-session-token')
      .expect(200);
    expect(service.clear).toHaveBeenCalledWith(USER_ID, 'admin');
  });

  it('forwards POST /me/ai-settings/test for the authenticated production user without echoing apiKey', async () => {
    const { app, connectionTest } = await createApp({ NODE_ENV: 'production', AUTH_ALLOW_DEV_HEADER: 'false' });
    apps.push(app);

    const response = await request(app.getHttpServer())
      .post('/api/v1/me/ai-settings/test')
      .set('Cookie', 'ncgxy_session=valid-session-token')
      .send({
        purpose: 'vision',
        apiKey: 'sk-test-plaintext-9876',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
      })
      .expect(200);

    expect(connectionTest.testForUser).toHaveBeenCalledWith(USER_ID, {
      purpose: 'vision',
      apiKey: 'sk-test-plaintext-9876',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
    });
    expect(response.body).toMatchObject({
      ok: true,
      purpose: 'vision',
      model: 'deepseek-chat',
      baseUrl: 'https://api.deepseek.com',
      latencyMs: 42,
    });
    expect(JSON.stringify(response.body)).not.toContain('sk-test-plaintext-9876');
  });

  it('derives admin status from the database for X-Dev-User-Id dev requests without trusting client roles', async () => {
    const ADMIN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const MEMBER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const UNKNOWN_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const { app } = await createRealServiceApp({
      users: {
        [ADMIN_ID]: { role: 'admin' },
        [MEMBER_ID]: { role: 'member' },
      },
      aiDefaultApiEnabled: false,
    });
    apps.push(app);

    const admin = await request(app.getHttpServer())
      .get('/api/v1/me/ai-settings')
      .set('X-Dev-User-Id', ADMIN_ID)
      .expect(200);
    expect(admin.body).toMatchObject({
      isAdmin: true,
      aiDefaultApiEnabled: false,
      siteDefaults: { vision: true, image: true },
      vision: { configured: false, effectiveSource: 'site' },
      image: { configured: false, effectiveSource: 'site' },
    });

    const member = await request(app.getHttpServer())
      .get('/api/v1/me/ai-settings')
      .set('X-Dev-User-Id', MEMBER_ID)
      .set('X-Role', 'admin')
      .set('X-Dev-Role', 'admin')
      .expect(200);
    expect(member.body).toMatchObject({
      isAdmin: false,
      aiDefaultApiEnabled: false,
      siteDefaults: { vision: false, image: false },
      vision: { configured: false, effectiveSource: 'none' },
      image: { configured: false, effectiveSource: 'none' },
    });

    const unknown = await request(app.getHttpServer())
      .get('/api/v1/me/ai-settings')
      .set('X-Dev-User-Id', UNKNOWN_ID)
      .expect(200);
    expect(unknown.body).toMatchObject({
      isAdmin: false,
      siteDefaults: { vision: false, image: false },
    });
  });
});
