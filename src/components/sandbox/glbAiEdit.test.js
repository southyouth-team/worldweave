import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { collectModelMovementObstacles } from '../../three/engine/modelSpatialRuntime.js'
import { applySandboxGlbEditsToModel, normalizeSandboxGlbObject } from './sandboxGlb.js'
import {
  applyGlbAiEditOperations,
  buildGlbAiEditRequestBody,
  buildGlbAiVisualQcPayload,
  buildGlbEditCatalog,
  describeGlbAiOperation,
  GLB_AI_EDIT_MAX_OPERATIONS,
  GLB_AI_EDIT_PATH,
  GLB_VISUAL_QC_PATH,
  normalizeGlbAiEditOperation,
  normalizeGlbAiEditResponse,
  requestGlbAiEdit,
  requestGlbAiVisualQc,
} from './glbAiEdit.js'

const ASSET_ID = 'sglb-12345678-1234-4123-8123-123456789abc'
const PNG_DATA_URL = 'data:image/png;base64,AAAA'
const JPEG_DATA_URL = 'data:image/jpeg;base64,BBBB'

function createModel() {
  const scene = new THREE.Group()
  const shared = new THREE.MeshStandardMaterial({ name: 'Metal', color: '#808080', roughness: 0.5, metalness: 0.2 })
  const body = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), shared)
  body.name = 'Body'
  body.position.set(0, 1, 0)
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(2, 1, 2),
    new THREE.MeshStandardMaterial({ name: 'Red', color: '#cc0000', roughness: 0.8 }),
  )
  roof.name = 'Roof'
  roof.position.set(0, 2.5, 0)
  const other = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shared)
  other.name = 'Seat'
  other.position.set(3, 0.5, 0)
  scene.add(body, roof, other)
  const root = normalizeSandboxGlbObject(scene, {
    name: '亭子',
    markers: { sandboxGlbAssetId: ASSET_ID, sandboxGlbOriginalName: 'pavilion.glb' },
  })
  root.name = '亭子'
  return root
}

function findPart(root, id) {
  let found = null
  root.traverse(object => {
    if (!found && String(object.userData?.componentId ?? '') === id) found = object
  })
  return found
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('GLB AI 编辑请求构造', () => {
  it('包含部件树、材质清单、包围盒、编辑层与多轮历史/参考图/截图', () => {
    const model = createModel()
    const edits = {
      parts: { Body: { hidden: true } },
      materials: { Red: { color: '#00ff00' } },
      additions: [{
        id: 'awning-1',
        kind: 'primitive',
        name: '雨棚',
        shape: 'box',
        dimensions: { width: 2, height: 0.3, depth: 1 },
        position: [0, 2, 1],
        color: '#ff8800',
        blocksMovement: true,
      }],
    }
    const body = buildGlbAiEditRequestBody({
      model,
      edits,
      instruction: '  加一个雨棚并改颜色  ',
      history: [
        { role: 'user', text: '把屋顶改红' },
        { role: 'assistant', text: '已修改屋顶' },
        { role: 'assistant', text: '' },
      ],
      selectedPartId: 'Body',
      referenceImageDataUrl: PNG_DATA_URL,
      screenshots: [{ label: 'front', imageDataUrl: JPEG_DATA_URL }, { label: 'bad', imageDataUrl: 'http://evil/x.png' }],
    })
    expect(body.assetId).toBe(ASSET_ID)
    expect(body.originalName).toBe('pavilion.glb')
    expect(body.name).toBe('亭子')
    expect(body.objectType).toBe('GLB 模型')
    expect(body.instruction).toBe('加一个雨棚并改颜色')
    expect(body.selectedPartId).toBe('Body')
    expect(body.parts.find(part => part.id === 'Body')).toMatchObject({
      source: 'glb', hidden: true, materialIds: ['Metal'], position: [0, 1, 0],
    })
    expect(body.parts.find(part => part.id === 'awning-1')).toMatchObject({
      source: 'addition', kind: 'primitive', shape: 'box', blocksMovement: true,
    })
    expect(body.materials.find(item => item.id === 'Metal')).toMatchObject({
      color: '#808080', sharedByParts: 2,
    })
    expect(body.materials.find(item => item.id === 'Red').color).toBe('#00ff00')
    expect(body.materials.find(item => item.id === 'addition:awning-1')).toMatchObject({
      color: '#ff8800', sharedByParts: 1, additionId: 'awning-1',
    })
    expect(body.bounds).toMatchObject({ width: 4.5, height: 3, depth: 2 })
    expect(body.edits).toMatchObject({ parts: { Body: { hidden: true } }, materials: { Red: { color: '#00ff00' } } })
    expect(body.edits.additions).toHaveLength(1)
    expect(body.history).toEqual([
      { role: 'user', text: '把屋顶改红' },
      { role: 'assistant', text: '已修改屋顶' },
    ])
    expect(body.referenceImageDataUrl).toBe(PNG_DATA_URL)
    expect(body.screenshots).toEqual([{ label: 'front', imageDataUrl: JPEG_DATA_URL }])
    expect(() => buildGlbAiEditRequestBody({ model, instruction: '   ' })).toThrow('请输入要发送给 AI 的修改指令')
  })

  it('catalog 只暴露受支持的 AI 操作', () => {
    const model = createModel()
    const catalog = buildGlbEditCatalog({ model })
    expect(catalog.parts.map(part => part.id)).toEqual(['Body', 'Roof', 'Seat'])
    expect(catalog.materials).toHaveLength(2)
    expect(catalog.bounds.width).toBeCloseTo(4.5)
    expect(catalog.edits).toBeNull()
  })
})

describe('GLB AI 编辑操作校验', () => {
  it('规范化合法操作并钳制数值、颜色与尺寸', () => {
    expect(normalizeGlbAiEditOperation({
      op: 'setMaterial', partId: 'Body', color: '#FF8800', roughness: 2, metalness: -1, opacity: 0.5,
    })).toEqual({
      op: 'setMaterial', partId: 'Body', color: '#ff8800', roughness: 1, metalness: 0, opacity: 0.5,
    })
    expect(normalizeGlbAiEditOperation({ op: 'hidePart', partId: 'Body' }))
      .toEqual({ op: 'setVisibility', partId: 'Body', visible: false })
    expect(normalizeGlbAiEditOperation({ op: 'showPart', partId: 'Body' }))
      .toEqual({ op: 'setVisibility', partId: 'Body', visible: true })
    expect(normalizeGlbAiEditOperation({ op: 'setTransform', partId: 'Body', position: [1, 2, 3], rotation: [0, 1.57, 0] }))
      .toEqual({ op: 'setTransform', partId: 'Body', position: [1, 2, 3], rotation: [0, 1.57, 0] })
    expect(normalizeGlbAiEditOperation({ op: 'addPart', name: '雨棚', shape: 'box', size: [4, 0, 2], color: '#ff0000' }))
      .toMatchObject({
        op: 'addPrimitive', name: '雨棚', shape: 'box',
        dimensions: { width: 4, height: 0.02, depth: 2 }, position: [0, 0.01, 0], color: '#ff0000',
      })
    expect(normalizeGlbAiEditOperation({ op: 'copyPart', partId: 'Body', offset: [2, 0, 0], newPartId: 'copy-a' }))
      .toMatchObject({ op: 'duplicatePart', partId: 'Body', newPartId: 'copy-a', offset: [2, 0, 0] })
    expect(normalizeGlbAiEditOperation({ op: 'removePart', partId: 'Roof' })).toEqual({ op: 'deletePart', partId: 'Roof' })
    expect(normalizeGlbAiEditOperation({ op: 'setCollider', target: 'bounds', blocksMovement: false }))
      .toEqual({ op: 'setCollider', target: 'bounds', blocksMovement: false })
    expect(normalizeGlbAiEditOperation({ op: 'setBlocksMovement', partId: 'Body', blocksMovement: true }))
      .toEqual({ op: 'setCollider', partId: 'Body', blocksMovement: true })
  })

  it('丢弃未知/缺失字段/非法操作，并截断到上限', () => {
    expect(normalizeGlbAiEditOperation(null)).toBeNull()
    expect(normalizeGlbAiEditOperation({ op: 'eval', code: 'alert(1)' })).toBeNull()
    expect(normalizeGlbAiEditOperation({ op: 'setMaterial', partId: 'Body' })).toBeNull()
    expect(normalizeGlbAiEditOperation({ op: 'setMaterial', partId: 'Body', color: 'red' })).toBeNull()
    expect(normalizeGlbAiEditOperation({ op: 'setTransform', partId: 'Body' })).toBeNull()
    expect(normalizeGlbAiEditOperation({ op: 'setVisibility', partId: 'Body' })).toBeNull()
    expect(normalizeGlbAiEditOperation({ op: 'addPrimitive', shape: 'torus' })).toMatchObject({ shape: 'box' })
    const many = Array.from({ length: 80 }, (_, index) => ({ op: 'hidePart', partId: `p${index}` }))
    const response = normalizeGlbAiEditResponse({ reply: 'ok', changeSummary: 'summary', operations: many })
    expect(response.operations).toHaveLength(GLB_AI_EDIT_MAX_OPERATIONS)
    expect(response.reply).toBe('ok')
  })

  it('响应归一化只保留 reply/changeSummary/operations，不回显额外字段', () => {
    const response = normalizeGlbAiEditResponse({
      data: {
        reply: ' 修改完成 ',
        changeSummary: '屋顶改为蓝色',
        operations: [{ op: 'setMaterial', partId: 'Roof', color: '#0000FF' }],
        apiKey: 'sk-secret',
        provider: 'http://internal',
      },
    })
    expect(response).toEqual({
      reply: '修改完成',
      changeSummary: '屋顶改为蓝色',
      operations: [{ op: 'setMaterial', partId: 'Roof', color: '#0000ff' }],
      generatedAt: '',
    })
    expect(JSON.stringify(response)).not.toContain('sk-secret')
  })
})

describe('GLB AI 编辑操作应用', () => {
  it('修改材质（共享材质/指定材质/新增部件材质）并可应用到模型预览', () => {
    const model = createModel()
    const result = applyGlbAiEditOperations({
      model,
      edits: {
        materials: { Red: { color: '#cc0000' } },
        additions: [{ id: 'awning-1', kind: 'primitive', name: '雨棚', shape: 'box', dimensions: { width: 2, height: 0.5, depth: 1 }, position: [0, 2, 0] }],
      },
      operations: [
        { op: 'setMaterial', partId: 'Body', color: '#ff8800', roughness: 0.25, metalness: 0.8, opacity: 0.6 },
        { op: 'setMaterial', materialId: 'Red', color: '#00ff00' },
        { op: 'setMaterial', partId: 'awning-1', color: '#0000ff', roughness: 0.1 },
      ],
    })
    expect(result.appliedCount).toBe(3)
    expect(result.edits.materials.Metal).toEqual({ color: '#ff8800', roughness: 0.25, metalness: 0.8, opacity: 0.6 })
    expect(result.edits.materials.Red).toEqual({ color: '#00ff00' })
    expect(result.edits.additions[0]).toMatchObject({ color: '#0000ff', roughness: 0.1 })

    applySandboxGlbEditsToModel(model, result.edits)
    expect(findPart(model, 'Body').material.color.getHexString()).toBe('ff8800')
    expect(findPart(model, 'Seat').material.color.getHexString()).toBe('ff8800')
    expect(findPart(model, 'Roof').material.color.getHexString()).toBe('00ff00')
    expect(findPart(model, 'awning-1').material.color.getHexString()).toBe('0000ff')
  })

  it('支持显隐、变换、删除、复制部件与新增参数化部件', () => {
    const model = createModel()
    const result = applyGlbAiEditOperations({
      model,
      edits: null,
      operations: [
        { op: 'setVisibility', partId: 'Seat', visible: false },
        { op: 'setTransform', partId: 'Body', position: [1, 1, 0], rotation: [0, 1.5708, 0], scale: [1.5, 1.5, 1.5] },
        { op: 'deletePart', partId: 'Roof' },
        { op: 'duplicatePart', partId: 'Body', newPartId: 'copy-body', offset: [3, 0, 0], color: '#0000ff' },
        { op: 'addPrimitive', partId: 'awning-1', name: '雨棚', shape: 'box', dimensions: { width: 3, height: 0.2, depth: 1 }, position: [0, 2.5, 0], color: '#ff0000', blocksMovement: true },
        { op: 'addPrimitive', name: '圆柱', shape: 'cylinder', dimensions: { radius: 0.4, height: 2 }, position: [2, 1, 0] },
        { op: 'addPrimitive', name: '锥体', shape: 'cone', dimensions: { radius: 0.6, height: 1.2 }, position: [-2, 0.6, 0] },
        { op: 'addPrimitive', name: '球体', shape: 'sphere', dimensions: { radius: 0.5 }, color: '#00ffff' },
      ],
    })
    expect(result.appliedCount).toBe(8)
    expect(result.edits.parts.Seat).toEqual({ hidden: true })
    expect(result.edits.parts.Body).toEqual({
      position: [1, 1, 0], rotation: [0, 1.5708, 0], scale: [1.5, 1.5, 1.5],
    })
    expect(result.edits.parts.Roof).toEqual({ deleted: true })
    const copy = result.edits.additions.find(item => item.id === 'copy-body')
    expect(copy).toMatchObject({
      kind: 'copy', sourcePartId: 'Body', position: [4, 1, 0],
      rotation: [0, 1.5708, 0], scale: [1.5, 1.5, 1.5], color: '#0000ff',
    })
    const awning = result.edits.additions.find(item => item.id === 'awning-1')
    expect(awning).toMatchObject({
      kind: 'primitive', shape: 'box', dimensions: { width: 3, height: 0.2, depth: 1 },
      position: [0, 2.5, 0], blocksMovement: true,
    })
    const sphere = result.edits.additions.find(item => item.name === '球体')
    expect(sphere).toMatchObject({ shape: 'sphere', dimensions: { radius: 0.5 }, position: [0, 0.5, 0] })

    applySandboxGlbEditsToModel(model, result.edits)
    model.userData.sandboxModelId = 'ai_glb_1'
    expect(findPart(model, 'Seat').visible).toBe(false)
    expect(findPart(model, 'Roof').visible).toBe(false)
    expect(findPart(model, 'Body').position.toArray()).toEqual([1, 1, 0])
    expect(findPart(model, 'copy-body')).toBeTruthy()
    expect(findPart(model, 'copy-body').geometry.type).toBe('BoxGeometry')
    expect(findPart(model, 'copy-body').material.color.getHexString()).toBe('0000ff')
    expect(findPart(model, 'awning-1').geometry.type).toBe('BoxGeometry')
    const cylinderNode = model.getObjectByName('圆柱')
    expect(cylinderNode.geometry.type).toBe('CylinderGeometry')
    const obstacles = collectModelMovementObstacles(THREE, model, 'ai_glb_1', { includeAllHeights: true })
    expect(obstacles.some(item => item.targetPartId === 'awning-1')).toBe(true)
  })

  it('支持碰撞开关操作，并按当前编辑层统计复制/新增部件的唯一 ID', () => {
    const model = createModel()
    const result = applyGlbAiEditOperations({
      model,
      edits: { additions: [{ id: 'ai-part-1', kind: 'primitive', name: '已有', shape: 'box', dimensions: { width: 1, height: 1, depth: 1 } }] },
      operations: [
        { op: 'setCollider', partId: 'Body', blocksMovement: true },
        { op: 'addPrimitive', name: '无指定 ID', shape: 'box' },
        { op: 'addPrimitive', name: '指定冲突 ID', shape: 'box', partId: 'ai-part-1' },
        { op: 'setCollider', target: 'bounds', blocksMovement: true },
        { op: 'setCollider', partId: 'Seat', blocksMovement: true },
        { op: 'setCollider', partId: 'Seat', blocksMovement: false },
      ],
    })
    expect(result.appliedCount).toBe(6)
    const ids = result.edits.additions.map(item => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('ai-part-1')
    expect(ids.length).toBe(3)
    // 开启整模包围盒会关闭部件级碰撞；之后开启再关闭 Seat 会把整模包围盒保持关闭
    expect(result.edits.colliders).toEqual({ bounds: false, parts: {} })
  })

  it('无效目标被跳过并记录 warnings，输入编辑数据不被修改，也不产生可应用候选', () => {
    const model = createModel()
    const inputEdits = {
      parts: { Body: { hidden: true } },
      additions: [{ id: 'awning-1', kind: 'primitive', name: '雨棚', shape: 'box', dimensions: { width: 2, height: 0.5, depth: 1 }, position: [0, 2, 0] }],
    }
    const beforeJson = JSON.stringify(inputEdits)
    const result = applyGlbAiEditOperations({
      model,
      edits: inputEdits,
      operations: [
        { op: 'setMaterial', partId: 'missing-part', color: '#ff0000' },
        { op: 'setVisibility', partId: 'missing-part', visible: false },
        { op: 'setTransform', partId: 'missing-part', position: [1, 1, 1] },
        { op: 'deletePart', partId: 'missing-part' },
        { op: 'duplicatePart', partId: 'missing-part' },
        { op: 'setCollider', partId: 'missing-part', blocksMovement: true },
        { op: 'eval', code: 'x' },
      ],
    })
    expect(JSON.stringify(inputEdits)).toBe(beforeJson)
    expect(result.appliedCount).toBe(0)
    expect(result.appliedOperations).toEqual([])
    expect(result.warnings.length).toBeGreaterThanOrEqual(6)
    expect(result.edits.parts).toEqual({ Body: { hidden: true } })
    expect(result.edits.additions).toHaveLength(1)
  })

  it('为 UI 生成可读的操作说明', () => {
    expect(describeGlbAiOperation({ op: 'setMaterial', partId: 'Body', color: '#ff0000', roughness: 0.2 }))
      .toContain('设置材质（Body）')
    expect(describeGlbAiOperation({ op: 'setVisibility', partId: 'Roof', visible: false })).toContain('隐藏部件')
    expect(describeGlbAiOperation({ op: 'deletePart', partId: 'Roof' })).toContain('删除部件：Roof')
    expect(describeGlbAiOperation({ op: 'duplicatePart', partId: 'Body', name: '副本' })).toContain('复制部件：Body')
    expect(describeGlbAiOperation({
      op: 'addPrimitive', name: '雨棚', shape: 'box', dimensions: { width: 2, height: 1, depth: 1 },
    })).toContain('新增部件「雨棚」')
    expect(describeGlbAiOperation({ op: 'setCollider', target: 'bounds', blocksMovement: false }))
      .toContain('整模包围盒')
  })
})

describe('GLB AI 编辑与视觉质检请求客户端', () => {
  const BASE = 'http://api.local/api/v1'

  it('POST 到 modify-glb-object，带 Cookie 与开发身份头，返回归一化结果', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({
      reply: '已改红',
      changeSummary: '屋顶改红',
      operations: [{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }],
      apiKey: 'should-not-be-exposed',
    }))
    const payload = { instruction: '屋顶改红', parts: [], materials: [], bounds: {} }
    const result = await requestGlbAiEdit({
      apiBase: BASE,
      devUserId: 'dev-1',
      payload,
      fetchImpl: fetchMock,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, options] = fetchMock.mock.calls[0]
    expect(url).toBe(`${BASE}${GLB_AI_EDIT_PATH}`)
    expect(options).toMatchObject({ method: 'POST', credentials: 'include' })
    expect(options.headers['X-Dev-User-Id']).toBe('dev-1')
    expect(options.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(options.body)).toEqual(payload)
    expect(result.operations).toEqual([{ op: 'setMaterial', partId: 'Roof', color: '#ff0000' }])
    expect(result).not.toHaveProperty('apiKey')
  })

  it('透传服务端中文错误（如未配置凭证/站点关闭默认 API）并包装网络错误', async () => {
    const rejected = vi.fn(async () => jsonResponse({
      message: '站点已关闭默认 AI API，请在「AI 设置」中填写自己的 API Key、Base URL 和模型名',
    }, 503))
    await expect(requestGlbAiEdit({ apiBase: BASE, payload: {}, fetchImpl: rejected }))
      .rejects.toThrow('站点已关闭默认 AI API')
    const offline = vi.fn(async () => { throw new Error('offline') })
    await expect(requestGlbAiEdit({ apiBase: BASE, payload: {}, fetchImpl: offline }))
      .rejects.toThrow('GLB 模型 AI 编辑失败：网络请求失败')
  })

  it('构造并发送视觉质检请求；没有截图时给出明确错误', async () => {
    expect(() => buildGlbAiVisualQcPayload({ instruction: '改色', screenshots: [] }))
      .toThrow('缺少可送检的 GLB 渲染截图')
    const payload = buildGlbAiVisualQcPayload({
      instruction: '屋顶改红',
      screenshots: [{ label: 'front', imageDataUrl: JPEG_DATA_URL }],
      baselineScreenshots: [{ label: 'front', imageDataUrl: 'data:image/png;base64,CCCC' }],
      referenceImageDataUrl: PNG_DATA_URL,
    })
    expect(payload).toMatchObject({
      objectType: 'GLB 模型',
      referenceImageDataUrl: PNG_DATA_URL,
      screenshots: [{ label: 'front', imageDataUrl: JPEG_DATA_URL }],
      baselineScreenshots: [{ label: 'front', imageDataUrl: 'data:image/png;base64,CCCC' }],
    })
    expect(payload.prompt).toContain('屋顶改红')
    const fetchMock = vi.fn(async () => jsonResponse({ data: { passed: true, score: 90 } }))
    const report = await requestGlbAiVisualQc({
      apiBase: BASE,
      devUserId: 'dev-1',
      payload,
      fetchImpl: fetchMock,
    })
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}${GLB_VISUAL_QC_PATH}`)
    expect(report).toEqual({ passed: true, score: 90 })
    const failed = vi.fn(async () => jsonResponse({ message: '模型编辑未配置视觉模型服务' }, 503))
    await expect(requestGlbAiVisualQc({ apiBase: BASE, payload, fetchImpl: failed }))
      .rejects.toThrow('模型编辑未配置视觉模型服务')
  })
})
