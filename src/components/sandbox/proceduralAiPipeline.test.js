import { describe, expect, it } from 'vitest'
import {
  buildRegressionRetryFeedback,
  describeRegressionSummary,
  evaluateProceduralEditRegression,
  evaluateVisualRegression,
} from './proceduralAiRegression.js'
import {
  describeModificationPlanProblem,
  normalizeModificationPlan,
  summarizeModificationPlan,
} from '../../../server/src/shared/procedural-modification-plan.ts'
import {
  describeProceduralBlueprintProblem,
  summarizeProceduralBlueprint,
} from '../../../server/src/shared/procedural-model-blueprint.ts'
import {
  describeGlbModificationPlanProblem,
  describeGlbOperationScopeProblems,
  normalizeGlbModificationPlan,
  summarizeGlbModificationPlan,
} from '../../../server/src/shared/glb-edit-plan.ts'

const passingReport = {
  score: 90,
  passed: true,
  summary: '屋顶已改蓝',
  issues: [],
  regression: { verdict: 'passed', achieved: true, regressed: false, unchanged: false, reasons: ['屋顶颜色已变为蓝色'] },
}

describe('visual regression normalization', () => {
  it('maps server regression verdicts to pass/rollback states', () => {
    expect(evaluateVisualRegression(passingReport)).toMatchObject({
      verdict: 'passed', achieved: true, regressed: false, unchanged: false, passed: true,
      reasons: ['屋顶颜色已变为蓝色'],
    })
    expect(evaluateVisualRegression({
      regression: { verdict: 'worse', achieved: false, regressed: true, unchanged: false, reasons: ['入口台阶丢失'] },
    })).toMatchObject({ verdict: 'worse', regressed: true, passed: false, reasons: ['入口台阶丢失'] })
    expect(evaluateVisualRegression({
      regression: { verdict: 'unchanged', achieved: false, regressed: false, unchanged: true, reasons: ['整体无明显变化'] },
    })).toMatchObject({ verdict: 'unchanged', unchanged: true, passed: false })
    expect(evaluateVisualRegression({
      regression: { verdict: 'not_achieved', achieved: false, regressed: false, unchanged: false, reasons: ['窗户数量不符'] },
    })).toMatchObject({ verdict: 'not_achieved', achieved: false, passed: false })
    expect(evaluateVisualRegression({
      regression: { verdict: 'improved', achieved: true, regressed: false, unchanged: false, reasons: [] },
    }).passed).toBe(true)
  })

  it('falls back to legacy passed/issues fields and handles missing reports', () => {
    expect(evaluateVisualRegression({ passed: false, issues: [{ severity: 'major', issue: '屋顶穿模' }], summary: '有问题' }))
      .toMatchObject({ verdict: 'worse', passed: false, regressed: true })
    expect(evaluateVisualRegression({ passed: true, issues: [] }).passed).toBe(true)
    expect(evaluateVisualRegression(null)).toMatchObject({ verdict: 'unverified', passed: false })
    expect(evaluateVisualRegression(null).reasons).toContain('视觉回归未返回有效结果')
  })
})

describe('procedural edit regression verdict', () => {
  it('passes only when scope, size and visual regression all pass', () => {
    const result = evaluateProceduralEditRegression({
      scopeProblems: [],
      overallProblems: [],
      visualReport: passingReport,
    })
    expect(result.ok).toBe(true)
    expect(result.status).toBe('passed')
    expect(result.summary).toContain('回归校验通过')
    expect(describeRegressionSummary(result)).toContain('回归校验通过')
    expect(buildRegressionRetryFeedback(result)).toBe('')
  })

  it('rejects and describes out-of-scope changes with retry feedback', () => {
    const result = evaluateProceduralEditRegression({
      scopeProblems: ['计划外部件被改动：body（材质 变化）'],
      visualReport: passingReport,
    })
    expect(result.ok).toBe(false)
    expect(result.status).toBe('out_of_scope')
    expect(result.summary).toContain('回退')
    expect(result.summary).toContain('计划外部件被改动：body')
    const feedback = buildRegressionRetryFeedback(result)
    expect(feedback).toContain('已被自动回退')
    expect(feedback).toContain('计划外部件被改动：body')
    expect(feedback).toContain('必须严格只修改修改计划中列出的目标部件')
  })

  it('rejects overall size anomalies before accepting visual appearance', () => {
    const result = evaluateProceduralEditRegression({
      overallProblems: ['整体尺寸异常变化：修改前 8.00 m，修改后 40.00 m'],
      visualReport: passingReport,
    })
    expect(result.ok).toBe(false)
    expect(result.status).toBe('size_anomaly')
    expect(result.summary).toContain('整体尺寸/完整性异常')
  })

  it('maps worse/unchanged/not-achieved/unverified visual verdicts to rollback reasons', () => {
    const worse = evaluateProceduralEditRegression({
      visualReport: { regression: { verdict: 'worse', regressed: true, achieved: false, unchanged: false, reasons: ['正面窗户数量变化超出要求'] } },
    })
    expect(worse).toMatchObject({ ok: false, status: 'regressed' })
    expect(worse.summary).toContain('正面窗户数量变化超出要求')

    const unchanged = evaluateProceduralEditRegression({
      visualReport: { regression: { verdict: 'unchanged', unchanged: true, achieved: false, regressed: false, reasons: ['整体无明显变化'] } },
    })
    expect(unchanged).toMatchObject({ ok: false, status: 'unchanged' })
    expect(unchanged.summary).toContain('几乎无可见变化')
    expect(buildRegressionRetryFeedback(unchanged)).toContain('expectedVisualChange')

    const notAchieved = evaluateProceduralEditRegression({
      visualReport: { regression: { verdict: 'not_achieved', achieved: false, regressed: false, unchanged: false, reasons: ['屋顶仍是灰色'] } },
    })
    expect(notAchieved).toMatchObject({ ok: false, status: 'not_achieved' })
    expect(notAchieved.summary).toContain('未达成修改要求')

    const failedService = evaluateProceduralEditRegression({ visualError: '视觉服务不可用' })
    expect(failedService).toMatchObject({ ok: false, status: 'unverified' })
    expect(failedService.summary).toContain('视觉回归未完成')
  })
})

describe('plan and blueprint display helpers shared with the frontend', () => {
  const parts = [
    { id: 'body', name: '主体' },
    { id: 'roof', name: '屋顶', parentId: 'body' },
    { id: 'windows', name: '窗带', parentId: 'body' },
  ]

  it('validates and summarizes modification plans for chat cards', () => {
    const plan = {
      goal: '把屋顶改成蓝色',
      targets: [{ partId: 'roof', changeType: 'color', requirement: '屋顶改蓝' }],
      expectedVisualChange: '屋顶从灰棕色变为蓝色',
    }
    expect(describeModificationPlanProblem(plan, { parts })).toBeNull()
    const normalized = normalizeModificationPlan(plan, { parts })
    expect(normalized.targetPartIds).toEqual(['roof'])
    const summary = summarizeModificationPlan(plan, { parts })
    expect(summary).toContain('修改计划：把屋顶改成蓝色')
    expect(summary).toContain('预期视觉变化：屋顶从灰棕色变为蓝色')
    expect(summary).toContain('不得改动：body')
  })

  it('summarizes generation blueprints for progress/chat display', () => {
    const blueprint = {
      subject: '两层教学楼',
      kind: 'building',
      stylePreset: 'realistic',
      dimensions: { width: 20, height: 8, depth: 12 },
      footprint: { type: 'rect', width: 20, depth: 12 },
      parts: [
        { id: 'body', role: 'main walls' },
        { id: 'roof', role: 'roof' },
        { id: 'windows', role: 'windows' },
      ],
      materials: [{ name: 'wall', color: '#e8e4da' }],
      features: ['两层', '窗带', '屋顶'],
    }
    expect(describeProceduralBlueprintProblem(blueprint)).toBeNull()
    expect(summarizeProceduralBlueprint(blueprint)).toContain('20×8×12 m')
  })

  it('validates GLB plan scope with client-side catalog for rollback decisions', () => {
    const context = {
      parts: [
        { id: 'Roof', materialIds: ['Red'] },
        { id: 'Body', materialIds: ['Wood'] },
      ],
      materials: [
        { id: 'Red', sharedByParts: 1 },
        { id: 'Wood', sharedByParts: 1 },
      ],
      selectedPartId: '',
    }
    const plan = {
      goal: '屋顶改红',
      targetPartIds: ['Roof'],
      targetMaterialIds: ['Red'],
      allowedOperations: ['setMaterial'],
      expectedVisualChange: '屋顶变红',
    }
    expect(describeGlbModificationPlanProblem(plan, context)).toBeNull()
    expect(summarizeGlbModificationPlan(plan, context)).toContain('部件 Roof')
    expect(normalizeGlbModificationPlan(plan, context).protectedPartIds).toEqual(['Body'])
    expect(describeGlbOperationScopeProblems([
      { op: 'setMaterial', partId: 'Body', color: '#000000' },
    ], plan, context).join('；')).toContain('修改了计划外部件：Body')
  })
})
