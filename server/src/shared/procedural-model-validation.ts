/**
 * Fail-closed static validation for generated procedural Three.js module source
 * and its accompanying metadata (parameters, parts, capability manifest).
 *
 * Generated code is never executed on the server; these checks only catch
 * structural contract violations before the browser Worker runs the source.
 */
import { normalizeProceduralBlueprint } from './procedural-model-blueprint';

export type ProceduralStageName = 'blockout' | 'structure' | 'material' | 'final' | 'edit';

const MAX_SOURCE_LENGTH = 120000;
const ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const PART_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const ALLOWED_PARAMETER_TYPES = new Set(['number', 'color', 'boolean', 'select', 'text']);

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Scan JS source once and produce two masked views:
 * - code: comments and string/template literals replaced with spaces (keeps newlines)
 * - withoutComments: comments replaced with spaces, string literals preserved
 */
export function maskProceduralSource(source: string): { code: string; withoutComments: string } {
  let code = '';
  let withoutComments = '';
  let index = 0;
  const length = source.length;
  const pushMasked = (char: string) => {
    const replacement = char === '\n' ? '\n' : ' ';
    code += replacement;
    withoutComments += replacement;
  };
  while (index < length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === '/' && next === '/') {
      while (index < length && source[index] !== '\n') {
        pushMasked(source[index]);
        index += 1;
      }
      continue;
    }
    if (char === '/' && next === '*') {
      pushMasked(source[index]);
      pushMasked(source[index + 1]);
      index += 2;
      while (index < length && !(source[index] === '*' && source[index + 1] === '/')) {
        pushMasked(source[index]);
        index += 1;
      }
      if (index < length) {
        pushMasked(source[index]);
        pushMasked(source[index + 1]);
        index += 2;
      }
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      const quote = char;
      code += ' ';
      withoutComments += quote;
      index += 1;
      while (index < length) {
        const current = source[index];
        if (current === '\\' && index + 1 < length) {
          code += '  ';
          withoutComments += current + source[index + 1];
          index += 2;
          continue;
        }
        if (current === quote) {
          code += ' ';
          withoutComments += quote;
          index += 1;
          break;
        }
        code += current === '\n' ? '\n' : ' ';
        withoutComments += current;
        index += 1;
      }
      continue;
    }
    code += char;
    withoutComments += char;
    index += 1;
  }
  return { code, withoutComments };
}

function stripExportsForCompile(source: string): string {
  return source
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|class|const|let|var)\b)/g, '')
    .replace(/\bexport\s+default\s+(?=(?:async\s+)?(?:function|class)\b)/g, '')
    .replace(/\bexport\s*\{[^}]*\}\s*;?/g, '');
}

const BANNED_API_RULES: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /\bimport\s*\(/, message: '源码包含动态 import()，契约要求自包含、无外部依赖' },
  { pattern: /\b(?:window|document|globalThis)\b/, message: '源码访问了浏览器全局对象（window/document/globalThis）' },
  { pattern: /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts)\b/, message: '源码访问了网络 API（fetch/XMLHttpRequest/WebSocket）' },
  { pattern: /\b(?:localStorage|sessionStorage|indexedDB|caches)\b/, message: '源码访问了浏览器存储 API' },
  { pattern: /\b(?:process|require|Buffer)\b/, message: '源码访问了 Node API（process/require/Buffer）' },
  { pattern: /\b(?:eval|Function)\b/, message: '源码使用了 eval 或 Function 构造函数' },
  { pattern: /\b(?:requestAnimationFrame|setInterval)\b/, message: '源码启动了动画或定时器循环，宿主拥有唯一渲染循环' },
  { pattern: /\bWebGLRenderer\b/, message: '源码创建了 WebGLRenderer，渲染器由宿主拥有' },
  { pattern: /\bTHREE\.Scene\b|\bnew\s+Scene\b/, message: '源码创建了 THREE.Scene，宿主拥有场景环境' },
  { pattern: /\b(?:AmbientLight|HemisphereLight|DirectionalLight)\b/, message: '源码创建了场景级全局光源（AmbientLight/HemisphereLight/DirectionalLight）' },
  { pattern: /\b(?:CanvasTexture|HTMLCanvasElement)\b|\bcreateElement\s*\(\s*['"]canvas['"]\s*\)/, message: '源码依赖 Canvas 贴图或 DOM canvas，隔离 Worker 不可用' },
];

/** Return all static contract violations found in generated source. */
export function describeProceduralSourceProblems(sourceInput: unknown): string[] {
  if (typeof sourceInput !== 'string' || !sourceInput.trim()) return ['源码为空'];
  const source = sourceInput.trim();
  const problems: string[] = [];
  if (source.length > MAX_SOURCE_LENGTH) problems.push('程序化模型源码超过 120 KB');
  const masked = maskProceduralSource(source);
  const { code, withoutComments } = masked;
  if (/^\s*import\s/m.test(withoutComments) || /\bimport\s+[^;\n]*\s+from\s*['"]/.test(withoutComments)) {
    problems.push('源码包含 import 语句，契约要求自包含、无外部依赖');
  }
  if (!/export\s+function\s+createModel\s*\(\s*THREE(?:\s*,[^)]*)?\)/.test(withoutComments)) {
    problems.push('缺少 export function createModel(THREE, params = {}, kit = {}) 工厂签名');
  }
  if (!/\breturn\s+[A-Za-z_$][\w$]*\s*;?/.test(code)) {
    problems.push('缺少返回 THREE.Group 的 return 语句');
  }
  for (const rule of BANNED_API_RULES) {
    const match = code.match(rule.pattern);
    if (match) {
      if (!problems.some(item => item.includes(rule.message))) {
        problems.push(rule.message + '：' + match[0]);
      }
    }
  }
  try {
    const parseable = stripExportsForCompile(withoutComments);
    // Compile-only syntax check: the body is never invoked.
    // eslint-disable-next-line no-new-func
    new Function(parseable);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    problems.push('JavaScript 语法错误：' + message.slice(0, 160));
  }
  return problems;
}

/** Backwards-compatible single-problem helper. */
export function describeProceduralSourceProblem(sourceInput: unknown): string | null {
  const problems = describeProceduralSourceProblems(sourceInput);
  return problems.length ? problems[0] : null;
}

function normalizeStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** Validate parameter definitions, parts list and capability manifest metadata. */
export function describeProceduralMetadataProblems(input: {
  parameters?: unknown;
  parts?: unknown;
  modelCapabilityManifest?: unknown;
  environmentBindings?: unknown;
}): string[] {
  const problems: string[] = [];
  const parameterIds = new Set<string>();
  if (Array.isArray(input.parameters) && input.parameters.length) {
    if (input.parameters.length > 100) problems.push('参数定义超过 100 项');
    input.parameters.slice(0, 101).forEach((parameter: any, index: number) => {
      const label = '参数 #' + (index + 1);
      if (!isRecord(parameter)) {
        problems.push(label + ' 必须是对象');
        return;
      }
      const id = typeof parameter.id === 'string' ? parameter.id : '';
      if (!ID_PATTERN.test(id)) {
        problems.push(label + ' id 无效：' + String(parameter.id));
      } else if (parameterIds.has(id)) {
        problems.push('参数 id 重复：' + id);
      } else {
        parameterIds.add(id);
      }
      if (!ALLOWED_PARAMETER_TYPES.has(parameter.type)) {
        problems.push('参数类型无效：' + (id || label));
        return;
      }
      if (parameter.type === 'number') {
        if (parameter.min !== undefined && (typeof parameter.min !== 'number' || !Number.isFinite(parameter.min))) {
          problems.push('数值参数 min 无效：' + id);
        }
        if (parameter.max !== undefined && (typeof parameter.max !== 'number' || !Number.isFinite(parameter.max))) {
          problems.push('数值参数 max 无效：' + id);
        }
        if (typeof parameter.min === 'number' && typeof parameter.max === 'number' && parameter.min > parameter.max) {
          problems.push('数值参数 min 大于 max：' + id);
        }
        if (parameter.default !== undefined) {
          if (typeof parameter.default !== 'number' || !Number.isFinite(parameter.default)) {
            problems.push('数值参数 default 无效：' + id);
          } else {
            if (typeof parameter.min === 'number' && parameter.default < parameter.min) problems.push('数值参数 default 小于 min：' + id);
            if (typeof parameter.max === 'number' && parameter.default > parameter.max) problems.push('数值参数 default 大于 max：' + id);
          }
        }
      } else if (parameter.type === 'color') {
        if (parameter.default !== undefined && (typeof parameter.default !== 'string' || !COLOR_PATTERN.test(parameter.default))) {
          problems.push('颜色参数 default 必须是 #rrggbb：' + id);
        }
      } else if (parameter.type === 'boolean') {
        if (parameter.default !== undefined && typeof parameter.default !== 'boolean') {
          problems.push('布尔参数 default 必须是布尔值：' + id);
        }
      } else if (parameter.type === 'select') {
        const options = Array.isArray(parameter.options) ? parameter.options : null;
        if (!options || !options.length) problems.push('选择参数缺少 options：' + id);
        else if (parameter.default !== undefined) {
          const values = options.map((option: any) => (isRecord(option) ? option.value : option));
          if (!values.includes(parameter.default)) problems.push('选择参数 default 不在 options 中：' + id);
        }
      } else if (parameter.type === 'text') {
        if (parameter.default !== undefined && typeof parameter.default !== 'string') {
          problems.push('文本参数 default 必须是字符串：' + id);
        }
      }
    });
  }

  const partIds = new Set<string>();
  const partParentById = new Map<string, string>();
  if (Array.isArray(input.parts) && input.parts.length) {
    if (input.parts.length > 300) problems.push('部件列表超过 300 项');
    input.parts.slice(0, 301).forEach((part: any, index: number) => {
      const label = '部件 #' + (index + 1);
      if (!isRecord(part)) {
        problems.push(label + ' 必须是对象');
        return;
      }
      const id = typeof part.id === 'string' ? part.id.trim() : '';
      if (!PART_ID_PATTERN.test(id)) {
        problems.push(label + ' id 无效：' + String(part.id));
      } else if (partIds.has(id)) {
        problems.push('部件 id 重复：' + id);
      } else {
        partIds.add(id);
        if (typeof part.parentId === 'string' && part.parentId.trim()) {
          partParentById.set(id, part.parentId.trim());
        }
      }
    });
    for (const [id, parentId] of partParentById) {
      if (parentId === id) problems.push('部件不能以自身为父节点：' + id);
      else if (!partIds.has(parentId)) problems.push('部件父节点不存在：' + id + ' -> ' + parentId);
    }
  }
  const hasPartCatalog = partIds.size > 0;
  const assertTargetPart = (target: unknown, label: string) => {
    const id = typeof target === 'string' ? target.trim() : '';
    if (!id) {
      problems.push(label + ' 缺少 targetPartId');
      return;
    }
    if (hasPartCatalog && !partIds.has(id)) {
      problems.push(label + ' 引用了不存在的部件：' + id);
    }
  };

  const manifest = input.modelCapabilityManifest;
  if (manifest !== undefined && manifest !== null) {
    if (!isRecord(manifest)) {
      problems.push('modelCapabilityManifest 必须是对象');
    } else {
      if (manifest.version !== undefined && (!Number.isInteger(manifest.version) || manifest.version < 1)) {
        problems.push('modelCapabilityManifest.version 必须是正整数');
      }
      if (manifest.capabilities !== undefined && !isRecord(manifest.capabilities)) {
        problems.push('modelCapabilityManifest.capabilities 必须是对象');
      } else if (isRecord(manifest.capabilities)) {
        const capabilities = manifest.capabilities;
        const colliders = capabilities.spatial?.colliders;
        if (colliders !== undefined) {
          if (!Array.isArray(colliders)) {
            problems.push('spatial.colliders 必须是数组');
          } else {
            const colliderIds = new Set<string>();
            colliders.forEach((collider: any, index: number) => {
              const label = '碰撞体 #' + (index + 1);
              if (!isRecord(collider)) {
                problems.push(label + ' 必须是对象');
                return;
              }
              const id = typeof collider.id === 'string' ? collider.id.trim() : '';
              if (!id) problems.push(label + ' 缺少 id');
              else if (colliderIds.has(id)) problems.push('碰撞体 id 重复：' + id);
              else colliderIds.add(id);
              assertTargetPart(collider.targetPartId, '碰撞体 ' + (id || label));
              if (collider.shape !== undefined && collider.shape !== 'box' && collider.shape !== 'mesh') {
                problems.push('碰撞体形状不支持：' + (id || label));
              }
              if (collider.shape === 'box') {
                for (const field of ['center', 'size']) {
                  if (collider[field] === undefined) continue;
                  if (!isRecord(collider[field])
                    || !['x', 'y', 'z'].every(axis => typeof collider[field][axis] === 'number' && Number.isFinite(collider[field][axis]))) {
                    problems.push('box 碰撞体 ' + field + ' 无效：' + (id || label));
                  }
                }
                if (isRecord(collider.size) && ['x', 'y', 'z'].some(axis => Number(collider.size[axis]) <= 0)) {
                  problems.push('box 碰撞体尺寸必须为正：' + (id || label));
                }
              }
              if (collider.enabled !== undefined && typeof collider.enabled !== 'boolean') {
                problems.push('碰撞体 enabled 必须是布尔值：' + (id || label));
              }
              if (collider.blocksMovement !== undefined && typeof collider.blocksMovement !== 'boolean') {
                problems.push('碰撞体 blocksMovement 必须是布尔值：' + (id || label));
              }
            });
          }
        }
        const validateTargetList = (list: unknown, label: string) => {
          if (list === undefined) return;
          if (!Array.isArray(list)) {
            problems.push(label + ' 必须是数组');
            return;
          }
          list.forEach((item: any, index: number) => {
            if (!isRecord(item)) {
              problems.push(label + ' #' + (index + 1) + ' 必须是对象');
              return;
            }
            assertTargetPart(item.targetPartId, label + ' #' + (index + 1));
          });
        };
        validateTargetList(capabilities.visual?.animations, '视觉动画声明');
        validateTargetList(capabilities.spatial?.surfaces, '可站立表面声明');
        validateTargetList(capabilities.interior?.entryPoints, '室内入口声明');
        const environmentList = capabilities.environmentBindings;
        if (environmentList !== undefined && environmentList !== null) {
          if (!Array.isArray(environmentList)) {
            problems.push('capabilities.environmentBindings 必须是数组');
          } else {
            environmentList.forEach((binding: any, index: number) => {
              if (!isRecord(binding)) {
                problems.push('环境绑定 #' + (index + 1) + ' 必须是对象');
                return;
              }
              assertTargetPart(binding.targetPartId, '环境绑定 #' + (index + 1));
              if (binding.variable !== undefined && typeof binding.variable !== 'string') {
                problems.push('环境绑定 variable 必须是字符串');
              }
              if (binding.property !== undefined && typeof binding.property !== 'string') {
                problems.push('环境绑定 property 必须是字符串');
              }
            });
          }
        }
      }
    }
  }
  const environmentBindings = input.environmentBindings;
  if (Array.isArray(environmentBindings)) {
    environmentBindings.forEach((binding: any, index: number) => {
      if (!isRecord(binding)) {
        problems.push('environmentBindings #' + (index + 1) + ' 必须是对象');
        return;
      }
      assertTargetPart(binding.targetPartId, 'environmentBindings #' + (index + 1));
    });
  } else if (environmentBindings !== undefined && environmentBindings !== null) {
    problems.push('environmentBindings 必须是数组');
  }
  return problems;
}

/**
 * Stage or edit gate: static source + metadata + part identity stability +
 * blueprint part existence. Returns [] when the candidate is acceptable.
 */
export function describeProceduralStageProblems(input: {
  stage?: ProceduralStageName | string;
  source: unknown;
  parameters?: unknown;
  parts?: unknown;
  modelCapabilityManifest?: unknown;
  environmentBindings?: unknown;
  previousPartIds?: string[];
  blueprint?: unknown;
}): string[] {
  const problems: string[] = [];
  for (const problem of describeProceduralSourceProblems(input.source)) {
    if (!problems.includes(problem)) problems.push(problem);
  }
  for (const problem of describeProceduralMetadataProblems(input)) {
    if (!problems.includes(problem)) problems.push(problem);
  }
  const sourceText = typeof input.source === 'string' ? input.source : '';
  const sourceHasId = (id: string) => new RegExp('["\'`]' + escapeRegExp(id) + '["\'`]').test(sourceText);
  const returnedParts = Array.isArray(input.parts) ? input.parts : [];
  const returnedPartIds = new Set(returnedParts
    .map((part: any) => (isRecord(part) && typeof part.id === 'string' ? part.id.trim() : ''))
    .filter(Boolean));
  const previousIds = normalizeStringList(input.previousPartIds).map(id => id.trim()).filter(Boolean);
  if (previousIds.length && returnedPartIds.size) {
    const missing = previousIds.filter(id => !returnedPartIds.has(id));
    if (missing.length) {
      problems.push('阶段修改丢失或重命名了已有部件 ID：' + missing.slice(0, 8).join('、'));
    }
  }
  const stage = typeof input.stage === 'string' ? input.stage : '';
  const blueprint = input.blueprint ? normalizeProceduralBlueprint(input.blueprint) : null;
  if (blueprint && stage !== 'blockout') {
    const missing: string[] = [];
    for (const part of blueprint.parts) {
      if (!sourceHasId(part.id)) missing.push(part.id);
    }
    if (missing.length) {
      problems.push('蓝图中的部件在生成结果中缺失（需要稳定 componentId）：' + missing.slice(0, 10).join('、'));
    }
  }
  return problems;
}

export type ProceduralParameterUpdateResult = {
  updates: Record<string, unknown>;
  problems: string[];
};

/** Validate lightweight parameter-only updates against current parameter definitions. */
export function validateProceduralParameterUpdates(
  raw: unknown,
  definitionsInput: unknown,
): ProceduralParameterUpdateResult {
  const problems: string[] = [];
  const updates: Record<string, unknown> = {};
  if (raw === undefined || raw === null) return { updates, problems };
  if (!isRecord(raw)) return { updates, problems: ['parameterUpdates 必须是对象'] };
  const definitions = Array.isArray(definitionsInput) ? definitionsInput : [];
  const byId = new Map<string, any>();
  for (const definition of definitions) {
    if (isRecord(definition) && typeof definition.id === 'string') byId.set(definition.id, definition);
  }
  const keys = Object.keys(raw);
  if (keys.length > 30) problems.push('parameterUpdates 超过 30 项');
  for (const id of keys.slice(0, 31)) {
    const definition = byId.get(id);
    if (!definition) {
      problems.push('parameterUpdates 引用了不存在的参数：' + id);
      continue;
    }
    const value = raw[id];
    if (definition.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        problems.push('参数 ' + id + ' 需要数值');
        continue;
      }
      if (typeof definition.min === 'number' && value < definition.min) {
        problems.push('参数 ' + id + ' 小于最小值 ' + definition.min);
        continue;
      }
      if (typeof definition.max === 'number' && value > definition.max) {
        problems.push('参数 ' + id + ' 大于最大值 ' + definition.max);
        continue;
      }
    } else if (definition.type === 'color') {
      if (typeof value !== 'string' || !COLOR_PATTERN.test(value)) {
        problems.push('参数 ' + id + ' 需要 #rrggbb 颜色');
        continue;
      }
    } else if (definition.type === 'boolean') {
      if (typeof value !== 'boolean') {
        problems.push('参数 ' + id + ' 需要布尔值');
        continue;
      }
    } else if (definition.type === 'select') {
      const options = Array.isArray(definition.options) ? definition.options : [];
      const values = options.map((option: any) => (isRecord(option) ? option.value : option));
      if (!values.includes(value)) {
        problems.push('参数 ' + id + ' 的值不在可选项中');
        continue;
      }
    } else if (definition.type === 'text') {
      if (typeof value !== 'string' || value.length > 500) {
        problems.push('参数 ' + id + ' 需要不超过 500 字的文本');
        continue;
      }
    }
    updates[id] = value;
  }
  return { updates, problems };
}
