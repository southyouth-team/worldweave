import {
  describeModificationPlanProblem,
  describeModificationScopeProblems,
  getModificationScope,
  normalizeModificationPlan,
  summarizeModificationPlan,
} from './procedural-modification-plan';

const parts = [
  { id: 'body', name: '主体' },
  { id: 'roof', name: '屋顶', parentId: 'body' },
  { id: 'windows', name: '窗带', parentId: 'body' },
  { id: 'entrance', name: '入口' },
];

function validPlan(overrides: Record<string, any> = {}) {
  return {
    goal: '把屋顶改成蓝色',
    targets: [{ partId: 'roof', changeType: 'color', requirement: '屋顶改为蓝色金属材质' }],
    expectedVisualChange: '屋顶从灰棕色变为蓝色',
    ...overrides,
  };
}

describe('procedural modification plan validation', () => {
  it('accepts a valid plan and computes scope', () => {
    expect(describeModificationPlanProblem(validPlan(), { parts })).toBeNull();
    const plan = normalizeModificationPlan(validPlan(), { parts })!;
    expect(plan).toMatchObject({
      version: 1,
      goal: '把屋顶改成蓝色',
      targetPartIds: ['roof'],
      plannedNewPartIds: [],
      expectedVisualChange: '屋顶从灰棕色变为蓝色',
    });
    expect(plan.protectedPartIds).toEqual(['body', 'windows', 'entrance']);
    const scope = getModificationScope(plan, parts);
    expect([...scope.allowedIds].sort()).toEqual(['roof']);
    expect([...scope.protectedIds].sort()).toEqual(['body', 'entrance', 'windows']);
  });

  it('rejects unknown target ids, empty targets, missing partId and invalid change types', () => {
    expect(describeModificationPlanProblem(validPlan({
      targets: [{ partId: 'ghost', changeType: 'color', requirement: '改色' }],
    }), { parts })).toContain('不在当前模型中：ghost');
    expect(describeModificationPlanProblem(validPlan({ targets: [] }), { parts })).toContain('targets');
    expect(describeModificationPlanProblem(validPlan({
      targets: [{ changeType: 'geometry', requirement: '增高' }],
    }), { parts })).toContain('partId 缺失');
    expect(describeModificationPlanProblem(validPlan({
      targets: [{ partId: 'roof', changeType: 'teleport', requirement: '瞬移' }],
    }), { parts })).toContain('changeType 不受支持');
    expect(describeModificationPlanProblem(validPlan({ goal: '' }), { parts })).toContain('goal');
    expect(describeModificationPlanProblem(validPlan({ expectedVisualChange: '   ' }), { parts })).toContain('expectedVisualChange');
    expect(describeModificationPlanProblem(validPlan({
      targets: [{ partId: 'roof', changeType: 'add', requirement: '加雨棚', newPartId: 'roof' }],
    }), { parts })).toContain('与现有部件冲突');
  });

  it('respects selectedPartId scope and protected part constraints', () => {
    expect(describeModificationPlanProblem(validPlan({
      targets: [{ partId: 'entrance', changeType: 'color', requirement: '改入口颜色' }],
    }), { parts, selectedPartId: 'roof' })).toContain('超出了选中部件范围');
    expect(describeModificationPlanProblem(validPlan({
      targets: [{ partId: 'roof', changeType: 'geometry', requirement: '加宽屋顶' }],
    }), { parts, selectedPartId: 'roof' })).toBeNull();
    expect(describeModificationPlanProblem(validPlan({ protectedPartIds: ['roof'] }), { parts }))
      .toContain('不能包含目标部件');
    expect(describeModificationPlanProblem(validPlan({ protectedPartIds: ['ghost'] }), { parts }))
      .toContain('不存在的部件');
  });

  it('accepts add targets with plannedNewPartIds and includes descendants of target groups', () => {
    const addPlan = validPlan({
      goals: undefined,
      goal: '入口加雨棚',
      targets: [{ partId: 'entrance', changeType: 'add', newPartId: 'canopy', requirement: '入口上方加雨棚' }],
      expectedVisualChange: '入口上方出现雨棚',
    });
    expect(describeModificationPlanProblem(addPlan, { parts })).toBeNull();
    const normalized = normalizeModificationPlan(addPlan, { parts })!;
    expect(normalized.plannedNewPartIds).toEqual(['canopy']);
    const scope = getModificationScope(normalized, parts);
    expect(scope.allowedIds.has('canopy')).toBe(true);
    expect(scope.allowedIds.has('entrance')).toBe(true);
    const groupScope = getModificationScope(validPlan({
      targets: [{ partId: 'body', changeType: 'material', requirement: '主体换材质' }],
    }), parts);
    expect([...groupScope.allowedIds].sort()).toEqual(['body', 'roof', 'windows']);
  });

  it('builds a readable summary', () => {
    const summary = summarizeModificationPlan(validPlan(), { parts });
    expect(summary).toContain('修改计划：把屋顶改成蓝色');
    expect(summary).toContain('roof / 颜色');
    expect(summary).toContain('预期视觉变化');
    expect(summary).toContain('不得改动：body');
  });
});

describe('procedural modification scope validation', () => {
  it('accepts metadata changes limited to target parts and declared new parts', () => {
    const problems = describeModificationScopeProblems({
      plan: validPlan(),
      originalParts: parts,
      nextParts: [
        { id: 'body', name: '主体' },
        { id: 'roof', name: '屋顶', parentId: 'body', material: 'blue-metal' },
        { id: 'windows', name: '窗带', parentId: 'body' },
        { id: 'entrance', name: '入口' },
      ],
      modifiedPartIds: ['roof'],
    });
    expect(problems).toEqual([]);
  });

  it('rejects protected part edits, deletions, unplanned additions and out-of-plan modifiedPartIds', () => {
    const problems = describeModificationScopeProblems({
      plan: validPlan(),
      originalParts: parts,
      nextParts: [
        { id: 'body', name: '主体', material: 'changed' },
        { id: 'roof', name: '屋顶', parentId: 'body', material: 'blue' },
        { id: 'windows', name: '窗带', parentId: 'body' },
        { id: 'extra', name: '计划外新增' },
      ],
      modifiedPartIds: ['roof', 'windows', 'entrance'],
    });
    expect(problems).toEqual(expect.arrayContaining([
      '计划外部件被改动：body',
      '计划外部件被删除或改名：entrance',
      '新增了计划外部件：extra',
      'AI 修改了计划外部件：windows',
      'AI 修改了计划外部件：entrance',
    ]));
  });

  it('rejects an invalid plan instead of silently passing scope checks', () => {
    expect(describeModificationScopeProblems({
      plan: validPlan({ targets: [] }),
      originalParts: parts,
      nextParts: parts,
    }).join('；')).toContain('targets');
  });
});
