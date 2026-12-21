import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { SceneAssistantService } from './scene-assistant.service';

describe('SceneAssistantService', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function createService(values: Record<string, string>) {
    return new SceneAssistantService({ get: (key: string) => values[key] } as never);
  }

  const sceneObjects = [
    { id: 'road-1', name: '主干道', category: 'road', editable: true, procedural: true },
    { id: 'building-1', name: '教学楼', category: 'building', editable: false, procedural: false },
  ];

  it('requires a request and a bounded scene inventory', async () => {
    const service = createService({ VISION_API_KEY: 'key', VISION_MODEL: 'test' });
    await expect(service.createPlan({ message: ' ', sceneObjects })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createPlan({ message: '检查', sceneObjects: new Array(501).fill(sceneObjects[0]) }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createPlan({ message: '检查', sceneObjects: [sceneObjects[0], sceneObjects[0]] }))
      .rejects.toThrow('场景对象 ID 不能重复');
  });

  it('only returns operations for known editable procedural targets', async () => {
    const service = createService({
      VISION_API_KEY: 'key',
      VISION_MODEL: 'test',
      VISION_API_BASE_URL: 'http://vision.local/v1',
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({
          reply: '找到一条可编辑道路。',
          scopeSummary: '道路',
          operations: [
            { targetId: 'road-1', instruction: '修复路面支撑面', reason: '道路对象' },
            { targetId: 'building-1', instruction: '改造建筑', reason: '非可编辑对象' },
            { targetId: 'fake-id', instruction: '任意修改', reason: '不存在' },
          ],
          warnings: [],
        }) } }],
      }),
    }) as never;

    const result = await service.createPlan({ message: '检查道路', sceneObjects });
    expect(result.operations).toEqual([
      { targetId: 'road-1', targetName: '主干道', instruction: '修复路面支撑面', reason: '道路对象' },
    ]);
    expect(result.warnings).toContain('AI 返回了不在可编辑清单内的目标，系统已自动剔除。');
    expect(result.requiresConfirmation).toBe(true);
  });

  it('requires a configured vision chat model', async () => {
    const service = createService({});
    await expect(service.createPlan({ message: '检查场景', sceneObjects }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
