/**
 * Plan-first scope contract for AI edits of procedural Three.js models.
 *
 * The model must first produce a machine-checkable edit plan listing target
 * parts (existing componentIds), change types, protected parts and the expected
 * visual change. The server validates the plan before any code is requested,
 * and rejects candidates whose metadata changes parts outside the plan.
 */

export const MODIFICATION_CHANGE_TYPES = [
  'material',
  'color',
  'geometry',
  'proportion',
  'add',
  'remove',
  'visibility',
  'parameter',
  'other',
] as const;

export type ModificationChangeType = typeof MODIFICATION_CHANGE_TYPES[number];

export type ModificationPlanTarget = {
  partId?: string;
  newPartId?: string;
  changeType: ModificationChangeType;
  requirement: string;
};

export type ModificationPlan = {
  version: 1;
  goal: string;
  targets: ModificationPlanTarget[];
  targetPartIds: string[];
  protectedPartIds: string[];
  plannedNewPartIds: string[];
  expectedVisualChange: string;
};

export type ModificationPlanPart = { id: string; parentId?: string; [key: string]: unknown };

const CHANGE_TYPE_ALIASES: Record<string, ModificationChangeType> = {
  material: 'material',
  texture: 'material',
  appearance: 'material',
  color: 'color',
  colour: 'color',
  geometry: 'geometry',
  shape: 'geometry',
  mesh: 'geometry',
  proportion: 'proportion',
  scale: 'proportion',
  size: 'proportion',
  add: 'add',
  create: 'add',
  insert: 'add',
  remove: 'remove',
  delete: 'remove',
  visibility: 'visibility',
  visibility_toggle: 'visibility',
  hide: 'visibility',
  show: 'visibility',
  parameter: 'parameter',
  param: 'parameter',
  other: 'other',
};

const PART_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function normalizeChangeType(value: unknown): ModificationChangeType | null {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return CHANGE_TYPE_ALIASES[text] || null;
}

function uniqueStrings(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    const text = item.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
  }
  return result;
}

export type ModificationPlanContext = {
  parts?: ModificationPlanPart[];
  partIds?: string[];
  selectedPartId?: string;
};

function contextPartList(context: ModificationPlanContext = {}): ModificationPlanPart[] {
  if (Array.isArray(context.parts) && context.parts.length) {
    return context.parts
      .filter((part): part is ModificationPlanPart => isRecord(part) && typeof part.id === 'string' && Boolean(part.id.trim()))
      .map(part => ({ ...part, id: part.id.trim() }));
  }
  const ids = Array.isArray(context.partIds)
    ? context.partIds
    : Array.isArray(context.parts)
      ? context.parts.map(part => (isRecord(part) ? String(part?.id || '') : ''))
      : [];
  return [...new Set(ids.map(id => id.trim()).filter(Boolean))].map(id => ({ id }));
}

function descendantIds(parts: ModificationPlanPart[], rootId: string): string[] {
  const children = new Map<string, string[]>();
  for (const part of parts) {
    if (typeof part.parentId === 'string' && part.parentId.trim()) {
      const parentId = part.parentId.trim();
      const list = children.get(parentId) || [];
      list.push(part.id);
      children.set(parentId, list);
    }
  }
  const result: string[] = [];
  const queue = [...(children.get(rootId) || [])];
  while (queue.length) {
    const id = queue.shift()!;
    if (result.includes(id)) continue;
    result.push(id);
    queue.push(...(children.get(id) || []));
  }
  return result;
}

function selectedSubtreeIds(parts: ModificationPlanPart[], selectedPartId: string): Set<string> {
  const ids = new Set<string>([selectedPartId]);
  for (const id of descendantIds(parts, selectedPartId)) ids.add(id);
  return ids;
}

/** Validate raw modification plan; returns null when valid (context-aware). */
export function describeModificationPlanProblem(input: unknown, context: ModificationPlanContext = {}): string | null {
  if (!isRecord(input)) return '修改计划必须是 JSON 对象';
  const goal = cleanText(input.goal, 600);
  if (!goal) return '修改计划缺少 goal';
  if (typeof input.goal === 'string' && input.goal.length > 600) return '修改计划 goal 过长';
  const expected = cleanText(input.expectedVisualChange, 600);
  if (!expected) return '修改计划缺少 expectedVisualChange（预期视觉变化）';
  if (typeof input.expectedVisualChange === 'string' && input.expectedVisualChange.length > 600) {
    return '修改计划 expectedVisualChange 过长';
  }
  const rawTargets = input.targets;
  if (!Array.isArray(rawTargets) || rawTargets.length < 1 || rawTargets.length > 20) {
    return '修改计划 targets 需要 1–20 个目标';
  }
  const parts = contextPartList(context);
  const partIds = new Set(parts.map(part => part.id));
  const hasPartCatalog = partIds.size > 0;
  const selectedId = typeof context.selectedPartId === 'string' ? context.selectedPartId.trim() : '';
  const selectedSubtree = selectedId !== '' && hasPartCatalog && partIds.has(selectedId)
    ? selectedSubtreeIds(parts, selectedId)
    : null;

  const targetPartIds: string[] = [];
  const plannedNewPartIds: string[] = [];
  let addTargetCount = 0;
  let existingTargetCount = 0;
  for (let index = 0; index < rawTargets.length; index += 1) {
    const target = rawTargets[index];
    const label = 'targets[' + index + ']';
    if (!isRecord(target)) return label + ' 必须是对象';
    const changeType = normalizeChangeType(target.changeType);
    if (!changeType) return label + '.changeType 不受支持：' + String(target.changeType);
    if (typeof target.requirement !== 'string' || !target.requirement.trim()) return label + '.requirement 缺失';
    if (target.requirement.length > 600) return label + '.requirement 过长';
    if (changeType === 'add') {
      addTargetCount += 1;
      const newPartId = typeof target.newPartId === 'string' ? target.newPartId.trim() : '';
      if (!newPartId || !PART_ID_PATTERN.test(newPartId)) return label + '.newPartId 必须是新增部件的稳定 ID';
      if (hasPartCatalog && partIds.has(newPartId)) return label + '.newPartId 与现有部件冲突：' + newPartId;
      if (!plannedNewPartIds.includes(newPartId)) plannedNewPartIds.push(newPartId);
    }
    if (target.partId !== undefined && target.partId !== null && target.partId !== '') {
      if (typeof target.partId !== 'string') return label + '.partId 必须是字符串';
      const partId = target.partId.trim();
      if (!partId) return label + '.partId 不能为空';
      if (hasPartCatalog && !partIds.has(partId)) return label + '.partId 不在当前模型中：' + partId;
      if (selectedSubtree && !selectedSubtree.has(partId)) {
        return label + '.partId 超出了选中部件范围：' + partId;
      }
      if (changeType !== 'add') existingTargetCount += 1;
      if (changeType !== 'add' && !targetPartIds.includes(partId)) targetPartIds.push(partId);
    } else if (changeType !== 'add') {
      return label + '.partId 缺失：修改必须指向当前模型中的目标部件';
    }
  }
  const explicitTargetIds = input.targetPartIds === undefined ? null : uniqueStrings(input.targetPartIds);
  if (input.targetPartIds !== undefined && explicitTargetIds === null) return 'targetPartIds 必须是字符串数组';
  for (const id of explicitTargetIds || []) {
    if (hasPartCatalog && !partIds.has(id)) return 'targetPartIds 包含不存在的部件：' + id;
    if (selectedSubtree && !selectedSubtree.has(id)) return 'targetPartIds 超出选中部件范围：' + id;
    if (!targetPartIds.includes(id)) targetPartIds.push(id);
  }
  if (hasPartCatalog && !existingTargetCount && !targetPartIds.length && !addTargetCount) {
    return '修改计划缺少有效的目标部件';
  }
  const explicitProtected = input.protectedPartIds === undefined ? null : uniqueStrings(input.protectedPartIds);
  if (input.protectedPartIds !== undefined && explicitProtected === null) return 'protectedPartIds 必须是字符串数组';
  for (const id of explicitProtected || []) {
    if (hasPartCatalog && !partIds.has(id)) return 'protectedPartIds 包含不存在的部件：' + id;
    if (targetPartIds.includes(id) || plannedNewPartIds.includes(id)) {
      return 'protectedPartIds 不能包含目标部件：' + id;
    }
  }
  return null;
}

/** Normalize a validated plan; returns null when invalid. */
export function normalizeModificationPlan(input: unknown, context: ModificationPlanContext = {}): ModificationPlan | null {
  if (describeModificationPlanProblem(input, context)) return null;
  const raw = input as Record<string, any>;
  const parts = contextPartList(context);
  const existingIds = parts.map(part => part.id);
  const targets: ModificationPlanTarget[] = raw.targets.map((target: any) => {
    const changeType = normalizeChangeType(target.changeType)!;
    const normalized: ModificationPlanTarget = {
      changeType,
      requirement: cleanText(target.requirement, 600),
    };
    if (typeof target.partId === 'string' && target.partId.trim()) normalized.partId = target.partId.trim();
    if (changeType === 'add' && typeof target.newPartId === 'string' && target.newPartId.trim()) {
      normalized.newPartId = target.newPartId.trim();
    }
    return normalized;
  });
  const targetPartIds: string[] = [];
  for (const target of targets) {
    if (target.changeType !== 'add' && target.partId && !targetPartIds.includes(target.partId)) targetPartIds.push(target.partId);
  }
  for (const id of uniqueStrings(raw.targetPartIds) || []) {
    if (!targetPartIds.includes(id)) targetPartIds.push(id);
  }
  const plannedNewPartIds = targets
    .map(target => target.newPartId)
    .filter((id): id is string => Boolean(id));
  const existingIdSet = new Set(existingIds);
  const addParentIds = targets
    .filter(target => target.changeType === 'add' && target.partId && existingIdSet.has(target.partId))
    .map(target => target.partId!)
    .filter((id, index, list) => list.indexOf(id) === index);
  const allowed = new Set<string>([...targetPartIds, ...plannedNewPartIds, ...addParentIds]);
  for (const targetId of targetPartIds) {
    for (const childId of descendantIds(parts, targetId)) allowed.add(childId);
  }
  const explicitProtected = uniqueStrings(raw.protectedPartIds);
  const protectedPartIds = explicitProtected && explicitProtected.length
    ? explicitProtected
    : existingIds.filter(id => !allowed.has(id));
  return {
    version: 1,
    goal: cleanText(raw.goal, 600),
    targets,
    targetPartIds,
    protectedPartIds,
    plannedNewPartIds,
    expectedVisualChange: cleanText(raw.expectedVisualChange, 600),
  };
}

/** Compute allowed/protected ids for a plan against the current part catalog. */
export function getModificationScope(
  input: unknown,
  partsInput: ModificationPlanPart[] = [],
): { allowedIds: Set<string>; protectedIds: Set<string>; targetIds: Set<string>; addedIds: Set<string> } {
  const plan = normalizeModificationPlan(input, { parts: partsInput });
  const existingIds = partsInput.map(part => part.id);
  if (!plan) {
    return {
      allowedIds: new Set(existingIds),
      protectedIds: new Set(),
      targetIds: new Set(),
      addedIds: new Set(),
    };
  }
  const existingSet = new Set(existingIds);
  const addParentIds = plan.targets
    .filter(target => target.changeType === 'add' && target.partId && existingSet.has(target.partId))
    .map(target => target.partId as string);
  const allowedIds = new Set<string>([...plan.targetPartIds, ...plan.plannedNewPartIds, ...addParentIds]);
  for (const targetId of plan.targetPartIds) {
    for (const childId of descendantIds(partsInput, targetId)) allowedIds.add(childId);
  }
  const protectedIds = new Set(existingIds.filter(id => !allowedIds.has(id)));
  return {
    allowedIds,
    protectedIds,
    targetIds: new Set(plan.targetPartIds),
    addedIds: new Set(plan.plannedNewPartIds),
  };
}

function stableJson(value: any): string {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

const CHANGE_TYPE_LABELS: Record<ModificationChangeType, string> = {
  material: '材质',
  color: '颜色',
  geometry: '几何',
  proportion: '比例',
  add: '新增部件',
  remove: '删除部件',
  visibility: '显隐',
  parameter: '参数',
  other: '其它',
};

export function summarizeModificationPlan(input: unknown, context: ModificationPlanContext = {}): string {
  const plan = normalizeModificationPlan(input, context);
  if (!plan) {
    const problem = describeModificationPlanProblem(input, context);
    return problem ? '修改计划无效：' + problem : '修改计划无效';
  }
  const targetText = plan.targets
    .map(target => {
      const id = target.changeType === 'add'
        ? '新增 ' + (target.newPartId || '') + (target.partId ? ' 于 ' + target.partId : '')
        : (target.partId || '未指定部件');
      return id + ' / ' + CHANGE_TYPE_LABELS[target.changeType] + '：' + target.requirement;
    })
    .join('；');
  const protectedText = plan.protectedPartIds.length
    ? '不得改动：' + plan.protectedPartIds.slice(0, 10).join('、') + (plan.protectedPartIds.length > 10 ? ' 等 ' + plan.protectedPartIds.length + ' 个部件' : '')
    : '';
  return [
    '修改计划：' + plan.goal,
    '目标：' + targetText,
    '预期视觉变化：' + plan.expectedVisualChange,
    protectedText,
  ].filter(Boolean).join('；');
}

/**
 * Compare original/next part metadata and explicit modifiedPartIds against the
 * plan scope. Returns concrete problems; [] when the candidate stays in scope.
 */
export function describeModificationScopeProblems(input: {
  plan: unknown;
  originalParts?: unknown;
  nextParts?: unknown;
  modifiedPartIds?: unknown;
}): string[] {
  const originalParts = Array.isArray(input.originalParts)
    ? input.originalParts.filter(isRecord) as ModificationPlanPart[]
    : [];
  const nextParts = Array.isArray(input.nextParts)
    ? input.nextParts.filter(isRecord) as ModificationPlanPart[]
    : [];
  const plan = normalizeModificationPlan(input.plan, { parts: originalParts });
  if (!plan) {
    return [describeModificationPlanProblem(input.plan, { parts: originalParts }) || '修改计划无效'];
  }
  const problems: string[] = [];
  const scope = getModificationScope(plan, originalParts);
  if (input.modifiedPartIds !== undefined && input.modifiedPartIds !== null) {
    if (!Array.isArray(input.modifiedPartIds)) {
      problems.push('modifiedPartIds 必须是数组');
    } else {
      for (const rawId of input.modifiedPartIds) {
        const id = typeof rawId === 'string' ? rawId.trim() : '';
        if (!id) {
          problems.push('modifiedPartIds 包含无效 ID');
          continue;
        }
        if (!scope.allowedIds.has(id)) {
          problems.push('AI 修改了计划外部件：' + id);
        }
      }
    }
  }
  if (!originalParts.length || !nextParts.length) return problems;
  const nextById = new Map(nextParts.map(part => [part.id, part]));
  const originalById = new Map(originalParts.map(part => [part.id, part]));
  for (const originalPart of originalParts) {
    if (!scope.protectedIds.has(originalPart.id)) continue;
    const nextPart = nextById.get(originalPart.id);
    if (!nextPart) {
      problems.push('计划外部件被删除或改名：' + originalPart.id);
      continue;
    }
    if (stableJson(originalPart) !== stableJson(nextPart)) {
      problems.push('计划外部件被改动：' + originalPart.id);
    }
  }
  for (const nextPart of nextParts) {
    if (originalById.has(nextPart.id)) continue;
    if (!scope.allowedIds.has(nextPart.id)) {
      problems.push('新增了计划外部件：' + nextPart.id);
    }
  }
  for (const targetId of plan.targetPartIds) {
    if (originalById.has(targetId) && !nextById.has(targetId)) {
      problems.push('目标部件在修改结果中缺失：' + targetId);
    }
  }
  return [...new Set(problems)];
}

/** Prompt fragment describing the modification plan schema. */
export const PROCEDURAL_MODIFICATION_PLAN_CONTRACT: readonly string[] = [
  'You are a modification planner for an existing procedural Three.js model. Return ONLY one JSON object; do not return code, Markdown or explanations.',
  'JSON schema: {"goal":string,"targets":[{"partId":string(existing componentId; omit only for changeType "add"),"newPartId":string(required when changeType="add"),"changeType":"material"|"color"|"geometry"|"proportion"|"add"|"remove"|"visibility"|"parameter"|"other","requirement":string}],"protectedPartIds":[string,...](optional; must not contain target ids),"expectedVisualChange":string}.',
  'Every target partId MUST exist in the supplied currentParts list and match can componentIds. Never invent part ids. If selectedPartId is supplied, every target must be that part or one of its descendant parts.',
  'Keep the plan minimal and faithful to the user instruction. protectedPartIds lists the parts that must not change; other parts will be treated as protected automatically.',
  'targets must be non-empty. For a request that adds a part use changeType "add" with a new unique newPartId. For pure parameter updates use changeType "parameter".',
  'expectedVisualChange must describe the concrete visible difference the reviewer should verify after the edit.',
  'Return JSON only.',
];
