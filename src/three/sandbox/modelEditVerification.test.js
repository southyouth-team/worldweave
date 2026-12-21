import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  captureModelState,
  classifyEditRequest,
  compareModelStates,
  verifyModelModification,
  verifyModelRestore,
} from './modelEditVerification.js'

function createSimpleModel({ color = '#a7a295', size = 2, partIds = ['part-a'], roughness = 0.92 } = {}) {
  const root = new THREE.Group()
  root.name = '测试模型'
  for (const partId of partIds) {
    const part = new THREE.Group()
    part.name = partId
    part.userData.componentId = partId
    const material = new THREE.MeshStandardMaterial({ color, roughness })
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), material)
    mesh.name = partId + '-mesh'
    part.add(mesh)
    root.add(part)
  }
  root.updateMatrixWorld(true)
  return root
}

function envelope(model, overrides = {}) {
  const state = captureModelState(model)
  return {
    model: state,
    scene: {
      sandboxModelId: 'model-1',
      uuid: state.uuid,
      registered: true,
      inScene: true,
      visibleChain: true,
      matrixWorldFinite: true,
      previousModelDetached: true,
      previousModelInScene: false,
      duplicateModelCount: 1,
      ...(overrides.scene || {}),
    },
    spatial: {
      exists: true,
      consistent: true,
      issues: [],
      manifestSignature: overrides.manifestSignature || 'manifest-1',
      liveSignature: overrides.liveSignature || 'live-1',
      interactionsSignature: 'interactions-1',
      waterVolumesSignature: '[]',
      physicsSignature: '[]',
    },
    render: {
      requestCount: overrides.requestCount ?? 1,
      renderedFrameCount: overrides.renderedFrameCount ?? 1,
    },
  }
}

function verifyEdit({ before, after, instruction = '', expected = null, mode = 'edit' }) {
  return verifyModelModification({ instruction, before, after, expected, mode })
}

describe('模型修改结果验收（材质/几何/变换/部件/空间/待视觉）', () => {
  it('材质修改：实际渲染 Mesh 颜色与粗糙度变化时通过', () => {
    const beforeModel = createSimpleModel({ color: '#a7a295', roughness: 0.92 })
    const afterModel = createSimpleModel({ color: '#34363a', roughness: 0.82 })
    const report = verifyEdit({
      before: envelope(beforeModel, { requestCount: 1 }),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '将路面材质改为黑色柏油材质',
    })
    expect(report.status).toBe('verified')
    expect(report.passed).toBe(true)
    expect(report.diff.materialFields).toContain('color')
    expect(report.diff.materialFields).toContain('roughness')
  })

  it('材质修改：描述性「低反光」按最终材质属性验收，不强制粗糙度数值必须变化', () => {
    const beforeModel = createSimpleModel({ color: '#a7a295', roughness: 1 })
    const afterModel = createSimpleModel({ color: '#17181a', roughness: 1 })
    const report = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '将路面改为黑色柏油材质（深黑基色、低反光）',
    })
    expect(report.status).toBe('verified')
    expect(report.checks.some(check => check.id === 'material-roughness-satisfaction' && check.passed)).toBe(true)
    expect(report.checks.some(check => check.id === 'material-roughness')).toBe(false)
  })

  it('材质修改：低金属度/高粗糙度/无镜面反射按属性满足验收，不误判为字段必须变化', () => {
    const beforeModel = createSimpleModel({ color: '#a7a295', roughness: 1 })
    const afterModel = createSimpleModel({ color: '#0b0c0d', roughness: 0.98 })
    const report = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '将路面主材质替换为黑色柏油（深灰黑基础色，低金属度、高粗糙度、无镜面反射）。要求保留原有道路几何网格、位置、旋转、缩放、宽度与断面形状，保留全部车道标线、路缘石等现有部件及其标识，保留原有空间能力声明不变，不新增或删除任何部件。',
    })
    expect(report.status).toBe('verified')
    expect(report.categories).toEqual(['material'])
    expect(report.checks.some(check => check.id === 'material-roughness-satisfaction' && check.passed)).toBe(true)
    expect(report.checks.some(check => check.id === 'material-metalness-satisfaction' && check.passed)).toBe(true)
    expect(report.failedChecks).toEqual([])
  })

  it('分类器把「保留原有几何/位置/旋转/缩放/部件/空间能力」视为约束，不触发对应修改类别', () => {
    const classification = classifyEditRequest(
      '仅修改路面材质为黑色柏油（低金属度、高粗糙度、无镜面反射）。要求保留原有道路几何网格、位置、旋转、缩放、宽度与断面形状，保留全部车道标线、路缘石等现有部件及其标识，保留原有空间能力声明不变，不新增或删除任何部件或能力。',
    )
    expect(classification.categories).toEqual(['material'])
    expect(classification.material.fieldGroups).toEqual([['color']])
    expect(classification.material.satisfactionChecks.map(item => item.field).sort()).toEqual(['metalness', 'roughness'])
  })

  it('材质修改：只改材质名称或同色重建不算成功', () => {
    const beforeModel = createSimpleModel({ color: '#a7a295' })
    const afterModel = createSimpleModel({ color: '#a7a295' })
    afterModel.traverse(object => {
      if (object.isMesh) object.material.name = 'renamed-only'
    })
    const report = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '把材质改成黑色柏油',
    })
    expect(report.status).toBe('failed')
    expect(report.failedChecks).toEqual(expect.arrayContaining(['material-color', 'material-color-direction']))
  })

  it('材质修改：颜色相同但粗糙度变化不满足「黑色柏油」颜色要求', () => {
    const beforeModel = createSimpleModel({ color: '#a7a295', roughness: 0.92 })
    const afterModel = createSimpleModel({ color: '#a7a295', roughness: 1 })
    const report = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '将材质改为黑色柏油材质',
    })
    expect(report.status).toBe('failed')
    expect(report.failedChecks).toContain('material-color')
  })

  it('几何修改：实际顶点/边界变化时通过', () => {
    const beforeModel = createSimpleModel({ size: 2 })
    const afterModel = createSimpleModel({ size: 4 })
    const report = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '调整模型几何尺寸，把宽度加倍',
    })
    expect(report.status).toBe('verified')
    expect(report.diff.geometryChanged).toBe(true)
  })

  it('不能仅以 Mesh 数量变化判断几何修改：拆分网格但总几何不变不算几何变化', () => {
    const beforeModel = createSimpleModel({ size: 2 })
    const source = beforeModel.getObjectByName('part-a-mesh').geometry.toNonIndexed()
    const position = source.getAttribute('position')
    const half = position.count / 2
    const split = new THREE.Group()
    split.name = '测试模型'
    const part = new THREE.Group()
    part.userData.componentId = 'part-a'
    const material = new THREE.MeshStandardMaterial({ color: '#a7a295', roughness: 0.92 })
    for (let index = 0; index < 2; index += 1) {
      const geometry = new THREE.BufferGeometry()
      const slice = new Float32Array(half * 3)
      for (let i = 0; i < half * 3; i += 1) {
        slice[i] = position.array[index * half * 3 + i]
      }
      geometry.setAttribute('position', new THREE.BufferAttribute(slice, 3))
      geometry.computeVertexNormals()
      const mesh = new THREE.Mesh(geometry, material)
      part.add(mesh)
    }
    split.add(part)
    split.updateMatrixWorld(true)
    const beforeState = captureModelState(beforeModel)
    const afterState = captureModelState(split)
    const diff = compareModelStates(beforeState, afterState)
    expect(beforeState.meshCount).toBe(1)
    expect(afterState.meshCount).toBe(2)
    expect(diff.geometry.changed).toBe(false)
    expect(diff.material.changed).toBe(false)
  })

  it('位置/旋转/缩放修改：实际实例 Transform 符合预期时通过', () => {
    const beforeModel = createSimpleModel()
    const afterModel = createSimpleModel()
    afterModel.position.set(5, 0, -3)
    afterModel.rotation.y = Math.PI / 2
    afterModel.scale.set(1.5, 1.5, 1.5)
    const report = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '移动模型位置并旋转 90 度后放大 1.5 倍',
      expected: {
        transform: {
          position: { x: 5, y: 0, z: -3 },
          rotation: { x: 0, y: Math.PI / 2, z: 0 },
          scale: { x: 1.5, y: 1.5, z: 1.5 },
        },
      },
    })
    expect(report.status).toBe('verified')
    expect(report.diff.positionChanged).toBe(true)
    expect(report.diff.rotationChanged).toBe(true)
    expect(report.diff.scaleChanged).toBe(true)
  })

  it('位置修改：世界变换未达到预期时失败', () => {
    const beforeModel = createSimpleModel()
    const afterModel = createSimpleModel()
    afterModel.position.set(1, 0, 0)
    const report = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '移动到指定位置',
      expected: { transform: { position: { x: 5, y: 0, z: -3 } } },
    })
    expect(report.status).toBe('failed')
    expect(report.failedChecks).toContain('position-change')
  })

  it('部件修改：目标部件实际删除/新增时通过，未变化时失败', () => {
    const beforeModel = createSimpleModel({ partIds: ['part-a', 'part-b'] })
    const afterModel = createSimpleModel({ partIds: ['part-b', 'part-c'] })
    const passed = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '删除 part-a 部件',
    })
    expect(passed.status).toBe('verified')
    const unchangedAfter = createSimpleModel({ partIds: ['part-a', 'part-b'] })
    const failed = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(unchangedAfter, { requestCount: 2 }),
      instruction: '删除 part-a 部件',
    })
    expect(failed.status).toBe('failed')
    expect(failed.failedChecks).toContain('part-remove')
  })

  it('空间属性修改：运行时注册/声明变化时通过，未变化时失败', () => {
    const beforeModel = createSimpleModel()
    const afterModel = createSimpleModel()
    const passed = verifyEdit({
      before: envelope(beforeModel, { manifestSignature: 'manifest-a', liveSignature: 'live-a' }),
      after: envelope(afterModel, { requestCount: 2, manifestSignature: 'manifest-b', liveSignature: 'live-b' }),
      instruction: '修改碰撞体与支撑面空间属性',
    })
    expect(passed.status).toBe('verified')
    expect(passed.diff.spatialChanged).toBe(true)
    const failed = verifyEdit({
      before: envelope(beforeModel, { manifestSignature: 'manifest-a', liveSignature: 'live-a' }),
      after: envelope(afterModel, { requestCount: 2, manifestSignature: 'manifest-a', liveSignature: 'live-a' }),
      instruction: '修改碰撞体与支撑面空间属性',
    })
    expect(failed.status).toBe('failed')
    expect(failed.failedChecks).toContain('spatial-change')
  })

  it('没有可自动判定要求但场景确实变化时标记为待视觉验收', () => {
    const beforeModel = createSimpleModel({ color: '#a7a295' })
    const afterModel = createSimpleModel({ color: '#34363a' })
    const report = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '让整体看起来更精致自然一些',
    })
    expect(report.status).toBe('pending')
    expect(report.passed).toBe(true)
    expect(report.summary).toContain('待视觉验收')
  })

  it('指令未命中可判定类别且实际场景没有任何变化时判定失败', () => {
    const beforeModel = createSimpleModel()
    const afterModel = createSimpleModel()
    const report = verifyEdit({
      before: envelope(beforeModel),
      after: envelope(afterModel, { requestCount: 2 }),
      instruction: '优化整体观感',
    })
    expect(report.status).toBe('failed')
    expect(report.failedChecks).toContain('change-detected')
  })

  it('生命周期检查失败（未挂载/空间注册不一致/未触发渲染）时失败', () => {
    const beforeModel = createSimpleModel({ color: '#a7a295' })
    const afterModel = createSimpleModel({ color: '#34363a' })
    const report = verifyEdit({
      before: envelope(beforeModel, { requestCount: 1 }),
      after: envelope(afterModel, { requestCount: 1, scene: { inScene: false }, spatialOverrides: {} }),
      instruction: '把材质颜色改成黑色',
    })
    expect(report.status).toBe('failed')
    expect(report.failedChecks).toEqual(expect.arrayContaining(['scene-instance', 'render-update']))
  })

  it('restore 模式：恢复后的实际状态与历史快照一致时通过，不一致时失败', () => {
    const originalModel = createSimpleModel({ color: '#a7a295', size: 2 })
    const targetState = captureModelState(originalModel)
    const modifiedModel = createSimpleModel({ color: '#34363a', size: 2 })
    const restoredModel = createSimpleModel({ color: '#a7a295', size: 2 })
    const passed = verifyModelRestore({
      before: envelope(modifiedModel),
      after: envelope(restoredModel, { requestCount: 2 }),
      targetState,
      compareTransform: true,
    })
    expect(passed.status).toBe('verified')
    const wrongModel = createSimpleModel({ color: '#a7a295', size: 3 })
    const failed = verifyModelRestore({
      before: envelope(modifiedModel),
      after: envelope(wrongModel, { requestCount: 2 }),
      targetState,
      compareTransform: true,
    })
    expect(failed.status).toBe('failed')
    expect(failed.failedChecks).toContain('restore-geometry')
  })

  it('分类器忽略否定约束，不把「未改动几何」误判为几何修改要求', () => {
    const classification = classifyEditRequest('仅将路面材质改为深灰柏油，未改动任何几何、位置与部件标识')
    expect(classification.categories).toContain('material')
    expect(classification.categories).not.toContain('geometry')
    expect(classification.categories).not.toContain('position')
    expect(classification.categories).not.toContain('part')
  })
})
