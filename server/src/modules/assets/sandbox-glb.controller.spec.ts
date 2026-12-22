import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request = require('supertest');
import { DevIdentityGuard } from '../../common/dev-identity.guard';
import { SessionService } from '../auth/session.service';
import { SandboxGlbController } from './sandbox-glb.controller';
import { SANDBOX_GLB_MAX_BYTES, SandboxGlbService } from './sandbox-glb.service';

const USER_ID = '44444444-4444-4444-8444-444444444444';

function pad4(buffer: Buffer, padByte: number): Buffer {
  const remainder = buffer.length % 4;
  return remainder ? Buffer.concat([buffer, Buffer.alloc(4 - remainder, padByte)]) : buffer;
}

function buildGlb(json: Record<string, unknown> = { asset: { version: '2.0' }, scenes: [{ nodes: [] }] }): Buffer {
  const jsonChunk = pad4(Buffer.from(JSON.stringify(json), 'utf8'), 0x20);
  const totalLength = 12 + 8 + jsonChunk.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.writeUInt32LE(jsonChunk.length, 0);
  chunkHeader.write('JSON', 4, 'ascii');
  return Buffer.concat([header, chunkHeader, jsonChunk]);
}

function parseBinary(res: any, callback: (error: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = [];
  res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
}

describe('SandboxGlbController (auth + HTTP contract)', () => {
  let apps: INestApplication[] = [];
  let directories: string[] = [];

  afterEach(async () => {
    await Promise.all(apps.map((app) => app.close()));
    apps = [];
    await Promise.all(directories.map((directory) => rm(directory, { recursive: true, force: true })));
    directories = [];
  });

  async function createApp(env: Record<string, string | undefined>) {
    const directory = await mkdtemp(join(tmpdir(), 'worldweave-sandbox-glb-http-'));
    directories.push(directory);
    const sessions = {
      resolve: jest.fn(async (token: string) => (
        token === 'valid-session-token' ? { user: { id: USER_ID }, sessionId: 'session-1' } : null
      )),
    };
    const config = {
      get: (key: string, fallback?: string) => {
        if (key === 'ASSET_STORAGE_DIR') return directory;
        if (Object.prototype.hasOwnProperty.call(env, key)) return env[key];
        return fallback;
      },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [SandboxGlbController],
      providers: [
        DevIdentityGuard,
        SandboxGlbService,
        { provide: ConfigService, useValue: config },
        { provide: SessionService, useValue: sessions },
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
    apps.push(app);
    const service = moduleRef.get(SandboxGlbService);
    return { app, directory, service };
  }

  it('rejects unauthenticated uploads and never trusts X-Dev-User-Id in production', async () => {
    const dev = await createApp({ NODE_ENV: 'test', AUTH_ALLOW_DEV_HEADER: 'true' });
    const uploadSpy = jest.spyOn(dev.service, 'upload');
    await request(dev.app.getHttpServer())
      .post('/api/v1/assets/sandbox-glb')
      .attach('file', buildGlb(), { filename: 'chair.glb', contentType: 'model/gltf-binary' })
      .expect(401);
    expect(uploadSpy).not.toHaveBeenCalled();

    const prod = await createApp({ NODE_ENV: 'production', AUTH_ALLOW_DEV_HEADER: 'false' });
    const prodSpy = jest.spyOn(prod.service, 'upload');
    await request(prod.app.getHttpServer())
      .post('/api/v1/assets/sandbox-glb')
      .set('X-Dev-User-Id', 'forged-user')
      .attach('file', buildGlb(), { filename: 'chair.glb', contentType: 'model/gltf-binary' })
      .expect(401);
    await request(prod.app.getHttpServer())
      .post('/api/v1/assets/sandbox-glb')
      .set('Cookie', 'ncgxy_session=invalid-token')
      .attach('file', buildGlb(), { filename: 'chair.glb', contentType: 'model/gltf-binary' })
      .expect(401);
    expect(prodSpy).not.toHaveBeenCalled();
  });

  it('records the dev header user in development and the real session user in production', async () => {
    const dev = await createApp({ NODE_ENV: 'test', AUTH_ALLOW_DEV_HEADER: 'true' });
    const devResponse = await request(dev.app.getHttpServer())
      .post('/api/v1/assets/sandbox-glb')
      .set('X-Dev-User-Id', 'dev-local-user')
      .attach('file', buildGlb(), { filename: 'dev-chair.glb', contentType: 'model/gltf-binary' })
      .expect(201);
    const devMeta = JSON.parse(await readFile(
      join(dev.directory, 'sandbox-glb', 'meta', `${devResponse.body.assetId}.json`),
      'utf8',
    ));
    expect(devMeta.uploadedBy).toBe('dev-local-user');

    const prod = await createApp({ NODE_ENV: 'production', AUTH_ALLOW_DEV_HEADER: 'false' });
    const prodResponse = await request(prod.app.getHttpServer())
      .post('/api/v1/assets/sandbox-glb')
      .set('Cookie', 'ncgxy_session=valid-session-token')
      .attach('file', buildGlb(), { filename: 'prod-chair.glb', contentType: 'model/gltf-binary' })
      .expect(201);
    const prodMeta = JSON.parse(await readFile(
      join(prod.directory, 'sandbox-glb', 'meta', `${prodResponse.body.assetId}.json`),
      'utf8',
    ));
    expect(prodMeta.uploadedBy).toBe(USER_ID);
    expect(prodResponse.body).not.toHaveProperty('uploadedBy');
  });

  it('rejects invalid GLB uploads over HTTP with clear errors', async () => {
    const { app } = await createApp({ NODE_ENV: 'test', AUTH_ALLOW_DEV_HEADER: 'true' });
    const server = app.getHttpServer();

    await request(server)
      .post('/api/v1/assets/sandbox-glb')
      .set('X-Dev-User-Id', 'dev-user')
      .attach('file', Buffer.from('not a glb'), { filename: 'chair.glb', contentType: 'model/gltf-binary' })
      .expect(400);

    await request(server)
      .post('/api/v1/assets/sandbox-glb')
      .set('X-Dev-User-Id', 'dev-user')
      .attach('file', buildGlb(), { filename: 'chair.gltf', contentType: 'model/gltf+json' })
      .expect(400);

    const external = buildGlb({ asset: { version: '2.0' }, buffers: [{ byteLength: 4, uri: 'mesh.bin' }] });
    const response = await request(server)
      .post('/api/v1/assets/sandbox-glb')
      .set('X-Dev-User-Id', 'dev-user')
      .attach('file', external, { filename: 'external.glb', contentType: 'model/gltf-binary' })
      .expect(400);
    expect(JSON.stringify(response.body)).toContain('外部资源');

    await request(server)
      .post('/api/v1/assets/sandbox-glb')
      .set('X-Dev-User-Id', 'dev-user')
      .expect(400);
  });

  it('serves GLB content publicly with correct headers and hides uploader metadata', async () => {
    const { app } = await createApp({ NODE_ENV: 'production', AUTH_ALLOW_DEV_HEADER: 'false' });
    const server = app.getHttpServer();
    const buffer = buildGlb();
    const uploaded = await request(server)
      .post('/api/v1/assets/sandbox-glb')
      .set('Cookie', 'ncgxy_session=valid-session-token')
      .attach('file', buffer, { filename: 'library.glb', contentType: 'model/gltf-binary' })
      .expect(201);

    const assetId = uploaded.body.assetId;
    expect(uploaded.body.contentUrl).toBe(`/api/v1/assets/sandbox-glb/${assetId}/content`);

    // 首页访客未登录也应能读取 content。
    const content = await request(server)
      .get(`/api/v1/assets/sandbox-glb/${assetId}/content`)
      .buffer(true)
      .parse(parseBinary as any)
      .expect(200);
    expect(content.headers['content-type']).toBe('model/gltf-binary');
    expect(content.headers['content-length']).toBe(String(buffer.length));
    expect(content.headers['cache-control']).toContain('immutable');
    expect(content.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(content.body, buffer)).toBe(0);

    const metadata = await request(server)
      .get(`/api/v1/assets/sandbox-glb/${assetId}`)
      .expect(200);
    expect(metadata.body).toMatchObject({
      assetId,
      originalName: 'library.glb',
      sizeBytes: buffer.length,
      contentType: 'model/gltf-binary',
    });
    expect(metadata.body).not.toHaveProperty('uploadedBy');

    await request(server)
      .get('/api/v1/assets/sandbox-glb/sglb-00000000-0000-0000-0000-000000000000/content')
      .expect(404);
    await request(server)
      .get('/api/v1/assets/sandbox-glb/not-an-id/content')
      .expect(404);
    await request(server)
      .get('/api/v1/assets/sandbox-glb/..%2F..%2Fmeta%2Fsecret/content')
      .expect(404);
  });

  it('keeps the 30 MB upload ceiling configured on the route', () => {
    expect(SANDBOX_GLB_MAX_BYTES).toBe(30 * 1024 * 1024);
  });
});
