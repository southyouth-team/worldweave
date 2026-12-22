import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { collectModelMovementObstacles } from '../../three/engine/modelSpatialRuntime.js'
import {
  applySandboxGlbEditsToModel,
  applySnapshotItemTransform,
  buildSandboxGlbContentPath,
  buildSandboxGlbSnapshotItem,
  compactSandboxGlbEdits,
  extractSandboxGlbEdits,
  extractSandboxGlbRef,
  formatSandboxGlbSize,
  getSandboxModelGlbRef,
  isSandboxGlbSnapshotItem,
  loadSandboxGlbModel,
  loadSandboxGlbSnapshotItems,
  normalizeSandboxGlbEdits,
  normalizeSandboxGlbObject,
  readSnapshotItemTransform,
  resolveApiPath,
  resolveSandboxGlbContentUrl,
  sandboxGlbDisplayName,
  SANDBOX_GLB_MAX_BYTES,
  uploadSandboxGlbFile,
  validateSandboxGlbFile,
} from './sandboxGlb.js'

const ASSET_ID = 'sglb-12345678-1234-4123-8123-123456789abc'
const OTHER_ASSET_ID = 'sglb-aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const CONTENT_PATH = `/api/v1/assets/sandbox-glb/${ASSET_ID}/content`

function createGlbScene() {
  const scene = new THREE.Group()
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 6), new THREE.MeshBasicMaterial())
  mesh.position.set(10, 7, -4)
  scene.add(mesh)
  return scene
}

describe('sandbox GLB URL 解析', () => {
  it('按 API base 解析服务端返回的相对 content URL', () => {
    expect(resolveSandboxGlbContentUrl({ assetId: ASSET_ID, contentUrl: CONTENT_PATH }, {
      apiBase: 'http://localhost:3001/api/v1',
    })).toBe(`http://localhost:3001/api/v1/assets/sandbox-glb/${ASSET_ID}/content`)
    expect(resolveSandboxGlbContentUrl({ assetId: ASSET_ID, contentUrl: CONTENT_PATH }, {
      apiBase: '/api/v1',
    })).toBe(CONTENT_PATH)
    expect(resolveSandboxGlbContentUrl({ assetId: ASSET_ID, contentUrl: CONTENT_PATH }, {
      apiBase: 'https://worldweave.example/api/v1/',
    })).toBe(`https://worldweave.example/api/v1/assets/sandbox-glb/${ASSET_ID}/content`)
    expect(resolveSandboxGlbContentUrl({ assetId: ASSET_ID, contentUrl: CONTENT_PATH })).toBe(CONTENT_PATH)
  })

  it('只有 assetId 时自动拼接规范 content 路径，并保留绝对 URL', () => {
    expect(resolveSandboxGlbContentUrl({ assetId: ASSET_ID }, { apiBase: '/api/v1' }))
      .toBe(CONTENT_PATH)
    expect(buildSandboxGlbContentPath(ASSET_ID)).toBe(CONTENT_PATH)
    expect(resolveSandboxGlbContentUrl({ contentUrl: 'https://cdn.example.com/a.glb' }, { apiBase: '/api/v1' }))
      .toBe('https://cdn.example.com/a.glb')
    expect(resolveApiPath('assets/foo', 'https://worldweave.example/api/v1'))
      .toBe('https://worldweave.example/api/v1/assets/foo')
    expect(resolveApiPath('/assets/foo', 'https://worldweave.example/api/v1'))
      .toBe('https://worldweave.example/assets/foo')
  })
})

describe('sandbox GLB 文件校验与上传', () => {
  it('前端校验扩展名、空文件与 30 MB 上限', () => {
    expect(validateSandboxGlbFile({ name: 'chair.glb', size: 1024 })).toBe('')
    expect(validateSandboxGlbFile({ name: 'CHAIR.GLB', size: SANDBOX_GLB_MAX_BYTES })).toBe('')
    expect(validateSandboxGlbFile(null)).toBe('请选择 .glb 文件')
    expect(validateSandboxGlbFile({ name: 'scene.gltf', size: 10 })).toContain('仅支持 .glb')
    expect(validateSandboxGlbFile({ name: 'chair.glb', size: 0 })).toContain('为空或大小无效')
    expect(validateSandboxGlbFile({ name: 'chair.glb', size: SANDBOX_GLB_MAX_BYTES + 1 }))
      .toContain('不能超过 30 MB')
  })

  it('格式化大小与从文件名生成显示名', () => {
    expect(formatSandboxGlbSize(512)).toBe('512 B')
    expect(formatSandboxGlbSize(2048)).toBe('2 KB')
    expect(formatSandboxGlbSize(2.5 * 1024 * 1024)).toBe('2.5 MB')
    expect(formatSandboxGlbSize(0)).toBe('—')
    expect(sandboxGlbDisplayName('C:\\models\\Park Bench.GLB')).toBe('Park Bench')
    expect(sandboxGlbDisplayName('')).toBe('GLB 模型')
  })

  it('上传 FormData 到 /assets/sandbox-glb 并带开发身份头/Cookie', async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], '长椅.glb', { type: 'model/gltf-binary' })
    const fetchImpl = vi.fn(async (url, options) => {
      expect(url).toBe('http://localhost:3001/api/v1/assets/sandbox-glb')
      expect(options.method).toBe('POST')
      expect(options.credentials).toBe('include')
      expect(options.headers).toEqual({ 'X-Dev-User-Id': 'dev-user' })
      expect(options.body).toBeInstanceOf(FormData)
      expect(options.body.get('file').name).toBe('长椅.glb')
      return new Response(JSON.stringify({
        assetId: ASSET_ID,
        originalName: '长椅.glb',
        sizeBytes: 4,
        sha256: 'hash',
        createdAt: '2026-12-22T00:00:00.000Z',
      }), { status: 201, headers: { 'content-type': 'application/json' } })
    })
    const uploaded = await uploadSandboxGlbFile(file, {
      apiBase: 'http://localhost:3001/api/v1',
      devUserId: 'dev-user',
      fetchImpl,
    })
    expect(uploaded).toMatchObject({
      assetId: ASSET_ID,
      originalName: '长椅.glb',
      sizeBytes: 4,
      sha256: 'hash',
      contentType: 'model/gltf-binary',
      contentUrl: CONTENT_PATH,
    })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('上传失败时透出服务端中文错误、413 上限提示和网络错误', async () => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'chair.glb', { type: 'model/gltf-binary' })
    const invalid = await uploadSandboxGlbFile({ name: 'chair.gltf', size: 4 }, { fetchImpl: vi.fn() })
      .catch(error => error)
    expect(invalid.message).toContain('仅支持 .glb')

    const rejected = vi.fn(async () => new Response(JSON.stringify({ message: ['外部资源', '请内嵌'] }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    }))
    await expect(uploadSandboxGlbFile(file, { apiBase: '/api/v1', fetchImpl: rejected }))
      .rejects.toThrow('外部资源；请内嵌')

    const tooLarge = vi.fn(async () => new Response('too large', { status: 413 }))
    await expect(uploadSandboxGlbFile(file, { apiBase: '/api/v1', fetchImpl: tooLarge }))
      .rejects.toThrow('GLB 文件不能超过 30 MB')

    const offline = vi.fn(async () => { throw new Error('offline') })
    await expect(uploadSandboxGlbFile(file, { apiBase: '/api/v1', fetchImpl: offline }))
      .rejects.toThrow('GLB 上传失败：网络请求失败')
  })
})

describe('sandbox GLB 加载与归一化', () => {
  it('保留米制尺寸并把包围盒 XZ 居中、底面落到 y=0，同时生成阴影与包围盒碰撞声明', () => {
    const root = normalizeSandboxGlbObject(createGlbScene(), {
      name: '长椅',
      markers: { sandboxGlbAssetId: ASSET_ID },
    })
    root.updateMatrixWorld(true)
    const bounds = new THREE.Box3().setFromObject(root)
    const center = bounds.getCenter(new THREE.Vector3())
    const size = bounds.getSize(new THREE.Vector3())
    expect(center.x).toBeCloseTo(0)
    expect(center.z).toBeCloseTo(0)
    expect(bounds.min.y).toBeCloseTo(0)
    expect(size.x).toBeCloseTo(2)
    expect(size.y).toBeCloseTo(4)
    expect(size.z).toBeCloseTo(6)
    expect(root.name).toBe('长椅')
    expect(root.userData.sandboxGlbAssetId).toBe(ASSET_ID)
    expect(root.userData.sandboxGlbNormalizedBounds).toEqual({ width: 2, height: 4, depth: 6 })
    const collider = root.userData.proceduralModelCapabilityManifest.capabilities.spatial.colliders[0]
    expect(collider).toMatchObject({
      id: 'sandbox-glb-bounds',
      targetPartId: 'sandbox-glb-bounds',
      shape: 'box',
      center: { x: 0, y: 2, z: 0 },
      size: { x: 2, y: 4, z: 6 },
      blocksMovement: true,
    })
    const meshes = []
    root.traverse(object => { if (object.isMesh) meshes.push(object) })
    expect(meshes).toHaveLength(1)
    expect(meshes[0].castShadow).toBe(true)
    expect(meshes[0].receiveShadow).toBe(true)
  })

  it('包围盒碰撞声明随模型位置/旋转/缩放参与现有空间碰撞注册', () => {
    const root = normalizeSandboxGlbObject(createGlbScene(), { name: '长椅' })
    root.userData.sandboxModelId = 'sandbox_1'
    root.position.set(10, 0, 5)
    root.rotation.y = Math.PI / 2
    root.updateMatrixWorld(true)
    const [obstacle] = collectModelMovementObstacles(THREE, root, 'sandbox_1')
    expect(obstacle.ownerId).toBe('sandbox_1')
    expect(obstacle.minX).toBeCloseTo(7)
    expect(obstacle.maxX).toBeCloseTo(13)
    expect(obstacle.minZ).toBeCloseTo(4)
    expect(obstacle.maxZ).toBeCloseTo(6)
    expect(obstacle.minY).toBeCloseTo(0)
    expect(obstacle.maxY).toBeCloseTo(4)

    root.scale.setScalar(2)
    root.updateMatrixWorld(true)
    const [scaled] = collectModelMovementObstacles(THREE, root, 'sandbox_1')
    expect(scaled.maxX - scaled.minX).toBeCloseTo(12)
    expect(scaled.maxY).toBeCloseTo(8)
  })

  it('从 content URL 加载 GLB、恢复快照变换并写入引用标记', async () => {
    const item = buildSandboxGlbSnapshotItem({
      id: 'sandbox_9',
      name: '公园长椅',
      model: {
        position: new THREE.Vector3(12, 0.5, -7),
        rotation: new THREE.Euler(0, Math.PI / 2, 0),
        scale: new THREE.Vector3(1.5, 1.5, 1.5),
      },
      ref: { assetId: ASSET_ID, originalName: 'bench.glb', sizeBytes: 2048, sha256: 'abc' },
    })
    const loader = { loadAsync: vi.fn(async () => ({ scene: createGlbScene() })) }
    const loaded = await loadSandboxGlbModel(item, {
      apiBase: 'http://localhost:3001/api/v1',
      loader,
    })
    const expectedUrl = `http://localhost:3001/api/v1/assets/sandbox-glb/${ASSET_ID}/content`
    expect(loader.loadAsync).toHaveBeenCalledWith(expectedUrl)
    expect(loaded.assetId).toBe(ASSET_ID)
    expect(loaded.url).toBe(expectedUrl)
    expect(loaded.model.name).toBe('公园长椅')
    expect(loaded.model.position.x).toBeCloseTo(12)
    expect(loaded.model.position.y).toBeCloseTo(0.5)
    expect(loaded.model.position.z).toBeCloseTo(-7)
    expect(loaded.model.rotation.y).toBeCloseTo(Math.PI / 2)
    expect(loaded.model.scale.x).toBeCloseTo(1.5)
    expect(loaded.model.userData).toMatchObject({
      sandboxGlbAssetId: ASSET_ID,
      sandboxGlbAssetUrl: expectedUrl,
      sandboxGlbOriginalName: 'bench.glb',
      sandboxGlbSizeBytes: 2048,
      sandboxGlbSha256: 'abc',
    })
  })

  it('上传响应直接载入时使用文件名去扩展名命名并使用 identity 变换', async () => {
    const loader = { loadAsync: vi.fn(async () => ({ scene: createGlbScene() })) }
    const loaded = await loadSandboxGlbModel({
      assetId: ASSET_ID,
      originalName: '图书馆.GLB',
      contentUrl: CONTENT_PATH,
    }, { apiBase: '/api/v1', loader })
    expect(loaded.model.name).toBe('图书馆')
    expect(loaded.model.position.toArray()).toEqual([0, 0, 0])
    expect(loaded.model.rotation.toArray().slice(0, 3)).toEqual([0, 0, 0])
    expect(loaded.model.scale.toArray()).toEqual([1, 1, 1])
    expect(loaded.model.userData.sandboxGlbAssetUrl).toBe(CONTENT_PATH)
  })

  it('拒绝无效 assetId 和加载失败，并给出清晰错误', async () => {
    await expect(loadSandboxGlbModel({ assetId: '../evil' }, { apiBase: '/api/v1' }))
      .rejects.toThrow('GLB 资源 ID 无效')
    const failingLoader = { loadAsync: vi.fn(async () => { throw new Error('404') }) }
    await expect(loadSandboxGlbModel({ assetId: ASSET_ID }, { apiBase: '/api/v1', loader: failingLoader }))
      .rejects.toThrow('GLB 模型加载失败')
    const emptyLoader = { loadAsync: vi.fn(async () => ({})) }
    await expect(loadSandboxGlbModel({ assetId: ASSET_ID }, { apiBase: '/api/v1', loader: emptyLoader }))
      .rejects.toThrow('GLB 文件没有可渲染的场景')
    const noGeometryLoader = { loadAsync: vi.fn(async () => ({ scene: new THREE.Group() })) }
    await expect(loadSandboxGlbModel({ assetId: ASSET_ID }, { apiBase: '/api/v1', loader: noGeometryLoader }))
      .rejects.toThrow('GLB 文件没有可渲染的几何体')
  })

  it('批量恢复时单个 GLB 失败不影响其它 GLB 条目', async () => {
    const goodItem = buildSandboxGlbSnapshotItem({
      id: 'sandbox_2',
      name: '正常模型',
      model: { position: new THREE.Vector3(1, 0, 2), rotation: new THREE.Euler(), scale: new THREE.Vector3(1, 1, 1) },
      ref: { assetId: ASSET_ID, originalName: 'good.glb' },
    })
    const failingItem = buildSandboxGlbSnapshotItem({
      id: 'sandbox_3',
      name: '缺失模型',
      model: { position: new THREE.Vector3(3, 0, 4), rotation: new THREE.Euler(), scale: new THREE.Vector3(1, 1, 1) },
      ref: { assetId: OTHER_ASSET_ID, originalName: 'missing.glb' },
    })
    const loader = {
      loadAsync: vi.fn(async (url) => {
        if (url.includes(OTHER_ASSET_ID)) throw new Error('HTTP 404')
        return { scene: createGlbScene() }
      }),
    }
    const results = await loadSandboxGlbSnapshotItems([goodItem, failingItem], { apiBase: '/api/v1', loader })
    expect(results).toHaveLength(2)
    expect(results[0].error).toBeNull()
    expect(results[0].id).toBe('sandbox_2')
    expect(results[0].model.position.toArray()).toEqual([1, 0, 2])
    expect(results[1].error).toBeInstanceOf(Error)
    expect(results[1].error.message).toContain('GLB 模型加载失败')
    expect(results[1].model).toBeNull()
  })
})

describe('sandbox GLB 轻量快照条目', () => {
  it('编码为只含根变换与资源引用的轻量条目，不序列化几何', () => {
    const model = {
      position: { x: 4, y: 0.25, z: -6 },
      rotation: { x: 0, y: 1.25, z: 0 },
      scale: { x: 2, y: 2, z: 2 },
    }
    const item = buildSandboxGlbSnapshotItem({
      id: 'sandbox_5',
      name: '雕塑',
      model,
      ref: { assetId: ASSET_ID, originalName: 'sculpture.glb', sizeBytes: 999, sha256: 'deadbeef' },
    })
    expect(item).toEqual({
      id: 'sandbox_5',
      name: '雕塑',
      object: {
        position: [4, 0.25, -6],
        rotation: [0, 1.25, 0],
        scale: [2, 2, 2],
      },
      sandboxGlb: {
        assetId: ASSET_ID,
        originalName: 'sculpture.glb',
        contentUrl: CONTENT_PATH,
        sizeBytes: 999,
        sha256: 'deadbeef',
      },
    })
    expect(Object.keys(item.object).sort()).toEqual(['position', 'rotation', 'scale'])
    expect(JSON.stringify(item).length).toBeLessThan(600)
    expect(isSandboxGlbSnapshotItem(item)).toBe(true)
    expect(isSandboxGlbSnapshotItem({ id: 'sandbox_1', name: '普通模型', object: {} })).toBe(false)
    expect(extractSandboxGlbRef(item)).toMatchObject({
      assetId: ASSET_ID,
      originalName: 'sculpture.glb',
      contentUrl: CONTENT_PATH,
    })
    // 普通沙盒模型的 id 不应被误认成 GLB assetId。
    expect(extractSandboxGlbRef({ id: 'sandbox_1', name: '普通模型' })).toBeNull()
    expect(readSnapshotItemTransform(item)).toEqual({
      position: [4, 0.25, -6],
      rotation: [0, 1.25, 0],
      scale: [2, 2, 2],
    })
  })

  it('从模型 userData 读取 GLB 引用并生成可往返的快照条目', async () => {
    const loader = { loadAsync: vi.fn(async () => ({ scene: createGlbScene() })) }
    const { model } = await loadSandboxGlbModel({
      assetId: ASSET_ID,
      originalName: 'chair.glb',
      contentUrl: CONTENT_PATH,
    }, { apiBase: '/api/v1', loader })
    expect(getSandboxModelGlbRef(model)).toMatchObject({
      assetId: ASSET_ID,
      originalName: 'chair.glb',
      contentUrl: CONTENT_PATH,
    })
    expect(getSandboxModelGlbRef({ userData: {} })).toBeNull()

    model.position.set(7, 0, 3)
    model.rotation.y = 0.75
    model.scale.setScalar(1.25)
    const ref = getSandboxModelGlbRef(model)
    const item = buildSandboxGlbSnapshotItem({ id: 'sandbox_11', name: model.name, model, ref })
    const restored = await loadSandboxGlbModel(item, { apiBase: 'http://localhost:3001/api/v1', loader })
    expect(restored.model.position.toArray()).toEqual([7, 0, 3])
    expect(restored.model.rotation.y).toBeCloseTo(0.75)
    expect(restored.model.scale.x).toBeCloseTo(1.25)
    expect(restored.model.userData.sandboxGlbAssetId).toBe(ASSET_ID)
    expect(restored.model.userData.sandboxGlbOriginalName).toBe('chair.glb')
  })

  it('缺少 assetId 时拒绝生成 GLB 条目，变换读取有默认值', () => {
    expect(() => buildSandboxGlbSnapshotItem({ id: 'sandbox_1', model: {}, ref: {} }))
      .toThrow('GLB 模型缺少 assetId')
    expect(readSnapshotItemTransform({})).toEqual({
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
    })
    const target = new THREE.Group()
    applySnapshotItemTransform(target, { object: { position: [2, 3, 4], rotation: [0, 1, 0], scale: [2, 2, 2] } })
    expect(target.position.toArray()).toEqual([2, 3, 4])
    expect(target.rotation.y).toBe(1)
    expect(target.scale.toArray()).toEqual([2, 2, 2])
  })
})

function createPartsScene() {
  const scene = new THREE.Group()
  const shared = new THREE.MeshStandardMaterial({ name: 'Metal', color: '#808080', roughness: 0.5, metalness: 0.2 })
  const body = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), shared)
  body.name = 'Body'
  body.position.set(0, 1, 0)
  const roofGroup = new THREE.Group()
  roofGroup.name = 'Roof'
  roofGroup.position.set(0, 2.5, 0)
  const roofTile = new THREE.Mesh(
    new THREE.BoxGeometry(2, 1, 2),
    new THREE.MeshStandardMaterial({ name: 'Red', color: '#cc0000', roughness: 0.8 }),
  )
  roofTile.name = 'tile'
  roofTile.position.set(0, 1, 0)
  roofGroup.add(roofTile)
  const unnamed = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shared)
  unnamed.position.set(3, 0.5, 0)
  scene.add(body, roofGroup, unnamed)
  return scene
}

function findPartNode(root, id) {
  let found = null
  root.traverse(object => {
    if (!found && String(object.userData?.componentId ?? '') === id) found = object
  })
  return found
}

describe('sandbox GLB 部件树与稳定标识', () => {
  it('按 glTF 节点路径生成稳定可读部件列表与材质清单，重载保持一致', () => {
    const root = normalizeSandboxGlbObject(createPartsScene(), { name: '亭子' })
    const parts = root.userData.sandboxGlbParts
    expect(parts.map(part => part.id)).toEqual(['Body', 'Roof/tile', 'part-3'])
    expect(parts.map(part => part.name)).toEqual(['Body', 'tile', 'part-3'])
    expect(parts.find(part => part.id === 'Body').materialIds).toEqual(['Metal'])
    expect(parts.find(part => part.id === 'Roof/tile').materialIds).toEqual(['Red'])
    expect(parts.find(part => part.id === 'part-3').materialIds).toEqual(['Metal'])
    expect(root.userData.sandboxGlbMaterialDefaults.Metal).toMatchObject({
      color: '#808080', roughness: 0.5, metalness: 0.2, opacity: 1, transparent: false,
    })
    expect(root.userData.sandboxGlbPartDefaults.Body).toMatchObject({ position: [0, 1, 0] })

    const reloaded = normalizeSandboxGlbObject(createPartsScene(), { name: '亭子' })
    expect(reloaded.userData.sandboxGlbParts.map(part => part.id))
      .toEqual(parts.map(part => part.id))
    expect(findPartNode(reloaded, 'Roof/tile')?.material?.name).toBe('Red')

    // 默认策略与 PR #12 等价：仅有整模包围盒碰撞开启，部件级碰撞默认关闭
    const colliders = root.userData.proceduralModelCapabilityManifest.capabilities.spatial.colliders
    expect(colliders[0]).toMatchObject({ id: 'sandbox-glb-bounds', blocksMovement: true })
    expect(colliders.filter(item => item.targetPartId !== 'sandbox-glb-bounds').every(item => item.blocksMovement === false)).toBe(true)
    expect(colliders).toHaveLength(4)
  })

  it('共享材质按材质 ID 记录覆盖，重载后多个共享部件同时生效', () => {
    const root = normalizeSandboxGlbObject(createPartsScene(), {
      name: '亭子',
      edits: {
        materials: {
          Metal: { color: '#FF0000', roughness: 0.1, metalness: 0.9, opacity: 0.5 },
        },
      },
    })
    const bodyMaterial = findPartNode(root, 'Body').material
    const unnamedMaterial = findPartNode(root, 'part-3').material
    expect(bodyMaterial.color.getHexString()).toBe('ff0000')
    expect(bodyMaterial.roughness).toBeCloseTo(0.1)
    expect(bodyMaterial.metalness).toBeCloseTo(0.9)
    expect(bodyMaterial.opacity).toBeCloseTo(0.5)
    expect(bodyMaterial.transparent).toBe(true)
    expect(unnamedMaterial.color.getHexString()).toBe('ff0000')

    // 无编辑层时还原原始材质
    applySandboxGlbEditsToModel(root, null)
    expect(bodyMaterial.color.getHexString()).toBe('808080')
    expect(bodyMaterial.opacity).toBe(1)
    expect(bodyMaterial.transparent).toBe(false)
  })

  it('部件变换、显隐与删除按稳定 ID 应用并可完全还原', () => {
    const root = normalizeSandboxGlbObject(createPartsScene(), {
      name: '亭子',
      edits: {
        parts: {
          Body: { position: [1, 2, 3], rotation: [0, 1, 0], scale: [2, 2, 2], hidden: true },
          'Roof/tile': { deleted: true },
        },
      },
    })
    const body = findPartNode(root, 'Body')
    const tile = findPartNode(root, 'Roof/tile')
    expect(body.position.toArray()).toEqual([1, 2, 3])
    expect(body.rotation.y).toBe(1)
    expect(body.scale.toArray()).toEqual([2, 2, 2])
    expect(body.visible).toBe(false)
    expect(tile.visible).toBe(false)
    const colliderIds = root.userData.proceduralModelCapabilityManifest.capabilities.spatial.colliders
      .map(item => item.targetPartId)
    expect(colliderIds).not.toContain('Roof/tile')

    applySandboxGlbEditsToModel(root, null)
    expect(body.position.toArray()).toEqual([0, 1, 0])
    expect(body.rotation.y).toBe(0)
    expect(body.scale.toArray()).toEqual([1, 1, 1])
    expect(body.visible).toBe(true)
    expect(tile.visible).toBe(true)
  })

  it('碰撞开关：关闭整模包围盒并开启指定部件后，仅这些部件生成移动障碍', () => {
    const root = normalizeSandboxGlbObject(createPartsScene(), { name: '亭子' })
    root.userData.sandboxModelId = 'sandbox_glb_1'
    const defaultObstacles = collectModelMovementObstacles(THREE, root, 'sandbox_glb_1')
    expect(defaultObstacles).toHaveLength(1)
    expect(defaultObstacles[0].colliderId).toBe('sandbox-glb-bounds')

    applySandboxGlbEditsToModel(root, {
      colliders: { bounds: false, parts: { Body: true, 'Roof/tile': true } },
    })
    const obstacles = collectModelMovementObstacles(THREE, root, 'sandbox_glb_1', { includeAllHeights: true })
    expect(obstacles.map(item => item.targetPartId).sort()).toEqual(['Body', 'Roof/tile'])
    const bodyObstacle = obstacles.find(item => item.targetPartId === 'Body')
    expect(bodyObstacle.maxX - bodyObstacle.minX).toBeCloseTo(2)
    expect(bodyObstacle.maxY - bodyObstacle.minY).toBeCloseTo(2)

    applySandboxGlbEditsToModel(root, { colliders: { bounds: false, parts: {} } })
    expect(collectModelMovementObstacles(THREE, root, 'sandbox_glb_1')).toEqual([])
  })

  it('支持编辑层新增参数化部件与复制部件，并随 collider 开关注册空间障碍', () => {
    const edits = {
      additions: [
        {
          id: 'awning-1', kind: 'primitive', name: '雨棚', shape: 'box',
          dimensions: { width: 4, height: 0.2, depth: 2 },
          position: [0, 3, 0], color: '#00ff00', roughness: 0.4, blocksMovement: true,
        },
        {
          id: 'pillar-1', kind: 'primitive', name: '圆柱', shape: 'cylinder',
          dimensions: { radiusTop: 0.3, radiusBottom: 0.4, height: 2 },
          position: [2, 1, 0], color: '#cccccc',
        },
        {
          id: 'copy-1', kind: 'copy', sourcePartId: 'Body', name: '复制体',
          position: [5, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#0000ff',
        },
      ],
    }
    const root = normalizeSandboxGlbObject(createPartsScene(), { name: '亭子', edits })
    root.userData.sandboxModelId = 'sandbox_glb_add'
    const awning = findPartNode(root, 'awning-1')
    const pillar = findPartNode(root, 'pillar-1')
    const copy = findPartNode(root, 'copy-1')
    expect(awning?.isMesh).toBe(true)
    expect(awning?.geometry.type).toBe('BoxGeometry')
    expect(awning?.material.color.getHexString()).toBe('00ff00')
    expect(awning?.position.toArray()).toEqual([0, 3, 0])
    expect(pillar?.geometry.type).toBe('CylinderGeometry')
    expect(copy?.position.toArray()).toEqual([5, 0, 0])
    expect(copy?.material.color.getHexString()).toBe('0000ff')
    expect(copy).not.toBe(findPartNode(root, 'Body'))
    expect(root.userData.proceduralModelParts.some(part => part.id === 'awning-1')).toBe(true)

    const obstacles = collectModelMovementObstacles(THREE, root, 'sandbox_glb_add', { includeAllHeights: true })
    expect(obstacles.map(item => item.targetPartId).sort()).toEqual(['awning-1', 'sandbox-glb-bounds'])

    applySandboxGlbEditsToModel(root, { additions: [] })
    expect(findPartNode(root, 'awning-1')).toBeNull()
    expect(findPartNode(root, 'copy-1')).toBeNull()
  })

  it('编辑数据随快照轻量保存并在重载时复现，同时兼容旧 GLB 快照', async () => {
    const loader = { loadAsync: vi.fn(async () => ({ scene: createPartsScene() })) }
    const { model } = await loadSandboxGlbModel({
      assetId: ASSET_ID, originalName: 'pavilion.glb', contentUrl: CONTENT_PATH,
    }, { apiBase: '/api/v1', loader })
    applySandboxGlbEditsToModel(model, {
      parts: { Body: { hidden: true } },
      materials: { Metal: { color: '#112233' } },
      colliders: { bounds: false, parts: { Body: true } },
      additions: [{
        id: 'step-1', kind: 'primitive', name: '台阶', shape: 'box',
        dimensions: { width: 2, height: 0.3, depth: 0.8 }, position: [0, 0.15, 2], color: '#888888',
      }],
    })
    const item = buildSandboxGlbSnapshotItem({ id: 'sandbox_1', name: '亭子', model, ref: getSandboxModelGlbRef(model) })
    expect(item.sandboxGlb.edits).toMatchObject({
      parts: { Body: { hidden: true } },
      materials: { Metal: { color: '#112233' } },
      colliders: { bounds: false, parts: { Body: true } },
    })
    expect(item.sandboxGlb.edits.additions).toHaveLength(1)
    expect(JSON.stringify(item).length).toBeLessThan(1600)
    expect(extractSandboxGlbEdits(item)).toMatchObject({ parts: { Body: { hidden: true } } })

    const restored = await loadSandboxGlbModel(item, { apiBase: '/api/v1', loader })
    expect(findPartNode(restored.model, 'Body').visible).toBe(false)
    expect(findPartNode(restored.model, 'Body').material.color.getHexString()).toBe('112233')
    expect(findPartNode(restored.model, 'step-1')).toBeTruthy()
    expect(collectModelMovementObstacles(THREE, restored.model, 'x').map(o => o.targetPartId))
      .toEqual(['Body'])

    // 旧 GLB 快照条目没有 edits 字段：按原始 GLB 显示与整模包围盒碰撞恢复
    const legacyItem = {
      id: 'sandbox_old',
      name: '旧模型',
      object: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      sandboxGlb: { assetId: ASSET_ID, originalName: 'pavilion.glb' },
    }
    expect(compactSandboxGlbEdits(null)).toBeNull()
    expect(extractSandboxGlbEdits(legacyItem)).toBeNull()
    const legacy = await loadSandboxGlbModel(legacyItem, { apiBase: '/api/v1', loader })
    expect(legacy.model.userData.sandboxGlbEdits).toEqual(normalizeSandboxGlbEdits(null))
    expect(legacy.model.userData.proceduralModelCapabilityManifest.capabilities.spatial.colliders[0])
      .toMatchObject({ id: 'sandbox-glb-bounds', blocksMovement: true })
    expect(legacy.model.userData.sandboxGlbParts.every(part => part.id !== 'step-1')).toBe(true)
  })
})
