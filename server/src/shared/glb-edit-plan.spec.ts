import {
  describeGlbModificationPlanProblem,
  describeGlbOperationScopeProblems,
  normalizeGlbModificationPlan,
  summarizeGlbModificationPlan,
} from './glb-edit-plan';

const context = {
  parts: [
    { id: 'Body', materialIds: ['Metal'] },
    { id: 'Roof', materialIds: ['Red'] },
    { id: 'Seat', materialIds: ['Metal'] },
  ],
  materials: [
    { id: 'Metal', sharedByParts: 2 },
    { id: 'Red', sharedByParts: 1 },
  ],
  selectedPartId: '',
};

function validPlan(overrides: Record<string, any> = {}) {
  return {
    goal: '屋顶改红',
    targetPartIds: ['Roof'],
    targetMaterialIds: ['Red'],
    allowedOperations: ['setMaterial'],
    expectedVisualChange: '屋顶颜色变为红色',
    ...overrides,
  };
}

describe('GLB modification plan validation', () => {
  it('accepts a valid plan and computes protected parts', () => {
    expect(describeGlbModificationPlanProblem(validPlan(), context)).toBeNull();
    const plan = normalizeGlbModificationPlan(validPlan(), context)!;
    expect(plan).toMatchObject({
      version: 1,
      targetPartIds: ['Roof'],
      targetMaterialIds: ['Red'],
      allowedOperations: ['setMaterial'],
      expectedVisualChange: '屋顶颜色变为红色',
    });
    expect(plan.protectedPartIds).toEqual(['Body', 'Seat']);
    expect(summarizeGlbModificationPlan(validPlan(), context)).toContain('部件 Roof');
  });

  it('rejects unknown ids, empty targets, unsupported ops and shared-material escapes', () => {
    expect(describeGlbModificationPlanProblem(validPlan({ targetPartIds: ['Ghost'] }), context))
      .toContain('不存在的部件：Ghost');
    expect(describeGlbModificationPlanProblem(validPlan({ targetPartIds: [], targetMaterialIds: [] }), context))
      .toContain('缺少有效的目标部件或材质');
    expect(describeGlbModificationPlanProblem(validPlan({ allowedOperations: ['teleport'] }), context))
      .toContain('不支持的操作');
    expect(describeGlbModificationPlanProblem(validPlan({
      targetPartIds: ['Roof'],
      targetMaterialIds: ['Metal'],
    }), context)).toContain('被多个部件共享');
    expect(describeGlbModificationPlanProblem(validPlan({
      targetPartIds: ['Body', 'Seat'],
      targetMaterialIds: ['Metal'],
    }), context)).toBeNull();
    expect(describeGlbModificationPlanProblem(validPlan({ protectedPartIds: ['Roof'] }), context))
      .toContain('不能包含目标部件');
  });

  it('respects selectedPartId scope and supports plan-first add operations', () => {
    expect(describeGlbModificationPlanProblem(validPlan({
      targetPartIds: ['Roof'],
      targetMaterialIds: [],
    }), { ...context, selectedPartId: 'Seat' })).toContain('超出选中部件范围');
    const addPlan = validPlan({
      targetPartIds: [],
      targetMaterialIds: [],
      allowedOperations: ['addPrimitive'],
      goal: '加雨棚',
      expectedVisualChange: '入口出现雨棚',
    });
    expect(describeGlbModificationPlanProblem(addPlan, context)).toBeNull();
    expect(describeGlbModificationPlanProblem(validPlan({
      targetPartIds: ['bounds'],
      targetMaterialIds: [],
      allowedOperations: ['setCollider'],
    }), context)).toBeNull();
  });
});

describe('GLB operation scope validation', () => {
  it('accepts operations that stay within plan targets and allowed operation kinds', () => {
    expect(describeGlbOperationScopeProblems([
      { op: 'setMaterial', partId: 'Roof', color: '#ff0000' },
      { op: 'setMaterial', materialId: 'Red', roughness: 0.4 },
    ], validPlan(), context)).toEqual([]);
  });

  it('rejects operations on protected parts, disallowed ops and unplanned bounds collider', () => {
    const problems = describeGlbOperationScopeProblems([
      { op: 'setVisibility', partId: 'Body', visible: false },
      { op: 'setMaterial', partId: 'Seat', color: '#000000' },
      { op: 'setMaterial', materialId: 'Metal', color: '#000000' },
      { op: 'setCollider', target: 'bounds', blocksMovement: false },
      { op: 'addPrimitive', name: '雨棚', shape: 'box', dimensions: { width: 1, height: 1, depth: 1 }, position: [0, 0.5, 0] },
    ], validPlan(), context);
    expect(problems.join('；')).toContain('使用了计划未允许的操作：setVisibility');
    expect(problems.join('；')).toContain('修改了计划外部件：Seat');
    expect(problems.join('；')).toContain('修改了计划外材质：Metal');
    expect(problems.join('；')).toContain('使用了计划未允许的操作：setCollider');
    expect(problems.join('；')).toContain('使用了计划未允许的操作：addPrimitive');
  });

  it('allows new parts and their colliders when add operations are planned', () => {
    const plan = validPlan({
      targetPartIds: [],
      targetMaterialIds: [],
      allowedOperations: ['addPrimitive', 'setCollider'],
      goal: '加雨棚并开启碰撞',
      expectedVisualChange: '入口出现带碰撞的雨棚',
    });
    expect(describeGlbOperationScopeProblems([
      { op: 'addPrimitive', partId: 'awning-1', name: '雨棚', shape: 'box', dimensions: { width: 1, height: 1, depth: 1 }, position: [0, 0.5, 0] },
      { op: 'setCollider', partId: 'awning-1', blocksMovement: true },
    ], plan, context)).toEqual([]);
    const planBounds = validPlan({
      targetPartIds: ['bounds'],
      targetMaterialIds: [],
      allowedOperations: ['setCollider'],
      goal: '开启整模碰撞',
      expectedVisualChange: '整模碰撞开启',
    });
    expect(describeGlbOperationScopeProblems([
      { op: 'setCollider', target: 'bounds', blocksMovement: true },
    ], planBounds, context)).toEqual([]);
  });
});
