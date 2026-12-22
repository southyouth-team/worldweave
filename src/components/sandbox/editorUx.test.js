import { describe, expect, it } from 'vitest'
import {
  AI_TASK_DEFAULT_REFINE_INSTRUCTION,
  buildSceneResourceItems,
  countResourceItems,
  describeModelTaskConflict,
  filterResourceItems,
  formatElapsed,
  formatEnvironmentPillLabel,
  getAiTaskStageSteps,
  groupResourceItems,
  resolveChunkManagementButtonState,
  resolveRefineInstruction,
  toggleSandboxSidebar,
} from './editorUx.js'

describe('编辑台场景资源归类', () => {
  function sample() {
    const infoIndex = new Map([
      ['bld-1', { featureId: 'bld-1', name: '图书馆', typeLabel: '建筑', featureType: 'building' }],
      ['road-1', { featureId: 'road-1', name: '学院北路', typeLabel: '道路（桥）', featureType: 'road' }],
      ['tree-1', { featureId: 'tree-1', name: '香樟', typeLabel: '树木 · 香樟', featureType: 'object', objectType: 'tree' }],
    ])
    const models = new Map([
      ['m1', { userData: { referenceFeatureId: 'bld-1', referenceFeatureAuto: true } }],
      ['m2', { userData: { referenceFeatureId: 'bld-1' } }],
      ['m3', { userData: { referenceFeatureId: 'road-1', referenceFeatureAuto: true } }],
      ['m4', { userData: { referenceFeatureId: 'tree-1', referenceFeatureAuto: true } }],
      ['m5', { userData: {} }],
    ])
    const objects = [
      { id: 'm1', name: '图书馆' },
      { id: 'm2', name: '图书馆（AI 优化）' },
      { id: 'm3', name: '学院北路' },
      { id: 'm4', name: '香樟' },
      { id: 'm5', name: '立方体 1' },
    ]
    return buildSceneResourceItems(objects, id => models.get(id), infoIndex)
  }

  it('按真实模型元数据归类并区分参考底景与我的模型', () => {
    const items = sample()
    expect(items.map(item => item.category)).toEqual(['building', 'building', 'road', 'tree', 'custom'])
    expect(items[0]).toMatchObject({ isReference: true, isMine: false, categoryLabel: '建筑' })
    expect(items[1]).toMatchObject({ isReference: true, isMine: true, name: '图书馆（AI 优化）' })
    expect(items[4]).toMatchObject({ isReference: false, isMine: true, categoryLabel: '自定义模型' })
    expect(countResourceItems(items, 'reference')).toMatchObject({ all: 4, building: 2, road: 1, tree: 1 })
    expect(countResourceItems(items, 'mine')).toMatchObject({ all: 2, building: 1, custom: 1 })
  })

  it('模型资产实例未覆盖时归入参考资源，实例级覆盖后归入我的模型', () => {
    const infoIndex = new Map([
      ['tree-1', { featureId: 'tree-1', name: '香樟', typeLabel: '树木 · 香樟', featureType: 'object', objectType: 'tree' }],
    ])
    const models = new Map([
      ['asset-1', { userData: { referenceFeatureId: 'tree-1', assetInstance: true, assetInstanceOverride: false } }],
      ['asset-2', { userData: { referenceFeatureId: 'tree-1', assetInstance: true, assetInstanceOverride: true } }],
    ])
    const items = buildSceneResourceItems(
      [{ id: 'asset-1', name: '香樟' }, { id: 'asset-2', name: '香樟（已修改）' }],
      id => models.get(id),
      infoIndex,
    )
    expect(items[0]).toMatchObject({ isReference: true, isMine: false, category: 'tree' })
    expect(items[1]).toMatchObject({ isReference: true, isMine: true, category: 'tree' })
  })

  it('支持按范围、类别与关键词（名称/featureId）筛选并分组', () => {
    const items = sample()
    expect(filterResourceItems(items, { scope: 'reference', category: 'tree' }).map(item => item.id)).toEqual(['m4'])
    expect(filterResourceItems(items, { scope: 'reference', query: 'bld-1' }).map(item => item.id)).toEqual(['m1', 'm2'])
    expect(filterResourceItems(items, { scope: 'mine', query: '立方体' }).map(item => item.id)).toEqual(['m5'])
    const groups = groupResourceItems(filterResourceItems(items, { scope: 'reference' }))
    expect(groups.map(group => group.label)).toEqual(['建筑', '道路 · 桥', '树木'])
  })
})

describe('AI 任务展示辅助', () => {
  it('分阶段任务展示体块/结构/材质/质检，局部优化始终为单次步骤', () => {
    const running = { staged: true, status: 'running', progress: [
      { stage: 'structure', status: 'active', detail: '补充窗带' },
    ] }
    expect(getAiTaskStageSteps(running).map(step => [step.label, step.status])).toEqual([
      ['体块', 'pending'],
      ['结构', 'active'],
      ['材质', 'pending'],
      ['质检', 'pending'],
    ])
    const pending = getAiTaskStageSteps({ staged: true, status: 'pending', progress: [] })
    expect(pending.every(step => step.status === 'done')).toBe(true)
    const refine = getAiTaskStageSteps({ mode: 'refine', staged: true, status: 'running', progress: [
      { stage: 'refine', status: 'active' },
    ] })
    expect(refine.map(step => step.label)).toEqual(['生成', '质检'])
    expect(refine[0].status).toBe('active')
  })

  it('蓝图/参考图分析/修改计划阶段归入生成步骤，回归校验归入质检步骤', () => {
    const single = {
      staged: false,
      status: 'running',
      progress: [
        { stage: 'reference-analysis', status: 'done' },
        { stage: 'plan', status: 'done' },
        { stage: 'generate', status: 'active' },
      ],
    }
    expect(getAiTaskStageSteps(single).map(step => [step.label, step.status])).toEqual([
      ['生成', 'active'],
      ['质检', 'pending'],
    ])
    const refine = {
      mode: 'refine',
      staged: false,
      status: 'running',
      progress: [
        { stage: 'refine-plan', status: 'done' },
        { stage: 'refine-regression', status: 'failed' },
      ],
    }
    expect(getAiTaskStageSteps(refine).map(step => [step.label, step.status])).toEqual([
      ['生成', 'done'],
      ['质检', 'failed'],
    ])
  })

  it('失败任务保留失败步骤，耗时与环境胶囊格式稳定', () => {
    const failed = getAiTaskStageSteps({ staged: true, status: 'failed', progress: [
      { stage: 'blockout', status: 'active' },
    ] })
    expect(failed.find(step => step.status === 'failed')?.label).toBe('体块')
    expect(formatElapsed(1000, 102000, 0)).toBe('1:41')
    expect(formatEnvironmentPillLabel(14, true)).toBe('环境 · 白天 14:00')
    expect(formatEnvironmentPillLabel(20, false)).toBe('环境 · 夜晚 20:00（时间已关闭）')
    expect(resolveRefineInstruction('  ')).toBe(AI_TASK_DEFAULT_REFINE_INSTRUCTION)
    expect(resolveRefineInstruction('加雨棚')).toBe('加雨棚')
  })

  it('检测任务运行期间原模型被删除/替换/修改/移动/旋转', () => {
    const baseline = {
      featureId: 'bld-1',
      uuid: 'u1',
      source: 'src-a',
      position: { x: 1, y: 0, z: 2 },
      rotation: { x: 0, y: 0, z: 0 },
    }
    const current = {
      uuid: 'u1',
      position: { x: 1, y: 0, z: 2 },
      rotation: { x: 0, y: 0, z: 0 },
      userData: { referenceFeatureId: 'bld-1', proceduralModelSource: 'src-a' },
    }
    expect(describeModelTaskConflict(baseline, current)).toBe('')
    expect(describeModelTaskConflict(baseline, null)).toContain('删除或替换')
    expect(describeModelTaskConflict(baseline, { ...current, uuid: 'u2' })).toContain('替换或重新生成')
    expect(describeModelTaskConflict(baseline, { ...current, userData: { ...current.userData, proceduralModelSource: 'src-b' } })).toContain('修改过')
    expect(describeModelTaskConflict(baseline, { ...current, position: { x: 5, y: 0, z: 2 } })).toContain('移动过')
    expect(describeModelTaskConflict(baseline, { ...current, rotation: { x: 0, y: 0.5, z: 0 } })).toContain('旋转过')
  })
})

describe('全局场景助手清单筛选与分批', () => {
  const objects = [
    { id: 'r1', name: '学院北路', category: 'road', sourceKind: 'workspace-model' },
    { id: 'r2', name: '参考道路', category: 'road', sourceKind: 'reference-feature' },
    { id: 'b1', name: '教学楼', category: 'building' },
    { id: 't1', name: '香樟', category: 'tree' },
    { id: 'w1', name: '人工湖', category: 'water' },
  ];

  it('按一个或多个对象类别筛选，同时保留只读参考对象', async () => {
    const { filterSceneAssistantObjects } = await import('./editorUx.js');
    expect(filterSceneAssistantObjects(objects, '检查所有道路').map(item => item.id)).toEqual(['r1', 'r2']);
    expect(filterSceneAssistantObjects(objects, '检查道路和建筑').map(item => item.id)).toEqual(['r1', 'r2', 'b1']);
    expect(filterSceneAssistantObjects(objects, '检查所有场景对象')).toHaveLength(5);
  });

  it('按固定上限分批，空清单也产生可解释批次', async () => {
    const { buildSceneAssistantBatches } = await import('./editorUx.js');
    const batches = buildSceneAssistantBatches(Array.from({ length: 137 }, (_, index) => ({ id: String(index) })), 60);
    expect(batches.map(batch => batch.length)).toEqual([60, 60, 17]);
    expect(buildSceneAssistantBatches([], 60)).toEqual([[]]);
    expect(buildSceneAssistantBatches(objects, 1000)).toHaveLength(1);
  });
});

describe('编辑台侧栏抽屉切换', () => {
  it('桌面端左右侧栏可独立展开/收起', () => {
    expect(toggleSandboxSidebar({ leftOpen: true, rightOpen: true }, 'left', false)).toEqual({ leftOpen: false, rightOpen: true });
    expect(toggleSandboxSidebar({ leftOpen: false, rightOpen: true }, 'left', false)).toEqual({ leftOpen: true, rightOpen: true });
    expect(toggleSandboxSidebar({ leftOpen: true, rightOpen: true }, 'right', false)).toEqual({ leftOpen: true, rightOpen: false });
  });

  it('窄屏抽屉模式展开一侧时自动收起另一侧', () => {
    expect(toggleSandboxSidebar({ leftOpen: false, rightOpen: false }, 'left', true)).toEqual({ leftOpen: true, rightOpen: false });
    expect(toggleSandboxSidebar({ leftOpen: true, rightOpen: false }, 'right', true)).toEqual({ leftOpen: false, rightOpen: true });
    expect(toggleSandboxSidebar({ leftOpen: true, rightOpen: false }, 'left', true)).toEqual({ leftOpen: false, rightOpen: false });
  });
});

describe('编辑台顶栏地块管理入口', () => {
  it('仅在地块管理模式激活，并与抽屉入口共享状态', () => {
    expect(resolveChunkManagementButtonState('chunks')).toEqual({ active: true, ariaPressed: true })
    expect(resolveChunkManagementButtonState('sandbox')).toEqual({ active: false, ariaPressed: false })
    expect(resolveChunkManagementButtonState('environment')).toEqual({ active: false, ariaPressed: false })
    expect(resolveChunkManagementButtonState()).toEqual({ active: false, ariaPressed: false })
  })
})

describe('编辑台 GLB 场景资源条目', () => {
  it('GLB 模型归入自定义模型且类型标记为 GLB 模型，可按原始文件名搜索', () => {
    const models = new Map([
      ['glb-1', {
        userData: {
          sandboxGlbAssetId: 'sglb-12345678-1234-4123-8123-123456789abc',
          sandboxGlbOriginalName: 'school-gate.glb',
        },
      }],
    ])
    const items = buildSceneResourceItems([{ id: 'glb-1', name: '校门' }], id => models.get(id), new Map())
    expect(items[0]).toMatchObject({
      category: 'custom',
      categoryLabel: '自定义模型',
      typeLabel: 'GLB 模型',
      isMine: true,
      isReference: false,
    })
    expect(filterResourceItems(items, { scope: 'mine', query: 'school-gate' })).toHaveLength(1)
  })
})
