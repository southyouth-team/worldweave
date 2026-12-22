/**
 * 全局 AI 管理助手：内置参数化程序化模型生成器（后备/快速通道）。
 *
 * 设计定位：
 * - 不是模板白名单：AI 可以通过 mode='ai'（文本/参考图生成任意程序化模型）或
 *   mode='procedural'（直接提交自包含源码）自由创作任意模型资产；
 * - 这里只提供「快速、确定、零外部依赖」的参数化构建器，用于在视觉模型不可用/超时
 *   或需要快速生成规则几何（如围墙墙段、基础体块）时稳定落地，并保证生成的源码
 *   可被现有静态校验与隔离 Worker 正常执行；
 * - 生成器注册表可扩展：新增一个 build* 函数并注册到 PARAMETRIC_GENERATORS 即可。
 */

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export interface ParametricAssetBuildResult {
  generator: string;
  sourceCode: string;
  parameters: Array<Record<string, any>>;
  parameterValues: Record<string, any>;
  config: Record<string, any>;
  dimensions: { width: number; height: number; depth: number };
  metadata: Record<string, any>;
}

interface ParametricGeneratorDefinition {
  name: string;
  label: string;
  description: string;
  category: string;
  typeLabel: string;
  build: (input: { params: Record<string, unknown>; name?: string }) => {
    sourceCode: string;
    parameters: Array<Record<string, any>>;
    parameterValues: Record<string, any>;
    dimensions: { width: number; height: number; depth: number };
    description: string;
  };
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function readColor(value: unknown, fallback: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return HEX_COLOR_PATTERN.test(text) ? text.toLowerCase() : fallback;
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function formatNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function buildWallSource(input: {
  length: number;
  height: number;
  thickness: number;
  color: string;
  trimColor: string;
  capColor: string;
  baseHeight: number;
  pillars: boolean;
  pillarWidth: number;
  doorwayWidth: number;
  doorwayHeight: number;
}): string {
  const defaults = {
    length: input.length,
    height: input.height,
    thickness: input.thickness,
    color: input.color,
    trimColor: input.trimColor,
    capColor: input.capColor,
    baseHeight: input.baseHeight,
    pillars: input.pillars,
    pillarWidth: input.pillarWidth,
    doorwayWidth: input.doorwayWidth,
    doorwayHeight: input.doorwayHeight,
  };
  const parameters = [
    { id: 'length', label: '墙段长度(m)', type: 'number', default: input.length, min: 1, max: 60, step: 0.1, group: '体量' },
    { id: 'height', label: '墙体高度(m)', type: 'number', default: input.height, min: 0.3, max: 12, step: 0.1, group: '体量' },
    { id: 'thickness', label: '墙体厚度(m)', type: 'number', default: input.thickness, min: 0.08, max: 2, step: 0.02, group: '体量' },
    { id: 'color', label: '墙体颜色', type: 'color', default: input.color, group: '外观' },
    { id: 'trimColor', label: '基座颜色', type: 'color', default: input.trimColor, group: '外观' },
    { id: 'capColor', label: '压顶颜色', type: 'color', default: input.capColor, group: '外观' },
    { id: 'baseHeight', label: '基座高度(m)', type: 'number', default: input.baseHeight, min: 0, max: 2, step: 0.05, group: '体量' },
    { id: 'pillars', label: '两端立柱', type: 'boolean', default: input.pillars, group: '细节' },
    { id: 'pillarWidth', label: '立柱宽度(m)', type: 'number', default: input.pillarWidth, min: 0.2, max: 1.5, step: 0.05, group: '细节' },
    { id: 'doorwayWidth', label: '门洞宽度(m)', type: 'number', default: input.doorwayWidth, min: 0, max: Math.max(0, input.length * 0.8), step: 0.1, group: '门洞' },
    { id: 'doorwayHeight', label: '门洞高度(m)', type: 'number', default: input.doorwayHeight, min: 0, max: Math.max(0, input.height - 0.2), step: 0.1, group: '门洞' },
  ];
  const parts = [
    { id: 'wall-body', name: '墙体', collisionPolicy: 'required' },
    { id: 'wall-trim', name: '基座与压顶', collisionPolicy: 'none' },
    { id: 'wall-pillars', name: '端柱', collisionPolicy: 'none' },
  ];
  const defaultsLiteral = JSON.stringify(defaults);
  const parametersLiteral = JSON.stringify(parameters, null, 2);
  const partsLiteral = JSON.stringify(parts, null, 2);

  return `// 参数化围墙墙段（WorldWeave 全局 AI 内置生成器；本地坐标：长度沿 X，高度沿 +Y，厚度沿 Z，底面 y=0，中心在原点）
const DEFAULTS = ${defaultsLiteral};

export const modelParameters = ${parametersLiteral};
export const modelParts = ${partsLiteral};
export const environmentBindings = [];
export const modelCapabilityManifest = {
  version: 1,
  parameters: modelParameters,
  capabilities: {
    spatial: { colliders: [] },
  },
};

function clampValue(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function readColor(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text : fallback;
}

export function createModel(THREE, params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  const length = clampValue(p.length, DEFAULTS.length, 1, 60);
  const height = clampValue(p.height, DEFAULTS.height, 0.3, 12);
  const thickness = clampValue(p.thickness, DEFAULTS.thickness, 0.08, 2);
  const color = readColor(p.color, DEFAULTS.color);
  const trimColor = readColor(p.trimColor, DEFAULTS.trimColor);
  const capColor = readColor(p.capColor, DEFAULTS.capColor);
  const baseHeight = clampValue(p.baseHeight, DEFAULTS.baseHeight, 0, Math.min(2, height * 0.5));
  const pillars = p.pillars === undefined ? DEFAULTS.pillars : p.pillars === true;
  const pillarWidth = clampValue(p.pillarWidth, DEFAULTS.pillarWidth, 0.2, 1.5);
  const doorwayWidth = clampValue(p.doorwayWidth, DEFAULTS.doorwayWidth, 0, length * 0.8);
  const doorwayHeight = clampValue(p.doorwayHeight, DEFAULTS.doorwayHeight, 0, Math.max(0, height - 0.2));

  const root = new THREE.Group();
  root.name = '围墙墙段';
  root.userData = {
    ...(root.userData || {}),
    assetName: '围墙墙段',
    collisionPolicy: 'none',
    wallDimensions: { length, height, thickness, doorwayWidth, doorwayHeight },
  };

  const body = new THREE.Group();
  body.name = '墙体';
  body.userData = { ...(body.userData || {}), componentId: 'wall-body', collisionPolicy: 'required' };
  const trim = new THREE.Group();
  trim.name = '基座与压顶';
  trim.userData = { ...(trim.userData || {}), componentId: 'wall-trim', collisionPolicy: 'none' };
  const pillarsPart = new THREE.Group();
  pillarsPart.name = '端柱';
  pillarsPart.userData = { ...(pillarsPart.userData || {}), componentId: 'wall-pillars', collisionPolicy: 'none' };

  const bodyMaterial = new THREE.MeshStandardMaterial({ color, roughness: 0.86, metalness: 0.02 });
  const trimMaterial = new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.92, metalness: 0 });
  const capMaterial = new THREE.MeshStandardMaterial({ color: capColor, roughness: 0.82, metalness: 0.03 });
  const pillarMaterial = new THREE.MeshStandardMaterial({ color: capColor, roughness: 0.8, metalness: 0.04 });

  const colliders = [];
  const addBodyMesh = (name, sizeX, heightSize, centerX, centerY) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sizeX, heightSize, thickness), bodyMaterial);
    mesh.name = name;
    mesh.position.set(centerX, centerY, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    body.add(mesh);
  };

  if (doorwayWidth > 0.05 && doorwayHeight > 0.05 && doorwayWidth < length - 0.1) {
    const sideWidth = Math.max(0.05, (length - doorwayWidth) / 2);
    const leftX = -(doorwayWidth / 2 + sideWidth / 2);
    const rightX = doorwayWidth / 2 + sideWidth / 2;
    addBodyMesh('墙体-左段', sideWidth, height, leftX, height / 2);
    addBodyMesh('墙体-右段', sideWidth, height, rightX, height / 2);
    const lintelHeight = Math.max(0.05, height - doorwayHeight);
    addBodyMesh('墙体-门楣', doorwayWidth, lintelHeight, 0, doorwayHeight + lintelHeight / 2);
    colliders.push(
      { id: 'wall-collider-left', targetPartId: 'wall-body', shape: 'box', center: { x: leftX, y: height / 2, z: 0 }, size: { x: sideWidth, y: height, z: thickness }, blocksMovement: true, enabled: true },
      { id: 'wall-collider-right', targetPartId: 'wall-body', shape: 'box', center: { x: rightX, y: height / 2, z: 0 }, size: { x: sideWidth, y: height, z: thickness }, blocksMovement: true, enabled: true },
      { id: 'wall-collider-lintel', targetPartId: 'wall-body', shape: 'box', center: { x: 0, y: doorwayHeight + lintelHeight / 2, z: 0 }, size: { x: doorwayWidth, y: lintelHeight, z: thickness }, blocksMovement: true, enabled: true },
    );
    if (baseHeight > 0.01) {
      const baseLeft = new THREE.Mesh(new THREE.BoxGeometry(sideWidth, baseHeight, thickness + 0.12), trimMaterial);
      baseLeft.name = '基座-左段';
      baseLeft.position.set(leftX, baseHeight / 2, 0);
      baseLeft.receiveShadow = true;
      trim.add(baseLeft);
      const baseRight = new THREE.Mesh(new THREE.BoxGeometry(sideWidth, baseHeight, thickness + 0.12), trimMaterial);
      baseRight.name = '基座-右段';
      baseRight.position.set(rightX, baseHeight / 2, 0);
      baseRight.receiveShadow = true;
      trim.add(baseRight);
    }
  } else {
    addBodyMesh('墙体', length, height, 0, height / 2);
    colliders.push({
      id: 'wall-collider',
      targetPartId: 'wall-body',
      shape: 'box',
      center: { x: 0, y: height / 2, z: 0 },
      size: { x: length, y: height, z: thickness },
      blocksMovement: true,
      enabled: true,
    });
    if (baseHeight > 0.01) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(length, baseHeight, thickness + 0.12), trimMaterial);
      base.name = '基座';
      base.position.set(0, baseHeight / 2, 0);
      base.receiveShadow = true;
      trim.add(base);
    }
  }

  const cap = new THREE.Mesh(new THREE.BoxGeometry(length + 0.12, Math.min(0.18, height * 0.12), thickness + 0.16), capMaterial);
  cap.name = '压顶';
  cap.position.set(0, height + Math.min(0.18, height * 0.12) / 2, 0);
  cap.castShadow = true;
  cap.receiveShadow = true;
  trim.add(cap);

  if (pillars) {
    const pillarHeight = Math.min(height + 0.35, 12);
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(pillarWidth, pillarHeight, thickness + pillarWidth * 0.55), pillarMaterial);
      pillar.name = side < 0 ? '端柱-左' : '端柱-右';
      pillar.position.set(side * (length / 2 - pillarWidth / 2), pillarHeight / 2, 0);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      pillarsPart.add(pillar);
    }
  }

  root.add(body, trim);
  if (pillars) root.add(pillarsPart);
  root.userData.wallDimensions = { length, height, thickness, doorwayWidth, doorwayHeight };
  root.userData.wallParts = { body: 'wall-body', trim: 'wall-trim', pillars: 'wall-pillars' };
  modelCapabilityManifest.capabilities.spatial.colliders = colliders;
  return root;
}
`;
}

function buildBlockSource(input: {
  width: number;
  height: number;
  depth: number;
  color: string;
}): string {
  const defaults = { width: input.width, height: input.height, depth: input.depth, color: input.color };
  const parameters = [
    { id: 'width', label: '宽度(m)', type: 'number', default: input.width, min: 0.1, max: 120, step: 0.1, group: '体量' },
    { id: 'height', label: '高度(m)', type: 'number', default: input.height, min: 0.1, max: 80, step: 0.1, group: '体量' },
    { id: 'depth', label: '深度(m)', type: 'number', default: input.depth, min: 0.1, max: 120, step: 0.1, group: '体量' },
    { id: 'color', label: '颜色', type: 'color', default: input.color, group: '外观' },
  ];
  const parts = [{ id: 'block-body', name: '主体', collisionPolicy: 'required' }];
  return `// 参数化基础体块（WorldWeave 全局 AI 内置生成器；本地坐标：宽 X、高 +Y、深 Z，底面 y=0，中心在原点）
const DEFAULTS = ${JSON.stringify(defaults)};

export const modelParameters = ${JSON.stringify(parameters, null, 2)};
export const modelParts = ${JSON.stringify(parts, null, 2)};
export const environmentBindings = [];
export const modelCapabilityManifest = {
  version: 1,
  parameters: modelParameters,
  capabilities: { spatial: { colliders: [] } },
};

function clampValue(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function readColor(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text : fallback;
}

export function createModel(THREE, params = {}) {
  const p = params && typeof params === 'object' ? params : {};
  const width = clampValue(p.width, DEFAULTS.width, 0.1, 120);
  const height = clampValue(p.height, DEFAULTS.height, 0.1, 80);
  const depth = clampValue(p.depth, DEFAULTS.depth, 0.1, 120);
  const color = readColor(p.color, DEFAULTS.color);
  const root = new THREE.Group();
  root.name = '基础体块';
  root.userData = { ...(root.userData || {}), assetName: '基础体块', collisionPolicy: 'none' };
  const body = new THREE.Group();
  body.name = '主体';
  body.userData = { ...(body.userData || {}), componentId: 'block-body', collisionPolicy: 'required' };
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, height, depth),
    new THREE.MeshStandardMaterial({ color, roughness: 0.86, metalness: 0.02 }),
  );
  mesh.name = '体块';
  mesh.position.set(0, height / 2, 0);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  body.add(mesh);
  root.add(body);
  modelCapabilityManifest.capabilities.spatial.colliders = [{
    id: 'block-collider',
    targetPartId: 'block-body',
    shape: 'box',
    center: { x: 0, y: height / 2, z: 0 },
    size: { x: width, y: height, z: depth },
    blocksMovement: true,
    enabled: true,
  }];
  return root;
}
`;
}

const PARAMETRIC_GENERATORS: Record<string, ParametricGeneratorDefinition> = {
  wall: {
    name: 'wall',
    label: '围墙墙段',
    description: '规则围墙墙段生成器：支持长度/高度/厚度/颜色/基座/压顶/端柱/门洞；长度沿局部 X 轴，底面 y=0。',
    category: 'wall',
    typeLabel: '围墙',
    build: ({ params, name }) => {
      const length = clampNumber(params.length ?? params.segmentLength, 6, 1, 60);
      const height = clampNumber(params.height, 2.6, 0.3, 12);
      const thickness = clampNumber(params.thickness, 0.36, 0.08, 2);
      const color = readColor(params.color, '#c9bfa8');
      const trimColor = readColor(params.trimColor ?? params.baseColor, '#a89e8a');
      const capColor = readColor(params.capColor ?? params.topColor, '#8f8572');
      const baseHeight = clampNumber(params.baseHeight, 0.35, 0, Math.min(2, height * 0.5));
      const pillars = readBoolean(params.pillars, true);
      const pillarWidth = clampNumber(params.pillarWidth, 0.5, 0.2, 1.5);
      const doorwayWidth = clampNumber(params.doorwayWidth ?? params.gateWidth, 0, 0, length * 0.8);
      const doorwayHeight = clampNumber(params.doorwayHeight ?? params.gateHeight, Math.min(height - 0.2, 2.4), 0, Math.max(0, height - 0.2));
      const resolved = { length, height, thickness, color, trimColor, capColor, baseHeight, pillars, pillarWidth, doorwayWidth, doorwayHeight };
      const sourceCode = buildWallSource(resolved);
      const parameterValues = { ...resolved };
      const parameterDefinitions = [
        { id: 'length', label: '墙段长度(m)', type: 'number', default: length, min: 1, max: 60, step: 0.1, group: '体量' },
        { id: 'height', label: '墙体高度(m)', type: 'number', default: height, min: 0.3, max: 12, step: 0.1, group: '体量' },
        { id: 'thickness', label: '墙体厚度(m)', type: 'number', default: thickness, min: 0.08, max: 2, step: 0.02, group: '体量' },
        { id: 'color', label: '墙体颜色', type: 'color', default: color, group: '外观' },
        { id: 'trimColor', label: '基座颜色', type: 'color', default: trimColor, group: '外观' },
        { id: 'capColor', label: '压顶颜色', type: 'color', default: capColor, group: '外观' },
        { id: 'baseHeight', label: '基座高度(m)', type: 'number', default: baseHeight, min: 0, max: 2, step: 0.05, group: '体量' },
        { id: 'pillars', label: '两端立柱', type: 'boolean', default: pillars, group: '细节' },
        { id: 'pillarWidth', label: '立柱宽度(m)', type: 'number', default: pillarWidth, min: 0.2, max: 1.5, step: 0.05, group: '细节' },
        { id: 'doorwayWidth', label: '门洞宽度(m)', type: 'number', default: doorwayWidth, min: 0, max: Math.max(0, length * 0.8), step: 0.1, group: '门洞' },
        { id: 'doorwayHeight', label: '门洞高度(m)', type: 'number', default: doorwayHeight, min: 0, max: Math.max(0, height - 0.2), step: 0.1, group: '门洞' },
      ];
      return {
        sourceCode,
        parameters: parameterDefinitions,
        parameterValues,
        dimensions: { width: length, height, depth: thickness },
        description: `参数化围墙墙段：长 ${formatNumber(length)}m、高 ${formatNumber(height)}m、厚 ${formatNumber(thickness)}m${doorwayWidth > 0.05 ? `、门洞宽 ${formatNumber(doorwayWidth)}m` : ''}${name ? `（${name}）` : ''}`,
      };
    },
  },
  block: {
    name: 'block',
    label: '基础体块',
    description: '通用长方体块：支持宽/高/深/颜色，可用于基座、门柱、路障等规则体块。',
    category: 'custom',
    typeLabel: '基础体块',
    build: ({ params, name }) => {
      const width = clampNumber(params.width, 2, 0.1, 120);
      const height = clampNumber(params.height, 1, 0.1, 80);
      const depth = clampNumber(params.depth, 2, 0.1, 120);
      const color = readColor(params.color, '#b9b2a4');
      const sourceCode = buildBlockSource({ width, height, depth, color });
      return {
        sourceCode,
        parameters: [
          { id: 'width', label: '宽度(m)', type: 'number', default: width, min: 0.1, max: 120, step: 0.1, group: '体量' },
          { id: 'height', label: '高度(m)', type: 'number', default: height, min: 0.1, max: 80, step: 0.1, group: '体量' },
          { id: 'depth', label: '深度(m)', type: 'number', default: depth, min: 0.1, max: 120, step: 0.1, group: '体量' },
          { id: 'color', label: '颜色', type: 'color', default: color, group: '外观' },
        ],
        parameterValues: { width, height, depth, color },
        dimensions: { width, height, depth },
        description: `参数化基础体块：宽 ${formatNumber(width)}m、高 ${formatNumber(height)}m、深 ${formatNumber(depth)}m${name ? `（${name}）` : ''}`,
      };
    },
  },
};

export function listParametricGenerators(): Array<{ name: string; label: string; description: string; category: string; typeLabel: string }> {
  return Object.values(PARAMETRIC_GENERATORS).map((item) => ({
    name: item.name,
    label: item.label,
    description: item.description,
    category: item.category,
    typeLabel: item.typeLabel,
  }));
}

export function isParametricGenerator(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(PARAMETRIC_GENERATORS, String(name || '').trim());
}

/** 将 AI/参数映射为规范化的参数对象（未知字段忽略，数值在安全范围内截断）。 */
export function sanitizeParametricGeneratorParams(generatorInput: string, paramsInput: unknown): Record<string, any> {
  const generator = String(generatorInput || '').trim() || 'wall';
  if (!isParametricGenerator(generator)) {
    throw new Error('未知的参数化生成器：' + generator + '（可用：' + listParametricGenerators().map((item) => item.name).join('、') + '；也可使用 mode="ai" 或 mode="procedural" 自由生成任意模型资产）');
  }
  const raw = isPlainObject(paramsInput) ? paramsInput : {};
  if (generator === 'wall') {
    return {
      length: clampNumber(raw.length ?? raw.segmentLength, 6, 1, 60),
      height: clampNumber(raw.height, 2.6, 0.3, 12),
      thickness: clampNumber(raw.thickness, 0.36, 0.08, 2),
      color: readColor(raw.color, '#c9bfa8'),
      trimColor: readColor(raw.trimColor ?? raw.baseColor, '#a89e8a'),
      capColor: readColor(raw.capColor ?? raw.topColor, '#8f8572'),
      baseHeight: clampNumber(raw.baseHeight, 0.35, 0, 2),
      pillars: readBoolean(raw.pillars, true),
      pillarWidth: clampNumber(raw.pillarWidth, 0.5, 0.2, 1.5),
      doorwayWidth: clampNumber(raw.doorwayWidth ?? raw.gateWidth, 0, 0, 48),
      doorwayHeight: clampNumber(raw.doorwayHeight ?? raw.gateHeight, 2.4, 0, 10),
    };
  }
  return {
    width: clampNumber(raw.width, 2, 0.1, 120),
    height: clampNumber(raw.height, 1, 0.1, 80),
    depth: clampNumber(raw.depth, 2, 0.1, 120),
    color: readColor(raw.color, '#b9b2a4'),
  };
}

/** 构建参数化模型资产描述（源码已通过参数范围截断，可直接进入静态校验/入库）。 */
export function buildParametricProceduralAsset(input: {
  generator?: string;
  params?: unknown;
  name?: string;
}): ParametricAssetBuildResult {
  const generator = String(input?.generator || 'wall').trim() || 'wall';
  const definition = PARAMETRIC_GENERATORS[generator];
  if (!definition) {
    throw new Error('未知的参数化生成器：' + generator + '（可用：' + Object.keys(PARAMETRIC_GENERATORS).join('、') + '）');
  }
  const params = sanitizeParametricGeneratorParams(generator, input?.params);
  const name = typeof input?.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 100) : definition.label;
  const built = definition.build({ params, name });
  const config = {
    protocol: 'threejs-procedural-v1',
    generator: 'global-assistant-parametric:' + generator,
    objectType: definition.typeLabel,
    visualStyle: 'stylized',
    prompt: built.description,
    generatedAt: new Date().toISOString(),
  };
  return {
    generator,
    sourceCode: built.sourceCode,
    parameters: built.parameters,
    parameterValues: built.parameterValues,
    config,
    dimensions: built.dimensions,
    metadata: {
      name,
      title: name,
      category: definition.category,
      typeLabel: definition.typeLabel,
      objectType: definition.typeLabel,
      assetKind: 'procedural',
      source: 'parametric',
      generator,
      description: built.description,
      dimensions: built.dimensions,
      tags: ['global-assistant', 'parametric', generator],
    },
  };
}
