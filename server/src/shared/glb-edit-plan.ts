/**
 * Plan-first scope validation for structured GLB AI edits.
 * AI returns a JSON plan first (when planFirst is requested); every structured
 * operation is then checked against the plan targets and allowed operation kinds.
 */

export const GLB_PLAN_OPERATION_TYPES = [
  'setMaterial',
  'setVisibility',
  'setTransform',
  'deletePart',
  'duplicatePart',
  'addPrimitive',
  'setCollider',
] as const;

export type GlbPlanOperationType = typeof GLB_PLAN_OPERATION_TYPES[number];

export type GlbModificationPlan = {
  version: 1;
  goal: string;
  targetPartIds: string[];
  targetMaterialIds: string[];
  protectedPartIds: string[];
  allowedOperations: GlbPlanOperationType[];
  expectedVisualChange: string;
};

export type GlbPlanContext = {
  partIds?: string[];
  materialIds?: string[];
  parts?: Array<{ id: string; materialIds?: string[] }>;
  materials?: Array<{ id: string; sharedByParts?: number }>;
  selectedPartId?: string;
};

const OPERATION_ALIASES: Record<string, GlbPlanOperationType> = {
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

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function cleanIdList(value: unknown, max = 200): string[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value.slice(0, max + 1)) {
    if (typeof item !== 'string') return null;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function contextParts(context: GlbPlanContext = {}): Array<{ id: string; materialIds: string[] }> {
  if (Array.isArray(context.parts) && context.parts.length) {
    return context.parts
      .filter(part => isRecord(part) && typeof part.id === 'string' && part.id.trim())
      .map(part => ({
        id: part.id.trim(),
        materialIds: Array.isArray(part.materialIds)
          ? part.materialIds.filter((id: unknown): id is string => typeof id === 'string').map(id => id.trim()).filter(Boolean)
          : [],
      }));
  }
  const ids = Array.isArray(context.partIds)
    ? context.partIds
    : (Array.isArray(context.parts) ? context.parts.map(part => part?.id) : []);
  return [...new Set(ids.map(id => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))]
    .map(id => ({ id, materialIds: [] }));
}

function contextMaterialIds(context: GlbPlanContext = {}): Set<string> {
  const ids = new Set<string>();
  if (Array.isArray(context.materialIds)) {
    for (const id of context.materialIds) if (typeof id === 'string' && id.trim()) ids.add(id.trim());
  }
  if (Array.isArray(context.materials)) {
    for (const material of context.materials) {
      if (isRecord(material) && typeof material.id === 'string' && material.id.trim()) ids.add(material.id.trim());
    }
  }
  for (const part of contextParts(context)) {
    for (const id of part.materialIds) ids.add(id);
  }
  return ids;
}

/** Validate raw plan JSON against the current GLB catalog. Returns null when valid. */
export function describeGlbModificationPlanProblem(input: unknown, context: GlbPlanContext = {}): string | null {
  if (!isRecord(input)) return '修改计划必须是 JSON 对象';
  if (!cleanText(input.goal, 600)) return '修改计划缺少 goal';
  if (typeof input.goal === 'string' && input.goal.length > 600) return '修改计划 goal 过长';
  if (!cleanText(input.expectedVisualChange, 600)) return '修改计划缺少 expectedVisualChange';
  if (typeof input.expectedVisualChange === 'string' && input.expectedVisualChange.length > 600) return '修改计划 expectedVisualChange 过长';
  if (!Array.isArray(input.allowedOperations) || !input.allowedOperations.length || input.allowedOperations.length > GLB_PLAN_OPERATION_TYPES.length) {
    return '修改计划 allowedOperations 需要 1–' + GLB_PLAN_OPERATION_TYPES.length + ' 项操作类型';
  }
  const allowedOperations: GlbPlanOperationType[] = [];
  for (const raw of input.allowedOperations) {
    const op = typeof raw === 'string' ? OPERATION_ALIASES[raw.trim()] : undefined;
    if (!op) return '修改计划 allowedOperations 包含不支持的操作：' + String(raw);
    if (!allowedOperations.includes(op)) allowedOperations.push(op);
  }
  const partLists = contextParts(context);
  const partIds = new Set(partLists.map(part => part.id));
  const hasPartCatalog = partIds.size > 0;
  const materialIds = contextMaterialIds(context);
  const targetPartIds = cleanIdList(input.targetPartIds);
  if (targetPartIds === null) return 'targetPartIds 必须是字符串数组';
  if (targetPartIds.length > 40) return 'targetPartIds 超过 40 项';
  const targetMaterialIds = input.targetMaterialIds === undefined ? [] : cleanIdList(input.targetMaterialIds);
  if (targetMaterialIds === null) return 'targetMaterialIds 必须是字符串数组';
  if (targetMaterialIds.length > 40) return 'targetMaterialIds 超过 40 项';
  const usesAdd = allowedOperations.includes('addPrimitive') || allowedOperations.includes('duplicatePart');
  if (!targetPartIds.length && !targetMaterialIds.length && !usesAdd) {
    return '修改计划缺少有效的目标部件或材质';
  }
  const selectedPartId = cleanText(context.selectedPartId, 200);
  const selectedPart = selectedPartId ? partLists.find(part => part.id === selectedPartId) : null;
  for (const id of targetPartIds) {
    if (id === 'bounds') continue;
    if (hasPartCatalog && !partIds.has(id)) return 'targetPartIds 包含不存在的部件：' + id;
    if (selectedPartId && id !== selectedPartId) return 'targetPartIds 超出选中部件范围：' + id;
  }
  for (const id of targetMaterialIds) {
    if (materialIds.size && !materialIds.has(id)) return 'targetMaterialIds 包含不存在的材质：' + id;
    if (selectedPartId) {
      const allowedMaterialIds = new Set(selectedPart?.materialIds || []);
      if (allowedMaterialIds.size && !allowedMaterialIds.has(id)) {
        return 'targetMaterialIds 超出选中部件范围：' + id;
      }
    }
    if (hasPartCatalog) {
      const sharingParts = partLists.filter(part => part.materialIds.includes(id)).map(part => part.id);
      if (sharingParts.length > 1) {
        const unprotected = sharingParts.filter(partId => !targetPartIds.includes(partId));
        if (unprotected.length) {
          return 'targetMaterialIds 中的材质被多个部件共享，需要同时列出受影响部件：' + id + '（' + unprotected.join('、') + '）';
        }
      }
    }
  }
  const protectedPartIds = input.protectedPartIds === undefined ? [] : cleanIdList(input.protectedPartIds);
  if (protectedPartIds === null) return 'protectedPartIds 必须是字符串数组';
  for (const id of protectedPartIds) {
    if (hasPartCatalog && !partIds.has(id)) return 'protectedPartIds 包含不存在的部件：' + id;
    if (targetPartIds.includes(id)) return 'protectedPartIds 不能包含目标部件：' + id;
  }
  return null;
}

export function normalizeGlbModificationPlan(input: unknown, context: GlbPlanContext = {}): GlbModificationPlan | null {
  if (describeGlbModificationPlanProblem(input, context)) return null;
  const raw = input as Record<string, any>;
  const partLists = contextParts(context);
  const targetPartIds = cleanIdList(raw.targetPartIds) || [];
  const targetMaterialIds = raw.targetMaterialIds === undefined ? [] : (cleanIdList(raw.targetMaterialIds) || []);
  const allowedOperations: GlbPlanOperationType[] = [];
  for (const rawOp of raw.allowedOperations) {
    const op = OPERATION_ALIASES[String(rawOp).trim()];
    if (op && !allowedOperations.includes(op)) allowedOperations.push(op);
  }
  const explicitProtected = cleanIdList(raw.protectedPartIds) || [];
  const protectedPartIds = explicitProtected.length
    ? explicitProtected
    : partLists.map(part => part.id).filter(id => !targetPartIds.includes(id));
  return {
    version: 1,
    goal: cleanText(raw.goal, 600),
    targetPartIds,
    targetMaterialIds,
    protectedPartIds,
    allowedOperations,
    expectedVisualChange: cleanText(raw.expectedVisualChange, 600),
  };
}

export function summarizeGlbModificationPlan(input: unknown, context: GlbPlanContext = {}): string {
  const plan = normalizeGlbModificationPlan(input, context);
  if (!plan) {
    const problem = describeGlbModificationPlanProblem(input, context);
    return problem ? '修改计划无效：' + problem : '修改计划无效';
  }
  const targets = [
    ...plan.targetPartIds.map(id => '部件 ' + id),
    ...plan.targetMaterialIds.map(id => '材质 ' + id),
  ];
  return [
    '修改计划：' + plan.goal,
    '目标：' + (targets.length ? targets.join('、') : '新增部件'),
    '操作：' + plan.allowedOperations.join('、'),
    '预期视觉变化：' + plan.expectedVisualChange,
  ].join('；');
}

/** Validate that every normalized operation stays within the plan scope. */
export function describeGlbOperationScopeProblems(
  operationsInput: unknown,
  planInput: unknown,
  context: GlbPlanContext = {},
): string[] {
  const plan = normalizeGlbModificationPlan(planInput, context);
  if (!plan) return [describeGlbModificationPlanProblem(planInput, context) || '修改计划无效'];
  if (!Array.isArray(operationsInput)) return ['operations 必须是数组'];
  const partLists = contextParts(context);
  const existingPartIds = new Set(partLists.map(part => part.id));
  const addedPartIds = new Set<string>();
  // First pass collects newly declared part ids so collider/material ops can reference them.
  for (const raw of operationsInput) {
    if (!isRecord(raw)) continue;
    const op = OPERATION_ALIASES[cleanText(raw.op, 60)];
    if ((op === 'addPrimitive' || op === 'duplicatePart') && typeof raw.partId === 'string' && raw.partId.trim()) {
      const id = raw.partId.trim();
      if (!existingPartIds.has(id)) addedPartIds.add(id);
    }
  }
  const problems: string[] = [];
  for (let index = 0; index < operationsInput.length; index += 1) {
    const raw = operationsInput[index];
    const label = 'operations[' + index + ']';
    if (!isRecord(raw)) {
      problems.push(label + ' 必须是对象');
      continue;
    }
    const op = OPERATION_ALIASES[cleanText(raw.op, 60)];
    if (!op) continue; // unknown ops are dropped by normalization; not a scope escape
    if (!plan.allowedOperations.includes(op)) {
      problems.push(label + ' 使用了计划未允许的操作：' + op);
      continue;
    }
    const targetAllowed = (id: string, labelPrefix: string) => {
      const normalized = id.trim();
      if (!normalized) {
        problems.push(labelPrefix + ' 缺少目标 ID');
        return;
      }
      if (normalized === 'bounds') {
        if (!plan.targetPartIds.includes('bounds')) problems.push(labelPrefix + ' 目标整模包围盒未在计划中声明');
        return;
      }
      if (plan.protectedPartIds.includes(normalized) || (existingPartIds.has(normalized) && !plan.targetPartIds.includes(normalized))) {
        problems.push(labelPrefix + ' 修改了计划外部件：' + normalized);
        return;
      }
      if (!existingPartIds.has(normalized) && !addedPartIds.has(normalized)) {
        problems.push(labelPrefix + ' 目标不存在且不属于计划新增部件：' + normalized);
      }
    };
    if (op === 'setMaterial') {
      const partId = cleanText(raw.partId, 200);
      const materialId = cleanText(raw.materialId, 200);
      if (partId) targetAllowed(partId, label + ' setMaterial');
      if (materialId) {
        const additionTarget = materialId.startsWith('addition:') ? materialId.slice('addition:'.length) : '';
        const allowed = plan.targetMaterialIds.includes(materialId)
          || Boolean(additionTarget && plan.targetPartIds.includes(additionTarget))
          || Boolean(partId && plan.targetPartIds.includes(partId) && partLists.some(part => part.id === partId && part.materialIds.includes(materialId)));
        if (!allowed) problems.push(label + ' setMaterial 修改了计划外材质：' + materialId);
      }
    } else if (op === 'setVisibility' || op === 'setTransform' || op === 'deletePart' || op === 'duplicatePart') {
      const partId = cleanText(raw.partId, 200);
      targetAllowed(partId, label + ' ' + op);
    } else if (op === 'setCollider') {
      const target = cleanText(raw.target, 120);
      const partId = cleanText(raw.partId, 200);
      if (target === 'bounds' || partId === 'bounds' || partId === 'sandbox-glb-bounds') {
        targetAllowed('bounds', label + ' setCollider');
      } else {
        targetAllowed(partId, label + ' setCollider');
      }
    }
    // addPrimitive creates a new part id once the operation kind itself is in the plan.
  }
  return [...new Set(problems)];
}

export const GLB_MODIFICATION_PLAN_CONTRACT: readonly string[] = [
  'You are a modification planner for an uploaded GLB model edit layer. Return ONLY one JSON object; do not return code, Markdown or explanations.',
  'JSON schema: {"goal":string,"targetPartIds":[existing part ids (or "bounds" for the whole-model bounds collider),...],"targetMaterialIds":[existing material ids], "allowedOperations":["setMaterial"|"setVisibility"|"setTransform"|"deletePart"|"duplicatePart"|"addPrimitive"|"setCollider"],"protectedPartIds":[part ids that must not change](optional),"expectedVisualChange":string}.',
  'Every existing part/material id must come from the supplied parts/materials catalog. Never invent existing ids. Keep the plan minimal and faithful to the instruction.',
  'targetPartIds must include every existing part the operations will touch. targetMaterialIds may only include materials whose shared parts are all listed in targetPartIds. When selectedPartId is provided, only that part (and its own materials) may be targeted unless the user explicitly requested a global change.',
  'For addPrimitive/duplicatePart include the operation kind in allowedOperations. For whole-model bounds collider changes include "bounds" in targetPartIds and "setCollider" in allowedOperations.',
  'protectedPartIds lists parts that must not change. expectedVisualChange must describe the concrete visible difference the reviewer should verify after the edit.',
  'Return JSON only.',
];
