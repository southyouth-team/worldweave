import {
  describeProceduralMetadataProblems,
  describeProceduralSourceProblems,
  describeProceduralStageProblems,
  maskProceduralSource,
  validateProceduralParameterUpdates,
} from './procedural-model-validation';

const validSource = [
  'export function createModel(THREE, params = {}, kit = {}) {',
  '  const group = new THREE.Group();',
  '  const body = new THREE.Group();',
  '  body.userData.componentId = "body";',
  '  body.userData.collisionPolicy = "none";',
  '  group.add(body);',
  '  return group;',
  '}',
].join('\n');

describe('procedural source validation', () => {
  it('accepts a self-contained module using THREE, params and kit', () => {
    expect(describeProceduralSourceProblems(validSource)).toEqual([]);
  });

  it('rejects imports, dynamic imports, DOM/network/Node APIs, eval/Function and scene/renderer globals', () => {
    const cases: Array<[string, string]> = [
      ["import * as Extra from 'three';\n" + validSource, 'import 语句'],
      [validSource + '\nconst x = import("https://evil");', '动态 import'],
      [validSource + '\nconst w = window.innerWidth;', '浏览器全局对象'],
      [validSource + '\nfetch("http://x");', '网络 API'],
      [validSource + '\nprocess.exit(0);', 'Node API'],
      [validSource + '\neval("1");', 'eval'],
      [validSource + '\nconst f = Function("return 1");', 'Function'],
      [validSource + '\nrequestAnimationFrame(() => {});', '动画或定时器'],
      [validSource + '\nconst r = new THREE.WebGLRenderer();', 'WebGLRenderer'],
      [validSource + '\nconst s = new THREE.Scene();', 'THREE.Scene'],
      [validSource + '\nconst l = new THREE.AmbientLight();', 'AmbientLight'],
      [validSource + '\nconst t = new THREE.CanvasTexture(c);', 'Canvas 贴图'],
    ];
    for (const [source, expected] of cases) {
      const problems = describeProceduralSourceProblems(source);
      expect(problems.join('；')).toContain(expected);
    }
  });

  it('does not flag banned words inside comments or string literals', () => {
    const source = validSource + '\n// window.fetch e.g. comment\nconst label = "window document";';
    expect(describeProceduralSourceProblems(source)).toEqual([]);
    const masked = maskProceduralSource('const a = "window"; // fetch\nconst b = 1;');
    expect(masked.code).not.toContain('window');
    expect(masked.withoutComments).not.toContain('fetch');
  });

  it('rejects missing factory signature, missing return and syntax errors', () => {
    expect(describeProceduralSourceProblems('function createModel(THREE) { return new THREE.Group(); }').join('；'))
      .toContain('createModel');
    expect(describeProceduralSourceProblems('export function createModel(THREE) { const g = new THREE.Group(); }').join('；'))
      .toContain('return');
    expect(describeProceduralSourceProblems('export function createModel(THREE) { return new THREE.Group( ; }').join('；'))
      .toContain('语法错误');
  });
});

describe('procedural metadata validation', () => {
  it('accepts valid parameters, parts and collider manifest', () => {
    expect(describeProceduralMetadataProblems({
      parameters: [
        { id: 'roofColor', label: '屋顶颜色', type: 'color', default: '#223355' },
        { id: 'floors', label: '层数', type: 'number', default: 2, min: 1, max: 6 },
        { id: 'style', label: '样式', type: 'select', default: 'a', options: ['a', 'b'] },
      ],
      parts: [{ id: 'body' }, { id: 'roof', parentId: 'body' }],
      modelCapabilityManifest: {
        version: 1,
        capabilities: {
          spatial: {
            colliders: [
              { id: 'body-col', targetPartId: 'body', shape: 'box', center: { x: 0, y: 2, z: 0 }, size: { x: 4, y: 4, z: 4 } },
              { id: 'roof-col', targetPartId: 'roof', shape: 'mesh' },
            ],
          },
          environmentBindings: [{ id: 'lamp', targetPartId: 'roof', variable: 'lighting.artificial.enabled', property: 'visible' }],
        },
      },
    })).toEqual([]);
  });

  it('reports duplicate ids, invalid parameter defaults, dangling targets and malformed colliders', () => {
    const problems = describeProceduralMetadataProblems({
      parameters: [
        { id: 'floors', label: '层数', type: 'number', default: 9, min: 1, max: 6 },
        { id: 'floors', label: '重复', type: 'color', default: 'red' },
        { id: 'bad', label: '未知类型', type: 'slider', default: 1 },
      ],
      parts: [{ id: 'body' }, { id: 'body' }, { id: 'orphan', parentId: 'missing' }],
      modelCapabilityManifest: {
        capabilities: {
          spatial: {
            colliders: [
              { id: 'c1', targetPartId: 'ghost', shape: 'box', size: { x: 0, y: 1, z: 1 } },
              { id: 'c1', targetPartId: 'body', shape: 'torus' },
            ],
          },
          environmentBindings: [{ targetPartId: 'unknown-part', variable: 'x' }],
        },
      },
    }).join('；');
    expect(problems).toContain('数值参数 default 大于 max');
    expect(problems).toContain('参数 id 重复：floors');
    expect(problems).toContain('颜色参数 default 必须是 #rrggbb');
    expect(problems).toContain('参数类型无效');
    expect(problems).toContain('部件 id 重复：body');
    expect(problems).toContain('部件父节点不存在');
    expect(problems).toContain('引用了不存在的部件：ghost');
    expect(problems).toContain('碰撞体 id 重复');
    expect(problems).toContain('碰撞体形状不支持');
    expect(problems).toContain('引用了不存在的部件：unknown-part');
  });

  it('validates lightweight parameter updates against definitions', () => {
    const definitions = [
      { id: 'roofColor', type: 'color', default: '#223355' },
      { id: 'floors', type: 'number', default: 2, min: 1, max: 5 },
      { id: 'open', type: 'boolean', default: false },
      { id: 'style', type: 'select', default: 'a', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] },
    ];
    expect(validateProceduralParameterUpdates({ roofColor: '#ff0000', floors: 4, open: true, style: 'b' }, definitions)).toEqual({
      updates: { roofColor: '#ff0000', floors: 4, open: true, style: 'b' },
      problems: [],
    });
    const invalid = validateProceduralParameterUpdates({ roofColor: 'red', floors: 9, open: 'yes', style: 'z', missing: 1 }, definitions);
    expect(invalid.problems.join('；')).toContain('需要 #rrggbb 颜色');
    expect(invalid.problems.join('；')).toContain('大于最大值');
    expect(invalid.problems.join('；')).toContain('需要布尔值');
    expect(invalid.problems.join('；')).toContain('不在可选项中');
    expect(invalid.problems.join('；')).toContain('不存在的参数：missing');
  });
});

describe('procedural stage validation', () => {
  const blueprint = {
    subject: '两层教学楼',
    kind: 'building',
    dimensions: { width: 20, height: 8, depth: 12 },
    footprint: { type: 'rect', width: 20, depth: 12 },
    parts: [
      { id: 'body', role: 'main walls' },
      { id: 'roof', role: 'roof' },
      { id: 'windows', role: 'windows' },
    ],
    materials: [{ name: 'wall', color: '#e8e4da' }],
    features: ['两层', '窗带', '屋顶'],
  };

  it('passes when the stage result keeps stable part ids and covers blueprint parts', () => {
    const source = [
      'export function createModel(THREE, params = {}) {',
      '  const group = new THREE.Group();',
      '  group.userData.componentId = "body";',
      '  const roof = new THREE.Group(); roof.userData.componentId = "roof";',
      '  const windows = new THREE.Group(); windows.userData.componentId = "windows";',
      '  group.add(roof, windows);',
      '  return group;',
      '}',
    ].join('\n');
    expect(describeProceduralStageProblems({
      stage: 'structure',
      source,
      parts: [{ id: 'body' }, { id: 'roof' }, { id: 'windows' }],
      previousPartIds: ['body', 'roof', 'windows'],
      blueprint,
    })).toEqual([]);
  });

  it('reports static errors, lost previous parts and missing blueprint parts', () => {
    const source = 'export function createModel(THREE) { const group = new THREE.Group(); group.userData.componentId = "body"; return group; }';
    const problems = describeProceduralStageProblems({
      stage: 'material',
      source,
      parts: [{ id: 'body' }, { id: 'roof' }],
      previousPartIds: ['body', 'roof', 'windows'],
      blueprint,
    });
    expect(problems.join('；')).toContain('丢失或重命名了已有部件 ID：windows');
    expect(problems.join('；')).toContain('蓝图中的部件在生成结果中缺失');
    expect(problems.join('；')).toContain('roof');
    expect(problems.join('；')).toContain('windows');
    const badSource = 'import x from "y";\n' + source;
    expect(describeProceduralStageProblems({ stage: 'structure', source: badSource }).join('；')).toContain('import 语句');
  });
});
