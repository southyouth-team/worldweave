/**
 * 全局 AI 管理助手：开放、可扩展的动作/工具框架与规范校验。
 *
 * 设计原则（规范治理而不是能力禁令）：
 * - 动作类型来自可扩展注册表（SCENE_ASSISTANT_ACTION_DEFS）；新增动作只需注册定义与
 *   前后端执行器即可，不需要修改规划/校验主流程；
 * - AI 返回未注册动作时不会被静默丢弃：动作保留在计划里并标记 supported=false，
 *   同时给出明确的能力说明；执行时按失败明示；
 * - 对已知动作做「规范校验」：字段类型、数值有限性、坐标范围、数量/实例上限、目标/资产
 *   引用必须来自当前场景清单、本次 create_asset 输出或资产目录；不合法动作进入 rejected
 *   并在 warnings 中说明，不产生半成品计划；
 * - 所有场景对象统一可操作（参考要素/树/资产实例/程序化模型/GLB/序列化模型），不再有
 *   只读对象白名单；是否支持源码修改等能力由对象清单中的 procedural / kind 字段表达。
 */
import { isParametricGenerator, listParametricGenerators, sanitizeParametricGeneratorParams } from './scene-assistant.generators';

export const SCENE_ASSISTANT_LIMITS = Object.freeze({
  maxSceneObjects: 500,
  maxQueryResultObjects: 120,
  maxQueriesPerPlan: 4,
  maxActions: 40,
  /** 单条动作最多影响/创建的实例数（超过需拆分动作，避免卡死页面）。 */
  maxInstancesPerAction: 500,
  /** 单次计划最多创建/操作的实例总数。 */
  maxTotalInstancesPerPlan: 1500,
  maxTargetIdsPerAction: 500,
  maxPlacements: 500,
  maxPathPoints: 200,
  maxPaths: 12,
  maxStringLength: 4000,
  maxReasonLength: 300,
  maxSummaryLength: 300,
  maxIdLength: 160,
  maxAssetIdLength: 96,
  maxSourceCodeLength: 120000,
  maxImageDataUrlLength: 14 * 1024 * 1024,
  defaultPathSpacing: 6,
  boundsMarginMeters: 250,
  maxAbsoluteCoordinate: 10000,
});

export const ACTION_ALIASES: Record<string, string> = {
  modify: 'modify_model',
  edit_model: 'modify_model',
  edit_source: 'modify_model',
  create: 'create_asset',
  generate_asset: 'create_asset',
  generate_model: 'create_asset',
  place: 'place_instances',
  place_asset: 'place_instances',
  instantiate: 'place_instances',
  place_instances_along_path: 'place_instances',
  duplicate: 'duplicate_instances',
  copy_instances: 'duplicate_instances',
  copy_asset_instances: 'duplicate_instances',
  transform: 'transform_instances',
  move_instances: 'transform_instances',
  delete: 'delete_instances',
  remove_instances: 'delete_instances',
  remove: 'delete_instances',
  override_instance: 'set_instance_override',
  update_instance: 'set_instance_override',
  set_override: 'set_instance_override',
  query: 'query_scene',
  inspect_scene: 'query_scene',
};

export interface SceneAssistantActionDef {
  name: string;
  label: string;
  clientSide: boolean;
  description: string;
  params: string;
  example: string;
}

export const SCENE_ASSISTANT_ACTION_DEFS: readonly SceneAssistantActionDef[] = Object.freeze([
  {
    name: 'query_scene',
    label: '查询场景',
    clientSide: false,
    description: '在规划阶段按条件查询场景对象（返回统一字段的实例清单，最多 120 个）；用于按需获取树/建筑等对象的精确 ID 或范围，避免一次传输全量清单。',
    params: '{ query: { ids?, categories?|category?, kinds?|kind?, assetIds?|assetId?, search?, within?: {minX,maxX,minZ,maxZ}, near?: {x,z,radius}, limit?: 1..120 } }；或作为 action 给出（服务端会转换为 queries 交给编辑台解析后重新规划）',
    example: '{"id":"q1","action":"query_scene","params":{"query":{"category":"tree","assetId":"sma_...","limit":40}}}',
  },
  {
    name: 'create_asset',
    label: '生成模型资产',
    clientSide: false,
    description: '生成并入库一个新模型资产到全局模型资产库（内容寻址、去重、不可变）。支持 AI 自由生成任意程序化模型（文字/参考图）、直接提交自包含程序化源码、使用内置参数化生成器（墙段/体块等快速后备）或复用已有资产。资产是共享本体，后续用 place_instances 批量实例化。',
    params: '{ mode?: "ai"|"parametric"|"procedural"|"existing", name?: string, prompt?: string, objectType?: string, visualStyle?: string, imageDataUrl?: dataURL, generator?: "wall"|"block", parameters?: object, sourceCode?: string, assetId?: string }',
    example: '{"id":"wall-asset","action":"create_asset","params":{"mode":"parametric","name":"校园围墙墙段","generator":"wall","parameters":{"length":6,"height":2.5,"thickness":0.36,"color":"#c9bfa8","pillars":true}}}',
  },
  {
    name: 'place_instances',
    label: '批量放置实例',
    clientSide: true,
    description: '引用模型资产（现有 assetId 或前面 create_asset 的动作 id）批量创建实例。支持显式 placements 或沿路径等距排布 paths/path；路径排布默认按切线自动旋转（模型局部 +X 沿路径方向），offset 沿法线 n=(-dz,dx) 偏移。',
    params: '{ assetId: string(资产ID或create_asset动作id), placements?: [{position:{x,y,z},rotation?:{x,y,z}|rotY,scale?}], paths?: [{points:[{x,z}],spacing?,offset?,rotationY?,align?:"tangent"|"fixed",startOffset?,endOffset?,closed?,count?,y?,scale?}], path?: 同 paths 单项, positions?: [{x,z,rotY?}], namePrefix?, y?, scale?, rotationY? }',
    example: '{"action":"place_instances","target":{"assetId":"wall-asset"},"params":{"paths":[{"points":[{"x":-380,"z":-400},{"x":380,"z":-400}],"spacing":6,"offset":-5}],"namePrefix":"围墙墙段"}}',
  },
  {
    name: 'duplicate_instances',
    label: '复制实例',
    clientSide: true,
    description: '复制现有场景实例（保持引用同一共享资产，不复制资产本体；新实例拥有独立变换与实例覆盖）。可指定 copies/offset 步进/count，或沿 paths 排布副本。',
    params: '{ copies?: [{offset?:{x,y,z},position?:{x,y,z},rotation?|rotY?,rotYDelta?,scale?,scaleFactor?}], paths?/path?, count?: number, offset?: {x,y,z}, rotYDelta?, scaleFactor?, nameSuffix? }；target.ids 或 target.fromAction 指定源实例',
    example: '{"action":"duplicate_instances","target":{"ids":["ref_building-1"]},"params":{"count":3,"offset":{"x":12,"y":0,"z":0}}}',
  },
  {
    name: 'transform_instances',
    label: '变换实例',
    clientSide: true,
    description: '修改现有实例/模型（资产实例、参考要素、程序化模型、GLB、序列化模型均可）的位置/旋转/缩放；支持绝对变换、相对偏移、或按路径对齐（paths 展开数量需与目标数量一致）。走引擎 setSandboxModelTransform，同步空间/碰撞/可行走/树批渲染。',
    params: '{ position?:{x,y,z}, rotation?:{x,y,z}|rotY?, scale?, offset?:{x,y,z}, rotYDelta?, scaleFactor?, paths?/path? }；target.ids 或 target.fromAction',
    example: '{"action":"transform_instances","target":{"ids":["inst-1","inst-2"]},"params":{"offset":{"x":0,"y":0,"z":6},"rotYDelta":1.5708}}',
  },
  {
    name: 'delete_instances',
    label: '删除实例',
    clientSide: true,
    description: '删除指定实例（不会删除共享资产本体；可整批撤销恢复）。',
    params: '{}；target.ids 或 target.fromAction',
    example: '{"action":"delete_instances","target":{"ids":["inst-1"]},"params":{}}',
  },
  {
    name: 'modify_model',
    label: '修改程序化模型源码',
    clientSide: false,
    description: '保留原有能力：对包含程序化源码（清单 procedural=true）的模型用 AI 修改源码/部件/能力声明，走隔离 Worker 构建验收与失败回滚。资产实例/GLB 等无程序化源码对象请用 set_instance_override / transform_instances / duplicate_instances / delete_instances，或先用 create_asset 生成新模型。',
    params: '{ instruction: string, selectedPartId?: string }；target.ids 必须恰好一个且 procedural=true',
    example: '{"action":"modify_model","target":{"ids":["road-1"]},"params":{"instruction":"修复路面支撑面与碰撞声明"}}',
  },
  {
    name: 'set_instance_override',
    label: '实例外观/状态覆盖',
    clientSide: true,
    description: '为实例设置轻量实例级覆盖（不影响共享资产与其他实例）：材质/外观颜色、状态、环境覆盖、参数值。',
    params: '{ materialColor?: "#rrggbb", appearance?: {color?,crownColor?,trunkColor?,crownDarkColor?,crownLightColor?}, parameters?: object, state?: object, environmentOverrides?: object }；target.ids 或 target.fromAction',
    example: '{"action":"set_instance_override","target":{"ids":["inst-1"]},"params":{"appearance":{"crownColor":"#7fa35f"}}}',
  },
]);

const CANONICAL_ACTIONS = new Set(SCENE_ASSISTANT_ACTION_DEFS.map((item) => item.name));
const CLIENT_SIDE_ACTIONS = new Set(SCENE_ASSISTANT_ACTION_DEFS.filter((item) => item.clientSide).map((item) => item.name));
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

export interface SceneBounds2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface AssistantSceneObjectMeta {
  id: string;
  name?: string;
  category?: string;
  kind?: string;
  assetId?: string;
  procedural?: boolean;
  [key: string]: any;
}

export interface AssistantActionContext {
  knownObjects: Map<string, AssistantSceneObjectMeta>;
  knownAssets: Set<string>;
  sceneBounds: SceneBounds2D | null;
  maxActions?: number;
  maxTotalInstances?: number;
  maxInstancesPerAction?: number;
}

export interface NormalizedPlacement {
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number };
  scale: { x: number; y: number; z: number };
}

export interface NormalizedPathSpec {
  points: Array<{ x: number; z: number }>;
  spacing: number;
  offset: number;
  rotationY: number;
  align: 'tangent' | 'fixed';
  startOffset: number;
  endOffset: number;
  closed: boolean;
  count: number | null;
  y: number | null;
  scale: { x: number; y: number; z: number } | null;
}

export interface AssistantOperation {
  id: string;
  action: string;
  type: string;
  target: { ids: string[]; assetId?: string; fromAction?: string };
  params: Record<string, any>;
  reason: string;
  summary: string;
  supported: boolean;
  error?: string;
  estimatedInstances: number;
  /** 兼容旧 UI/旧执行器字段（modify 操作） */
  targetId?: string;
  targetIds?: string[];
  targetName?: string;
  instruction?: string;
  assetId?: string;
  assetRef?: string;
  sourceMeta?: Array<{ id: string; name: string }>;
  [key: string]: any;
}

export interface RejectedAction {
  index: number;
  action: string;
  errors: string[];
}

export interface NormalizedActionsResult {
  operations: AssistantOperation[];
  rejected: RejectedAction[];
  warnings: string[];
  totalInstances: number;
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function finiteNumber(value: unknown): number | null {
  const number = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() ? Number(value) : NaN);
  return Number.isFinite(number) ? number : null;
}

function requireFinite(value: unknown, label: string): number {
  const number = finiteNumber(value);
  if (number === null) throw new Error(label + ' 必须是有限数值');
  return number;
}

function requireRange(value: unknown, label: string, min: number, max: number): number {
  const number = requireFinite(value, label);
  if (number < min || number > max) throw new Error(label + ' 超出允许范围（' + min + ' ~ ' + max + '）');
  return number;
}

function normalizeAngleDegreesOrRadians(value: unknown): number | null {
  return finiteNumber(value);
}

function normalizeRotation(value: unknown, label: string): { x: number; y: number; z: number } {
  if (typeof value === 'number') {
    return { x: 0, y: requireAngle(value, label), z: 0 };
  }
  if (Array.isArray(value)) {
    if (value.length < 1 || value.length > 3) throw new Error(label + ' 旋转数组长度应为 1-3');
    const y = requireAngle(value.length === 1 ? value[0] : value[1], label + '.y');
    return {
      x: value.length >= 3 ? requireAngle(value[0], label + '.x') : 0,
      y,
      z: value.length >= 3 ? requireAngle(value[2], label + '.z') : 0,
    };
  }
  if (isPlainObject(value)) {
    const rotY = value.rotY ?? value.rotationY ?? value.y;
    return {
      x: value.x === undefined ? 0 : requireAngle(value.x, label + '.x'),
      y: rotY === undefined ? 0 : requireAngle(rotY, label + '.y'),
      z: value.z === undefined ? 0 : requireAngle(value.z, label + '.z'),
    };
  }
  throw new Error(label + ' 必须是数值或 {x,y,z}');
}

function requireAngle(value: unknown, label: string): number {
  const number = requireFinite(value, label);
  if (Math.abs(number) > 1000) throw new Error(label + ' 角度过大（使用弧度）');
  return number;
}

function normalizeScale(value: unknown, label: string): { x: number; y: number; z: number } {
  const check = (input: unknown, axis: string) => {
    const number = requireFinite(input, label + axis);
    if (number < 0.01 || number > 100) throw new Error(label + axis + ' 缩放必须在 0.01 ~ 100 之间');
    return number;
  };
  if (typeof value === 'number') {
    const scale = check(value, '');
    return { x: scale, y: scale, z: scale };
  }
  if (Array.isArray(value)) {
    if (value.length !== 3) throw new Error(label + ' 缩放数组必须为 3 个数值');
    return { x: check(value[0], 'x'), y: check(value[1], 'y'), z: check(value[2], 'z') };
  }
  if (isPlainObject(value)) {
    return {
      x: value.x === undefined ? 1 : check(value.x, 'x'),
      y: value.y === undefined ? 1 : check(value.y, 'y'),
      z: value.z === undefined ? 1 : check(value.z, 'z'),
    };
  }
  throw new Error(label + ' 必须是数值或 {x,y,z}');
}

function readInfiniteBounds(sceneBounds: SceneBounds2D | null): SceneBounds2D {
  if (!sceneBounds) {
    const limit = SCENE_ASSISTANT_LIMITS.maxAbsoluteCoordinate;
    return { minX: -limit, maxX: limit, minZ: -limit, maxZ: limit };
  }
  const margin = SCENE_ASSISTANT_LIMITS.boundsMarginMeters;
  return {
    minX: sceneBounds.minX - margin,
    maxX: sceneBounds.maxX + margin,
    minZ: sceneBounds.minZ - margin,
    maxZ: sceneBounds.maxZ + margin,
  };
}

function checkWorldPosition(position: { x: number; y: number; z: number }, bounds: SceneBounds2D | null, label: string) {
  const limit = SCENE_ASSISTANT_LIMITS.maxAbsoluteCoordinate;
  if (Math.abs(position.x) > limit || Math.abs(position.z) > limit) {
    throw new Error(label + ' 坐标超出世界坐标范围');
  }
  if (position.y < -200 || position.y > 1000) throw new Error(label + ' 高度超出允许范围（-200 ~ 1000m）');
  const allowed = readInfiniteBounds(bounds);
  if (position.x < allowed.minX || position.x > allowed.maxX || position.z < allowed.minZ || position.z > allowed.maxZ) {
    throw new Error(label + ' 超出场景边界（允许范围含 ' + SCENE_ASSISTANT_LIMITS.boundsMarginMeters + 'm 余量）');
  }
}

function normalizePosition(value: unknown, bounds: SceneBounds2D | null, label: string): { x: number; y: number; z: number } {
  let raw: Record<string, unknown>;
  if (Array.isArray(value)) {
    if (value.length < 2) throw new Error(label + ' 至少需要 x/z 坐标');
    raw = { x: value[0], y: value.length >= 3 ? value[1] : 0, z: value.length >= 3 ? value[2] : value[1] };
  } else if (isPlainObject(value)) {
    raw = value;
  } else {
    throw new Error(label + ' 必须是 {x,y,z} 或 [x,y,z]');
  }
  const position = {
    x: requireFinite(raw.x, label + '.x'),
    y: raw.y === undefined ? 0 : requireFinite(raw.y, label + '.y'),
    z: requireFinite(raw.z, label + '.z'),
  };
  checkWorldPosition(position, bounds, label);
  return position;
}

function normalizeOffset(value: unknown, label: string): { x: number; y: number; z: number } {
  let raw: Record<string, unknown>;
  if (Array.isArray(value)) {
    if (value.length < 2) throw new Error(label + ' 至少需要 x/z 偏移');
    raw = { x: value[0], y: value.length >= 3 ? value[1] : 0, z: value.length >= 3 ? value[2] : value[1] };
  } else if (isPlainObject(value)) {
    raw = value;
  } else {
    throw new Error(label + ' 必须是 {x,y,z} 或 [x,y,z]');
  }
  const offset = {
    x: raw.x === undefined ? 0 : requireRange(raw.x, label + '.x', -2000, 2000),
    y: raw.y === undefined ? 0 : requireRange(raw.y, label + '.y', -500, 500),
    z: raw.z === undefined ? 0 : requireRange(raw.z, label + '.z', -2000, 2000),
  };
  return offset;
}

function normalizePathPoints(pointsInput: unknown, bounds: SceneBounds2D | null, label: string): Array<{ x: number; z: number }> {
  if (!Array.isArray(pointsInput)) throw new Error(label + ' 缺少 points 数组');
  if (pointsInput.length < 2) throw new Error(label + ' 至少需要 2 个路径点');
  if (pointsInput.length > SCENE_ASSISTANT_LIMITS.maxPathPoints) {
    throw new Error(label + ' 路径点超过上限 ' + SCENE_ASSISTANT_LIMITS.maxPathPoints);
  }
  return pointsInput.map((raw, index) => {
    let x: unknown;
    let z: unknown;
    if (Array.isArray(raw)) {
      x = raw[0];
      z = raw[1];
    } else if (isPlainObject(raw)) {
      x = raw.x ?? raw.lx;
      z = raw.z ?? raw.lz;
      if (x === undefined && raw.lx !== undefined && raw.rx !== undefined) {
        x = (Number(raw.lx) + Number(raw.rx)) / 2;
      }
      if (z === undefined && raw.lz !== undefined && raw.rz !== undefined) {
        z = (Number(raw.lz) + Number(raw.rz)) / 2;
      }
    }
    const point = {
      x: requireFinite(x, label + '[' + index + '].x'),
      z: requireFinite(z, label + '[' + index + '].z'),
    };
    // 路径点允许略出校园边界，但仍受世界范围限制
    const limit = SCENE_ASSISTANT_LIMITS.maxAbsoluteCoordinate;
    if (Math.abs(point.x) > limit || Math.abs(point.z) > limit) throw new Error(label + '[' + index + '] 坐标超出世界范围');
    const allowed = readInfiniteBounds(bounds);
    if (point.x < allowed.minX || point.x > allowed.maxX || point.z < allowed.minZ || point.z > allowed.maxZ) {
      throw new Error(label + '[' + index + '] 超出场景边界');
    }
    return point;
  });
}

export function polylineLength(points: Array<{ x: number; z: number }>, closed = false): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  }
  if (closed && points.length >= 2) {
    const first = points[0];
    const last = points[points.length - 1];
    total += Math.hypot(first.x - last.x, first.z - last.z);
  }
  return total;
}

function normalizePathSpec(rawInput: unknown, bounds: SceneBounds2D | null, label: string): NormalizedPathSpec {
  const raw = Array.isArray(rawInput) ? { points: rawInput } : rawInput;
  if (!isPlainObject(raw)) throw new Error(label + ' 必须是路径对象');
  const pointsRaw = raw.points ?? raw.path ?? raw.centerline ?? raw.line;
  const points = normalizePathPoints(pointsRaw, bounds, label + '.points');
  const closed = raw.closed === true;
  const totalLength = polylineLength(points, closed);
  const spacingRaw = raw.spacing ?? raw.step ?? raw.segmentLength ?? raw.segmentSpacing;
  const spacing = spacingRaw === undefined
    ? SCENE_ASSISTANT_LIMITS.defaultPathSpacing
    : requireRange(spacingRaw, label + '.spacing', 0.1, 500);
  const offsetRaw = raw.offset ?? raw.lateralOffset ?? raw.normalOffset;
  const offset = offsetRaw === undefined ? 0 : requireRange(offsetRaw, label + '.offset', -2000, 2000);
  const startOffsetRaw = raw.startOffset ?? raw.trimStart ?? raw.startTrim;
  const endOffsetRaw = raw.endOffset ?? raw.trimEnd ?? raw.endTrim;
  const startOffset = startOffsetRaw === undefined ? 0 : requireRange(startOffsetRaw, label + '.startOffset', 0, 100000);
  const endOffset = endOffsetRaw === undefined ? 0 : requireRange(endOffsetRaw, label + '.endOffset', 0, 100000);
  if (startOffset + endOffset >= totalLength - 1e-6) {
    throw new Error(label + ' 的 startOffset + endOffset 超过了路径总长度（' + totalLength.toFixed(1) + 'm）');
  }
  const align = raw.align === 'fixed' || raw.fixed === true ? 'fixed' : 'tangent';
  const rotationYRaw = raw.rotationY ?? raw.rotY ?? (typeof raw.rotation === 'number' ? raw.rotation : undefined);
  const rotationY = rotationYRaw === undefined ? 0 : requireAngle(rotationYRaw, label + '.rotationY');
  let count: number | null = null;
  if (raw.count !== undefined && raw.count !== null) {
    count = Math.floor(requireRange(raw.count, label + '.count', 1, SCENE_ASSISTANT_LIMITS.maxInstancesPerAction));
  }
  const yRaw = raw.y ?? raw.elevation;
  const y = yRaw === undefined ? null : requireRange(yRaw, label + '.y', -200, 1000);
  const scale = raw.scale === undefined ? null : normalizeScale(raw.scale, label + '.scale');
  return { points, spacing, offset, rotationY, align, startOffset, endOffset, closed, count, y, scale };
}

export function estimatePathPlacementCount(spec: NormalizedPathSpec): number {
  if (spec.count !== null) return spec.count;
  const total = polylineLength(spec.points, spec.closed);
  const usable = Math.max(0, total - spec.startOffset - spec.endOffset);
  if (spec.closed) {
    const count = Math.floor(usable / spec.spacing + 1e-9);
    return Math.max(1, count);
  }
  return Math.max(1, Math.floor(usable / spec.spacing + 1e-9) + 1);
}

function normalizePlacement(rawInput: unknown, bounds: SceneBounds2D | null, label: string): NormalizedPlacement {
  const raw = Array.isArray(rawInput) ? { position: rawInput } : rawInput;
  if (!isPlainObject(raw)) throw new Error(label + ' 必须是变换对象');
  const positionRaw = raw.position ?? raw.at ?? (raw.x !== undefined ? { x: raw.x, y: raw.y, z: raw.z } : null);
  if (!positionRaw) throw new Error(label + ' 缺少 position');
  const position = normalizePosition(positionRaw, bounds, label + '.position');
  let rotation = { x: 0, y: 0, z: 0 };
  if (raw.rotation !== undefined) rotation = normalizeRotation(raw.rotation, label + '.rotation');
  else if (raw.rotY !== undefined || raw.rotationY !== undefined) {
    rotation = { x: 0, y: requireAngle(raw.rotY ?? raw.rotationY, label + '.rotY'), z: 0 };
  }
  const scale = raw.scale === undefined ? { x: 1, y: 1, z: 1 } : normalizeScale(raw.scale, label + '.scale');
  return { position, rotation, scale };
}

export function normalizeSceneQuery(rawInput: unknown): Record<string, any> | null {
  const raw = isPlainObject(rawInput) && isPlainObject(rawInput.query) ? rawInput.query : rawInput;
  if (!isPlainObject(raw)) return null;
  const query: Record<string, any> = {};
  const ids = Array.isArray(raw.ids) ? raw.ids.map((value: unknown) => cleanString(value, SCENE_ASSISTANT_LIMITS.maxIdLength)).filter(Boolean).slice(0, 200) : [];
  if (ids.length) query.ids = ids;
  const category = cleanString(raw.category, 60);
  if (category) query.category = category;
  const categories = Array.isArray(raw.categories)
    ? raw.categories.map((value: unknown) => cleanString(value, 60)).filter(Boolean).slice(0, 12)
    : [];
  if (categories.length) query.categories = categories;
  const kind = cleanString(raw.kind, 60);
  if (kind) query.kind = kind;
  const kinds = Array.isArray(raw.kinds)
    ? raw.kinds.map((value: unknown) => cleanString(value, 60)).filter(Boolean).slice(0, 12)
    : [];
  if (kinds.length) query.kinds = kinds;
  const assetId = cleanString(raw.assetId, SCENE_ASSISTANT_LIMITS.maxAssetIdLength);
  if (assetId) query.assetId = assetId;
  const assetIds = Array.isArray(raw.assetIds)
    ? raw.assetIds.map((value: unknown) => cleanString(value, SCENE_ASSISTANT_LIMITS.maxAssetIdLength)).filter(Boolean).slice(0, 20)
    : [];
  if (assetIds.length) query.assetIds = assetIds;
  const featureId = cleanString(raw.featureId, 160);
  if (featureId) query.featureId = featureId;
  const search = cleanString(raw.search ?? raw.nameIncludes ?? raw.name, 120);
  if (search) query.search = search;
  if (isPlainObject(raw.within)) {
    const within = normalizeSceneBounds(raw.within);
    if (within) query.within = within;
  }
  if (isPlainObject(raw.near) || Array.isArray(raw.near)) {
    const nearRaw = Array.isArray(raw.near) ? { x: raw.near[0], z: raw.near[1], radius: raw.near[2] } : raw.near;
    const x = finiteNumber(nearRaw.x);
    const z = finiteNumber(nearRaw.z);
    const radius = finiteNumber(nearRaw.radius ?? nearRaw.r);
    if (x !== null && z !== null && radius !== null && Math.abs(x) <= 10000 && Math.abs(z) <= 10000 && radius > 0 && radius <= 5000) {
      query.near = { x, z, radius };
    }
  }
  const limitRaw = finiteNumber(raw.limit);
  query.limit = limitRaw === null
    ? 60
    : Math.max(1, Math.min(SCENE_ASSISTANT_LIMITS.maxQueryResultObjects, Math.floor(limitRaw)));
  return Object.keys(query).length > 1 || query.ids ? query : null;
}

export function normalizeSceneBounds(rawInput: unknown): SceneBounds2D | null {
  if (!isPlainObject(rawInput)) return null;
  const minX = finiteNumber(rawInput.minX);
  const maxX = finiteNumber(rawInput.maxX);
  const minZ = finiteNumber(rawInput.minZ);
  const maxZ = finiteNumber(rawInput.maxZ);
  if (minX === null || maxX === null || minZ === null || maxZ === null) return null;
  if (maxX <= minX || maxZ <= minZ) return null;
  if (Math.abs(minX) > 10000 || Math.abs(maxX) > 10000 || Math.abs(minZ) > 10000 || Math.abs(maxZ) > 10000) return null;
  return { minX, maxX, minZ, maxZ };
}

export function normalizeActionName(rawInput: unknown): string | null {
  const raw = cleanString(rawInput, 60).toLowerCase();
  if (!raw) return null;
  const canonical = ACTION_ALIASES[raw] || raw;
  return CANONICAL_ACTIONS.has(canonical) ? canonical : raw;
}

export function isKnownActionName(actionInput: unknown): boolean {
  const normalized = normalizeActionName(actionInput);
  return Boolean(normalized && CANONICAL_ACTIONS.has(normalized));
}

export function isClientSideAction(actionInput: unknown): boolean {
  const normalized = normalizeActionName(actionInput);
  return Boolean(normalized && CLIENT_SIDE_ACTIONS.has(normalized));
}

export function normalizeCreateAssetParams(rawInput: Record<string, any>): Record<string, any> {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  const requestedMode = cleanString(raw.mode, 20).toLowerCase();
  let mode = ['ai', 'parametric', 'procedural', 'existing'].includes(requestedMode) ? requestedMode : '';
  if (!mode) {
    if (raw.assetId || raw.fromAssetId) mode = 'existing';
    else if (raw.sourceCode || raw.source) mode = 'procedural';
    else if (raw.generator || raw.parameters || raw.generatorParams || raw.length !== undefined || raw.height !== undefined || raw.thickness !== undefined) mode = 'parametric';
    else if (raw.prompt || raw.imageDataUrl) mode = 'ai';
    else mode = 'parametric';
  }
  const name = cleanString(raw.name ?? raw.title ?? raw.assetName, 100);
  const alias = cleanString(raw.alias ?? raw.assetAlias, 80);
  if (mode === 'existing') {
    const assetId = cleanString(raw.assetId ?? raw.fromAssetId, SCENE_ASSISTANT_LIMITS.maxAssetIdLength);
    if (!assetId) throw new Error('create_asset(existing) 缺少 assetId');
    return { mode, name, assetId, ...(alias ? { alias } : {}) };
  }
  if (mode === 'procedural') {
    const sourceCode = typeof (raw.sourceCode ?? raw.source) === 'string' ? String(raw.sourceCode ?? raw.source) : '';
    if (!sourceCode.trim()) throw new Error('create_asset(procedural) 缺少 sourceCode');
    if (sourceCode.length > SCENE_ASSISTANT_LIMITS.maxSourceCodeLength) throw new Error('create_asset(procedural) 源码超过 120 KB');
    const parameters = Array.isArray(raw.parameters) ? raw.parameters.slice(0, 100) : undefined;
    const parameterValues = isPlainObject(raw.parameterValues) ? raw.parameterValues : undefined;
    const config = isPlainObject(raw.config) ? raw.config : undefined;
    for (const [label, value] of [['parameters', parameters], ['parameterValues', parameterValues], ['config', config]] as const) {
      if (value === undefined) continue;
      try {
        if (JSON.stringify(value).length > 60000) throw new Error();
      } catch {
        throw new Error('create_asset(procedural) ' + label + ' 数据无效或过大');
      }
    }
    return {
      mode,
      name,
      sourceCode,
      ...(alias ? { alias } : {}),
      ...(parameters ? { parameters } : {}),
      ...(parameterValues ? { parameterValues } : {}),
      ...(config ? { config } : {}),
    };
  }
  if (mode === 'parametric') {
    const generator = cleanString(raw.generator ?? raw.kind ?? raw.generatorName, 40) || 'wall';
    if (!isParametricGenerator(generator)) {
      throw new Error('未知的参数化生成器：' + generator + '（可用：' + listParametricGenerators().map((item) => item.name).join('、') + '；也可使用 mode="ai" 或 mode="procedural" 自由生成任意模型资产）');
    }
    const sourceParams = isPlainObject(raw.parameters)
      ? raw.parameters
      : (isPlainObject(raw.generatorParams) ? raw.generatorParams : isPlainObject(raw.params) ? raw.params : {});
    const flatKeys = [
      'length', 'segmentLength', 'height', 'thickness', 'color', 'trimColor', 'baseColor', 'capColor', 'topColor',
      'baseHeight', 'pillars', 'pillarWidth', 'doorwayWidth', 'doorwayHeight', 'gateWidth', 'gateHeight',
      'width', 'depth',
    ];
    const merged: Record<string, any> = { ...sourceParams };
    for (const key of flatKeys) {
      if (merged[key] === undefined && raw[key] !== undefined) merged[key] = raw[key];
    }
    const sanitized = sanitizeParametricGeneratorParams(generator, merged);
    return { mode, name, generator, parameters: sanitized, ...(alias ? { alias } : {}) };
  }
  // ai
  const prompt = cleanString(raw.prompt ?? raw.description ?? raw.instruction, 4000);
  const rawImage = raw.imageDataUrl ?? raw.imageDataURL ?? raw.referenceImageDataUrl ?? raw.referenceImage;
  const imageDataUrl = typeof rawImage === 'string' ? rawImage : '';
  if (!prompt && !imageDataUrl) throw new Error('create_asset(ai) 需要 prompt 或参考图 imageDataUrl');
  if (imageDataUrl) {
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(imageDataUrl)) {
      throw new Error('create_asset(ai) 参考图格式无效（仅支持 PNG/JPG/WebP data URL）');
    }
    if (Buffer.byteLength(imageDataUrl, 'utf8') > SCENE_ASSISTANT_LIMITS.maxImageDataUrlLength) {
      throw new Error('create_asset(ai) 参考图超过 10 MB');
    }
  }
  const fallbackParameters = isPlainObject(raw.fallbackParameters) && JSON.stringify(raw.fallbackParameters).length <= 4000
    ? raw.fallbackParameters
    : undefined;
  return {
    mode,
    name,
    ...(alias ? { alias } : {}),
    prompt,
    ...(imageDataUrl ? { imageDataUrl } : {}),
    objectType: cleanString(raw.objectType, 80) || '独立 3D 模型',
    visualStyle: cleanString(raw.visualStyle ?? raw.style, 40) || 'stylized',
    ...(fallbackParameters ? { fallbackParameters } : {}),
    ...(raw.fallback === false ? { fallback: false } : {}),
  };
}

function normalizeCopySpec(rawInput: unknown, bounds: SceneBounds2D | null, label: string): Record<string, any> {
  if (!isPlainObject(rawInput)) throw new Error(label + ' 必须是对象');
  const copy: Record<string, any> = {};
  if (rawInput.offset !== undefined) copy.offset = normalizeOffset(rawInput.offset, label + '.offset');
  if (rawInput.position !== undefined || rawInput.x !== undefined) {
    copy.position = normalizePosition(rawInput.position ?? { x: rawInput.x, y: rawInput.y, z: rawInput.z }, bounds, label + '.position');
  }
  if (rawInput.rotation !== undefined) copy.rotation = normalizeRotation(rawInput.rotation, label + '.rotation');
  else if (rawInput.rotY !== undefined || rawInput.rotationY !== undefined) {
    copy.rotation = { x: 0, y: requireAngle(rawInput.rotY ?? rawInput.rotationY, label + '.rotY'), z: 0 };
  }
  if (rawInput.rotYDelta !== undefined) copy.rotYDelta = requireAngle(rawInput.rotYDelta, label + '.rotYDelta');
  if (rawInput.scale !== undefined) copy.scale = normalizeScale(rawInput.scale, label + '.scale');
  if (rawInput.scaleFactor !== undefined) copy.scaleFactor = requireRange(rawInput.scaleFactor, label + '.scaleFactor', 0.05, 20);
  if (!Object.keys(copy).length) throw new Error(label + ' 至少需要 offset/position/rotation/scale 之一');
  return copy;
}

function normalizeOverrideValue(value: unknown, depth: number): unknown {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.slice(0, 300);
  if (depth >= 2) throw new Error('实例覆盖对象嵌套过深');
  if (Array.isArray(value)) {
    if (value.length > 40) throw new Error('实例覆盖数组过长');
    return value.map((item) => normalizeOverrideValue(item, depth + 1));
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value).slice(0, 30);
    const result: Record<string, unknown> = {};
    for (const [key, item] of entries) {
      if (!/^[a-zA-Z0-9_.-]{1,60}$/.test(key)) throw new Error('实例覆盖字段名无效：' + key.slice(0, 30));
      if (item === undefined) continue;
      result[key] = normalizeOverrideValue(item, depth + 1);
    }
    return result;
  }
  throw new Error('实例覆盖包含不支持的数据类型');
}

function normalizeOverrideObject(rawInput: unknown, label: string, maxKeys = 24): Record<string, any> {
  if (!isPlainObject(rawInput)) throw new Error(label + ' 必须是对象');
  const entries = Object.entries(rawInput);
  if (entries.length > maxKeys) throw new Error(label + ' 字段超过上限 ' + maxKeys);
  const result: Record<string, any> = {};
  for (const [key, value] of entries) {
    if (!/^[a-zA-Z0-9_.-]{1,60}$/.test(key)) throw new Error(label + ' 字段名无效：' + key.slice(0, 30));
    if (value === undefined) continue;
    result[key] = normalizeOverrideValue(value, 0);
  }
  return result;
}

function readColorOrThrow(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!HEX_COLOR_PATTERN.test(text)) throw new Error(label + ' 必须是 #rrggbb 颜色');
  return text.toLowerCase();
}

function normalizeTargets(raw: Record<string, any>, action: string): { ids: string[]; assetId: string; fromAction: string } {
  const ids: string[] = [];
  let assetId = '';
  let fromAction = '';
  const pushId = (value: unknown) => {
    const id = cleanString(value, SCENE_ASSISTANT_LIMITS.maxIdLength);
    if (id && !ids.includes(id)) ids.push(id);
  };
  const targetRaw = raw.target;
  if (typeof targetRaw === 'string') {
    if (action === 'place_instances') assetId = cleanString(targetRaw, SCENE_ASSISTANT_LIMITS.maxAssetIdLength);
    else pushId(targetRaw);
  } else if (Array.isArray(targetRaw)) {
    targetRaw.forEach(pushId);
  } else if (isPlainObject(targetRaw)) {
    if (Array.isArray(targetRaw.ids)) targetRaw.ids.forEach(pushId);
    else if (typeof targetRaw.id === 'string') pushId(targetRaw.id);
    if (typeof targetRaw.assetId === 'string') assetId = cleanString(targetRaw.assetId, SCENE_ASSISTANT_LIMITS.maxAssetIdLength);
    const from = targetRaw.fromAction ?? targetRaw.actionId ?? targetRaw.ref;
    if (typeof from === 'string') fromAction = cleanString(from, 100);
  }
  if (Array.isArray(raw.targets) && raw.target === undefined) raw.targets.forEach(pushId);
  if (Array.isArray(raw.targetIds)) raw.targetIds.forEach(pushId);
  if (typeof raw.targetId === 'string') pushId(raw.targetId);
  if (Array.isArray(raw.ids) && raw.target === undefined) raw.ids.forEach(pushId);
  if (!ids.length && isPlainObject(raw.params)) {
    if (Array.isArray(raw.params.ids)) raw.params.ids.forEach(pushId);
    if (Array.isArray(raw.params.targetIds)) raw.params.targetIds.forEach(pushId);
    if (typeof raw.params.targetId === 'string') pushId(raw.params.targetId);
  }
  if (ids.length > SCENE_ASSISTANT_LIMITS.maxTargetIdsPerAction) {
    throw new Error('目标数量超过上限 ' + SCENE_ASSISTANT_LIMITS.maxTargetIdsPerAction);
  }
  return { ids, assetId, fromAction };
}

function collectActionParams(raw: Record<string, any>, action: string): Record<string, any> {
  const params = isPlainObject(raw.params) ? { ...raw.params } : {};
  const topLevelKeys: Record<string, string[]> = {
    create_asset: ['mode', 'name', 'title', 'prompt', 'objectType', 'visualStyle', 'imageDataUrl', 'generator', 'parameters', 'parameterValues', 'sourceCode', 'source', 'config', 'assetId'],
    place_instances: ['assetId', 'assetRef', 'placements', 'positions', 'paths', 'path', 'namePrefix', 'y', 'scale', 'rotationY', 'spacing', 'offset'],
    duplicate_instances: ['copies', 'copy', 'paths', 'path', 'count', 'offset', 'rotYDelta', 'scaleFactor', 'nameSuffix', 'y', 'scale', 'rotationY'],
    transform_instances: ['position', 'rotation', 'rotY', 'scale', 'offset', 'rotYDelta', 'scaleFactor', 'paths', 'path', 'y'],
    delete_instances: [],
    modify_model: ['instruction', 'selectedPartId'],
    set_instance_override: ['materialColor', 'appearance', 'parameters', 'state', 'environmentOverrides'],
    query_scene: ['query', 'ids', 'category', 'categories', 'kind', 'kinds', 'assetId', 'assetIds', 'search', 'within', 'near', 'limit'],
  };
  for (const key of topLevelKeys[action] || []) {
    if (params[key] === undefined && raw[key] !== undefined) params[key] = raw[key];
  }
  if (action === 'modify_model' && params.instruction === undefined && raw.instruction !== undefined) params.instruction = raw.instruction;
  return params;
}

function summaryForAction(action: string, params: Record<string, any>, target: { ids: string[]; fromAction?: string; assetId?: string }, estimate: number): string {
  const targetCount = target.ids.length || (target.fromAction ? 1 : 0);
  switch (action) {
    case 'create_asset': {
      const name = cleanString(params.name, 60) || (params.generator ? '参数化模型' : 'AI 模型');
      const modeLabel = { ai: 'AI 生成', parametric: '参数化生成', procedural: '源码入库', existing: '复用已有资产' }[params.mode as string] || String(params.mode);
      return '生成模型资产「' + name + '」（' + modeLabel + '）';
    }
    case 'place_instances': {
      const assetLabel = cleanString(params.assetId, 80);
      const layout = params.paths ? params.paths.length + ' 条路径等距排布' : '按指定变换放置';
      return '放置 ' + estimate + ' 个实例（' + layout + '，资产 ' + assetLabel + '）';
    }
    case 'duplicate_instances':
      return '复制 ' + estimate + ' 个实例（' + targetCount + ' 个源目标）';
    case 'transform_instances':
      return '变换 ' + targetCount + ' 个实例' + (params.mode === 'path' ? '（按路径对齐）' : '');
    case 'delete_instances':
      return '删除 ' + targetCount + ' 个实例';
    case 'modify_model': {
      const instruction = cleanString(params.instruction, 80);
      return instruction ? '修改程序化模型源码：' + instruction : '修改程序化模型源码（1 个目标）';
    }
    case 'set_instance_override':
      return '设置 ' + targetCount + ' 个实例的覆盖（外观/状态/参数）';
    case 'query_scene':
      return '查询场景对象';
    default:
      return action;
  }
}

function resolveProducedTargetCount(target: { ids: string[]; fromAction?: string }, producedEstimateByAction: Map<string, number>): number {
  if (target.ids.length) return target.ids.length;
  if (target.fromAction) return producedEstimateByAction.get(target.fromAction) || 0;
  return 0;
}

/**
 * 规范化并校验 AI 返回的动作列表。
 * - 未知动作：保留为 supported=false 的 operation + 明确说明（不静默丢弃）；
 * - 非法参数/越界/未知资产/未知目标/超数量：进入 rejected 与 warnings；
 */
export function normalizeAssistantActions(rawActionsInput: unknown, context: AssistantActionContext): NormalizedActionsResult {
  const rawActions = Array.isArray(rawActionsInput) ? rawActionsInput : [];
  const maxActions = Math.max(1, context.maxActions ?? SCENE_ASSISTANT_LIMITS.maxActions);
  const maxInstancesPerAction = Math.max(1, context.maxInstancesPerAction ?? SCENE_ASSISTANT_LIMITS.maxInstancesPerAction);
  const maxTotalInstances = Math.max(1, context.maxTotalInstances ?? SCENE_ASSISTANT_LIMITS.maxTotalInstancesPerPlan);
  const bounds = context.sceneBounds;
  const operations: AssistantOperation[] = [];
  const rejected: RejectedAction[] = [];
  const warnings: string[] = [];
  const seenIds = new Set<string>();
  const seenModifyTargets = new Set<string>();
  const createdAssetAliases = new Set<string>();
  const instanceProducers = new Set<string>();
  const producedEstimateByAction = new Map<string, number>();
  let totalInstances = 0;
  let overflowCount = 0;
  let rejectedCount = 0;

  const registerProduced = (actionId: string, count: number) => {
    if (!actionId || count <= 0) return;
    instanceProducers.add(actionId);
    producedEstimateByAction.set(actionId, count);
  };

  for (let index = 0; index < rawActions.length; index += 1) {
    const raw = rawActions[index];
    if (!isPlainObject(raw)) {
      rejectedCount += 1;
      rejected.push({ index, action: '', errors: ['动作必须是对象'] });
      continue;
    }
    const rawActionName = cleanString(raw.action ?? raw.type, 60);
    let action = normalizeActionName(rawActionName || (raw.targetId || raw.instruction ? 'modify_model' : ''));
    const reason = cleanString(raw.reason, SCENE_ASSISTANT_LIMITS.maxReasonLength);
    if (!action) {
      rejectedCount += 1;
      rejected.push({ index, action: rawActionName, errors: ['缺少 action/type 字段'] });
      continue;
    }
    if (operations.length >= maxActions) {
      overflowCount += 1;
      rejectedCount += 1;
      rejected.push({ index, action, errors: ['超过单次计划操作数量上限 ' + maxActions + '，请拆分任务'] });
      continue;
    }
    let exOpId = cleanString(raw.id, 80) || action + '-' + (index + 1);
    if (seenIds.has(exOpId)) exOpId = exOpId + '-' + (index + 1);
    const opId = exOpId;

    // 未注册动作：保留并明确说明（开放扩展点）
    if (!CANONICAL_ACTIONS.has(action)) {
      seenIds.add(opId);
      const available = SCENE_ASSISTANT_ACTION_DEFS.map((item) => item.name).join('、');
      operations.push({
        id: opId,
        action,
        type: action,
        target: { ids: [] },
        params: {},
        reason,
        summary: '未注册动作：' + action,
        supported: false,
        error: '未注册的动作“' + action + '”。当前已注册动作：' + available + '；可在 reply/warnings 说明需要的扩展能力，或改用已注册动作组合（如 create_asset + place_instances）。',
        estimatedInstances: 0,
      });
      continue;
    }

    try {
      const target: { ids: string[]; assetId?: string; fromAction?: string } = normalizeTargets(raw, action);
      const params = collectActionParams(raw, action);
      let estimate = 0;
      let normalizedParams: Record<string, any> = {};

      if (action === 'create_asset') {
        normalizedParams = normalizeCreateAssetParams(params);
        if (normalizedParams.mode === 'existing') {
          const assetId = normalizedParams.assetId as string;
          if (!context.knownAssets.has(assetId)) {
            throw new Error('create_asset(existing) 引用了资产目录中不存在的 assetId：' + assetId);
          }
        }
        createdAssetAliases.add(opId);
        const alias = cleanString(params.alias, 80);
        if (alias) createdAssetAliases.add(alias);
        estimate = 0;
      } else if (action === 'place_instances') {
        const rawAssetRef = params.assetId ?? params.assetRef ?? target.assetId;
        const assetId = isPlainObject(rawAssetRef)
          ? cleanString(rawAssetRef.assetId, SCENE_ASSISTANT_LIMITS.maxAssetIdLength)
          : cleanString(rawAssetRef, SCENE_ASSISTANT_LIMITS.maxAssetIdLength);
        if (!assetId) throw new Error('place_instances 缺少 assetId（资产目录 assetId 或前面 create_asset 的动作 id）');
        if (!context.knownAssets.has(assetId) && !createdAssetAliases.has(assetId)) {
          throw new Error('未知资产 assetId：' + assetId + '（必须引用资产目录中的 assetId 或本次计划中 create_asset 的动作 id）');
        }
        let placements: NormalizedPlacement[] | undefined;
        const rawPlacements = params.placements ?? params.positions;
        if (rawPlacements !== undefined) {
          if (!Array.isArray(rawPlacements)) throw new Error('place_instances.placements 必须是数组');
          if (!rawPlacements.length) throw new Error('place_instances.placements 不能为空');
          if (rawPlacements.length > SCENE_ASSISTANT_LIMITS.maxPlacements) {
            throw new Error('place_instances 单次最多放置 ' + SCENE_ASSISTANT_LIMITS.maxPlacements + ' 个实例，请分块/分动作');
          }
          placements = rawPlacements.map((item: unknown, i: number) =>
            normalizePlacement(item, bounds, 'placements[' + i + ']'));
        }
        let paths: NormalizedPathSpec[] | undefined;
        const rawPaths = params.paths !== undefined ? params.paths : (params.path !== undefined ? [params.path] : undefined);
        if (rawPaths !== undefined) {
          if (!Array.isArray(rawPaths)) throw new Error('place_instances.paths 必须是数组');
          if (!rawPaths.length) throw new Error('place_instances.paths 不能为空');
          if (rawPaths.length > SCENE_ASSISTANT_LIMITS.maxPaths) throw new Error('place_instances 路径数量超过上限 ' + SCENE_ASSISTANT_LIMITS.maxPaths);
          paths = rawPaths.map((item: unknown, i: number) => normalizePathSpec(item, bounds, 'paths[' + i + ']'));
        }
        if (!placements && !paths) throw new Error('place_instances 需要 placements 或 paths/path 之一');
        const total = (placements?.length || 0) + (paths || []).reduce((sum, spec) => sum + estimatePathPlacementCount(spec), 0);
        if (total > maxInstancesPerAction) {
          throw new Error('place_instances 预计创建 ' + total + ' 个实例，超过单动作上限 ' + maxInstancesPerAction + '；请拆分为多个动作或加大墙段长度/间距');
        }
        estimate = total;
        const placeAlias = cleanString(params.alias, 80);
        normalizedParams = {
          assetId,
          ...(placeAlias ? { alias: placeAlias } : {}),
          ...(placements ? { placements } : {}),
          ...(paths ? { paths } : {}),
          ...(params.namePrefix !== undefined ? { namePrefix: cleanString(params.namePrefix, 80) } : {}),
          ...(params.y !== undefined ? { y: requireRange(params.y, 'place_instances.y', -200, 1000) } : {}),
          ...(params.scale !== undefined ? { scale: normalizeScale(params.scale, 'place_instances.scale') } : {}),
          ...(params.rotationY !== undefined ? { rotationY: requireAngle(params.rotationY, 'place_instances.rotationY') } : {}),
        };
        target.assetId = assetId;
        registerProduced(opId, estimate);
        const alias = cleanString(params.alias, 80);
        if (alias) registerProduced(alias, estimate);
      } else if (action === 'duplicate_instances') {
        const targetCount = resolveProducedTargetCount(target, producedEstimateByAction);
        if (!target.ids.length && !target.fromAction) throw new Error('duplicate_instances 需要 target.ids 或 target.fromAction');
        if (target.ids.length) {
          // 目标合法性在下方统一检查
        } else if (!instanceProducers.has(target.fromAction as string)) {
          throw new Error('duplicate_instances 的 target.fromAction 必须引用前面创建实例的动作 id');
        }
        const sourceCount = target.ids.length || targetCount;
        if (!sourceCount) throw new Error('duplicate_instances 无法确定源实例数量');
        let copies: Record<string, any>[] | undefined;
        let copiesCountAlias: number | null = null;
        const rawCopies = params.copies ?? params.copy;
        if (typeof rawCopies === 'number' && Number.isFinite(rawCopies)) {
          copiesCountAlias = rawCopies;
        } else if (rawCopies !== undefined) {
          if (!Array.isArray(rawCopies)) throw new Error('duplicate_instances.copies 必须是数组或数量');
          if (!rawCopies.length) throw new Error('duplicate_instances.copies 不能为空');
          if (rawCopies.length > maxInstancesPerAction) throw new Error('duplicate_instances.copies 超过上限');
          copies = rawCopies.map((item: unknown, i: number) => normalizeCopySpec(item, bounds, 'copies[' + i + ']'));
        }
        let paths: NormalizedPathSpec[] | undefined;
        const rawPaths = params.paths !== undefined ? params.paths : (params.path !== undefined ? [params.path] : undefined);
        if (rawPaths !== undefined) {
          if (!Array.isArray(rawPaths)) throw new Error('duplicate_instances.paths 必须是数组');
          if (rawPaths.length > SCENE_ASSISTANT_LIMITS.maxPaths) throw new Error('duplicate_instances 路径数量超过上限');
          paths = rawPaths.map((item: unknown, i: number) => normalizePathSpec(item, bounds, 'paths[' + i + ']'));
        }
        let count: number | null = null;
        const countRaw = params.count !== undefined && params.count !== null ? params.count : copiesCountAlias;
        if (countRaw !== undefined && countRaw !== null) {
          count = Math.floor(requireRange(countRaw, 'duplicate_instances.count', 1, maxInstancesPerAction));
        }
        const offset = params.offset === undefined ? null : normalizeOffset(params.offset, 'duplicate_instances.offset');
        const rotYDelta = params.rotYDelta === undefined ? null : requireAngle(params.rotYDelta, 'duplicate_instances.rotYDelta');
        const scaleFactor = params.scaleFactor === undefined ? null : requireRange(params.scaleFactor, 'duplicate_instances.scaleFactor', 0.05, 20);
        let perSource = 0;
        if (copies) perSource = copies.length;
        else if (paths) perSource = paths.reduce((sum, spec) => sum + estimatePathPlacementCount(spec), 0);
        else if (count !== null) perSource = count;
        else if (offset || rotYDelta !== null || scaleFactor !== null) perSource = 1;
        else throw new Error('duplicate_instances 需要 copies、count、offset 或 paths 之一');
        const total = perSource * sourceCount;
        if (total > maxInstancesPerAction) {
          throw new Error('duplicate_instances 预计创建 ' + total + ' 个实例，超过单动作上限 ' + maxInstancesPerAction + '；请拆分动作或减少数量');
        }
        estimate = total;
        const dupAlias = cleanString(params.alias, 80);
        normalizedParams = {
          ...(dupAlias ? { alias: dupAlias } : {}),
          ...(copies ? { copies } : {}),
          ...(paths ? { paths } : {}),
          ...(count !== null ? { count } : {}),
          ...(offset ? { offset } : {}),
          ...(rotYDelta !== null ? { rotYDelta } : {}),
          ...(scaleFactor !== null ? { scaleFactor } : {}),
          ...(params.nameSuffix !== undefined ? { nameSuffix: cleanString(params.nameSuffix, 60) } : {}),
          ...(params.y !== undefined ? { y: requireRange(params.y, 'duplicate_instances.y', -200, 1000) } : {}),
          ...(params.scale !== undefined ? { scale: normalizeScale(params.scale, 'duplicate_instances.scale') } : {}),
          ...(params.rotationY !== undefined ? { rotationY: requireAngle(params.rotationY, 'duplicate_instances.rotationY') } : {}),
        };
        registerProduced(opId, estimate);
      } else if (action === 'transform_instances') {
        if (!target.ids.length && !target.fromAction) throw new Error('transform_instances 需要 target.ids 或 target.fromAction');
        if (target.fromAction && !instanceProducers.has(target.fromAction)) {
          throw new Error('transform_instances 的 target.fromAction 必须引用前面创建实例的动作 id');
        }
        const sourceCount = target.ids.length || resolveProducedTargetCount(target, producedEstimateByAction);
        if (!sourceCount) throw new Error('transform_instances 无法确定目标数量');
        const rawPaths = params.paths !== undefined ? params.paths : (params.path !== undefined ? [params.path] : undefined);
        if (rawPaths !== undefined) {
          if (!Array.isArray(rawPaths)) throw new Error('transform_instances.paths 必须是数组');
          if (rawPaths.length > SCENE_ASSISTANT_LIMITS.maxPaths) throw new Error('transform_instances 路径数量超过上限');
          const paths = rawPaths.map((item: unknown, i: number) => normalizePathSpec(item, bounds, 'paths[' + i + ']'));
          const count = paths.reduce((sum, spec) => sum + estimatePathPlacementCount(spec), 0);
          if (count !== sourceCount) {
            throw new Error('transform_instances 按路径对齐时，路径展开数量（' + count + '）必须与目标数量（' + sourceCount + '）一致');
          }
          estimate = count;
          normalizedParams = { mode: 'path', paths };
        } else {
          const spec: Record<string, any> = {};
          if (params.position !== undefined) spec.position = normalizePosition(params.position, bounds, 'transform_instances.position');
          if (params.rotation !== undefined) spec.rotation = normalizeRotation(params.rotation, 'transform_instances.rotation');
          else if (params.rotY !== undefined || params.rotationY !== undefined) {
            spec.rotation = { x: 0, y: requireAngle(params.rotY ?? params.rotationY, 'transform_instances.rotY'), z: 0 };
          }
          if (params.scale !== undefined) spec.scale = normalizeScale(params.scale, 'transform_instances.scale');
          if (params.offset !== undefined) spec.offset = normalizeOffset(params.offset, 'transform_instances.offset');
          if (params.rotYDelta !== undefined) spec.rotYDelta = requireAngle(params.rotYDelta, 'transform_instances.rotYDelta');
          if (params.scaleFactor !== undefined) spec.scaleFactor = requireRange(params.scaleFactor, 'transform_instances.scaleFactor', 0.05, 20);
          if (params.y !== undefined) spec.y = requireRange(params.y, 'transform_instances.y', -200, 1000);
          if (!Object.keys(spec).length) throw new Error('transform_instances 需要 position/rotation/scale/offset/rotYDelta/scaleFactor 或 paths 之一');
          if (spec.position && sourceCount > 1) {
            throw new Error('transform_instances 绝对 position 只能用于单个目标；批量请用 offset 或 paths');
          }
          estimate = sourceCount;
          normalizedParams = { mode: spec.offset || spec.rotYDelta !== undefined || spec.scaleFactor !== undefined || spec.y !== undefined ? 'relative' : 'absolute', ...spec };
        }
      } else if (action === 'delete_instances') {
        if (!target.ids.length && !target.fromAction) throw new Error('delete_instances 需要 target.ids 或 target.fromAction');
        if (target.fromAction && !instanceProducers.has(target.fromAction)) {
          throw new Error('delete_instances 的 target.fromAction 必须引用前面创建实例的动作 id');
        }
        estimate = target.ids.length || resolveProducedTargetCount(target, producedEstimateByAction);
        normalizedParams = {};
      } else if (action === 'modify_model') {
        if (target.ids.length !== 1) throw new Error('modify_model 每次动作只能指定一个 targetId');
        const instruction = cleanString(params.instruction, 3000);
        if (!instruction) throw new Error('modify_model 缺少 instruction');
        normalizedParams = {
          instruction,
          ...(params.selectedPartId !== undefined ? { selectedPartId: cleanString(params.selectedPartId, 160) } : {}),
        };
        estimate = 1;
      } else if (action === 'set_instance_override') {
        if (!target.ids.length && !target.fromAction) throw new Error('set_instance_override 需要 target.ids 或 target.fromAction');
        if (target.fromAction && !instanceProducers.has(target.fromAction)) {
          throw new Error('set_instance_override 的 target.fromAction 必须引用前面创建实例的动作 id');
        }
        const normalized: Record<string, any> = {};
        if (params.materialColor !== undefined) normalized.materialColor = readColorOrThrow(params.materialColor, 'materialColor');
        if (params.appearance !== undefined) {
          if (!isPlainObject(params.appearance)) throw new Error('appearance 必须是对象');
          const appearance: Record<string, string> = {};
          for (const key of ['color', 'crownColor', 'trunkColor', 'crownDarkColor', 'crownLightColor']) {
            if (params.appearance[key] !== undefined) appearance[key] = readColorOrThrow(params.appearance[key], 'appearance.' + key);
          }
          if (!Object.keys(appearance).length) throw new Error('appearance 至少需要 color/crownColor/trunkColor 之一');
          normalized.appearance = appearance;
        }
        if (params.parameters !== undefined) normalized.parameters = normalizeOverrideObject(params.parameters, 'parameters');
        if (params.state !== undefined) normalized.state = normalizeOverrideObject(params.state, 'state');
        if (params.environmentOverrides !== undefined) normalized.environmentOverrides = normalizeOverrideObject(params.environmentOverrides, 'environmentOverrides');
        if (!Object.keys(normalized).length) throw new Error('set_instance_override 需要 materialColor/appearance/parameters/state/environmentOverrides 之一');
        normalizedParams = normalized;
        estimate = target.ids.length || resolveProducedTargetCount(target, producedEstimateByAction);
      }

      // 目标存在性校验（list actions 与 modify）
      if (action !== 'create_asset' && action !== 'place_instances') {
        if (target.ids.length) {
          const missing = target.ids.filter((id) => !context.knownObjects.has(id) && id !== target.fromAction);
          if (missing.length) {
            throw new Error('目标不在当前场景清单中：' + missing.slice(0, 5).join('、') + (missing.length > 5 ? ' 等 ' + missing.length + ' 个' : ''));
          }
          if (action === 'modify_model') {
            const meta = context.knownObjects.get(target.ids[0]);
            if (meta && meta.procedural !== true) {
              throw new Error('目标“' + (meta.name || meta.id) + '”没有程序化源码（procedural=false），无法用 modify_model；请改用 set_instance_override / transform_instances / duplicate_instances / delete_instances，或先用 create_asset 生成新模型');
            }
            if (seenModifyTargets.has(target.ids[0])) throw new Error('同一目标在本次计划中重复 modify_model');
            seenModifyTargets.add(target.ids[0]);
          }
        }
        if (target.fromAction && !target.ids.length && !instanceProducers.has(target.fromAction)) {
          throw new Error('target.fromAction 引用了不存在的实例创建动作：' + target.fromAction);
        }
      }

      // 总量预算
      const createdCount = action === 'place_instances' || action === 'duplicate_instances' ? estimate : 0;
      if (totalInstances + createdCount > maxTotalInstances) {
        throw new Error('本次计划创建/操作实例总数超过上限 ' + maxTotalInstances + '（当前已有 ' + totalInstances + '，本动作 ' + createdCount + '）；请拆分任务');
      }
      totalInstances += createdCount;

      seenIds.add(opId);
      const targetMeta = target.ids.map((id) => context.knownObjects.get(id)).filter(Boolean) as AssistantSceneObjectMeta[];
      const summary = summaryForAction(action, normalizedParams, target, estimate);
      const operation: AssistantOperation = {
        id: opId,
        action,
        type: action,
        target: {
          ids: target.ids,
          ...(target.assetId ? { assetId: target.assetId } : {}),
          ...(target.fromAction ? { fromAction: target.fromAction } : {}),
        },
        params: normalizedParams,
        reason,
        summary,
        supported: true,
        estimatedInstances: estimate,
      };
      // 兼容旧 UI/旧执行器字段
      if (action === 'modify_model') {
        operation.targetId = target.ids[0];
        operation.targetName = targetMeta[0]?.name || target.ids[0];
        operation.instruction = normalizedParams.instruction;
      }
      if (target.ids.length) {
        operation.targetIds = [...target.ids];
        if (targetMeta.length) {
          operation.sourceMeta = targetMeta.slice(0, 20).map((item) => ({ id: item.id, name: item.name || item.id }));
        }
      }
      if (action === 'place_instances') {
        operation.assetRef = normalizedParams.assetId;
        if (normalizedParams.assetId && !createdAssetAliases.has(normalizedParams.assetId)) {
          operation.assetId = normalizedParams.assetId;
        }
      }
      if (action === 'create_asset') operation.assetId = 'pending:' + opId;
      operations.push(operation);
    } catch (error: any) {
      rejectedCount += 1;
      rejected.push({ index, action, errors: [String(error?.message || error || '动作参数无效')] });
    }
  }

  if (rejectedCount > 0) {
    const detail = rejected.slice(0, 5).map((item) => '#' + (item.index + 1) + ' ' + (item.action || '未知') + '：' + item.errors.join('；')).join(' | ');
    warnings.push('有 ' + rejectedCount + ' 条动作未通过规范校验并已剔除（未执行）：' + detail.slice(0, 600));
  }
  if (overflowCount > 0) {
    warnings.push('单次计划最多 ' + maxActions + ' 条动作，超出上限的 ' + overflowCount + ' 条已剔除；请拆分任务后重新提交。');
  }
  const unsupported = operations.filter((item) => !item.supported);
  if (unsupported.length) {
    warnings.push('计划包含 ' + unsupported.length + ' 条未注册动作（' + unsupported.map((item) => item.action).join('、').slice(0, 120) + '）；这些动作会保留展示但不会执行，请改用已注册动作或在 reply/warnings 中说明限制。');
  }
  return { operations, rejected, warnings, totalInstances };
}

export function buildSceneAssistantActionPrompt(): string {
  const defs = SCENE_ASSISTANT_ACTION_DEFS.map((item) => [
    '- ' + item.name + '（' + item.label + (item.clientSide ? '，编辑台引擎执行' : '，服务端执行') + '）：' + item.description,
    '  params: ' + item.params,
    '  示例: ' + item.example,
  ].join('\n')).join('\n');
  return [
    '【开放动作框架（规范治理，不限制创作）】',
    '你可以自由组合以下动作完成任意合理场景任务；动作可多步、可用 target.fromAction 引用前面 place_instances/duplicate_instances 创建出的实例集合。',
    '坐标系与单位：米制（1 世界单位 = 1 米），+Y 向上；X/Z 为地面平面，坐标以 sceneContext.bounds/contentBounds 为校园范围参考。',
    '朝向：rotY 为绕 Y 轴弧度；place_instances 路径切线排布时 rotY = atan2(-dz, dx)，使模型局部 +X 轴沿路径方向。因此用 create_asset 生成墙段/围栏等沿路径排布的模型时，请让模型局部原点居中、长度沿局部 +X、底面落在 y=0（参数化 wall 生成器已满足该约定）。',
    '路径 offset：正值沿法线 n = (-dz, dx) 偏移（即局部 +Z 方向），负值反向；请结合校园 bounds 中心与道路位置判断哪一侧是校园内侧。',
    '路径排布：points 为折线路径（世界坐标 x/z），spacing 为沿路径间距（米，默认 ' + SCENE_ASSISTANT_LIMITS.defaultPathSpacing + '），可选 count（精确数量，均分整条路径）、startOffset/endOffset（两端留空，便于避让校门/路口）、closed（闭合环线）、align（tangent 默认 / fixed + rotationY）、offset、y、scale。',
    '资产引用：place_instances 的 assetId 必须是资产目录 assetCatalog 中已有的 assetId，或本次计划中前面 create_asset 动作的 id（或 params.alias）。create_asset 支持 mode="ai"（文本/参考图自由生成任意程序化模型）、mode="procedural"（直接给出自包含源码）、mode="parametric"（内置快速生成器，当前可用：' + listParametricGenerators().map((item) => item.name + '=' + item.label + '（' + item.description + '）').join('；') + '）、mode="existing"（复用目录资产）。',
    '新增/自定义动作：若现有动作不足，可以在 actions 中提出未注册动作（框架会保留标记 unsupported 并要求你在 reply 说明），但不要编造已有动作不存在的字段或静默省略失败。',
    '场景操作无需避开参考要素/树/资产实例：所有场景对象都可被 transform_instances / duplicate_instances / delete_instances / set_instance_override 操作；只有 procedural=true 的对象支持 modify_model（源码修改）。',
    '数量与边界规范：单次计划最多 ' + SCENE_ASSISTANT_LIMITS.maxActions + ' 条动作、单动作最多 ' + SCENE_ASSISTANT_LIMITS.maxInstancesPerAction + ' 个实例、单计划最多 ' + SCENE_ASSISTANT_LIMITS.maxTotalInstancesPerPlan + ' 个新实例；坐标需在 sceneContext 场景边界内（含 ' + SCENE_ASSISTANT_LIMITS.boundsMarginMeters + 'm 余量）；不要提交 NaN/Infinity 或未知字段。',
    '',
    '已注册动作目录：',
    defs,
    '',
    '规划流程（agentic）：',
    '1) 先理解 request 与 sceneInventory/sceneContext/assetCatalog/queryResults；信息不足时可以返回 queries 请求编辑台按条件查询场景（例如按 category/assetId/within/near 取树或建筑的精确 ID/范围），系统会查询后再次调用你规划（最多 2 轮）。也可以在 actions 中使用 query_scene 动作（服务端会转成 queries）。',
    '2) 给出可执行 actions；只返回计划，不要声称已经修改场景。所有执行都需要管理员在界面确认，执行后仍需手动保存场景，可整批撤销。',
    '3) 输出必须是合法 JSON 对象：{"reply":"给用户的说明","scopeSummary":"范围摘要","actions":[{"id":"可选动作ID","action":"动作名","target":{"ids":[...],"assetId":"...","fromAction":"..."},"params":{...},"reason":"纳入原因","summary":"可选摘要"}],"queries":[{"id":"q1","query":{...}}],"warnings":["风险或限制"]}。旧格式 {"operations":[{"targetId":"...","instruction":"...","reason":"..."}]} 仍兼容（自动视为 modify_model）。',
    '',
    '验收提示（自然语言场景）：',
    '- 例如「在校园四面加上围墙」/「沿外围主干道内侧加一圈围墙」：先根据 sceneContext.roads 中心线、sceneContext.bounds 与 sceneContext.gates 判断外围道路与校园内侧；用 create_asset 生成合适的墙段程序化资产（可 mode="parametric", generator="wall" 设长度/高度/厚度/颜色/门洞，或 mode="ai" 生成任意样式），再按每条道路内侧设置 paths（使用 offset/id 避让，遇校门/路口用 startOffset/endOffset 或拆成多段留缺口，并避开建筑与道路中心线）；必要时分成 4 条边多个 place_instances 动作，保证不超单动作数量上限。',
    '- 修改现有对象：资产实例/树/建筑用 transform_instances、duplicate_instances、delete_instances、set_instance_override；程序化源码模型继续用 modify_model。',
    '- 大批量实例：用沿路径等距排布并选择合理墙段长度（例如 6-12m），必要时拆成多个动作（单动作 ≤ ' + SCENE_ASSISTANT_LIMITS.maxInstancesPerAction + '，单计划 ≤ ' + SCENE_ASSISTANT_LIMITS.maxTotalInstancesPerPlan + '）。',
    '- 不要虚构运行时碰撞检测结论；可提示“执行后由引擎按实际实例更新碰撞/可行走并做越界/重叠警告”。',
  ].join('\n');
}
