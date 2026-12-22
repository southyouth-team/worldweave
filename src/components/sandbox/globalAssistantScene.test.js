import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  buildGlobalAssistantScene,
  describeGlobalAssistantObject,
  queryGlobalAssistantScene,
} from './globalAssistantScene.js'

function makeMeshModel({ name, color = '#888888', size = [4, 4, 4], userData = {} } = {}) {
  const group = new THREE.Group()
  group.name = name || '模型'
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(size[0], size[1], size[2]),
    new THREE.MeshStandardMaterial({ color }),
  )
  mesh.position.y = size[1] / 2
  group.add(mesh)
  group.userData = { ...userData }
  return group
}

function makeRoadModel({ name = '外环东路', position = { x: 100, y: 0, z: -50 } } = {}) {
  const group = makeMeshModel({ name, size: [8, 0.2, 100] })
  group.position.set(position.x, position.y, position.z)
  group.userData = {
    ...group.userData,
    assetInstance: true,
    assetId: 'sma_road',
    assetType: 'recipe',
    assetRef: { assetId: 'sma_road', hash: 'a'.repeat(64), version: 1 },
    referenceFeatureId: 'road-1',
    assetRecipe: { kind: 'road' },
    proceduralRoad: {
      version: 4,
      width: 8,
      points: [
        { lx: 0, lz: 0, rx: 8, rz: 0 },
        { lx: 0, lz: 100, rx: 8, rz: 100 },
      ],
    },
    builtinAssetRef: { category: 'road', objectType: 'asphalt-road' },
  }
  return group
}

function makeTreeModel(index, { assetId = 'sma_tree_a', species = '香樟', position = { x: 0, y: 0, z: 0 } } = {}) {
  const group = makeMeshModel({ name: species, size: [1, 1, 1], userData: {} })
  group.position.set(position.x, position.y, position.z)
  group.scale.set(3, 8, 3)
  group.userData = {
    assetInstance: true,
    assetId,
    assetType: 'recipe',
    assetRef: { assetId, hash: (assetId === 'sma_tree_a' ? 'b' : 'c').repeat(64), version: 1 },
    referenceFeatureId: `tree-${index}`,
    assetRecipe: { kind: 'tree' },
    referenceTreeProxy: true,
    referenceTreeRecipe: { kind: 'tree', variant: index % 2, treeTypeName: species, crownColor: '#5d8f5a' },
    referenceTreeDimensions: { crownRadiusM: 3, heightM: 8 },
    treeCrownRadiusM: 3,
    treeHeightM: 8,
  }
  return group
}

function buildFixture() {
  const models = new Map()
  const entries = []
  let sequence = 0
  const add = (model, name) => {
    const id = 'inst-' + (++sequence)
    model.userData = { ...model.userData, sandboxModelId: id }
    models.set(id, model)
    entries.push({ id, name: name || model.name })
    return id
  }

  const road = makeRoadModel()
  add(road, '外环东路')

  const building = makeMeshModel({
    name: '图书馆',
    size: [20, 12, 10],
    userData: {
      assetInstance: true,
      assetId: 'sma_building',
      assetType: 'recipe',
      assetRef: { assetId: 'sma_building', hash: 'd'.repeat(64), version: 1 },
      referenceFeatureId: 'bld-1',
      assetRecipe: { kind: 'building' },
    },
  })
  building.position.set(-20, 0, 10)
  building.userData.sandboxFootprintPolygon = {
    mode: 'area',
    points: [{ x: -10, z: -5 }, { x: 10, z: -5 }, { x: 10, z: 5 }, { x: -10, z: 5 }],
  }
  add(building, '图书馆')

  const gate = makeMeshModel({
    name: '东门',
    size: [8, 6, 3],
    userData: {
      assetInstance: true,
      assetId: 'sma_gate',
      assetType: 'serialized',
      assetRef: { assetId: 'sma_gate', hash: 'e'.repeat(64), version: 1 },
      referenceFeatureId: 'bld-gate',
    },
  })
  gate.position.set(200, 0, 20)
  add(gate, '东门')

  const procedural = makeMeshModel({
    name: '自定义雕塑',
    size: [3, 5, 3],
    userData: {
      proceduralModelSource: 'export function createModel(THREE) { return new THREE.Group(); }',
      proceduralModelCapabilityManifest: { version: 1, parameters: [], capabilities: { spatial: { colliders: [{ id: 'c1' }] } } },
      proceduralModelConfig: { objectType: '雕塑' },
    },
  })
  procedural.position.set(50, 0, 50)
  add(procedural, '自定义雕塑')

  const glb = makeMeshModel({
    name: '雕塑GLB',
    size: [2, 2, 2],
    userData: { sandboxGlbAssetId: 'sglb-1', sandboxGlbOriginalName: 'sculpture.glb' },
  })
  glb.position.set(60, 0, 60)
  add(glb, '雕塑GLB')

  for (let index = 0; index < 8; index += 1) {
    const treeA = makeTreeModel(index, {
      assetId: 'sma_tree_a',
      species: '香樟',
      position: { x: -50 + index * 5, y: 0, z: -80 + index * 2 },
    })
    add(treeA, '香樟')
  }
  for (let index = 0; index < 4; index += 1) {
    const treeB = makeTreeModel(index + 8, {
      assetId: 'sma_tree_b',
      species: '松树',
      position: { x: 40 + index * 5, y: 0, z: 90 },
    })
    add(treeB, '松树')
  }

  const infoIndex = new Map([
    ['road-1', { featureId: 'road-1', name: '外环东路', typeLabel: '道路', featureType: 'road' }],
    ['bld-1', { featureId: 'bld-1', name: '图书馆', typeLabel: '建筑', featureType: 'building' }],
    ['bld-gate', { featureId: 'bld-gate', name: '东门', typeLabel: '建筑（校门）', featureType: 'building', kind: 'gate', isGateStructure: true }],
    ['tree-0', { featureId: 'tree-0', name: '香樟', typeLabel: '树木 · 香樟', featureType: 'object', objectType: 'tree' }],
  ])
  const getModel = id => models.get(String(id)) || null
  return { entries, models, infoIndex, getModel }
}

describe('全局 AI 助手统一场景清单', () => {
  it('所有对象统一字段且都可操作：资产实例/树/参考要素/程序化模型/GLB 均有范围、变换与资产信息', () => {
    const fixture = buildFixture()
    const { objects, sceneContext } = buildGlobalAssistantScene({
      objects: fixture.entries,
      getModel: fixture.getModel,
      featureInfoIndex: fixture.infoIndex,
      assetSceneMode: true,
      campusContext: {
        contentBounds: { minX: -300, maxX: 300, minZ: -200, maxZ: 200 },
        walkableBounds: { minX: -320, maxX: 320, minZ: -220, maxZ: 220 },
      },
      maxObjects: 60,
      treeSampleLimit: 4,
    })

    expect(sceneContext.mode).toBe('campus-assets')
    expect(sceneContext.bounds).toEqual({ minX: -300, maxX: 300, minZ: -200, maxZ: 200 })
    expect(sceneContext.counts.totalModels).toBe(17)
    expect(sceneContext.counts.byCategory).toMatchObject({ road: 1, building: 2, tree: 12, custom: 2 })
    expect(sceneContext.counts.treeTotal).toBe(12)
    expect(sceneContext.counts.assetInstanceCount).toBe(15)
    expect(sceneContext.counts.proceduralCount).toBe(1)

    const byName = new Map(objects.map(item => [item.name, item]))
    const road = objects.find(item => item.id === 'inst-1')
    expect(road).toMatchObject({
      category: 'road',
      kind: 'asset-instance',
      assetId: 'sma_road',
      assetType: 'recipe',
      assetKind: 'recipe',
      editable: true,
      procedural: false,
    })
    expect(road.bounds.minX).toBeCloseTo(96, 3)
    expect(road.bounds.maxX).toBeCloseTo(104, 3)
    expect(road.bounds.minZ).toBeCloseTo(-100, 3)
    expect(road.bounds.maxZ).toBeCloseTo(0, 3)
    expect(road.position).toEqual({ x: 100, y: 0, z: -50 })
    expect(road.path).toBeTruthy()
    expect(road.path.width).toBe(8)
    expect(road.path.points.map(point => [point.x, point.z])).toEqual([[104, -50], [104, 50]])

    const building = objects.find(item => item.id === 'inst-2')
    expect(building).toMatchObject({ category: 'building', editable: true, assetId: 'sma_building' })
    expect(building.size.width).toBe(20)
    expect(building.bounds.maxX - building.bounds.minX).toBe(20)
    expect(building.polygon).toHaveLength(4)
    expect(building.polygon[0]).toMatchObject({ x: -30, z: 5 })

    const gate = objects.find(item => item.id === 'inst-3')
    expect(gate.isGate).toBe(true)

    const procedural = objects.find(item => item.id === 'inst-4')
    expect(procedural).toMatchObject({ kind: 'procedural', procedural: true, editable: true })
    expect(procedural.capabilities).toMatchObject({ spatial: true, colliders: 1 })
    expect(procedural.hasSpatialCapabilities).toBe(true)
    expect(procedural.rotY).toBe(0)
    expect(procedural.scale).toEqual({ x: 1, y: 1, z: 1 })

    const glb = objects.find(item => item.id === 'inst-5')
    expect(glb).toMatchObject({ kind: 'glb', assetKind: 'glb', editable: true, procedural: false })

    // 树按资产/物种聚合，只在清单里放少量代表实例
    expect(sceneContext.treeSummary.total).toBe(12)
    const groups = sceneContext.treeSummary.groups
    expect(groups).toHaveLength(2)
    expect(groups.find(group => group.assetId === 'sma_tree_a')).toMatchObject({ species: '香樟', count: 8 })
    expect(groups.find(group => group.assetId === 'sma_tree_b')).toMatchObject({ species: '松树', count: 4 })
    const sampleTrees = objects.filter(item => item.category === 'tree')
    expect(sampleTrees).toHaveLength(4)
    expect(sampleTrees[0].tree).toMatchObject({ species: '香樟', crownRadiusM: 3, heightM: 8, assetId: 'sma_tree_a' })
    expect(sampleTrees[0].position).toEqual({ x: -50, y: 0, z: -80 })
    expect(sampleTrees[0].bounds).toMatchObject({ minX: -53, maxX: -47, minZ: -83, maxZ: -77, maxY: 8 })
    expect(sampleTrees.every(item => item.editable === true && item.assetId)).toBe(true)

    // 空间摘要包含道路中心线与校门信息
    expect(sceneContext.roads).toHaveLength(1)
    expect(sceneContext.roads[0].path.points).toHaveLength(2)
    expect(sceneContext.roads[0].width).toBe(8)
    expect(sceneContext.gates).toHaveLength(1)
    expect(sceneContext.gates[0]).toMatchObject({ id: 'inst-3', name: '东门' })
    expect(sceneContext.gates[0].position).toEqual({ x: 200, y: 0, z: 20 })
    expect(byName.get('图书馆').isGate).toBe(false)
  })

  it('非树对象超过上限时按资产/类别聚合 group + sampleIds，保证上下文有界且可执行定位', () => {
    const models = new Map()
    const entries = []
    for (let index = 0; index < 30; index += 1) {
      const id = 'custom-' + index
      const model = makeMeshModel({ name: '摆件 ' + index, size: [1, 1, 1], userData: { assetInstance: true, assetId: 'sma_prop', assetType: 'serialized' } })
      model.position.set(index, 0, 0)
      models.set(id, model)
      entries.push({ id, name: model.name })
    }
    const { objects } = buildGlobalAssistantScene({
      objects: entries,
      getModel: id => models.get(id),
      maxObjects: 12,
      treeSampleLimit: 0,
    })
    expect(objects.length).toBeLessThanOrEqual(12)
    const group = objects.find(item => item.kind === 'asset-group')
    expect(group).toBeTruthy()
    expect(group.instanceCount).toBeGreaterThan(10)
    expect(group.sampleIds.length).toBe(8)
    expect(group.sampleIds.every(id => models.has(id))).toBe(true)
  })

  it('按需查询场景：支持类别/资产/范围/邻近/关键词/上限，返回统一字段对象并保留可执行 ID', () => {
    const fixture = buildFixture()
    const common = {
      objects: fixture.entries,
      getModel: fixture.getModel,
      featureInfoIndex: fixture.infoIndex,
      assetSceneMode: true,
    }
    const trees = queryGlobalAssistantScene({ ...common, query: { category: 'tree', assetId: 'sma_tree_a', limit: 3 } })
    expect(trees.count).toBe(3)
    expect(trees.totalMatched).toBe(8)
    expect(trees.objects.every(item => item.assetId === 'sma_tree_a' && item.category === 'tree')).toBe(true)
    expect(trees.objects[0].tree.species).toBe('香樟')

    const near = queryGlobalAssistantScene({
      ...common,
      query: { category: 'tree', near: { x: 40, z: 90, radius: 20 }, limit: 10 },
    })
    expect(near.totalMatched).toBe(4)
    expect(near.objects.every(item => item.tree.species === '松树')).toBe(true)

    const within = queryGlobalAssistantScene({
      ...common,
      query: { category: 'building', within: { minX: -40, maxX: 0, minZ: 0, maxZ: 30 } },
    })
    expect(within.objects.map(item => item.name)).toEqual(['图书馆'])

    const searched = queryGlobalAssistantScene({ ...common, query: { search: '东门' } })
    expect(searched.objects.map(item => item.id)).toEqual(['inst-3'])

    const byIds = queryGlobalAssistantScene({ ...common, query: { ids: ['inst-1', 'inst-4'] } })
    expect(byIds.objects.map(item => item.id)).toEqual(['inst-1', 'inst-4'])

    const road = queryGlobalAssistantScene({ ...common, query: { category: 'road' } }).objects[0]
    expect(road.path.points).toHaveLength(2)
  })

  it('describeGlobalAssistantObject 支持直接描述单个程序化模型并识别旋转/缩放', () => {
    const model = makeMeshModel({
      name: '程序化塔',
      size: [2, 10, 2],
      userData: { proceduralModelSource: 'source', proceduralModelConfig: { objectType: '塔' } },
    })
    model.position.set(5, 0, 6)
    model.rotation.y = Math.PI / 4
    model.scale.set(2, 2, 2)
    const item = describeGlobalAssistantObject({ entry: { id: 'p1', name: '程序化塔' }, model })
    expect(item).toMatchObject({
      id: 'p1',
      editable: true,
      procedural: true,
      kind: 'procedural',
      rotY: expect.closeTo(Math.PI / 4, 3),
      rotationY: expect.closeTo(Math.PI / 4, 3),
      scale: { x: 2, y: 2, z: 2 },
    })
    expect(item.bounds.minX).toBeLessThan(5)
    expect(item.bounds.maxX).toBeGreaterThan(5)
  })
})
