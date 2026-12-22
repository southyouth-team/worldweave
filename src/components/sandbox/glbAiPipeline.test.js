import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  buildGlbAiEditRequestBody,
  buildGlbAiVisualQcPayload,
  evaluateGlbAiPlanScope,
  normalizeGlbAiEditResponse,
} from './glbAiEdit.js'
import { evaluateVisualRegression } from './proceduralAiRegression.js'
import { applySandboxGlbEditsToModel, normalizeSandboxGlbObject } from './sandboxGlb.js'

const JPEG_DATA_URL = 'data:image/jpeg;base64,BBBB'

function createModel() {
  const scene = new THREE.Group()
  const body = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial({ name: 'Wood', color: '#aa8855', roughness: 0.7 }))
  body.name = 'Body'
  body.position.set(0, 1, 0)
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 2), new THREE.MeshStandardMaterial({ name: 'Red', color: '#cc0000', roughness: 0.8 }))
  roof.name = 'Roof'
  roof.position.set(0, 2.5, 0)
  scene.add(body, roof)
  const root = normalizeSandboxGlbObject(scene, {
    name: '小楼',
    markers: { sandboxGlbAssetId: 'sglb-12345678-1234-4123-8123-123456789abc', sandboxGlbOriginalName: 'house.glb' },
  })
  root.name = '小楼'
  return root
}

const validPlan = {
  goal: '屋顶改红',
  targetPartIds: ['Roof'],
  targetMaterialIds: ['Red'],
  allowedOperations: ['setMaterial'],
  expectedVisualChange: '屋顶变为鲜红色',
}

describe('GLB AI plan-first pipeline helpers', () => {
  it('builds a plan-first edit request without breaking legacy request shape', () => {
    const model = createModel()
    const legacy = buildGlbAiEditRequestBody({ model, instruction: '屋顶改红' })
    expect(legacy).not.toHaveProperty('planFirst')
    expect(legacy).not.toHaveProperty('modificationPlan')
    const planFirst = buildGlbAiEditRequestBody({ model, instruction: '屋顶改红', planFirst: true })
    expect(planFirst.planFirst).toBe(true)
    expect(planFirst.instruction).toBe('屋顶改红')
  })

  it('accepts a plan and operations that stay within plan scope', () => {
    const model = createModel()
    const result = evaluateGlbAiPlanScope({
      model,
      edits: null,
      selectedPartId: '',
      response: {
        modificationPlan: validPlan,
        operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
      },
    })
    expect(result.ok).toBe(true)
    expect(result.problems).toEqual([])
    expect(result.planSummary).toContain('部件 Roof')
    expect(result.plan.targetPartIds).toEqual(['Roof'])
  })

  it('rejects missing/invalid plans and out-of-scope operations before applying', () => {
    const model = createModel()
    const missingPlan = evaluateGlbAiPlanScope({
      model,
      edits: null,
      response: { operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }] },
    })
    expect(missingPlan.ok).toBe(false)
    expect(missingPlan.problems.join('；')).toContain('未返回结构化修改计划')

    const invalidPlan = evaluateGlbAiPlanScope({
      model,
      edits: null,
      response: {
        modificationPlan: { ...validPlan, targetPartIds: ['Ghost'] },
        operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
      },
    })
    expect(invalidPlan.ok).toBe(false)
    expect(invalidPlan.problems.join('；')).toContain('不存在的部件：Ghost')

    const outOfScope = evaluateGlbAiPlanScope({
      model,
      edits: null,
      response: {
        modificationPlan: validPlan,
        operations: [
          { op: 'setMaterial', partId: 'Roof', color: '#ff0000' },
          { op: 'setMaterial', partId: 'Body', color: '#000000' },
          { op: 'setVisibility', partId: 'Body', visible: false },
        ],
      },
    })
    expect(outOfScope.ok).toBe(false)
    expect(outOfScope.problems.join('；')).toContain('修改了计划外部件：Body')
    expect(outOfScope.problems.join('；')).toContain('使用了计划未允许的操作：setVisibility')
  })

  it('validates selected part scope and planned add operations against the live catalog', () => {
    const model = createModel()
    const selectedMismatch = evaluateGlbAiPlanScope({
      model,
      edits: null,
      selectedPartId: 'Body',
      response: {
        modificationPlan: validPlan,
        operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
      },
    })
    expect(selectedMismatch.ok).toBe(false)
    expect(selectedMismatch.problems.join('；')).toContain('超出选中部件范围')

    const addPlan = {
      goal: '入口加雨棚',
      targetPartIds: [],
      targetMaterialIds: [],
      allowedOperations: ['addPrimitive', 'setCollider'],
      expectedVisualChange: '模型旁边出现带碰撞的雨棚',
    }
    const addResult = evaluateGlbAiPlanScope({
      model,
      edits: null,
      response: {
        modificationPlan: addPlan,
        operations: [
          { op: 'addPrimitive', partId: 'awning-1', name: '雨棚', shape: 'box', dimensions: { width: 1, height: 0.2, depth: 0.6 }, position: [0, 2.5, 1] },
          { op: 'setCollider', partId: 'awning-1', blocksMovement: true },
        ],
      },
    })
    expect(addResult.ok).toBe(true)
    expect(addResult.planSummary).toContain('新增部件')
  })

  it('includes regression context and plan expected change in the visual QC payload', () => {
    const payload = buildGlbAiVisualQcPayload({
      instruction: '屋顶改红',
      screenshots: [{ label: 'front', imageDataUrl: JPEG_DATA_URL }],
      baselineScreenshots: [{ label: 'front', imageDataUrl: JPEG_DATA_URL }],
      plan: validPlan,
      planSummary: '修改计划：屋顶改红；预期视觉变化：屋顶变为鲜红色',
    })
    expect(payload.regression).toMatchObject({
      instruction: '屋顶改红',
      expectedVisualChange: '屋顶变为鲜红色',
      planSummary: '修改计划：屋顶改红；预期视觉变化：屋顶变为鲜红色',
    })
    expect(payload.baselineScreenshots).toHaveLength(1)
  })

  it('normalizes plan metadata from the server response without leaking extra fields', () => {
    const response = normalizeGlbAiEditResponse({
      data: {
        reply: '完成',
        changeSummary: '屋顶改红',
        operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
        modificationPlan: validPlan,
        planSummary: '修改计划：屋顶改红',
        modifiedPartIds: ['Roof'],
        scopeVerified: true,
        apiKey: 'secret',
      },
    })
    expect(response).toMatchObject({
      reply: '完成',
      modificationPlan: validPlan,
      planSummary: '修改计划：屋顶改红',
      modifiedPartIds: ['Roof'],
      scopeVerified: true,
    })
    expect(JSON.stringify(response)).not.toContain('secret')

    const legacy = normalizeGlbAiEditResponse({
      reply: 'ok',
      changeSummary: '改红',
      operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
    })
    expect(legacy).toEqual({
      reply: 'ok',
      changeSummary: '改红',
      operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
      generatedAt: '',
    })
  })

  it('rolls back GLB candidates when visual regression reports unchanged or breaks the request', () => {
    const unchanged = evaluateVisualRegression({
      regression: { verdict: 'unchanged', achieved: false, regressed: false, unchanged: true, reasons: ['与原模型相比无明显变化'] },
    })
    expect(unchanged.passed).toBe(false)
    expect(unchanged.reasons).toContain('与原模型相比无明显变化')
    const worse = evaluateVisualRegression({
      regression: { verdict: 'worse', achieved: false, regressed: true, unchanged: false, reasons: ['屋顶消失'] },
    })
    expect(worse.passed).toBe(false)
    expect(worse.regressed).toBe(true)
  })

  it('keeps the GLB edit layer unchanged when operations are rejected before apply', () => {
    const model = createModel()
    const baseEdits = { materials: { Red: { color: '#cc0000' } } }
    const before = JSON.stringify(baseEdits)
    const scope = evaluateGlbAiPlanScope({
      model,
      edits: baseEdits,
      response: {
        modificationPlan: validPlan,
        operations: [{ op: 'setMaterial', partId: 'Body', color: '#000000' }],
      },
    })
    expect(scope.ok).toBe(false)
    // 只有通过范围校验后才应用到预览草稿；这里验证被拒绝时草稿不被修改
    expect(JSON.stringify(baseEdits)).toBe(before)
    applySandboxGlbEditsToModel(model, baseEdits)
  })
})
