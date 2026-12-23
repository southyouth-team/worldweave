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
  /** 道路动作（create_road / update_road）规范上限 */
  maxRoadPoints: 500,
  maxRoadLengthMeters: 5000,
  minRoadWidthMeters: 1,
  maxRoadWidthMeters: 20,
  minRoadSegmentMeters: 1,
  roadDuplicatePointTolerance: 0.05,
  defaultRoadSnapRadius: 2.5,
  minRoadSnapRadius: 0.5,
  maxRoadSnapRadius: 10,
  defaultRoadSmoothSpacing: 4,
  minRoadSmoothSpacing: 1,
  maxRoadSmoothSpacing: 50,
});

export const ROAD_TYPE_DEFS: Record<string, { label: string; defaultWidth: number }> = Object.freeze({
  'asphalt-road': { label: '柏油路', defaultWidth: 6 },
  'concrete-road': { label: '水泥路', defaultWidth: 4 },
  'brick-walkway': { label: '砖石人行道', defaultWidth: 2.4 },
  'stone-path': { label: '石板步道', defaultWidth: 2 },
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
  road: 'create_road',
  add_road: 'create_road',
  draw_road: 'create_road',
  place_road: 'create_road',
  make_road: 'create_road',
  generate_road: 'create_road',
  build_road: 'create_road',
  edit_road: 'update_road',
  modify_road: 'update_road',
  reshape_road: 'update_road',
  road_update: 'update_road',
  change_road: 'update_road',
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
  {
    name: 'create_road',
    label: '新建道路',
    clientSide: true,
    description: '在世界坐标中生成一条可继续用道路端点/路缘手柄编辑的折线道路（version 4 折线道路：proceduralRoad + builtinAssetRef category=road）。支持弯曲道路、逐点变宽/收窄、左右边缘点（不对称变宽）、闭合环路（closed:true，至少 3 个不同控制点）、可选平滑重采样；开放道路起点/终点靠近已有道路端点时默认自动吸附对接，创建后自动重建道路路口面，加入场景走引擎 addSandboxModel（可选中/碰撞/可行走/快照/协作/发布/整批撤销）。',
    params: '{ roadType?: "asphalt-road"|"concrete-road"|"brick-walkway"|"stone-path"(默认 asphalt-road), name?: string, points: Array<{x,z}|{x,z,hw|width}|{lx,lz,rx,rz}|[x,z]>(世界坐标米), closed?: boolean, width?: number(1~20m), widths?: number[](逐点全宽，与 points 等长), smooth?: boolean|number, resampleSpacing?: number(1~50m，默认 4), snapToRoadEnds?: boolean(默认 true), snapRadius?: number(0.5~10m，默认 2.5), y?: number }',
    example: '{"action":"create_road","params":{"roadType":"asphalt-road","name":"环湖路","closed":true,"smooth":true,"points":[{"x":-40,"z":-30,"hw":2.5},{"x":0,"z":-45,"hw":3},{"x":40,"z":-30,"hw":3},{"x":45,"z":10,"hw":2.5},{"x":0,"z":30,"hw":2.5},{"x":-45,"z":10,"hw":2.5}]}}',
  },
  {
    name: 'update_road',
    label: '修改道路',
    clientSide: true,
    description: '修改场景中已有的可拉伸折线/直线道路（中心线控制点、逐点宽度、闭合状态、道路类型、名称）。可只给需要改的字段：给 points 替换控制点（世界坐标，格式同 create_road），或只给 width/widths 在现有控制点上统一/逐点改宽，closed 切换环路/开放；同样走道路生成/校验与引擎道路重建（自动重建路口，可撤销）。',
    params: '{ roadType?, name?, points?, closed?, width?, widths?, smooth?/resampleSpacing?, snapToRoadEnds?(默认 false), snapRadius?, y? }；target.ids 必须恰好一个道路对象 ID',
    example: '{"action":"update_road","target":{"ids":["sandbox_12"]},"params":{"widths":[5,7,7,5],"closed":true}}',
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

// ---- 道路动作（create_road / update_road）规范校验 ----
export type NormalizedRoadPoint =
  | { x: number; z: number; hw?: number }
  | { lx: number; lz: number; rx: number; rz: number };

export interface NormalizedRoadParamsResult {
  params: Record<string, any>;
  warnings: string[];
}

function roadPointCenter(point: NormalizedRoadPoint): { x: number; z: number } {
  if ('x' in point) return { x: point.x, z: point.z };
  return { x: (point.lx + point.rx) / 2, z: (point.lz + point.rz) / 2 };
}

function roadPointHalfWidth(point: NormalizedRoadPoint): number {
  if ('x' in point) return Number.isFinite(point.hw) ? Number(point.hw) : NaN;
  return Math.hypot(point.rx - point.lx, point.rz - point.lz) / 2;
}

function requireRoadWidth(value: unknown, label: string): number {
  const width = requireFinite(value, label);
  if (width < SCENE_ASSISTANT_LIMITS.minRoadWidthMeters - 1e-9) {
    throw new Error(label + ' ' + (Math.round(width * 100) / 100) + 'm 小于最小宽度 ' + SCENE_ASSISTANT_LIMITS.minRoadWidthMeters + 'm（道路两侧路缘最小间距 0.8m 限制）');
  }
  if (width > SCENE_ASSISTANT_LIMITS.maxRoadWidthMeters + 1e-9) {
    throw new Error(label + ' ' + (Math.round(width * 100) / 100) + 'm 超过最大宽度 ' + SCENE_ASSISTANT_LIMITS.maxRoadWidthMeters + 'm');
  }
  return width;
}

function checkRoadWorldPoint(x: number, z: number, bounds: SceneBounds2D | null, label: string): void {
  const limit = SCENE_ASSISTANT_LIMITS.maxAbsoluteCoordinate;
  if (Math.abs(x) > limit || Math.abs(z) > limit) throw new Error(label + ' 坐标超出世界坐标范围');
  const allowed = readInfiniteBounds(bounds);
  if (x < allowed.minX || x > allowed.maxX || z < allowed.minZ || z > allowed.maxZ) {
    throw new Error(label + ' 超出场景边界（允许范围含 ' + SCENE_ASSISTANT_LIMITS.boundsMarginMeters + 'm 余量）');
  }
}

function roadOrientation(a: { x: number; z: number }, b: { x: number; z: number }, c: { x: number; z: number }): number {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

function roadPointOnSegment(a: { x: number; z: number }, b: { x: number; z: number }, point: { x: number; z: number }): boolean {
  const eps = 1e-7;
  return point.x >= Math.min(a.x, b.x) - eps && point.x <= Math.max(a.x, b.x) + eps
    && point.z >= Math.min(a.z, b.z) - eps && point.z <= Math.max(a.z, b.z) + eps;
}

function roadSegmentsIntersect(
  a: { x: number; z: number },
  b: { x: number; z: number },
  c: { x: number; z: number },
  d: { x: number; z: number },
): boolean {
  const eps = 1e-7;
  const o1 = roadOrientation(a, b, c);
  const o2 = roadOrientation(a, b, d);
  const o3 = roadOrientation(c, d, a);
  const o4 = roadOrientation(c, d, b);
  const straddles = (first: number, second: number) => (first > eps && second < -eps) || (first < -eps && second > eps);
  if (straddles(o1, o2) && straddles(o3, o4)) return true;
  if (Math.abs(o1) <= eps && roadPointOnSegment(a, b, c)) return true;
  if (Math.abs(o2) <= eps && roadPointOnSegment(a, b, d)) return true;
  if (Math.abs(o3) <= eps && roadPointOnSegment(c, d, a)) return true;
  if (Math.abs(o4) <= eps && roadPointOnSegment(c, d, b)) return true;
  return false;
}

function findRoadSelfIntersection(centers: Array<{ x: number; z: number }>, closed: boolean): { a: number; b: number } | null {
  if (centers.length < 3) return null;
  const count = centers.length;
  const segmentCount = closed ? count : count - 1;
  const segments: Array<[{ x: number; z: number }, { x: number; z: number }]> = [];
  for (let index = 0; index < segmentCount; index += 1) {
    segments.push([centers[index], centers[(index + 1) % count]]);
  }
  for (let first = 0; first < segmentCount; first += 1) {
    for (let second = first + 1; second < segmentCount; second += 1) {
      if (second === first + 1) continue;
      if (closed && first === 0 && second === segmentCount - 1) continue;
      if (roadSegmentsIntersect(segments[first][0], segments[first][1], segments[second][0], segments[second][1])) {
        return { a: first + 1, b: second + 1 };
      }
    }
  }
  return null;
}

interface RoadSmoothOptions {
  enabled: boolean;
  spacing: number;
  explicitSpacing: boolean;
}

function resolveRoadSmoothOptions(raw: Record<string, any>, label: string): RoadSmoothOptions {
  const rawSmooth = raw.smooth ?? raw.resample ?? raw.smoothCurve;
  const rawSpacing = raw.resampleSpacing ?? raw.smoothSpacing ?? raw.resampleStep;
  let enabled = false;
  let spacing: number = SCENE_ASSISTANT_LIMITS.defaultRoadSmoothSpacing;
  let explicitSpacing = false;
  if (rawSmooth === true) enabled = true;
  else if (typeof rawSmooth === 'number') {
    if (!Number.isFinite(rawSmooth) || rawSmooth <= 0) throw new Error(label + '.smooth 必须是布尔值或正数间距');
    enabled = true;
    spacing = rawSmooth;
    explicitSpacing = true;
  } else if (rawSmooth !== undefined && rawSmooth !== false) {
    throw new Error(label + '.smooth 必须是布尔值或正数间距');
  }
  if (rawSpacing !== undefined) {
    if (rawSmooth === false) throw new Error(label + ' 在 smooth=false 时不能设置 resampleSpacing');
    spacing = requireRange(rawSpacing, label + '.resampleSpacing', SCENE_ASSISTANT_LIMITS.minRoadSmoothSpacing, SCENE_ASSISTANT_LIMITS.maxRoadSmoothSpacing);
    enabled = true;
    explicitSpacing = true;
  }
  return { enabled, spacing, explicitSpacing };
}

function estimateRoadResampledPointCount(points: NormalizedRoadPoint[], closed: boolean, spacing: number): number {
  const centers = points.map(roadPointCenter);
  const count = centers.length;
  const segmentCount = closed ? count : count - 1;
  let total = closed ? 0 : 1;
  for (let index = 0; index < segmentCount; index += 1) {
    const next = centers[(index + 1) % count];
    const length = Math.hypot(next.x - centers[index].x, next.z - centers[index].z);
    total += Math.max(1, Math.ceil(length / spacing - 1e-9));
  }
  return total;
}

function normalizeRoadPointsSpec(
  raw: Record<string, any>,
  options: { defaultWidth: number; bounds: SceneBounds2D | null; closed: boolean; label: string; allowImplicitWidths?: boolean },
): { format: 'center' | 'edge'; points: NormalizedRoadPoint[]; widthMin: number | null; widthMax: number | null; totalLength: number; warnings: string[] } {
  const { defaultWidth, bounds, closed, label } = options;
  const rawPoints = raw.points;
  if (!Array.isArray(rawPoints)) throw new Error(label + ' 缺少 points 控制点数组');
  if (rawPoints.length < 2) throw new Error(label + ' 至少需要 2 个控制点');
  if (rawPoints.length > SCENE_ASSISTANT_LIMITS.maxRoadPoints) {
    throw new Error(label + ' 控制点数量 ' + rawPoints.length + ' 超过上限 ' + SCENE_ASSISTANT_LIMITS.maxRoadPoints);
  }
  interface ParsedShape {
    kind: 'center' | 'edge';
    x?: number;
    z?: number;
    hw?: number;
    width?: number;
    lx?: number;
    lz?: number;
    rx?: number;
    rz?: number;
  }
  const shapes: ParsedShape[] = rawPoints.map((input: unknown, index: number) => {
    const pointLabel = label + '.points[' + index + ']';
    if (Array.isArray(input)) {
      if (input.length < 2) throw new Error(pointLabel + ' 至少需要 x/z 坐标');
      return {
        kind: 'center',
        x: requireFinite(input[0], pointLabel + '.x'),
        z: requireFinite(input[1], pointLabel + '.z'),
      };
    }
    if (!isPlainObject(input)) {
      throw new Error(pointLabel + ' 格式无效（应为 {x,z[,hw]}、[x,z] 或 {lx,lz,rx,rz}）');
    }
    const hasEdge = ['lx', 'lz', 'rx', 'rz'].some((key) => input[key] !== undefined);
    if (hasEdge) {
      return {
        kind: 'edge',
        lx: requireFinite(input.lx, pointLabel + '.lx'),
        lz: requireFinite(input.lz, pointLabel + '.lz'),
        rx: requireFinite(input.rx, pointLabel + '.rx'),
        rz: requireFinite(input.rz, pointLabel + '.rz'),
      };
    }
    const shape: ParsedShape = {
      kind: 'center',
      x: requireFinite(input.x, pointLabel + '.x'),
      z: requireFinite(input.z, pointLabel + '.z'),
    };
    if (input.width !== undefined) shape.width = requireFinite(input.width, pointLabel + '.width');
    else if (input.hw !== undefined) shape.hw = requireFinite(input.hw, pointLabel + '.hw');
    else if (input.halfWidth !== undefined) shape.hw = requireFinite(input.halfWidth, pointLabel + '.halfWidth');
    return shape;
  });
  const edgeCount = shapes.filter((shape) => shape.kind === 'edge').length;
  if (edgeCount > 0 && edgeCount < shapes.length) {
    throw new Error(label + ' points 不能混用中心点 {x,z} 与左右边缘点 {lx,lz,rx,rz} 两种格式');
  }
  const format: 'center' | 'edge' = edgeCount === shapes.length ? 'edge' : 'center';
  const warnings: string[] = [];
  let normalizedPoints: NormalizedRoadPoint[];

  if (format === 'edge') {
    normalizedPoints = shapes.map((shape, index) => {
      const pointLabel = label + '.points[' + index + ']';
      checkRoadWorldPoint(shape.lx as number, shape.lz as number, bounds, pointLabel + ' 左缘');
      checkRoadWorldPoint(shape.rx as number, shape.rz as number, bounds, pointLabel + ' 右缘');
      const separation = Math.hypot((shape.rx as number) - (shape.lx as number), (shape.rz as number) - (shape.lz as number));
      requireRoadWidth(separation, pointLabel + ' 路宽（左右边缘间距）');
      return { lx: shape.lx as number, lz: shape.lz as number, rx: shape.rx as number, rz: shape.rz as number };
    });
  } else {
    const hasPointWidth = shapes.some((shape) => shape.hw !== undefined || shape.width !== undefined);
    const keepImplicitWidths = options.allowImplicitWidths === true
      && !hasPointWidth
      && raw.width === undefined
      && raw.widths === undefined;
    if (keepImplicitWidths) {
      // update_road 只改控制点形状时不注入默认宽度：执行侧沿用原道路宽度。
      normalizedPoints = shapes.map((shape, index) => {
        const pointLabel = label + '.points[' + index + ']';
        checkRoadWorldPoint(shape.x as number, shape.z as number, bounds, pointLabel);
        return { x: shape.x as number, z: shape.z as number };
      });
    } else {
      const uniformWidth = raw.width === undefined ? undefined : requireRoadWidth(raw.width, label + '.width');
      let widthsArray: number[] | null = null;
      if (raw.widths !== undefined) {
        if (!Array.isArray(raw.widths)) throw new Error(label + '.widths 必须是宽度数组');
        if (raw.widths.length !== rawPoints.length) {
          throw new Error(label + '.widths 长度（' + raw.widths.length + '）必须与 points 控制点数量（' + rawPoints.length + '）一致');
        }
        widthsArray = raw.widths.map((value: unknown, index: number) =>
          requireRoadWidth(value, label + '.widths[' + index + ']'));
      }
      normalizedPoints = shapes.map((shape, index) => {
        const pointLabel = label + '.points[' + index + ']';
        checkRoadWorldPoint(shape.x as number, shape.z as number, bounds, pointLabel);
        let width: number;
        if (shape.hw !== undefined) width = shape.hw * 2;
        else if (shape.width !== undefined) width = shape.width;
        else if (widthsArray) width = widthsArray[index];
        else if (uniformWidth !== undefined) width = uniformWidth;
        else width = defaultWidth;
        requireRoadWidth(width, pointLabel + ' 宽度');
        return { x: shape.x as number, z: shape.z as number, hw: width / 2 };
      });
    }
  }

  // 清理重复点：闭合环路去掉与首点重合的末尾点；合并连续重复/过近（< 0.05m）点。
  if (closed) {
    while (normalizedPoints.length >= 3) {
      const first = roadPointCenter(normalizedPoints[0]);
      const last = roadPointCenter(normalizedPoints[normalizedPoints.length - 1]);
      if (Math.hypot(first.x - last.x, first.z - last.z) <= SCENE_ASSISTANT_LIMITS.roadDuplicatePointTolerance) {
        normalizedPoints = normalizedPoints.slice(0, -1);
      } else {
        break;
      }
    }
  }
  const deduped: NormalizedRoadPoint[] = [];
  let removed = 0;
  for (const point of normalizedPoints) {
    const previous = deduped[deduped.length - 1];
    if (previous) {
      const a = roadPointCenter(previous);
      const b = roadPointCenter(point);
      if (Math.hypot(a.x - b.x, a.z - b.z) <= SCENE_ASSISTANT_LIMITS.roadDuplicatePointTolerance) {
        removed += 1;
        continue;
      }
    }
    deduped.push(point);
  }
  if (removed > 0) {
    warnings.push('已自动合并 ' + removed + ' 个重复/过近（< ' + SCENE_ASSISTANT_LIMITS.roadDuplicatePointTolerance + 'm）控制点');
  }
  if (deduped.length < (closed ? 3 : 2)) {
    throw new Error(closed ? label + ' 闭合环路至少需要 3 个不同控制点' : label + ' 至少需要 2 个不同控制点');
  }
  if (deduped.length > SCENE_ASSISTANT_LIMITS.maxRoadPoints) {
    throw new Error(label + ' 控制点数量超过上限 ' + SCENE_ASSISTANT_LIMITS.maxRoadPoints);
  }
  normalizedPoints = deduped;

  const centers = normalizedPoints.map(roadPointCenter);
  for (let index = 1; index < centers.length; index += 1) {
    const length = Math.hypot(centers[index].x - centers[index - 1].x, centers[index].z - centers[index - 1].z);
    if (length < SCENE_ASSISTANT_LIMITS.minRoadSegmentMeters - 1e-9) {
      throw new Error(label + ' 第 ' + (index + 1) + ' 与 ' + (index + 2) + ' 个控制点距离 '
        + (Math.round(length * 100) / 100) + 'm，小于最小段长 ' + SCENE_ASSISTANT_LIMITS.minRoadSegmentMeters + 'm，请合并或移开控制点');
    }
  }
  if (closed) {
    const closing = Math.hypot(centers[centers.length - 1].x - centers[0].x, centers[centers.length - 1].z - centers[0].z);
    if (closing < SCENE_ASSISTANT_LIMITS.minRoadSegmentMeters - 1e-9) {
      throw new Error(label + ' 闭合环路首尾控制点（最后一个与第 1 个）距离 '
        + (Math.round(closing * 100) / 100) + 'm，小于最小段长 ' + SCENE_ASSISTANT_LIMITS.minRoadSegmentMeters + 'm');
    }
  }
  const totalLength = polylineLength(centers, closed);
  if (totalLength > SCENE_ASSISTANT_LIMITS.maxRoadLengthMeters) {
    throw new Error(label + ' 道路总长度约 ' + Math.round(totalLength) + 'm 超过上限 ' + SCENE_ASSISTANT_LIMITS.maxRoadLengthMeters + 'm，请分段创建');
  }
  const selfHit = findRoadSelfIntersection(centers, closed);
  if (selfHit) {
    throw new Error(label + ' 道路中心线自交（第 ' + selfHit.a + ' 段与第 ' + selfHit.b + ' 段相交），请调整控制点');
  }
  const widths = normalizedPoints.map((point) => roadPointHalfWidth(point) * 2).filter((value) => Number.isFinite(value));
  const widthMin = widths.length ? Math.min(...widths) : null;
  const widthMax = widths.length ? Math.max(...widths) : null;
  if (widthMin !== null && widthMax !== null && widthMax - widthMin > 0.5 && widthMax / Math.max(0.01, widthMin) > 1.6) {
    warnings.push('相邻/逐点宽度变化较大（最窄 ' + (Math.round(widthMin * 10) / 10) + 'm，最宽 ' + (Math.round(widthMax * 10) / 10) + 'm），请确认是否为预期的逐点变宽/收窄');
  }
  return { format, points: normalizedPoints, widthMin, widthMax, totalLength, warnings };
}

function resolveRoadTypeValue(raw: Record<string, any>, fallback: string, label: string): string {
  const text = cleanString(raw.roadType ?? raw.type ?? raw.objectType, 60).toLowerCase();
  if (!text) return fallback;
  if (!ROAD_TYPE_DEFS[text]) {
    throw new Error(label + ' 未知道路类型：' + text + '（可用：' + Object.keys(ROAD_TYPE_DEFS).join('、') + '）');
  }
  return text;
}

export function normalizeCreateRoadParams(rawInput: unknown, bounds: SceneBounds2D | null): NormalizedRoadParamsResult {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  const label = 'create_road';
  const roadType = resolveRoadTypeValue(raw, 'asphalt-road', label);
  if (raw.closed !== undefined && typeof raw.closed !== 'boolean') throw new Error(label + '.closed 必须是布尔值');
  const closed = raw.closed === true;
  const spec = normalizeRoadPointsSpec(raw, {
    defaultWidth: ROAD_TYPE_DEFS[roadType].defaultWidth,
    bounds,
    closed,
    label,
  });
  const smooth = resolveRoadSmoothOptions(raw, label);
  if (smooth.enabled) {
    const estimate = estimateRoadResampledPointCount(spec.points, closed, smooth.spacing);
    if (estimate > SCENE_ASSISTANT_LIMITS.maxRoadPoints) {
      throw new Error(label + ' 平滑重采样后预计 ' + estimate + ' 个控制点，超过上限 '
        + SCENE_ASSISTANT_LIMITS.maxRoadPoints + '，请增大 resampleSpacing 或减少控制点');
    }
  }
  if (raw.snapToRoadEnds !== undefined && typeof raw.snapToRoadEnds !== 'boolean') {
    throw new Error(label + '.snapToRoadEnds 必须是布尔值');
  }
  const snapRadius = raw.snapRadius === undefined
    ? undefined
    : requireRange(raw.snapRadius, label + '.snapRadius', SCENE_ASSISTANT_LIMITS.minRoadSnapRadius, SCENE_ASSISTANT_LIMITS.maxRoadSnapRadius);
  const y = raw.y === undefined ? undefined : requireRange(raw.y, label + '.y', -200, 1000);
  const name = cleanString(raw.name, 100);
  const alias = cleanString(raw.alias, 80);
  const params: Record<string, any> = {
    roadType,
    ...(name ? { name } : {}),
    ...(alias ? { alias } : {}),
    closed,
    points: spec.points,
    width: Math.round((spec.widthMax ?? ROAD_TYPE_DEFS[roadType].defaultWidth) * 1000) / 1000,
    snapToRoadEnds: raw.snapToRoadEnds !== false,
    ...(snapRadius !== undefined ? { snapRadius } : {}),
    ...(y !== undefined ? { y } : {}),
    ...(smooth.enabled ? { smooth: true } : {}),
    ...(smooth.enabled && smooth.explicitSpacing ? { resampleSpacing: smooth.spacing } : {}),
  };
  return { params, warnings: spec.warnings };
}

export function normalizeUpdateRoadParams(rawInput: unknown, bounds: SceneBounds2D | null): NormalizedRoadParamsResult {
  const raw = isPlainObject(rawInput) ? rawInput : {};
  const label = 'update_road';
  const geometryKeys = ['points', 'width', 'widths', 'closed', 'roadType', 'type', 'objectType', 'smooth', 'resample', 'resampleSpacing', 'smoothSpacing'];
  if (!geometryKeys.some((key) => raw[key] !== undefined)) {
    throw new Error('update_road 至少需要 points/width/widths/closed/roadType/smooth 之一');
  }
  const warnings: string[] = [];
  const normalized: Record<string, any> = {};
  if (raw.roadType !== undefined || raw.type !== undefined || raw.objectType !== undefined) {
    normalized.roadType = resolveRoadTypeValue(raw, 'asphalt-road', label);
  }
  if (raw.closed !== undefined) {
    if (typeof raw.closed !== 'boolean') throw new Error(label + '.closed 必须是布尔值');
    normalized.closed = raw.closed;
  }
  if (raw.name !== undefined) {
    const name = cleanString(raw.name, 100);
    if (name) normalized.name = name;
  }
  if (raw.y !== undefined) normalized.y = requireRange(raw.y, label + '.y', -200, 1000);
  if (raw.snapToRoadEnds !== undefined) {
    if (typeof raw.snapToRoadEnds !== 'boolean') throw new Error(label + '.snapToRoadEnds 必须是布尔值');
    normalized.snapToRoadEnds = raw.snapToRoadEnds;
  }
  if (raw.snapRadius !== undefined) {
    normalized.snapRadius = requireRange(raw.snapRadius, label + '.snapRadius', SCENE_ASSISTANT_LIMITS.minRoadSnapRadius, SCENE_ASSISTANT_LIMITS.maxRoadSnapRadius);
  }
  const smooth = resolveRoadSmoothOptions(raw, label);
  if (smooth.enabled) {
    normalized.smooth = true;
    if (smooth.explicitSpacing) normalized.resampleSpacing = smooth.spacing;
  }
  if (raw.points !== undefined) {
    const closedForValidation = raw.closed === true;
    const defaultType = typeof normalized.roadType === 'string' ? normalized.roadType : 'asphalt-road';
    const spec = normalizeRoadPointsSpec(raw, {
      defaultWidth: ROAD_TYPE_DEFS[defaultType].defaultWidth,
      bounds,
      closed: closedForValidation,
      label,
      allowImplicitWidths: true,
    });
    warnings.push(...spec.warnings);
    if (smooth.enabled) {
      const estimate = estimateRoadResampledPointCount(spec.points, closedForValidation, smooth.spacing);
      if (estimate > SCENE_ASSISTANT_LIMITS.maxRoadPoints) {
        throw new Error(label + ' 平滑重采样后预计 ' + estimate + ' 个控制点，超过上限 '
          + SCENE_ASSISTANT_LIMITS.maxRoadPoints + '，请增大 resampleSpacing 或减少控制点');
      }
    }
    normalized.points = spec.points;
    if (spec.widthMax !== null) normalized.width = Math.round(spec.widthMax * 1000) / 1000;
  } else {
    if (raw.width !== undefined) normalized.width = requireRoadWidth(raw.width, label + '.width');
    if (raw.widths !== undefined) {
      if (!Array.isArray(raw.widths)) throw new Error(label + '.widths 必须是宽度数组');
      if (!raw.widths.length) throw new Error(label + '.widths 不能为空');
      if (raw.widths.length > SCENE_ASSISTANT_LIMITS.maxRoadPoints) {
        throw new Error(label + '.widths 数量超过上限 ' + SCENE_ASSISTANT_LIMITS.maxRoadPoints);
      }
      normalized.widths = raw.widths.map((value: unknown, index: number) =>
        requireRoadWidth(value, label + '.widths[' + index + ']'));
    }
  }
  return { params: normalized, warnings };
}

export function summarizeRoadParams(params: Record<string, any>): {
  controlPoints: number;
  totalLength: number;
  widthMin: number;
  widthMax: number;
  closed: boolean;
} {
  const points: NormalizedRoadPoint[] = Array.isArray(params.points) ? params.points : [];
  const closed = params.closed === true;
  const centers = points.map(roadPointCenter);
  const widths = points.map((point) => roadPointHalfWidth(point) * 2).filter((value) => Number.isFinite(value));
  return {
    controlPoints: points.length,
    totalLength: polylineLength(centers, closed),
    widthMin: widths.length ? Math.min(...widths) : 0,
    widthMax: widths.length ? Math.max(...widths) : 0,
    closed,
  };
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
    create_road: ['roadType', 'objectType', 'name', 'points', 'closed', 'width', 'widths', 'smooth', 'resample', 'resampleSpacing', 'smoothSpacing', 'snapToRoadEnds', 'snapRadius', 'y', 'alias'],
    update_road: ['roadType', 'objectType', 'name', 'points', 'closed', 'width', 'widths', 'smooth', 'resample', 'resampleSpacing', 'smoothSpacing', 'snapToRoadEnds', 'snapRadius', 'y'],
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
    case 'create_road': {
      const label = ROAD_TYPE_DEFS[params.roadType]?.label || '道路';
      const info = summarizeRoadParams(params);
      const namePart = params.name ? '「' + cleanString(params.name, 40) + '」' : '';
      const widthText = Math.abs(info.widthMax - info.widthMin) < 0.05
        ? info.widthMax.toFixed(1)
        : info.widthMin.toFixed(1) + '~' + info.widthMax.toFixed(1);
      return '新建' + label + namePart + '（' + info.controlPoints + ' 个控制点，约 '
        + Math.round(info.totalLength) + 'm，宽 ' + widthText + 'm' + (info.closed ? '，闭合环路' : '') + '）';
    }
    case 'update_road': {
      const parts: string[] = [];
      if (Array.isArray(params.points) && params.points.length) {
        const info = summarizeRoadParams(params);
        parts.push(info.controlPoints + ' 个控制点' + (params.closed === true ? '（闭合环路）' : '')
          + (info.widthMax > 0 ? '，约 ' + Math.round(info.totalLength) + 'm' : ''));
      } else {
        if (params.width !== undefined) parts.push('宽 ' + params.width + 'm');
        if (Array.isArray(params.widths)) parts.push('逐点宽度 ' + params.widths.length + ' 个');
        if (typeof params.closed === 'boolean') parts.push(params.closed ? '闭合环路' : '开放道路');
      }
      if (params.roadType) parts.push('类型改为' + (ROAD_TYPE_DEFS[params.roadType]?.label || params.roadType));
      if (params.name) parts.push('名称「' + cleanString(params.name, 40) + '」');
      if (!parts.length) parts.push('更新参数');
      return '修改道路（' + parts.join('，') + '）';
    }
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
      const opWarnings: string[] = [];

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
      } else if (action === 'create_road') {
        const result = normalizeCreateRoadParams(params, bounds);
        normalizedParams = result.params;
        opWarnings.push(...result.warnings);
        estimate = 0;
        registerProduced(opId, 1);
        const alias = cleanString(params.alias, 80);
        if (alias) registerProduced(alias, 1);
      } else if (action === 'update_road') {
        if (target.ids.length !== 1) throw new Error('update_road 每次动作只能指定一个 targetId');
        const result = normalizeUpdateRoadParams(params, bounds);
        normalizedParams = result.params;
        opWarnings.push(...result.warnings);
        estimate = 1;
      }

      // 目标存在性校验（list actions 与 modify）
      if (action !== 'create_asset' && action !== 'place_instances' && action !== 'create_road') {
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
          if (action === 'update_road') {
            const meta = context.knownObjects.get(target.ids[0]);
            const hasPath = Array.isArray(meta?.path?.points) && meta.path.points.length >= 2;
            if (meta && meta.category !== 'road' && !hasPath) {
              throw new Error('目标“' + (meta.name || meta.id) + '”不是道路对象；update_road 只能修改场景中的折线/直线道路');
            }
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
      if (opWarnings.length) {
        operation.warnings = opWarnings.slice(0, 5);
        for (const warning of opWarnings.slice(0, 5)) warnings.push('#' + (index + 1) + ' ' + action + '：' + warning);
      }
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
    '道路动作（create_road / update_road，编辑台引擎执行）：roadType 可选 asphalt-road（柏油路，默认宽 6m）/ concrete-road（水泥路，4m）/ brick-walkway（砖石人行道，2.4m）/ stone-path（石板步道，2m）。points 是世界坐标（米）控制点数组，支持中心点 {x,z}、带宽度 {x,z,hw}（hw 为半宽）或 {x,z,width}、左右边缘点 {lx,lz,rx,rz}（不对称变宽；同一条道路不要混用中心点与边缘点）；width 统一宽度（1~20m），widths 为逐点全宽数组（与 points 等长，用于逐点变宽/收窄），也可每个点给 hw。closed:true 生成首尾相接的闭合环路（至少 3 个不同控制点，如绕湖一圈；末尾重复首点会被自动去掉）。smooth:true（或 resampleSpacing 1~50m，默认 4m）会按平滑曲线重采样中心线/路缘，让少量控制点拉出顺滑弯道；不开启时控制点之间路缘本身也会平滑弯曲。snapToRoadEnds 默认 true：开放道路起点/终点距已有道路端点 ≤ 2.5m（snapRadius 0.5~10m）会自动吸附对接；创建/修改后引擎自动重建与其它道路的路口面。update_road 需 target.ids 指定恰好一条已有道路（可拉伸的折线/直线道路），可只给 points/width/widths/closed/roadType/smooth 中需要修改的字段：只给 points 时默认沿用原道路宽度，只给 width/widths 时沿用现有控制点，closed 切换环路/开放。',
    '道路规范：控制点/边缘坐标必须有限且在场景边界内（含 ' + SCENE_ASSISTANT_LIMITS.boundsMarginMeters + 'm 余量）；相邻控制点（含闭合段）≥ ' + SCENE_ASSISTANT_LIMITS.minRoadSegmentMeters + 'm；单条道路 ≤ ' + SCENE_ASSISTANT_LIMITS.maxRoadPoints + ' 个控制点、总长 ≤ ' + SCENE_ASSISTANT_LIMITS.maxRoadLengthMeters + 'm；宽度 ' + SCENE_ASSISTANT_LIMITS.minRoadWidthMeters + '~' + SCENE_ASSISTANT_LIMITS.maxRoadWidthMeters + 'm；中心线不得自交（开放道路非相邻段、闭合环路蝴蝶结）；重复/过近（<0.05m）控制点自动合并，过短段（1m~）会被拒绝。与建筑/水体/校门重叠穿越或与已有道路大段并行重叠会在执行时给出明确警告（确认后仍可执行）；与已有道路端点相接或垂直相交属于正常接路/路口，会自动重建路口面，不视为冲突。',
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
    '- 例如「绕湖一圈修一条环路」：从 sceneInventory / sceneContext 中找到水体（category=water，可能带 polygon/bounds）；沿水体轮廓外扩约（路宽/2 + 2~3m）取 6~10 个顺时针或逆时针控制点（不落进水体内），closed:true，smooth:true（可配 resampleSpacing 4~6），用 create_road 一次生成；用建筑/校门/已有道路范围避让，必要时在 warnings 说明穿行/临水情况。',
    '- 例如「从南门到图书馆加一条弯道，路口变宽」：用 sceneContext.gates 找南门坐标，用图书馆 bounds 取靠路一侧入口点；在两点之间按道路/空地走向给 3~6 个曲线控制点，起点或终点靠近已有道路端点时会自动吸附（snapToRoadEnds 默认 true）；变宽用 widths（如靠路口 7m、弯中 5m，全长逐点给出）或每个点 hw；新路用 create_road，修改已有道路形状/宽度/闭合用 update_road，路口面自动重建。',
    '- 修改现有对象：资产实例/树/建筑用 transform_instances、duplicate_instances、delete_instances、set_instance_override；程序化源码模型继续用 modify_model；折线/直线道路的形状、宽度、闭合状态用 update_road。',
    '- 大批量实例：用沿路径等距排布并选择合理墙段长度（例如 6-12m），必要时拆成多个动作（单动作 ≤ ' + SCENE_ASSISTANT_LIMITS.maxInstancesPerAction + '，单计划 ≤ ' + SCENE_ASSISTANT_LIMITS.maxTotalInstancesPerPlan + '）。',
    '- 不要虚构运行时碰撞检测结论；可提示“执行后由引擎按实际实例更新碰撞/可行走并做越界/重叠警告”。',
  ].join('\n');
}
