import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { describeProceduralSourceProblems } from '../../shared/procedural-model-validation';
import { SceneAssistantService } from './scene-assistant.service';

const USER_ID = '44444444-4444-4444-8444-444444444444';
const WALL_ASSET_ID = 'sma_' + 'a'.repeat(64);
const TREE_ASSET_ID = 'sma_' + 'b'.repeat(64);

describe('SceneAssistantService', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function createService(
    values: Record<string, string>,
    imageGeneration: Record<string, any> = {},
    assetsService?: Record<string, any>,
    credentials?: Record<string, any>,
  ) {
    const generation: Record<string, any> = {
      modifyProceduralObjectFromInstruction: jest.fn(),
      generateProceduralObjectFromPrompt: jest.fn(),
      ...imageGeneration,
    };
    return {
      service: new SceneAssistantService(
        { get: (key: string) => values[key] } as never,
        generation as never,
        credentials as never,
        assetsService as never,
      ),
      generation,
    };
  }

  function createAssetsService(overrides: Record<string, any> = {}) {
    const list = jest.fn(async () => ({
      assets: [
        {
          assetId: WALL_ASSET_ID,
          assetType: 'procedural',
          schemaVersion: 1,
          version: 1,
          hash: 'a'.repeat(64),
          byteSize: 52000,
          createdAt: '2026-12-22T00:00:00.000Z',
          metadata: {
            name: '既有围墙墙段',
            category: 'wall',
            typeLabel: '围墙',
            description: '可复用的既有围墙墙段资产',
            dimensions: { width: 6, height: 2.4, depth: 0.32 },
          },
        },
        {
          assetId: 'sma_building',
          assetType: 'recipe',
          schemaVersion: 1,
          version: 1,
          hash: 'c'.repeat(64),
          byteSize: 12000,
          createdAt: '2026-12-20T00:00:00.000Z',
          metadata: { recipeKind: 'building', typeLabel: '建筑', featureType: 'building' },
        },
        {
          assetId: TREE_ASSET_ID,
          assetType: 'recipe',
          schemaVersion: 1,
          version: 1,
          hash: 'b'.repeat(64),
          byteSize: 8000,
          createdAt: '2026-12-19T00:00:00.000Z',
          metadata: { recipeKind: 'tree', typeLabel: '树木' },
        },
      ],
      total: 3,
    }));
    const create = jest.fn(async (input: any) => ({
      deduplicated: false,
      asset: {
        assetId: 'sma_' + 'd'.repeat(64),
        assetType: input.assetType,
        schemaVersion: 1,
        version: 1,
        hash: 'd'.repeat(64),
        byteSize: 2048,
        payload: input.payload,
        metadata: input.metadata,
        createdAt: '2026-12-23T00:00:00.000Z',
      },
    }));
    const get = jest.fn(async (assetId: string) => {
      if (assetId === WALL_ASSET_ID) {
        return {
          assetId: WALL_ASSET_ID,
          assetType: 'procedural',
          schemaVersion: 1,
          version: 1,
          hash: 'a'.repeat(64),
          byteSize: 52000,
          payload: { schemaVersion: 1, sourceCode: 'export function createModel(THREE) { return new THREE.Group(); }' },
          metadata: { name: '既有围墙墙段', category: 'wall', typeLabel: '围墙' },
          createdAt: '2026-12-22T00:00:00.000Z',
        };
      }
      throw new Error('not found');
    });
    return { list, create, get, ...overrides };
  }

  const sceneObjects = [
    {
      id: 'road-1',
      name: '外环北路',
      category: 'road',
      kind: 'asset-instance',
      assetId: 'sma_road',
      editable: true,
      procedural: true,
      position: { x: 0, y: 0, z: -300 },
      bounds: { minX: -400, maxX: 400, minZ: -310, maxZ: -290 },
      path: { points: [{ x: -400, z: -300 }, { x: 400, z: -300 }], width: 12 },
      sampleIds: ['road-1-instance-2'],
    },
    {
      id: 'building-1',
      name: '图书馆',
      category: 'building',
      kind: 'asset-instance',
      assetId: 'sma_building',
      editable: true,
      procedural: false,
      position: { x: 0, y: 0, z: 0 },
      bounds: { minX: -20, maxX: 20, minZ: -15, maxZ: 15 },
    },
    {
      id: 'ref:tree-1',
      name: '香樟',
      category: 'tree',
      kind: 'asset-instance',
      assetId: TREE_ASSET_ID,
      editable: true,
      procedural: false,
      position: { x: 30, y: 0, z: 25 },
      bounds: { minX: 27, maxX: 33, minZ: 22, maxZ: 28 },
      tree: { species: '香樟', crownRadiusM: 3, heightM: 8, assetId: TREE_ASSET_ID },
    },
  ];

  const sceneContext = {
    mode: 'campus-assets',
    contentBounds: { minX: -300, maxX: 300, minZ: -300, maxZ: 300 },
    walkableBounds: { minX: -320, maxX: 320, minZ: -320, maxZ: 320 },
    counts: { totalModels: 1650, treeTotal: 1527 },
    roads: [
      {
        id: 'road-1',
        name: '外环北路',
        width: 12,
        path: { points: [{ x: -400, z: -300 }, { x: 400, z: -300 }] },
        bounds: { minX: -400, maxX: 400, minZ: -310, maxZ: -290 },
      },
    ],
    gates: [{ id: 'gate-1', name: '东门', position: { x: 280, y: 0, z: 0 }, bounds: { minX: 270, maxX: 290, minZ: -5, maxZ: 5 } }],
    treeSummary: { total: 1527, groups: [{ assetId: TREE_ASSET_ID, name: '香樟', count: 254, sampleIds: ['ref:tree-1'] }] },
  };

  function mockPlanResponse(payload: Record<string, any>) {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }),
    });
    global.fetch = fetchMock as never;
    return fetchMock;
  }

  function lastRequestBody(fetchMock: jest.Mock) {
    const call = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    return JSON.parse(call[1].body);
  }

  it('requires a request and a bounded scene inventory', async () => {
    const { service } = createService({ VISION_API_KEY: 'key', VISION_MODEL: 'test' });
    await expect(service.createPlan({ message: ' ', sceneObjects })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createPlan({ message: '检查', sceneObjects: new Array(501).fill(sceneObjects[0]) }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createPlan({ message: '检查', sceneObjects: [sceneObjects[0], sceneObjects[0]] }))
      .rejects.toThrow('场景对象 ID 不能重复');
  });

  it('开放动作规划：统一识别资产实例/树/参考要素，注入场景空间摘要与资产目录，未知动作保留并标注', async () => {
    const assets = createAssetsService();
    const { service } = createService({
      VISION_API_KEY: 'key',
      VISION_MODEL: 'test',
      VISION_API_BASE_URL: 'http://vision.local/v1',
    }, {}, assets);
    const fetchMock = mockPlanResponse({
      reply: '已规划围墙与批量操作。',
      scopeSummary: '场景全部对象',
      actions: [
        {
          id: 'wall-asset',
          action: 'create_asset',
          params: { mode: 'parametric', name: '校园围墙墙段', generator: 'wall', parameters: { length: 6, height: 2.5, thickness: 0.36 } },
          reason: '生成可复用的墙段资产',
        },
        {
          id: 'place-north',
          action: 'place_instances',
          target: { assetId: 'wall-asset' },
          params: {
            paths: [{ points: [{ x: -300, z: -280 }, { x: 300, z: -280 }], spacing: 6, offset: -3 }],
            namePrefix: '围墙',
          },
          reason: '沿北侧道路内侧排布',
        },
        {
          action: 'place_instances',
          target: { assetId: WALL_ASSET_ID },
          params: { placements: [{ position: { x: 0, y: 0, z: 0 } }] },
        },
        {
          action: 'transform_instances',
          target: { ids: ['road-1', 'building-1', 'ref:tree-1'] },
          params: { offset: { x: 0, y: 0, z: 1 } },
        },
        { action: 'duplicate_instances', target: { ids: ['ref:tree-1'] }, params: { count: 2, offset: { x: 5, y: 0, z: 0 } } },
        { action: 'delete_instances', target: { ids: ['building-1'] }, params: {} },
        { action: 'modify_model', target: { ids: ['road-1'] }, params: { instruction: '补充碰撞声明' } },
        { action: 'set_instance_override', target: { ids: ['ref:tree-1'] }, params: { appearance: { crownColor: '#7fa35f' } } },
        { id: 'glow-1', action: 'future_glow', reason: '希望增加发光能力' },
      ],
      warnings: ['批量实例将在确认后执行'],
    });

    const result = await service.createPlan({
      message: '在校园四面加上围墙',
      sceneObjects: [
        ...sceneObjects,
        { id: 'reference-feature:road-2', name: '校园参考道路', category: 'road', kind: 'reference-feature', sourceKind: 'reference-feature', editable: true, procedural: false, position: { x: 0, y: 0, z: 100 } },
      ],
      sceneContext,
      conversationHistory: [{ role: 'user', content: '之前的问题' }],
    }, USER_ID);

    expect(assets.list).toHaveBeenCalled();
    const body = lastRequestBody(fetchMock);
    expect(fetchMock.mock.calls[0][0]).toBe('http://vision.local/v1/chat/completions');
    const systemPrompt = body.messages[0].content as string;
    expect(systemPrompt).toContain('开放动作框架');
    expect(systemPrompt).toContain('create_asset');
    expect(systemPrompt).toContain('place_instances');
    expect(systemPrompt).toContain('set_instance_override');
    expect(systemPrompt).toContain('modify_model');
    expect(systemPrompt).toContain('rotY = atan2(-dz, dx)');
    expect(systemPrompt).toContain('queries');
    expect(systemPrompt).toContain('未注册动作');
    expect(systemPrompt).not.toContain('只读参考要素');
    const userPayload = JSON.parse(body.messages[body.messages.length - 1].content);
    expect(userPayload.sceneContext.roads[0].path.points).toEqual([{ x: -400, z: -300 }, { x: 400, z: -300 }]);
    expect(userPayload.sceneContext.gates[0]).toMatchObject({ id: 'gate-1', name: '东门' });
    expect(userPayload.sceneContext.treeSummary.total).toBe(1527);
    expect(userPayload.assetCatalog.some((item: any) => item.assetId === WALL_ASSET_ID && item.name === '既有围墙墙段')).toBe(true);
    expect(userPayload.sceneInventory.find((item: any) => item.id === 'ref:tree-1').tree).toMatchObject({ species: '香樟', crownRadiusM: 3, heightM: 8 });
    expect(userPayload.constraints.limits.maxInstancesPerAction).toBe(500);
    expect(userPayload.constraints.availableActions).toContain('place_instances');

    expect(result.actions).toBe(result.operations);
    expect(result.operations).toHaveLength(9);
    const [create, placeWithAlias, placeExisting, transform, duplicate, remove, modify, override, unknown] = result.operations;
    expect(create).toMatchObject({ id: 'wall-asset', action: 'create_asset', type: 'create_asset', supported: true });
    expect(placeWithAlias).toMatchObject({
      action: 'place_instances',
      supported: true,
      assetRef: 'wall-asset',
      estimatedInstances: 101,
    });
    expect(placeWithAlias.params.paths[0]).toMatchObject({ spacing: 6, offset: -3 });
    expect(placeExisting).toMatchObject({ action: 'place_instances', supported: true, estimatedInstances: 1 });
    expect(placeExisting.params.assetId).toBe(WALL_ASSET_ID);
    expect(transform).toMatchObject({ action: 'transform_instances', supported: true });
    expect(transform.target.ids).toEqual(['road-1', 'building-1', 'ref:tree-1']);
    expect(duplicate).toMatchObject({ action: 'duplicate_instances', supported: true, estimatedInstances: 2 });
    expect(remove).toMatchObject({ action: 'delete_instances', supported: true });
    expect(modify).toMatchObject({
      action: 'modify_model',
      supported: true,
      targetId: 'road-1',
      targetName: '外环北路',
      instruction: '补充碰撞声明',
    });
    expect(override).toMatchObject({ action: 'set_instance_override', supported: true });
    expect(override.params.appearance).toEqual({ crownColor: '#7fa35f' });
    expect(unknown).toMatchObject({ id: 'glow-1', action: 'future_glow', supported: false });
    expect(unknown.error).toContain('未注册的动作');
    expect(result.warnings.join('\n')).toContain('未注册动作');
    expect(result.warnings.join('\n')).toContain('计划尚未执行');
    expect(result.warnings).toContain('批量实例将在确认后执行');
    expect(result.requiresConfirmation).toBe(true);
    expect(result.queries).toEqual([]);
  });

  it('严格规范校验：未知资产/越界/超数量/未知目标/非有限数值/非法生成器/无源码 modify 被剔除并说明', async () => {
    const assets = createAssetsService();
    const { service } = createService({ VISION_API_KEY: 'key', VISION_MODEL: 'test', VISION_API_BASE_URL: 'http://vision.local/v1' }, {}, assets);
    mockPlanResponse({
      actions: [
        { action: 'place_instances', params: { assetId: 'sma_' + 'f'.repeat(64), placements: [{ position: { x: 0, z: 0 } }] } },
        { action: 'place_instances', params: { assetId: WALL_ASSET_ID, placements: [{ position: { x: 9000, z: 0 } }] } },
        { action: 'place_instances', params: { assetId: WALL_ASSET_ID, paths: [{ points: [{ x: -300, z: 0 }, { x: 300, z: 0 }], spacing: 1 }] } },
        { action: 'transform_instances', target: { ids: ['ghost'] }, params: { offset: { x: 1, z: 0 } } },
        { action: 'transform_instances', target: { ids: ['road-1'] }, params: { position: { x: 'abc', z: 0 } } },
        { action: 'duplicate_instances', target: { ids: ['road-1'] }, params: { count: 600, offset: { x: 1, z: 0 } } },
        { action: 'create_asset', params: { mode: 'parametric', generator: 'spaceship' } },
        { action: 'modify_model', target: { ids: ['building-1'] }, params: { instruction: '改外观' } },
        { action: 'create_asset', params: { mode: 'existing', assetId: 'sma_missing' } },
        { action: 'delete_instances', target: { ids: ['road-1'] }, params: {} },
      ],
      warnings: [],
    });
    const result = await service.createPlan({ message: '批量操作', sceneObjects, sceneContext });
    expect(result.operations).toHaveLength(1);
    expect(result.operations[0]).toMatchObject({ action: 'delete_instances', supported: true, target: { ids: ['road-1'] } });
    expect(result.rejected).toHaveLength(9);
    const errors = result.rejected.map((item) => item.errors.join('；')).join('\n');
    expect(errors).toContain('未知资产 assetId');
    expect(errors).toContain('超出场景边界');
    expect(errors).toContain('超过单动作上限');
    expect(errors).toContain('目标不在当前场景清单中');
    expect(errors).toContain('必须是有限数值');
    expect(errors).toContain('未知的参数化生成器');
    expect(errors).toContain('没有程序化源码');
    expect(errors).toContain('资产目录中不存在');
    const warningText = result.warnings.join('\n');
    expect(warningText).toContain('未通过规范校验');
    expect(warningText).toContain('已剔除');
  });

  it('道路动作 create_road / update_road：规范化参数、摘要、闭合/逐点宽度/边缘点、提示词与校验拒绝', async () => {
    const assets = createAssetsService();
    const { service } = createService({ VISION_API_KEY: 'key', VISION_MODEL: 'test', VISION_API_BASE_URL: 'http://vision.local/v1' }, {}, assets);
    const fetchMock = mockPlanResponse({
      reply: '已规划道路。',
      scopeSummary: '绕湖环路与新路',
      actions: [
        {
          id: 'loop-road',
          action: 'create_road',
          params: {
            roadType: 'concrete-road',
            name: '环湖路',
            closed: true,
            smooth: true,
            resampleSpacing: 6,
            points: [{ x: -50, z: -40 }, { x: 50, z: -40 }, { x: 50, z: 40 }, { x: -50, z: 40 }],
            widths: [4, 5, 5, 4],
          },
          reason: '绕湖一圈',
        },
        {
          action: 'road',
          params: {
            points: [
              { lx: 0, lz: 2, rx: 0, rz: -3 },
              { lx: 20, lz: 5, rx: 20, rz: -3 },
            ],
          },
        },
        {
          id: 'wide-road',
          action: 'create_road',
          params: {
            points: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 40, z: 0 }],
            widths: [2, 8, 2],
          },
        },
        {
          id: 'update-width',
          action: 'update_road',
          target: { ids: ['road-1'] },
          params: { width: 14 },
        },
        {
          id: 'update-shape',
          action: 'edit_road',
          target: { ids: ['road-1'] },
          params: {
            points: [{ x: -50, z: -200 }, { x: 50, z: -200 }, { x: 0, z: -100 }],
            closed: true,
          },
        },
        // 以下均应被拒绝
        { action: 'create_road', params: { roadType: 'lava-road', points: [{ x: 0, z: 0 }, { x: 10, z: 0 }] } },
        { action: 'create_road', params: { points: [{ x: 0, z: 0 }, { x: 20, z: 0 }], width: 0.5 } },
        { action: 'create_road', params: { points: [{ x: 0, z: 0 }, { x: 700, z: 0 }] } },
        { action: 'create_road', params: { points: [{ x: 0, z: 0 }, { x: 10, z: 10 }, { x: 10, z: 0 }, { x: 0, z: 10 }] } },
        { action: 'create_road', params: { closed: true, points: [{ x: 0, z: 0 }, { x: 10, z: 0 }] } },
        { action: 'create_road', params: { points: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 40, z: 0 }], widths: [4, 6] } },
        { action: 'update_road', target: { ids: ['ghost-road'] }, params: { width: 8 } },
        { action: 'update_road', target: { ids: ['building-1'] }, params: { width: 8 } },
        { action: 'update_road', target: { ids: ['road-1'] }, params: { name: '只改名' } },
        { action: 'update_road', target: { ids: ['road-1', 'building-1'] }, params: { width: 8 } },
      ],
      warnings: [],
    });
    const result = await service.createPlan({
      message: '绕湖修一圈环路，并把外环北路加宽',
      sceneObjects,
      sceneContext,
    });
    const body = lastRequestBody(fetchMock);
    const systemPrompt = body.messages[0].content as string;
    expect(systemPrompt).toContain('create_road');
    expect(systemPrompt).toContain('update_road');
    expect(systemPrompt).toContain('closed:true');
    expect(systemPrompt).toContain('绕湖一圈');
    expect(systemPrompt).toContain('resampleSpacing');
    expect(systemPrompt).toContain('update_road 需 target.ids');
    const userPayload = JSON.parse(body.messages[body.messages.length - 1].content);
    expect(userPayload.constraints.availableActions).toEqual(expect.arrayContaining(['create_road', 'update_road']));
    expect(userPayload.constraints.limits).toMatchObject({
      maxRoadPoints: 500,
      maxRoadLengthMeters: 5000,
      minRoadWidthMeters: 1,
      maxRoadWidthMeters: 20,
    });

    expect(result.operations).toHaveLength(5);
    const [loop, aliasRoad, wide, updateWidth, updateShape] = result.operations;
    expect(loop).toMatchObject({ id: 'loop-road', action: 'create_road', type: 'create_road', supported: true });
    expect(loop.params).toMatchObject({
      roadType: 'concrete-road',
      name: '环湖路',
      closed: true,
      smooth: true,
      resampleSpacing: 6,
      snapToRoadEnds: true,
      width: 5,
    });
    expect(loop.params.points).toEqual([
      { x: -50, z: -40, hw: 2 },
      { x: 50, z: -40, hw: 2.5 },
      { x: 50, z: 40, hw: 2.5 },
      { x: -50, z: 40, hw: 2 },
    ]);
    expect(loop.summary).toContain('新建水泥路「环湖路」');
    expect(loop.summary).toContain('闭合环路');

    expect(aliasRoad).toMatchObject({ action: 'create_road', supported: true });
    expect(aliasRoad.params.roadType).toBe('asphalt-road');
    expect(aliasRoad.params.points[0]).toEqual({ lx: 0, lz: 2, rx: 0, rz: -3 });
    expect(aliasRoad.params.width).toBe(8);

    expect(wide.params.points.map((point: any) => point.hw)).toEqual([1, 4, 1]);
    expect(wide.warnings?.length).toBeGreaterThan(0);
    expect(wide.warnings.join('\n')).toContain('宽度变化较大');
    expect(result.warnings.join('\n')).toContain('create_road：相邻/逐点宽度变化较大');

    expect(updateWidth).toMatchObject({ id: 'update-width', action: 'update_road', supported: true, target: { ids: ['road-1'] } });
    expect(updateWidth.params).toEqual({ width: 14 });
    expect(updateWidth.summary).toBe('修改道路（宽 14m）');
    expect(updateWidth.sourceMeta).toEqual([{ id: 'road-1', name: '外环北路' }]);

    expect(updateShape).toMatchObject({ id: 'update-shape', action: 'update_road', supported: true });
    expect(updateShape.params.closed).toBe(true);
    // 只给控制点（未指定宽度）时不注入宽度，执行侧沿用原道路宽度
    expect(updateShape.params.points).toEqual([
      { x: -50, z: -200 }, { x: 50, z: -200 }, { x: 0, z: -100 },
    ]);
    expect(updateShape.params.width).toBeUndefined();
    expect(updateShape.summary).toContain('3 个控制点（闭合环路）');

    expect(result.rejected).toHaveLength(10);
    const errors = result.rejected.map((item) => item.errors.join('；')).join('\n');
    expect(errors).toContain('未知道路类型');
    expect(errors).toContain('小于最小宽度 1m');
    expect(errors).toContain('超出场景边界');
    expect(errors).toContain('自交');
    expect(errors).toContain('闭合环路至少需要 3 个不同控制点');
    expect(errors).toContain('widths 长度');
    expect(errors).toContain('目标不在当前场景清单中');
    expect(errors).toContain('不是道路对象');
    expect(errors).toContain('update_road 至少需要');
    expect(errors).toContain('只能指定一个 targetId');
    expect(result.warnings.join('\n')).toContain('未通过规范校验并已剔除');
    expect(result.requiresConfirmation).toBe(true);

    // 执行接口：道路动作属于编辑台引擎执行（服务端不直接改场景）
    const dispatched = await service.executeOperation({
      action: 'create_road',
      params: { points: [{ x: 0, z: 0 }, { x: 20, z: 0 }] },
    });
    expect(dispatched).toMatchObject({ action: 'create_road', executed: false, requiresClientExecution: true });
    const dispatchedUpdate = await service.executeOperation({
      action: 'edit_road',
      target: { ids: ['road-1'] },
      params: { width: 8 },
    });
    expect(dispatchedUpdate).toMatchObject({ action: 'update_road', executed: false, requiresClientExecution: true });
  });

  it('单次计划动作数量上限与实例总量上限生效并明确提示拆分', async () => {
    const assets = createAssetsService();
    const { service } = createService({ VISION_API_KEY: 'key', VISION_MODEL: 'test', VISION_API_BASE_URL: 'http://vision.local/v1' }, {}, assets);
    const manyActions = Array.from({ length: 45 }, (_, index) => ({
      action: 'transform_instances',
      target: { ids: ['road-1'] },
      params: { offset: { x: index * 0.01, y: 0, z: 0 } },
    }));
    mockPlanResponse({ actions: manyActions, warnings: [] });
    const result = await service.createPlan({ message: '移动多次', sceneObjects, sceneContext });
    expect(result.operations).toHaveLength(40);
    expect(result.rejected).toHaveLength(5);
    expect(result.warnings.join('\n')).toContain('最多 40 条动作');
  });

  it('旧计划格式 {operations:[{targetId,instruction,reason}]} 仍兼容并归一为 modify_model；旧 execute 调用保持兼容', async () => {
    const { service, generation } = createService({ VISION_API_KEY: 'key', VISION_MODEL: 'test', VISION_API_BASE_URL: 'http://vision.local/v1' });
    mockPlanResponse({
      reply: '找到道路',
      scopeSummary: '道路',
      operations: [{ targetId: 'road-1', instruction: '修复路面支撑面', reason: '道路对象' }],
      warnings: [],
    });
    // 旧格式没有 sceneContext/资产目录也可工作
    const result = await service.createPlan({ message: '检查道路', sceneObjects });
    expect(result.operations).toHaveLength(1);
    expect(result.operations[0]).toMatchObject({
      action: 'modify_model',
      type: 'modify_model',
      targetId: 'road-1',
      targetName: '外环北路',
      instruction: '修复路面支撑面',
      reason: '道路对象',
      supported: true,
    });
    expect(result.requiresConfirmation).toBe(true);

    generation.modifyProceduralObjectFromInstruction = jest.fn().mockResolvedValue({ generatedCode: 'export function createModel() {}' });
    const modified = await service.executeOperation({
      targetId: 'road-1',
      source: 'export function createModel(THREE) { return new THREE.Group(); }',
      instruction: '补齐道路支撑面',
      objectType: '道路模型',
      parameters: [],
      parameterValues: {},
      parts: [],
      environmentBindings: [],
      modelCapabilityManifest: { version: 1 },
    }, USER_ID);
    expect(generation.modifyProceduralObjectFromInstruction).toHaveBeenCalledTimes(1);
    expect(generation.modifyProceduralObjectFromInstruction.mock.calls[0][4]).toBe('');
    expect(generation.modifyProceduralObjectFromInstruction.mock.calls[0][11]).toBe(USER_ID);
    expect(modified).toMatchObject({ targetId: 'road-1', action: 'modify_model', generatedCode: 'export function createModel() {}' });

    const normalizedModify = await service.executeOperation({
      action: 'modify_model',
      target: { ids: ['road-1'] },
      params: { instruction: '调整材质' },
      source: 'export function createModel(THREE) { return new THREE.Group(); }',
    }, USER_ID);
    expect(normalizedModify.targetId).toBe('road-1');
  });

  it('规划阶段查询回环：提取 queries（顶层+query_scene 动作），并在下一轮接受查询结果中的对象 ID', async () => {
    const assets = createAssetsService();
    const { service } = createService({ VISION_API_KEY: 'key', VISION_MODEL: 'test', VISION_API_BASE_URL: 'http://vision.local/v1' }, {}, assets);
    const fetchMock = mockPlanResponse({
      reply: '需要先查询更多树与建筑',
      actions: [
        { action: 'query_scene', params: { query: { category: 'tree', assetId: TREE_ASSET_ID, limit: 5 } } },
        { id: 'del-1', action: 'delete_instances', target: { ids: ['tree-1'] } },
      ],
      queries: [{ id: 'q-buildings', query: { category: 'building', near: { x: 0, z: 0, radius: 50 }, limit: 10 } }],
      warnings: [],
    });
    const first = await service.createPlan({ message: '清理某区域树木', sceneObjects, sceneContext });
    expect(first.queries).toEqual([
      { id: 'query-1', query: { category: 'building', near: { x: 0, z: 0, radius: 50 }, limit: 10 } },
      { id: 'query-2', query: { category: 'tree', assetId: TREE_ASSET_ID, limit: 5 } },
    ]);
    expect(first.operations).toHaveLength(0);
    expect(first.rejected).toHaveLength(1);
    expect(first.rejected[0].errors.join('')).toContain('目标不在当前场景清单中');
    expect(first.requiresConfirmation).toBe(false);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const secondFetch = mockPlanResponse({
      reply: '已确认树的位置并规划删除。',
      actions: [{ id: 'del-tree', action: 'delete_instances', target: { ids: ['tree-1'] }, params: {}, reason: '用户要求清理' }],
      warnings: [],
    });
    const second = await service.createPlan({
      message: '清理某区域树木',
      sceneObjects,
      sceneContext,
      queryResults: [{
        id: 'query-1',
        query: { category: 'tree', assetId: TREE_ASSET_ID, limit: 5 },
        objects: [{
          id: 'tree-1',
          name: '香樟',
          category: 'tree',
          kind: 'asset-instance',
          assetId: TREE_ASSET_ID,
          editable: true,
          procedural: false,
          position: { x: 12, y: 0, z: 18 },
          bounds: { minX: 9, maxX: 15, minZ: 15, maxZ: 21 },
          tree: { species: '香樟', crownRadiusM: 3, heightM: 8 },
        }],
      }],
    });
    expect(second.operations).toHaveLength(1);
    expect(second.operations[0]).toMatchObject({ action: 'delete_instances', supported: true, target: { ids: ['tree-1'] } });
    const body = lastRequestBody(secondFetch);
    const userPayload = JSON.parse(body.messages[body.messages.length - 1].content);
    expect(userPayload.queryResults[0].objects[0].id).toBe('tree-1');
    expect(userPayload.constraints.knownObjectCount).toBeGreaterThan(sceneObjects.length);
  });

  it('旧 execute 校验与凭证解析：缺目标/源码报 400，缺少视觉模型报 503', async () => {
    const { service } = createService({});
    await expect(service.executeOperation({ targetId: '', source: 'source', instruction: '修改' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.executeOperation({ targetId: 'road-1', source: '', instruction: '修改' }))
      .rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createPlan({ message: '检查场景', sceneObjects }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  describe('executeOperation create_asset 分派与资产入库校验', () => {
    it('parametric 模式生成墙段源码并静态校验后入库，不调用外部 AI', async () => {
      const assets = createAssetsService();
      const { service, generation } = createService({
        VISION_API_KEY: 'key',
        VISION_MODEL: 'test',
      }, {}, assets);
      const result = await service.executeOperation({
        action: 'create_asset',
        id: 'wall-asset',
        params: {
          mode: 'parametric',
          name: '校园围墙墙段',
          generator: 'wall',
          parameters: { length: 8, height: 2.4, thickness: 0.3, color: '#c9bfa8', doorwayWidth: 0 },
        },
      }, USER_ID);
      expect(generation.generateProceduralObjectFromPrompt).not.toHaveBeenCalled();
      expect(assets.create).toHaveBeenCalledTimes(1);
      const created = assets.create.mock.calls[0][0];
      expect(created.assetType).toBe('procedural');
      expect(created.payload.sourceCode).toContain('export function createModel(THREE, params = {})');
      expect(created.payload.sourceCode).toContain('wall-collider');
      expect(describeProceduralSourceProblems(created.payload.sourceCode)).toEqual([]);
      expect(created.payload.parameters.find((item: any) => item.id === 'length')?.default).toBe(8);
      expect(created.metadata).toMatchObject({
        name: '校园围墙墙段',
        category: 'wall',
        assetKind: 'procedural',
        generator: 'wall',
        dimensions: { width: 8, height: 2.4, depth: 0.3 },
      });
      expect(result).toMatchObject({
        action: 'create_asset',
        mode: 'parametric',
        assetId: 'sma_' + 'd'.repeat(64),
        assetType: 'procedural',
        name: '校园围墙墙段',
        summary: expect.stringContaining('校园围墙墙段'),
      });
      expect(result.asset.payload.sourceCode).toContain('wall-collider');
    });

    it('procedural 源码模式：静态校验失败/未知生成器不会入库半成品', async () => {
      const assets = createAssetsService();
      const { service } = createService({}, {}, assets);
      await expect(service.executeOperation({
        action: 'create_asset',
        params: {
          mode: 'procedural',
          name: '恶意模型',
          sourceCode: 'export function createModel(THREE) { fetch("http://evil.example"); const group = new THREE.Group(); return group; }',
        },
      })).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.executeOperation({
        action: 'create_asset',
        params: { mode: 'parametric', generator: 'spaceship' },
      })).rejects.toThrow(/未知的参数化生成器/);
      expect(assets.create).not.toHaveBeenCalled();
    });

    it('procedural 源码模式：合法自包含源码直接入库', async () => {
      const assets = createAssetsService();
      const { service } = createService({}, {}, assets);
      const sourceCode = 'export function createModel(THREE, params = {}) { const group = new THREE.Group(); return group; }';
      const result = await service.executeOperation({
        action: 'create_asset',
        params: { mode: 'procedural', name: '自定义雕塑', sourceCode },
      });
      expect(assets.create).toHaveBeenCalledTimes(1);
      expect(assets.create.mock.calls[0][0].payload.sourceCode).toBe(sourceCode);
      expect(result.assetId).toBe('sma_' + 'd'.repeat(64));
      expect(result.name).toBe('自定义雕塑');
    });

    it('ai 模式复用现有视觉模型生成链路（传用户 ID），校验通过后入库；校验失败不入库', async () => {
      const assets = createAssetsService();
      const validSource = 'export function createModel(THREE, params = {}) { const group = new THREE.Group(); return group; }';
      const generate = jest.fn(async () => ({
        generatedCode: validSource,
        objectType: '围墙',
        visualStyle: 'stylized',
        draftSpec: null,
      }));
      const { service } = createService({
        VISION_API_KEY: 'key',
        VISION_MODEL: 'test',
        VISION_API_BASE_URL: 'http://vision.local/v1',
      }, { generateProceduralObjectFromPrompt: generate }, assets);
      const result = await service.executeOperation({
        action: 'create_asset',
        params: { mode: 'ai', name: 'AI 砖墙', prompt: '一段砖砌校园围墙，带压顶', objectType: '围墙', visualStyle: 'stylized' },
      }, USER_ID);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledWith(
        '一段砖砌校园围墙，带压顶',
        '围墙',
        'stylized',
        undefined,
        undefined,
        { specFirst: true },
        USER_ID,
      );
      expect(assets.create).toHaveBeenCalledTimes(1);
      const created = assets.create.mock.calls[0][0];
      expect(created.payload.sourceCode).toBe(validSource);
      expect(created.payload.config.generator).toBe('global-assistant-ai');
      expect(created.metadata).toMatchObject({ name: 'AI 砖墙', source: 'ai', assetKind: 'procedural' });
      expect(result).toMatchObject({ action: 'create_asset', mode: 'ai', name: 'AI 砖墙', assetType: 'procedural' });

      // 源码未通过静态校验 → 不入库
      const badGenerate = jest.fn(async () => ({
        generatedCode: 'export function createModel(THREE) { fetch("x"); const group = new THREE.Group(); return group; }',
      }));
      const assets2 = createAssetsService();
      const { service: badService } = createService({}, { generateProceduralObjectFromPrompt: badGenerate }, assets2);
      await expect(badService.executeOperation({
        action: 'create_asset',
        params: { mode: 'ai', name: '坏模型', prompt: '坏模型' },
      })).rejects.toBeInstanceOf(BadRequestException);
      expect(assets2.create).not.toHaveBeenCalled();

      // 上游 AI 失败 → 明确错误
      const failGenerate = jest.fn(async () => { throw new Error('上游服务繁忙'); });
      const assets3 = createAssetsService();
      const { service: failService } = createService({}, { generateProceduralObjectFromPrompt: failGenerate }, assets3);
      await expect(failService.executeOperation({
        action: 'create_asset',
        params: { mode: 'ai', name: '路灯模型', prompt: '一盏校园路灯' },
      })).rejects.toThrow(/模型资产生成失败/);
      expect(assets3.create).not.toHaveBeenCalled();
    });

    it('ai 模式生成超时返回明确错误且不创建半成品资产', async () => {
      const assets = createAssetsService();
      const generate = jest.fn(() => new Promise(() => {}));
      const { service } = createService({
        SCENE_ASSISTANT_ASSET_TIMEOUT_MS: '120',
      }, { generateProceduralObjectFromPrompt: generate }, assets);
      await expect(service.executeOperation({
        action: 'create_asset',
        params: { mode: 'ai', name: '超时路灯', prompt: '一盏路灯' },
      })).rejects.toThrow(/超时/);
      expect(assets.create).not.toHaveBeenCalled();
    });

    it('AI 生成失败/超时时围墙类请求自动回退内置参数化墙段生成器并入库，不产生半成品场景', async () => {
      const assets = createAssetsService();
      const failGenerate = jest.fn(async () => { throw new Error('上游视觉模型 502'); });
      const { service } = createService({}, { generateProceduralObjectFromPrompt: failGenerate }, assets);
      const result = await service.executeOperation({
        action: 'create_asset',
        params: {
          mode: 'ai',
          name: '校园围墙',
          prompt: '环绕校园的砖砌围墙墙段',
          objectType: '围墙',
          fallbackParameters: { length: 10, height: 2.6, thickness: 0.36, pillars: true },
        },
      }, USER_ID);
      expect(failGenerate).toHaveBeenCalledTimes(1);
      expect(assets.create).toHaveBeenCalledTimes(1);
      const created = assets.create.mock.calls[0][0];
      expect(created.payload.sourceCode).toContain('wall-collider');
      expect(created.payload.parameters.find((item: any) => item.id === 'length')?.default).toBe(10);
      expect(created.payload.config.fallbackFor).toBe('ai');
      expect(created.metadata).toMatchObject({ name: '校园围墙', source: 'parametric-fallback', category: 'wall' });
      expect(result).toMatchObject({ action: 'create_asset', mode: 'ai', name: '校园围墙', fallback: true });
      expect(result.summary).toContain('回退');
      expect(result.summary).toContain('校园围墙');

      // 显式 fallback:false 时不回退，直接报错
      const assetsNoFallback = createAssetsService();
      const { service: strictService } = createService({}, { generateProceduralObjectFromPrompt: failGenerate }, assetsNoFallback);
      await expect(strictService.executeOperation({
        action: 'create_asset',
        params: { mode: 'ai', name: '校园围墙', prompt: '围墙', fallback: false },
      })).rejects.toThrow(/模型资产生成失败/);
      expect(assetsNoFallback.create).not.toHaveBeenCalled();
    });

    it('existing 模式复用资产目录已有资产；重复内容入库返回 deduplicated', async () => {
      const assets = createAssetsService();
      const { service } = createService({}, {}, assets);
      const reused = await service.executeOperation({
        action: 'create_asset',
        params: { mode: 'existing', assetId: WALL_ASSET_ID },
      });
      expect(assets.get).toHaveBeenCalledWith(WALL_ASSET_ID);
      expect(assets.create).not.toHaveBeenCalled();
      expect(reused).toMatchObject({ action: 'create_asset', mode: 'existing', reused: true, assetId: WALL_ASSET_ID, name: '既有围墙墙段' });

      assets.create = jest.fn(async (input: any) => ({
        deduplicated: true,
        asset: {
          assetId: WALL_ASSET_ID,
          assetType: input.assetType,
          schemaVersion: 1,
          version: 1,
          hash: 'a'.repeat(64),
          byteSize: 100,
          payload: input.payload,
          metadata: input.metadata,
          createdAt: '2026-12-23T00:00:00.000Z',
        },
      }));
      const deduped = await service.executeOperation({
        action: 'create_asset',
        params: { mode: 'parametric', name: '重复墙段', generator: 'wall' },
      });
      expect(deduped.deduplicated).toBe(true);
      expect(deduped.summary).toContain('复用');
    });

    it('客户端引擎动作明确委派给编辑台执行；未知动作/query_scene 分派明确', async () => {
      const { service } = createService({});
      const clientSide = await service.executeOperation({
        action: 'place_instances',
        params: { assetId: WALL_ASSET_ID, placements: [{ position: { x: 0, z: 0 } }] },
      });
      expect(clientSide).toMatchObject({ action: 'place_instances', executed: false, requiresClientExecution: true });
      const query = await service.executeOperation({
        action: 'query_scene',
        params: { query: { category: 'tree', limit: 10 } },
      });
      expect(query).toMatchObject({ action: 'query_scene', executed: false, query: { category: 'tree', limit: 10 } });
      await expect(service.executeOperation({ action: 'teleport_moon' })).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
