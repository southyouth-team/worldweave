// GLB 直接编辑的结构化操作校验（服务端）：AI 只返回数据，不执行任何代码。
export const GLB_AI_EDIT_MAX_OPERATIONS = 40;
export const GLB_AI_PRIMITIVE_SHAPES = ['box', 'cylinder', 'cone', 'sphere'] as const;

export type GlbEditOperation = Record<string, unknown> & { op: string };

const OPERATION_ALIASES: Record<string, string> = {
  setMaterial: 'setMaterial',
  setColor: 'setMaterial',
  changeMaterial: 'setMaterial',
  setVisibility: 'setVisibility',
  setVisible: 'setVisibility',
  hidePart: 'setVisibility',
  showPart: 'setVisibility',
  setTransform: 'setTransform',
  transformPart: 'setTransform',
  movePart: 'setTransform',
  deletePart: 'deletePart',
  removePart: 'deletePart',
  duplicatePart: 'duplicatePart',
  copyPart: 'duplicatePart',
  addPrimitive: 'addPrimitive',
  addPart: 'addPrimitive',
  addParametricPart: 'addPrimitive',
  setCollider: 'setCollider',
  setBlocksMovement: 'setCollider',
};

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanText(value: unknown, maxLength = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function clampUnit(value: unknown): number | null {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.min(1, Math.max(0, number));
}

function normalizeDimension(value: unknown, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(200, Math.max(0.02, number));
}

function normalizeColor(value: unknown): string | null {
  const text = cleanText(value, 16).toLowerCase();
  return /^#[0-9a-f]{6}$/.test(text) ? text : null;
}

function normalizeVector(value: unknown): number[] | null {
  if (Array.isArray(value)) {
    const numbers = [0, 1, 2].map((index) => Number(value[index]));
    return numbers.every(Number.isFinite) ? numbers : null;
  }
  if (isRecord(value)) {
    const numbers = ['x', 'y', 'z'].map((axis) => Number(value[axis]));
    return numbers.every(Number.isFinite) ? numbers : null;
  }
  return null;
}

function materialFields(raw: Record<string, any>): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  const color = normalizeColor(raw.color);
  if (color) fields.color = color;
  for (const field of ['roughness', 'metalness', 'opacity']) {
    if (raw[field] === undefined || raw[field] === null) continue;
    const value = clampUnit(raw[field]);
    if (value !== null) fields[field] = value;
  }
  return fields;
}

export function normalizeGlbAiEditOperation(raw: unknown): GlbEditOperation | null {
  if (!isRecord(raw)) return null;
  const rawOp = cleanText(raw.op, 60);
  const op = OPERATION_ALIASES[rawOp];
  if (!op) return null;
  if (op === 'setMaterial') {
    const partId = cleanText(raw.partId, 200);
    const materialId = cleanText(raw.materialId, 200);
    if (!partId && !materialId) return null;
    const fields = materialFields(raw);
    if (!Object.keys(fields).length) return null;
    return { op, ...(partId ? { partId } : {}), ...(materialId ? { materialId } : {}), ...fields };
  }
  if (op === 'setVisibility') {
    const partId = cleanText(raw.partId, 200);
    if (!partId) return null;
    let visible: boolean | null = null;
    if (typeof raw.visible === 'boolean') visible = raw.visible;
    else if (typeof raw.hidden === 'boolean') visible = !raw.hidden;
    else if (rawOp === 'hidePart') visible = false;
    else if (rawOp === 'showPart') visible = true;
    if (visible === null) return null;
    return { op, partId, visible };
  }
  if (op === 'setTransform') {
    const partId = cleanText(raw.partId, 200);
    if (!partId) return null;
    const result: GlbEditOperation = { op, partId };
    for (const field of ['position', 'rotation', 'scale']) {
      if (raw[field] === undefined || raw[field] === null) continue;
      const vector = normalizeVector(raw[field]);
      if (vector) result[field] = vector;
    }
    if (!result.position && !result.rotation && !result.scale) return null;
    return result;
  }
  if (op === 'deletePart') {
    const partId = cleanText(raw.partId, 200);
    if (!partId) return null;
    return { op, partId };
  }
  if (op === 'duplicatePart') {
    const partId = cleanText(raw.partId, 200);
    if (!partId) return null;
    const result: GlbEditOperation = { op, partId };
    const newPartId = cleanText(raw.newPartId, 120);
    if (newPartId) result.newPartId = newPartId;
    const name = cleanText(raw.name, 120);
    if (name) result.name = name;
    for (const field of ['position', 'offset', 'rotation', 'scale']) {
      if (raw[field] === undefined || raw[field] === null) continue;
      const vector = normalizeVector(raw[field]);
      if (vector) result[field] = vector;
    }
    Object.assign(result, materialFields(raw));
    if (typeof raw.blocksMovement === 'boolean') result.blocksMovement = raw.blocksMovement;
    return result;
  }
  if (op === 'addPrimitive') {
    const shape = (GLB_AI_PRIMITIVE_SHAPES as readonly string[]).includes(raw.shape) ? raw.shape : 'box';
    const rawDims = isRecord(raw.dimensions) ? raw.dimensions : {};
    const sizeArray = Array.isArray(raw.size) ? raw.size : null;
    const readDim = (key: string, fallback: number, index = -1): number => normalizeDimension(
      raw[key] ?? rawDims[key] ?? (sizeArray && index >= 0 ? sizeArray[index] : undefined)
        ?? (sizeArray && sizeArray.length === 1 ? sizeArray[0] : undefined),
      fallback,
    );
    let dimensions: Record<string, number>;
    if (shape === 'box') {
      dimensions = { width: readDim('width', 1, 0), height: readDim('height', 1, 1), depth: readDim('depth', 1, 2) };
    } else if (shape === 'sphere') {
      dimensions = { radius: readDim('radius', 0.5, 0) };
    } else if (shape === 'cylinder') {
      const radius = readDim('radius', 0.5, 0);
      dimensions = {
        radiusTop: normalizeDimension(raw.radiusTop ?? rawDims.radiusTop, radius),
        radiusBottom: normalizeDimension(raw.radiusBottom ?? rawDims.radiusBottom, radius),
        height: normalizeDimension(raw.height ?? rawDims.height ?? (sizeArray && sizeArray.length >= 2 ? sizeArray[1] : undefined), 1),
      };
    } else {
      dimensions = {
        radius: readDim('radius', normalizeDimension(raw.radiusBottom ?? rawDims.radiusBottom, 0.5), 0),
        height: normalizeDimension(raw.height ?? rawDims.height ?? (sizeArray && sizeArray.length >= 2 ? sizeArray[1] : undefined), 1),
      };
    }
    const result: GlbEditOperation = {
      op,
      name: cleanText(raw.name, 120) || `${shape} 部件`,
      shape,
      dimensions,
    };
    const partId = cleanText(raw.partId, 120);
    if (partId) result.partId = partId;
    const position = raw.position !== undefined && raw.position !== null ? normalizeVector(raw.position) : null;
    const groundY = shape === 'sphere' ? dimensions.radius : dimensions.height / 2;
    result.position = position || [0, groundY, 0];
    if (raw.rotation !== undefined && raw.rotation !== null) {
      const rotation = normalizeVector(raw.rotation);
      if (rotation) result.rotation = rotation;
    }
    if (raw.scale !== undefined && raw.scale !== null) {
      const scale = normalizeVector(raw.scale);
      if (scale) result.scale = scale;
    }
    Object.assign(result, materialFields(raw));
    if (typeof raw.blocksMovement === 'boolean') result.blocksMovement = raw.blocksMovement;
    return result;
  }
  if (op === 'setCollider') {
    let blocksMovement: boolean | null = null;
    if (typeof raw.blocksMovement === 'boolean') blocksMovement = raw.blocksMovement;
    else if (typeof raw.blocks === 'boolean') blocksMovement = raw.blocks;
    if (blocksMovement === null) return null;
    const target = cleanText(raw.target, 120);
    const partId = cleanText(raw.partId, 200);
    if (target === 'bounds' || partId === 'bounds' || partId === 'sandbox-glb-bounds') {
      return { op, target: 'bounds', blocksMovement };
    }
    if (!partId) return null;
    return { op, partId, blocksMovement };
  }
  return null;
}

export function normalizeGlbAiEditOperations(raw: unknown): GlbEditOperation[] {
  const source = Array.isArray(raw) ? raw.slice(0, GLB_AI_EDIT_MAX_OPERATIONS * 2) : [];
  const operations: GlbEditOperation[] = [];
  for (const item of source) {
    if (operations.length >= GLB_AI_EDIT_MAX_OPERATIONS) break;
    const operation = normalizeGlbAiEditOperation(item);
    if (operation) operations.push(operation);
  }
  return operations;
}

export function normalizeGlbAiEditResult(raw: unknown): {
  reply: string;
  changeSummary: string;
  operations: GlbEditOperation[];
} {
  const source = isRecord(raw) ? raw : {};
  const operations = normalizeGlbAiEditOperations(source.operations);
  const changeSummary = cleanText(source.changeSummary, 1000)
    || (operations.length ? `已生成 ${operations.length} 项修改` : '');
  const reply = cleanText(source.reply, 4000) || changeSummary || 'AI 已处理该指令';
  return { reply, changeSummary: changeSummary || reply, operations };
}
