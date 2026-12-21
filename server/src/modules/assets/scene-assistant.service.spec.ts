import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { SceneAssistantService } from './scene-assistant.service';

describe('SceneAssistantService', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function createService(values: Record<string, string>, imageGeneration = { modifyProceduralObjectFromInstruction: jest.fn() }) {
    return new SceneAssistantService(
      { get: (key: string) => values[key] } as never,
      imageGeneration as never,
    );
  }

  const sceneObjects = [
    { id: 'road-1', name: '主干道', category: 'road', editable: true, procedural: true },
    { id: 'building-1', name: '教学楼', category: 'building', editable: false, procedural: false },
    { id: 'reference-feature:road-2', name: '校园参考道路', category: 'road', editable: false, procedural: false, sourceKind: 'reference-feature' },
  ];

  it('requires a request and a bounded scene inventory', async () => {
    const service = createService({ VISION_API_KEY: 'key', VISION_MODEL: 'test' });
    await expect(service.createPlan({ message: ' ', sceneObjects })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createPlan({ message: '检查', sceneObjects: new Array(101).fill(sceneObjects[0]) }))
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
            { targetId: 'reference-feature:road-2', instruction: '换成柏油路', reason: '只读参考道路' },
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

  it('delegates a single approved operation to the procedural model editor', async () => {
    const modify = jest.fn().mockResolvedValue({ generatedCode: 'export function createModel() {}' });
    const service = createService({}, { modifyProceduralObjectFromInstruction: modify });
    const result = await service.executeOperation({
      targetId: 'road-1',
      source: 'export function createModel(THREE) { return new THREE.Group(); }',
      instruction: '补齐道路支撑面',
      objectType: '道路模型',
      parameters: [],
      parameterValues: {},
      parts: [],
      environmentBindings: [],
      modelCapabilityManifest: { version: 1 },
    });
    expect(modify).toHaveBeenCalledTimes(1);
    expect(modify.mock.calls[0][4]).toBe('');
    expect(result).toMatchObject({ targetId: 'road-1', generatedCode: 'export function createModel() {}' });
  });

  it('rejects an invalid target or missing source before model editing', async () => {
    const service = createService({});
    await expect(service.executeOperation({ targetId: '', source: 'source', instruction: '修改' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.executeOperation({ targetId: 'road-1', source: '', instruction: '修改' }))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires a configured vision chat model', async () => {
    const service = createService({});
    await expect(service.createPlan({ message: '检查场景', sceneObjects }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
