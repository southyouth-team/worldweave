import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { AiCredentialsService } from '../ai-settings/ai-credentials.service';
import { ImageGenerationService } from './image-generation.service';

const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function createConfig(values: Record<string, string | undefined>) {
  return { get: (key: string, fallback?: string) => (values[key] ?? fallback) } as never;
}

function createService(values: Record<string, string> = {
  VISION_API_KEY: 'test-key',
  VISION_API_BASE_URL: 'http://vision.local/v1',
  VISION_MODEL: 'vision-test',
}, credentials?: any) {
  return new ImageGenerationService(createConfig(values), credentials);
}

function contentResponse(content: unknown) {
  return {
    ok: true,
    json: async () => ({
      choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }],
    }),
  };
}

function requestBody(fetchMock: jest.Mock, index: number) {
  return JSON.parse(fetchMock.mock.calls[index][1].body);
}

const blueprint = {
  version: 1,
  subject: '两层教学楼',
  kind: 'building',
  stylePreset: 'realistic',
  dimensions: { width: 20, height: 8, depth: 12 },
  footprint: { type: 'rect', width: 20, depth: 12 },
  levels: 2,
  parts: [
    { id: 'body', name: '主体', role: 'main walls', shape: 'box', position: { x: 0, y: 4, z: 0 }, size: { width: 20, height: 8, depth: 12 }, material: 'wall', collision: 'required' },
    { id: 'roof', name: '屋顶', role: 'parapet roof', shape: 'box', position: { x: 0, y: 8.4, z: 0 }, size: { width: 20, height: 0.8, depth: 12 }, material: 'wall', collision: 'required' },
    { id: 'windows-front', name: '正面窗带', role: 'window bands', shape: 'grid', position: { x: 0, y: 1.2, z: 6.05 }, size: { width: 16, height: 4, depth: 0.2 }, material: 'glass', collision: 'none' },
  ],
  materials: [
    { id: 'wall', name: '米色墙面', color: '#e6ddd0', roughness: 0.85, metalness: 0 },
    { id: 'glass', name: '蓝灰玻璃', color: '#7ca9c9', roughness: 0.15, metalness: 0.1, opacity: 0.55, transparent: true },
  ],
  features: ['两层体量', '正面横向窗带', '女儿墙屋顶'],
};

const coveringSource = [
  'export function createModel(THREE, params = {}, kit = {}) {',
  '  const group = new THREE.Group();',
  '  for (const id of ["body", "roof", "windows-front"]) {',
  '    const part = new THREE.Group(); part.userData.componentId = id; part.userData.collisionPolicy = "none"; group.add(part);',
  '  }',
  '  return group;',
  '}',
].join('\n');

const referenceAnalysis = {
  subject: '两层教学楼',
  silhouette: '矩形两层教学楼，平屋顶，正面横向窗带',
  proportions: { widthToHeight: 2.5, notes: '宽约为高的 2.5 倍' },
  levels: 2,
  roof: '平屋顶女儿墙',
  mainParts: [
    { name: '主体', description: '两层矩形体量', relativePosition: '底部', relativeSize: '占主体' },
    { name: '正面窗带', description: '两排横向窗', relativePosition: '正面中上部', relativeSize: '宽约主体 80%' },
  ],
  materials: [{ name: '墙面', color: '#e6ddd0', finish: 'matte' }],
  textOrSignage: ['教学楼'],
  constraints: ['两层', '正面五开间窗带', '入口有三级台阶'],
  uncertainties: [],
};

const editParts = [
  { id: 'body', name: '主体' },
  { id: 'roof', name: '屋顶', parentId: 'body' },
  { id: 'windows', name: '窗带', parentId: 'body' },
];

const editParameters = [
  { id: 'roofColor', label: '屋顶颜色', type: 'color', default: '#8a7f72' },
  { id: 'floors', label: '层数', type: 'number', default: 2, min: 1, max: 6 },
];

function modifyPlan(overrides: Record<string, any> = {}) {
  return {
    goal: '把屋顶改成蓝色',
    targets: [{ partId: 'roof', changeType: 'color', requirement: '屋顶改为蓝色' }],
    expectedVisualChange: '屋顶从灰棕色变成蓝色',
    ...overrides,
  };
}

const editSource = [
  'export function createModel(THREE, params = {}, kit = {}) {',
  '  const group = new THREE.Group();',
  '  for (const id of ["body", "roof", "windows"]) {',
  '    const part = new THREE.Group(); part.userData.componentId = id; part.userData.collisionPolicy = "none"; group.add(part);',
  '  }',
  '  return group;',
  '}',
].join('\n');

describe('ImageGenerationService plan-first pipeline', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('analyzes the reference image, plans a blueprint, and injects constraints, kit, style preset and few-shot guidance into code generation', async () => {
    const service = createService();
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse(referenceAnalysis))
      .mockResolvedValueOnce(contentResponse(blueprint))
      .mockResolvedValueOnce(contentResponse(coveringSource));
    global.fetch = fetchMock as never;
    const progress: any[] = [];

    const result = await service.generateProceduralObjectFromPrompt(
      '一栋两层教学楼', '教学楼', 'realistic', PNG_DATA_URL,
      event => progress.push(event), { specFirst: true },
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    // 1) reference analysis request includes image
    const analysisRequest = requestBody(fetchMock, 0);
    expect(analysisRequest.response_format).toEqual({ type: 'json_object' });
    expect(analysisRequest.messages[1].content.some((part: any) => part.type === 'image_url' && part.image_url.url === PNG_DATA_URL)).toBe(true);
    // 2) blueprint request receives reference analysis text
    const blueprintRequest = requestBody(fetchMock, 1);
    expect(blueprintRequest.messages[0].content).toContain('structural planner');
    expect(JSON.stringify(blueprintRequest.messages[1].content)).toContain('正面五开间窗带');
    expect(blueprintRequest.messages[0].content).toContain('Style preset: realistic');
    // 3) code request receives blueprint, reference analysis, kit contract and examples
    const codeRequest = requestBody(fetchMock, 2);
    const systemContent = codeRequest.messages[0].content;
    expect(systemContent).toContain('img2threejs editable procedural-draft');
    expect(systemContent).toContain('kit.windowGrid');
    expect(systemContent).toContain('kit.pitchedRoof');
    expect(systemContent).toContain('Style preset: realistic');
    expect(systemContent).toContain('Few-shot reference (building skeleton');
    expect(systemContent).toContain('Structured reference analysis');
    expect(systemContent).toContain('正面五开间窗带');
    expect(systemContent).toContain('createModel(THREE, params = {}, kit = {})');
    const blueprintMessage = codeRequest.messages.find((message: any) => typeof message.content === 'string' && message.content.includes('Validated structure spec'));
    expect(blueprintMessage.content).toContain('"windows-front"');
    expect(blueprintMessage.content).toContain('Every planned part id must exist');
    expect(result.draftSpec.subject).toBe('两层教学楼');
    expect(result.blueprint.subject).toBe('两层教学楼');
    expect(result.referenceAnalysis.subject).toBe('两层教学楼');
    expect(result.stylePreset).toBe('realistic');
    expect(progress.some(event => event.stage === 'reference-analysis' && event.status === 'done')).toBe(true);
    expect(progress.some(event => event.stage === 'plan' && event.status === 'done')).toBe(true);
  });

  it('falls back gracefully when reference image analysis keeps failing, with a visible warning', async () => {
    const service = createService();
    const source = 'export function createModel(THREE, params = {}) { const group = new THREE.Group(); return group; }';
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse('not json analysis'))
      .mockResolvedValueOnce(contentResponse({ subject: '' }))
      .mockResolvedValueOnce(contentResponse(source));
    global.fetch = fetchMock as never;
    const progress: any[] = [];

    const result = await service.generateProceduralObjectFromPrompt(
      '按图片生成', '物体', 'stylized', PNG_DATA_URL, event => progress.push(event),
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.generatedCode).toBe(source);
    expect(result.referenceAnalysis).toBeNull();
    expect(progress.some(event => event.stage === 'reference-analysis' && event.status === 'failed')).toBe(true);
  });

  it('retries an invalid blueprint once with concrete validation feedback before generating code', async () => {
    const service = createService();
    const invalidBlueprint = { ...blueprint, parts: blueprint.parts.slice(0, 1), dimensions: { width: 0, height: 8, depth: 12 } };
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse(invalidBlueprint))
      .mockResolvedValueOnce(contentResponse(blueprint))
      .mockResolvedValueOnce(contentResponse(coveringSource));
    global.fetch = fetchMock as never;

    const result = await service.generateProceduralObjectFromPrompt(
      '一栋两层教学楼', '教学楼', 'realistic', undefined, undefined, { specFirst: true },
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retryRequest = requestBody(fetchMock, 1);
    const feedback = retryRequest.messages[retryRequest.messages.length - 1];
    expect(JSON.stringify(feedback.content)).toContain('蓝图不合法');
    expect(JSON.stringify(feedback.content)).toContain('dimensions.width');
    expect(result.draftSpec.parts).toHaveLength(3);
  });

  it('feeds blueprint part coverage errors back into code generation and retries', async () => {
    const service = createService();
    const missingPartSource = 'export function createModel(THREE, params = {}) { const group = new THREE.Group(); group.userData.componentId = "body"; return group; }';
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse(blueprint))
      .mockResolvedValueOnce(contentResponse(missingPartSource))
      .mockResolvedValueOnce(contentResponse(coveringSource));
    global.fetch = fetchMock as never;
    const progress: any[] = [];

    const result = await service.generateProceduralObjectFromPrompt(
      '一栋两层教学楼', '教学楼', 'realistic', undefined, event => progress.push(event), { specFirst: true },
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.generatedCode).toBe(coveringSource);
    const retryRequest = requestBody(fetchMock, 2);
    const feedback = retryRequest.messages[retryRequest.messages.length - 1];
    expect(JSON.stringify(feedback.content)).toContain('蓝图');
    expect(JSON.stringify(feedback.content)).toContain('roof');
    expect(progress.some(event => event.label && event.label.includes('未满足蓝图'))).toBe(true);
  });

  it('supports the low-poly preset prompt', async () => {
    const service = createService();
    const fetchMock = jest.fn().mockResolvedValue(contentResponse('export function createModel(THREE) { const group = new THREE.Group(); return group; }'));
    global.fetch = fetchMock as never;
    const result = await service.generateProceduralObjectFromPrompt('一棵低多边形树', '树', 'lowpoly');
    const request = requestBody(fetchMock, 0);
    expect(request.messages[0].content).toContain('Style preset: low-poly');
    expect(request.messages[0].content).toContain('kit.tree');
    expect(result.stylePreset).toBe('lowpoly');
  });

  it('runs a validated modification plan before editing and returns the plan with the edit', async () => {
    const service = createService();
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse(modifyPlan()))
      .mockResolvedValueOnce(contentResponse({
        generatedCode: editSource,
        parameters: editParameters,
        parts: editParts,
        modelCapabilityManifest: { version: 1, parameters: editParameters, capabilities: {} },
        environmentBindings: [],
        changeSummary: '屋顶已改为蓝色',
        modifiedPartIds: ['roof'],
      }));
    global.fetch = fetchMock as never;

    const result = await service.modifyProceduralObjectFromInstruction(
      editSource, editParameters, { roofColor: '#8a7f72' }, editParts, '', '把屋顶改成蓝色', '教学楼',
      [], null, null, undefined, null, { planFirst: true },
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const planRequest = requestBody(fetchMock, 0);
    expect(planRequest.messages[0].content).toContain('modification planner');
    const planContext = JSON.parse(planRequest.messages[1].content);
    expect(planContext.currentParts.map((part: any) => part.id)).toEqual(['body', 'roof', 'windows']);
    expect(planContext.instruction).toBe('把屋顶改成蓝色');
    const editRequest = requestBody(fetchMock, 1);
    expect(editRequest.messages[0].content).toContain('VALIDATED MODIFICATION PLAN');
    expect(editRequest.messages[0].content).toContain('modifiedPartIds');
    expect(editRequest.messages[0].content).toContain('parameterUpdates');
    const editContext = JSON.parse(editRequest.messages[1].content);
    expect(editContext.modificationPlan.targetPartIds).toEqual(['roof']);
    expect(result.generatedCode).toBe(editSource);
    expect(result.changeSummary).toBe('屋顶已改为蓝色');
    expect(result.modificationPlan.targetPartIds).toEqual(['roof']);
    expect(result.planSummary).toContain('屋顶');
    expect(result.modifiedPartIds).toEqual(['roof']);
    expect(result.editMode).toBe('source');
  });

  it('retries an invalid modification plan with validation feedback, then fails clearly without editing', async () => {
    const service = createService();
    const invalidPlan = modifyPlan({ targets: [{ partId: 'ghost', changeType: 'color', requirement: '改色' }] });
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse(modifyPlan({ targets: [] })))
      .mockResolvedValueOnce(contentResponse(invalidPlan));
    global.fetch = fetchMock as never;

    await expect(service.modifyProceduralObjectFromInstruction(
      editSource, editParameters, {}, editParts, '', '把屋顶改成蓝色', '教学楼',
      [], null, null, undefined, null, { planFirst: true },
    )).rejects.toThrow('修改计划不合法');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryRequest = requestBody(fetchMock, 1);
    expect(JSON.stringify(retryRequest.messages[retryRequest.messages.length - 1].content)).toContain('targets');

    const retryThenOk = jest.fn()
      .mockResolvedValueOnce(contentResponse(invalidPlan))
      .mockResolvedValueOnce(contentResponse(modifyPlan()))
      .mockResolvedValueOnce(contentResponse({
        generatedCode: editSource,
        parameters: editParameters,
        parts: editParts,
        changeSummary: '完成',
        modifiedPartIds: ['roof'],
      }));
    global.fetch = retryThenOk as never;
    const result = await service.modifyProceduralObjectFromInstruction(
      editSource, editParameters, {}, editParts, '', '把屋顶改成蓝色', '教学楼',
      [], null, null, undefined, null, { planFirst: true },
    );
    expect(retryThenOk).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(requestBody(retryThenOk, 1).messages.at(-1).content)).toContain('不在当前模型中');
    expect(result.changeSummary).toBe('完成');
  });

  it('rejects out-of-scope candidates with feedback and keeps the original model when the retry still violates the plan', async () => {
    const service = createService();
    const violating = {
      generatedCode: editSource,
      parameters: editParameters,
      parts: [
        { id: 'body', name: '主体', material: 'changed' },
        { id: 'roof', name: '屋顶', parentId: 'body' },
        { id: 'windows', name: '窗带', parentId: 'body' },
      ],
      changeSummary: '顺手改了主体',
      modifiedPartIds: ['roof', 'body'],
    };
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse(modifyPlan()))
      .mockResolvedValueOnce(contentResponse(violating))
      .mockResolvedValueOnce(contentResponse(violating))
      .mockResolvedValueOnce(contentResponse(violating));
    global.fetch = fetchMock as never;

    await expect(service.modifyProceduralObjectFromInstruction(
      editSource, editParameters, {}, editParts, '', '把屋顶改成蓝色', '教学楼',
      [], null, null, undefined, null, { planFirst: true },
    )).rejects.toThrow('超出修改计划范围');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retryRequest = requestBody(fetchMock, 2);
    expect(JSON.stringify(retryRequest.messages.at(-1).content)).toContain('修改了计划外部件：body');

    // Second attempt stays in scope and succeeds.
    const retryThenValid = jest.fn()
      .mockResolvedValueOnce(contentResponse(modifyPlan()))
      .mockResolvedValueOnce(contentResponse(violating))
      .mockResolvedValueOnce(contentResponse({
        generatedCode: editSource,
        parameters: editParameters,
        parts: [
          { id: 'body', name: '主体' },
          { id: 'roof', name: '屋顶', parentId: 'body' },
          { id: 'windows', name: '窗带', parentId: 'body' },
        ],
        changeSummary: '仅修改屋顶',
        modifiedPartIds: ['roof'],
      }));
    global.fetch = retryThenValid as never;
    const result = await service.modifyProceduralObjectFromInstruction(
      editSource, editParameters, {}, editParts, '', '把屋顶改成蓝色', '教学楼',
      [], null, null, undefined, null, { planFirst: true },
    );
    expect(retryThenValid).toHaveBeenCalledTimes(3);
    expect(result.changeSummary).toBe('仅修改屋顶');
  });

  it('supports lightweight parameter-only updates without regenerating source', async () => {
    const service = createService();
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse(modifyPlan({
        targets: [{ partId: 'roof', changeType: 'parameter', requirement: '使用现有 roofColor 参数改色' }],
      })))
      .mockResolvedValueOnce(contentResponse({
        parameterUpdates: { roofColor: '#1a4f9c' },
        changeSummary: '已通过参数更新屋顶颜色',
        modifiedPartIds: ['roof'],
      }));
    global.fetch = fetchMock as never;

    const result = await service.modifyProceduralObjectFromInstruction(
      editSource, editParameters, { roofColor: '#8a7f72' }, editParts, '', '屋顶改蓝', '教学楼',
      [], null, null, undefined, null, { planFirst: true },
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.generatedCode).toBe(editSource);
    expect(result.editMode).toBe('parameter-update');
    expect(result.parameterUpdates).toEqual({ roofColor: '#1a4f9c' });
    expect(result.parameterValues).toEqual({ roofColor: '#1a4f9c' });
  });

  it('validates staged modification results against the blueprint and retries with concrete errors', async () => {
    const service = createService();
    const badSource = 'export function createModel(THREE, params = {}) { const group = new THREE.Group(); group.userData.componentId = "body"; return group; }';
    const stagedEditSource = [
      'export function createModel(THREE, params = {}, kit = {}) {',
      '  const group = new THREE.Group();',
      '  for (const id of ["body", "roof", "windows-front"]) {',
      '    const part = new THREE.Group(); part.userData.componentId = id; part.userData.collisionPolicy = "none"; group.add(part);',
      '  }',
      '  return group;',
      '}',
    ].join('\n');
    const stagedParts = [
      { id: 'body', name: '主体' },
      { id: 'roof', name: '屋顶', parentId: 'body' },
      { id: 'windows-front', name: '正面窗带', parentId: 'body' },
    ];
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse({
        generatedCode: badSource,
        parameters: [],
        parts: [{ id: 'body' }],
        changeSummary: '结构已补充',
        modifiedPartIds: ['body'],
      }))
      .mockResolvedValueOnce(contentResponse({
        generatedCode: stagedEditSource,
        parameters: [],
        parts: stagedParts,
        changeSummary: '结构已按蓝图补充',
        modifiedPartIds: ['body'],
      }));
    global.fetch = fetchMock as never;

    const result = await service.modifyProceduralObjectFromInstruction(
      badSource, [], {}, [{ id: 'body' }], '', '补充结构', '教学楼',
      [], null, null, undefined, null, { stage: 'structure', blueprint },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryRequest = requestBody(fetchMock, 1);
    expect(retryRequest.messages[0].content).toContain('Structure stage');
    expect(retryRequest.messages[0].content).toContain('Validated structure blueprint');
    expect(JSON.stringify(retryRequest.messages.at(-1).content)).toContain('阶段静态校验');
    expect(result.generatedCode).toBe(stagedEditSource);

    const alwaysBad = jest.fn().mockResolvedValue(contentResponse({
      generatedCode: badSource,
      parameters: [],
      parts: [{ id: 'body' }],
      changeSummary: '仍未满足',
    }));
    global.fetch = alwaysBad as never;
    await expect(service.modifyProceduralObjectFromInstruction(
      badSource, [], {}, [{ id: 'body' }], '', '补充结构', '教学楼',
      [], null, null, undefined, null, { stage: 'structure', blueprint },
    )).rejects.toThrow('阶段校验未通过');
    expect(alwaysBad).toHaveBeenCalledTimes(2);
  });

  it('keeps AI credential resolution and the site default AI toggle for plan-first flows', async () => {
    const settings = { getDecryptedGroup: jest.fn(async () => null) };
    const siteSettings = { load: jest.fn(async () => ({ settings: { aiDefaultApiEnabled: false }, updatedAt: null })) };
    const credentials = new AiCredentialsService(createConfig({ VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' }), settings as never, siteSettings as never);
    const service = createService({ VISION_API_KEY: 'site-key', VISION_MODEL: 'site-model' }, credentials);
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;

    await expect(service.modifyProceduralObjectFromInstruction(
      editSource, editParameters, {}, editParts, '', '屋顶改蓝', '教学楼',
      [], null, null, undefined, 'user-1', { planFirst: true },
    )).rejects.toThrow('站点已关闭默认 AI API');
    expect(fetchMock).not.toHaveBeenCalled();

    const userCredentials = {
      resolve: jest.fn(async () => ({ apiKey: 'user-key', baseUrl: 'http://user.local/v1', model: 'user-model', source: 'user' })),
    };
    const userService = createService({}, userCredentials);
    const okFetch = jest.fn()
      .mockResolvedValueOnce(contentResponse(modifyPlan()))
      .mockResolvedValueOnce(contentResponse({
        generatedCode: editSource, parameters: editParameters, parts: editParts,
        changeSummary: '完成', modifiedPartIds: ['roof'],
      }));
    global.fetch = okFetch as never;
    await userService.modifyProceduralObjectFromInstruction(
      editSource, editParameters, {}, editParts, '', '屋顶改蓝', '教学楼',
      [], null, null, undefined, 'user-1', { planFirst: true },
    );
    expect(userCredentials.resolve).toHaveBeenCalledWith('vision', 'user-1');
    expect(okFetch.mock.calls[0][0]).toBe('http://user.local/v1/chat/completions');
    expect(okFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer user-key');
  });

  it('parses visual edit regression verdicts and blueprint checklists in visual inspection', async () => {
    const service = createService();
    const fetchMock = jest.fn().mockResolvedValue(contentResponse({
      score: 88,
      passed: true,
      summary: '屋顶已改蓝，无新增破坏',
      issues: [],
      regression: { verdict: 'passed', achieved: true, regressed: false, unchanged: false, reasons: ['屋顶颜色已变为蓝色'] },
    }));
    global.fetch = fetchMock as never;

    const result = await service.inspectProceduralModelVisualQuality(
      '把屋顶改成蓝色', '教学楼', '', [
        { label: 'front', imageDataUrl: PNG_DATA_URL },
        { label: 'isometric', imageDataUrl: PNG_DATA_URL },
      ], null, undefined,
      [
        { label: 'front', imageDataUrl: PNG_DATA_URL },
        { label: 'isometric', imageDataUrl: PNG_DATA_URL },
      ],
      undefined, blueprint,
      { instruction: '把屋顶改成蓝色', expectedVisualChange: '屋顶从灰棕色变成蓝色', planSummary: '修改计划：改屋顶颜色' },
    );

    const request = requestBody(fetchMock, 0);
    const promptText = request.messages[0].content[0].text;
    expect(promptText).toContain('EDIT REGRESSION review');
    expect(promptText).toContain('把屋顶改成蓝色');
    expect(promptText).toContain('Expected visual change');
    expect(promptText).toContain('Validated blueprint');
    expect(promptText).toContain('windows-front');
    expect(result.regression).toEqual({
      verdict: 'passed',
      achieved: true,
      regressed: false,
      unchanged: false,
      reasons: ['屋顶颜色已变为蓝色'],
    });
    expect(result.blueprintChecked).toBe(true);

    const unchangedFetch = jest.fn().mockResolvedValue(contentResponse({
      score: 60,
      passed: false,
      summary: '与基线无变化',
      issues: [],
      regression: { verdict: 'unchanged', achieved: false, regressed: false, unchanged: true, reasons: ['整体无明显变化'] },
    }));
    global.fetch = unchangedFetch as never;
    const unchanged = await service.inspectProceduralModelVisualQuality(
      '把屋顶改成蓝色', '教学楼', '', [{ label: 'front', imageDataUrl: PNG_DATA_URL }], null, undefined,
      [{ label: 'front', imageDataUrl: PNG_DATA_URL }], undefined, undefined,
      { instruction: '把屋顶改成蓝色', expectedVisualChange: '屋顶变蓝' },
    );
    expect(unchanged.regression).toMatchObject({ verdict: 'unchanged', unchanged: true, achieved: false });
    expect(unchanged.regression.reasons).toContain('整体无明显变化');
  });

  it('runs plan-first GLB edits, validates operation scope and retries violations', async () => {
    const credentials = {
      resolve: jest.fn(async () => ({ apiKey: 'k', baseUrl: 'http://vision.local/v1', model: 'm', source: 'user' })),
    };
    const service = createService({}, credentials);
    const baseBody = {
      assetId: 'sglb-12345678-1234-4123-8123-123456789abc',
      name: '公园长椅',
      originalName: 'bench.glb',
      objectType: 'GLB 模型',
      instruction: '把屋顶改成红色',
      selectedPartId: '',
      bounds: { width: 2, height: 1, depth: 0.8 },
      parts: [
        { id: 'Roof', name: '屋顶', source: 'glb', materialIds: ['Red'], position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
        { id: 'Body', name: '主体', source: 'glb', materialIds: ['Wood'], position: [0, 0.4, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      ],
      materials: [
        { id: 'Red', color: '#888888', roughness: 0.6, metalness: 0, opacity: 1, sharedByParts: 1 },
        { id: 'Wood', color: '#aa8855', roughness: 0.7, metalness: 0, opacity: 1, sharedByParts: 1 },
      ],
      edits: null,
      planFirst: true,
    };
    const plan = {
      goal: '屋顶改红',
      targetPartIds: ['Roof'],
      targetMaterialIds: ['Red'],
      allowedOperations: ['setMaterial'],
      expectedVisualChange: '屋顶变红',
    };
    const violatingOperations = {
      reply: '完成',
      changeSummary: '改了屋顶和主体',
      operations: [
        { op: 'setMaterial', partId: 'Roof', color: '#ff0000' },
        { op: 'setMaterial', partId: 'Body', color: '#000000' },
      ],
    };
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(contentResponse(plan))
      .mockResolvedValueOnce(contentResponse(violatingOperations))
      .mockResolvedValueOnce(contentResponse({
        reply: '完成',
        changeSummary: '只改了屋顶',
        operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
      }));
    global.fetch = fetchMock as never;

    const result = await service.modifyGlbObjectFromInstruction(baseBody, 'user-1');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const planRequest = requestBody(fetchMock, 0);
    expect(planRequest.messages[0].content).toContain('modification planner for an uploaded GLB');
    const opsRequest = requestBody(fetchMock, 1);
    expect(opsRequest.messages[0].content).toContain('VALIDATED GLB MODIFICATION PLAN');
    expect(opsRequest.messages[0].content).toContain('setMaterial');
    expect(opsRequest.messages[0].content).toContain('"targetPartIds":["Roof"]');
    const retryRequest = requestBody(fetchMock, 2);
    const retryFeedback = JSON.stringify(retryRequest.messages.at(-1).content);
    expect(retryFeedback).toContain('超出了已校验的 GLB 修改计划');
    expect(retryFeedback).toContain('Body');
    expect(result).toMatchObject({
      reply: '完成',
      changeSummary: '只改了屋顶',
      operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
      modificationPlan: { targetPartIds: ['Roof'], targetMaterialIds: ['Red'], allowedOperations: ['setMaterial'] },
      scopeVerified: true,
    });
    expect(result.planSummary).toContain('Roof');

    const invalidPlanFetch = jest.fn()
      .mockResolvedValueOnce(contentResponse({ ...plan, targetPartIds: ['Ghost'] }))
      .mockResolvedValueOnce(contentResponse({ ...plan, targetPartIds: ['Ghost'] }));
    global.fetch = invalidPlanFetch as never;
    await expect(service.modifyGlbObjectFromInstruction(baseBody, 'user-1'))
      .rejects.toThrow('GLB 修改计划不合法');
    expect(invalidPlanFetch).toHaveBeenCalledTimes(2);

    const legacy = jest.fn().mockResolvedValueOnce(contentResponse({
      reply: 'ok', changeSummary: '改红', operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
    }));
    global.fetch = legacy as never;
    const legacyResult = await service.modifyGlbObjectFromInstruction({ ...baseBody, planFirst: false }, 'user-1');
    expect(legacy).toHaveBeenCalledTimes(1);
    expect(legacyResult).toEqual({
      reply: 'ok',
      changeSummary: '改红',
      operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
      generatedAt: expect.any(String),
    });
  });

  it('rejects invalid inputs for new optional fields without touching the upstream service', async () => {
    const service = createService();
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    await expect(service.modifyProceduralObjectFromInstruction(
      ' ', [], {}, [], '', '改颜色',
    )).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(service.generateProceduralObjectFromPrompt('', '物体', 'stylized', 'data:text/html;base64,AAAA'))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});
