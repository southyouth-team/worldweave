import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseSandboxGlbBinary,
  SANDBOX_GLB_MAX_BYTES,
  SandboxGlbService,
  sanitizeSandboxGlbOriginalName,
} from './sandbox-glb.service';

function padChunk(buffer: Buffer, padByte: number): Buffer {
  const remainder = buffer.length % 4;
  if (!remainder) return buffer;
  return Buffer.concat([buffer, Buffer.alloc(4 - remainder, padByte)]);
}

function buildGlb(json: Record<string, unknown>, options: {
  version?: number;
  declaredLength?: number;
  bin?: Buffer | null;
  firstChunkType?: string;
  jsonText?: string;
} = {}): Buffer {
  const jsonChunk = padChunk(Buffer.from(options.jsonText ?? JSON.stringify(json), 'utf8'), 0x20);
  const binChunk = options.bin ? padChunk(options.bin, 0x00) : null;
  const totalLength = 12 + 8 + jsonChunk.length + (binChunk ? 8 + binChunk.length : 0);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(options.version ?? 2, 4);
  header.writeUInt32LE(options.declaredLength ?? totalLength, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.write(options.firstChunkType ?? 'JSON', 4, 'ascii');
  const parts = [header, jsonHeader, jsonChunk];
  if (binChunk) {
    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(binChunk.length, 0);
    binHeader.write('BIN\0', 4, 'ascii');
    parts.push(binHeader, binChunk);
  }
  return Buffer.concat(parts);
}

const validJson = {
  asset: { version: '2.0', generator: 'unit-test' },
  scene: 0,
  scenes: [{ nodes: [] }],
  buffers: [{ byteLength: 4 }],
  images: [{ mimeType: 'image/png', uri: 'data:image/png;base64,iVBORw0KGgo=' }],
};

function uploaded(buffer: Buffer, overrides: Record<string, unknown> = {}) {
  return {
    originalname: '宿舍楼.glb',
    mimetype: 'model/gltf-binary',
    size: buffer.length,
    buffer,
    ...overrides,
  } as any;
}

describe('SandboxGlbService', () => {
  let directory: string;
  let service: SandboxGlbService;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'worldweave-sandbox-glb-'));
    const config = { get: (key: string, fallback?: string) => key === 'ASSET_STORAGE_DIR' ? directory : fallback };
    service = new SandboxGlbService(config as any);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('uploads a valid self-contained GLB, persists bytes and metadata, and serves public content', async () => {
    const buffer = buildGlb(validJson, { bin: Buffer.from([1, 2, 3, 4]) });
    const metadata = await service.upload('user-1', uploaded(buffer, { originalname: 'C:\\tmp\\宿舍楼 <v2>.GLB' }));

    expect(metadata.assetId).toMatch(/^sglb-[0-9a-f-]{36}$/);
    expect(metadata).toMatchObject({
      originalName: '宿舍楼 _v2_.GLB',
      sizeBytes: buffer.length,
      contentType: 'model/gltf-binary',
      sha256: createHash('sha256').update(buffer).digest('hex'),
      contentUrl: `/api/v1/assets/sandbox-glb/${metadata.assetId}/content`,
    });
    expect((metadata as any).uploadedBy).toBeUndefined();

    const contentPath = join(directory, 'sandbox-glb', 'files', `${metadata.assetId}.glb`);
    const metaPath = join(directory, 'sandbox-glb', 'meta', `${metadata.assetId}.json`);
    expect(await readFile(contentPath)).toEqual(buffer);
    const storedMeta = JSON.parse(await readFile(metaPath, 'utf8'));
    expect(storedMeta).toMatchObject({
      schemaVersion: 1,
      assetId: metadata.assetId,
      originalName: '宿舍楼 _v2_.GLB',
      sizeBytes: buffer.length,
      sha256: metadata.sha256,
      uploadedBy: 'user-1',
    });
    expect(typeof storedMeta.createdAt).toBe('string');

    const content = await service.getContent(metadata.assetId);
    expect(content.absolutePath).toBe(contentPath);
    expect(content.sizeBytes).toBe(buffer.length);

    const publicMeta = await service.getMetadata(metadata.assetId);
    expect(publicMeta).toEqual(metadata);
    expect((publicMeta as any).uploadedBy).toBeUndefined();
  });

  it('accepts data URI embedded resources in buffers/images', async () => {
    const json = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: 3, uri: 'data:application/octet-stream;base64,AAEC' }],
      images: [{ uri: 'data:image/png;base64,iVBORw0KGgo=' }],
    };
    const buffer = buildGlb(json);
    await expect(service.upload('user-1', uploaded(buffer))).resolves.toMatchObject({
      originalName: '宿舍楼.glb',
    });
  });

  it('rejects non-.glb files, empty files, fake magic, invalid structure, and oversized uploads', async () => {
    const valid = buildGlb(validJson);
    await expect(service.upload('user-1', uploaded(valid, { originalname: 'scene.gltf' })))
      .rejects.toThrow('仅支持上传单文件 .glb 模型');
    await expect(service.upload('user-1', uploaded(Buffer.alloc(0))))
      .rejects.toThrow('GLB 文件为空或无效');
    await expect(service.upload('user-1', uploaded(Buffer.from('not a real glb file, just text'))))
      .rejects.toThrow('缺少 glTF magic');
    await expect(service.upload('user-1', uploaded(Buffer.from('glTF'))))
      .rejects.toThrow('GLB 文件损坏或不完整');
    await expect(service.upload('user-1', uploaded(buildGlb(validJson, { version: 1 }))))
      .rejects.toThrow('仅支持 glTF 2.0');
    await expect(service.upload('user-1', uploaded(buildGlb(validJson, { declaredLength: valid.length + 8 }))))
      .rejects.toThrow('长度字段与实际文件不一致');
    await expect(service.upload('user-1', uploaded(buildGlb(validJson, { jsonText: '{broken json' }))))
      .rejects.toThrow('内嵌 JSON 无法解析');
    await expect(service.upload('user-1', uploaded(buildGlb(validJson, { firstChunkType: 'BIN\0' }))))
      .rejects.toThrow('首个分块不是 JSON 描述块');

    const truncated = buildGlb(validJson, { bin: Buffer.from([1, 2, 3, 4]) });
    const firstChunkLength = truncated.readUInt32LE(12);
    const binChunkHeaderOffset = 12 + 8 + firstChunkLength;
    truncated.writeUInt32LE(truncated.length, binChunkHeaderOffset);
    await expect(service.upload('user-1', uploaded(truncated)))
      .rejects.toThrow('分块长度越界');

    // file.size 超过 30 MB 时在上传缓冲解析前即拒绝。
    await expect(service.upload('user-1', uploaded(valid, { size: SANDBOX_GLB_MAX_BYTES + 1 })))
      .rejects.toThrow('不能超过 30 MB');
    // 即使调用方传入的 size 字段被伪造，也按实际 buffer 长度拦截超限。
    const oversizedBuffer = Buffer.alloc(SANDBOX_GLB_MAX_BYTES + 1, 0x20);
    oversizedBuffer.write('glTF', 0, 'ascii');
    await expect(service.upload('user-1', uploaded(oversizedBuffer, { size: 1 })))
      .rejects.toThrow('不能超过 30 MB');

    await expect(access(join(directory, 'sandbox-glb', 'files'))).rejects.toBeTruthy();
  });

  it('rejects GLB that references external buffers or images', async () => {
    const externalBuffer = buildGlb({ asset: { version: '2.0' }, buffers: [{ byteLength: 4, uri: 'scene.bin' }] });
    await expect(service.upload('user-1', uploaded(externalBuffer)))
      .rejects.toThrow('GLB 模型引用了外部资源（buffers）');

    const externalImage = buildGlb({ asset: { version: '2.0' }, images: [{ uri: 'https://example.com/a.png' }] });
    await expect(service.upload('user-1', uploaded(externalImage)))
      .rejects.toThrow('GLB 模型引用了外部资源（images）');
  });

  it('sanitizes original names and blocks path-like names from escaping storage', async () => {
    expect(sanitizeSandboxGlbOriginalName('../../etc/passwd.glb')).toBe('passwd.glb');
    expect(sanitizeSandboxGlbOriginalName('a\\b\\模型?.GLB')).toBe('模型_.GLB');
    expect(sanitizeSandboxGlbOriginalName('x'.repeat(300) + '.glb')).toHaveLength(180);
    expect(sanitizeSandboxGlbOriginalName('no-extension')).toBe('no-extension.glb');

    const buffer = buildGlb(validJson);
    const metadata = await service.upload('user-1', uploaded(buffer, { originalname: '../../evil.glb' }));
    expect(metadata.originalName).toBe('evil.glb');
    const files = await readFile(join(directory, 'sandbox-glb', 'files', `${metadata.assetId}.glb`));
    expect(files).toEqual(buffer);
  });

  it('returns 404 for missing, invalid, or path-traversal asset IDs', async () => {
    for (const assetId of [
      'sglb-00000000-0000-0000-0000-000000000000',
      '../meta/secret',
      '../../etc/passwd',
      'not-an-id',
      '',
    ]) {
      await expect(service.getContent(assetId)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.getMetadata(assetId)).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('parseSandboxGlbBinary reports damaged content with 400', () => {
    expect(() => parseSandboxGlbBinary(Buffer.from('glTF'))).toThrow(BadRequestException);
    const bad = buildGlb(validJson);
    bad.writeUInt32LE(9999, 8);
    expect(() => parseSandboxGlbBinary(bad)).toThrow(BadRequestException);
  });
});
