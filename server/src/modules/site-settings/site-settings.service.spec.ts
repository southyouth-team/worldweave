import { BadRequestException } from '@nestjs/common';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SITE_SETTINGS } from './site-settings.defaults';
import { SiteSettingsService } from './site-settings.service';

describe('SiteSettingsService', () => {
  let directory: string;
  let service: SiteSettingsService;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ncgxy-site-settings-'));
    const config = { get: (key: string, fallback?: string) => key === 'ASSET_STORAGE_DIR' ? directory : fallback };
    service = new SiteSettingsService(config as any);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('在没有保存过配置时返回默认值', async () => {
    await expect(service.load()).resolves.toMatchObject({
      settings: { brandName: 'Worldweave' },
      updatedAt: null,
    });
  });

  it('保存后读取合并后的全局配置', async () => {
    const saved = await service.save({
      brandName: '测试大学',
      homepageTitle: '测试大学 · 三维校园',
      themeColor: '#123456',
    });
    expect(saved.settings).toMatchObject({
      brandName: '测试大学',
      homepageTitle: '测试大学 · 三维校园',
      themeColor: '#123456',
      sandboxTitle: DEFAULT_SITE_SETTINGS.sandboxTitle,
    });
    expect(typeof saved.updatedAt).toBe('string');

    const loaded = await service.load();
    expect(loaded.settings.brandName).toBe('测试大学');
    expect(loaded.updatedAt).toBe(saved.updatedAt);
  });

  it('保存可选的通知接收邮箱并拒绝非法格式', async () => {
    const saved = await service.save({ notificationEmail: '  notify@example.com  ' })
    expect(saved.settings.notificationEmail).toBe('notify@example.com')

    const empty = await service.save({ notificationEmail: '' })
    expect(empty.settings.notificationEmail).toBe('')

    await expect(service.save({ notificationEmail: 'not-an-email' })).rejects.toBeInstanceOf(BadRequestException)
  })

  it('拒绝非法颜色、空标题和过大的 logo', async () => {
    await expect(service.save({ themeColor: 'red' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.save({ brandName: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.save({ logoDataUrl: 'https://example.com/logo.png' })).rejects.toBeInstanceOf(BadRequestException);
    const bigLogo = 'data:image/png;base64,' + Buffer.alloc(513 * 1024).toString('base64');
    await expect(service.save({ logoDataUrl: bigLogo })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('接受合法 logo 并支持重置', async () => {
    const smallLogo = 'data:image/png;base64,' + Buffer.from('logo').toString('base64');
    const saved = await service.save({ logoDataUrl: smallLogo });
    expect(saved.settings.logoDataUrl).toBe(smallLogo);

    const reset = await service.reset();
    expect(reset.settings).toMatchObject({ brandName: DEFAULT_SITE_SETTINGS.brandName });
    await expect(service.load()).resolves.toMatchObject({ updatedAt: null });
  });

  it('默认允许站点默认 AI API，旧 site.json 缺少该字段时仍按 true 处理', async () => {
    expect(DEFAULT_SITE_SETTINGS.aiDefaultApiEnabled).toBe(true);
    await expect(service.load()).resolves.toMatchObject({
      settings: { aiDefaultApiEnabled: true },
      updatedAt: null,
    });

    const siteDir = join(directory, 'site-settings');
    await mkdir(siteDir, { recursive: true });
    await writeFile(join(siteDir, 'site.json'), JSON.stringify({
      settings: { brandName: '旧站点配置' },
      updatedAt: '2026-01-01T00:00:00.000Z',
    }), 'utf8');
    const legacy = await service.load();
    expect(legacy.settings.brandName).toBe('旧站点配置');
    expect(legacy.settings.aiDefaultApiEnabled).toBe(true);
  });

  it('保存并持久化 aiDefaultApiEnabled 布尔开关，且不丢失其它字段', async () => {
    await service.save({
      brandName: '测试大学',
      homepageTitle: '测试大学 · 三维校园',
      aiDefaultApiEnabled: false,
    });
    const loaded = await service.load();
    expect(loaded.settings.aiDefaultApiEnabled).toBe(false);
    expect(loaded.settings.brandName).toBe('测试大学');
    expect(loaded.settings.homepageTitle).toBe('测试大学 · 三维校园');

    // 只更新其它字段时保留开关值
    const merged = await service.save({ author: '新作者' });
    expect(merged.settings.aiDefaultApiEnabled).toBe(false);
    expect(merged.settings.author).toBe('新作者');
    expect(merged.settings.brandName).toBe('测试大学');

    const reenabled = await service.save({ aiDefaultApiEnabled: true });
    expect(reenabled.settings.aiDefaultApiEnabled).toBe(true);
    await expect(service.reset()).resolves.toMatchObject({
      settings: { aiDefaultApiEnabled: true },
    });
  });

  it('严格校验 aiDefaultApiEnabled 只接受 true/false，拒绝字符串、数字和 null', async () => {
    await expect(service.save({ aiDefaultApiEnabled: 'false' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.save({ aiDefaultApiEnabled: 'false' })).rejects.toThrow('aiDefaultApiEnabled 必须是布尔值 true 或 false');
    await expect(service.save({ aiDefaultApiEnabled: 0 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.save({ aiDefaultApiEnabled: 1 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.save({ aiDefaultApiEnabled: null })).rejects.toBeInstanceOf(BadRequestException);
    expect((await service.load()).settings.aiDefaultApiEnabled).toBe(true);
  });
});
