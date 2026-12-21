import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  alignGeneratedModelToReference,
  collectReferenceFeatureGeometry,
  collectSnapshotReferenceFeatureOverrides,
  normalizeReferenceFeatureOverrideEntry,
} from './referenceFeatureEdit.js'

describe('参考底景覆盖记录规范与快照恢复', () => {
  it('规范化覆盖记录并拒绝缺少 featureId/modelId 的条目', () => {
    expect(normalizeReferenceFeatureOverrideEntry({
      featureId: 'bld-museum',
      modelId: 'sandbox_1',
      mode: 'ai',
      name: '博物馆（AI 优化）',
      featureName: '中国工艺美术大师博物馆',
      createdAt: '2026-12-20T00:00:00.000Z',
    })).toEqual({
      featureId: 'bld-museum',
      modelId: 'sandbox_1',
      mode: 'ai',
      name: '博物馆（AI 优化）',
      featureName: '中国工艺美术大师博物馆',
      createdAt: '2026-12-20T00:00:00.000Z',
    })
    expect(normalizeReferenceFeatureOverrideEntry({ featureId: 'x', modelId: 'y', mode: 'other' }).mode).toBe('converted')
    expect(normalizeReferenceFeatureOverrideEntry({ featureId: '', modelId: 'y' })).toBeNull()
    expect(normalizeReferenceFeatureOverrideEntry({ featureId: 'x', modelId: '' })).toBeNull()
    expect(normalizeReferenceFeatureOverrideEntry(null)).toBeNull()
  })

  it('从模型 userData 兜底推导覆盖关系，并忽略已删除模型的顶层残留记录', () => {
    const snapshot = {
      models: [
        {
          id: 'sandbox_1',
          name: '博物馆（可编辑）',
          object: {
            object: {
              userData: {
                referenceFeatureId: 'bld-museum',
                referenceFeatureOverrideMode: 'converted',
                referenceFeatureName: '中国工艺美术大师博物馆',
              },
            },
          },
        },
        {
          id: 'sandbox_2',
          name: '行政楼（AI 优化）',
          object: {
            object: {
              userData: {
                referenceFeatureId: 'bld-admin',
                referenceFeatureOverrideMode: 'ai',
                referenceFeatureName: '行政楼',
              },
            },
          },
        },
        { id: 'sandbox_3', name: '普通模型', object: { object: { userData: {} } } },
      ],
      referenceFeatureOverrides: [
        {
          featureId: 'bld-stale',
          modelId: 'sandbox_removed',
          mode: 'converted',
          name: '旧模型',
          featureName: '旧建筑',
          createdAt: '2026-12-19T00:00:00.000Z',
        },
        {
          featureId: 'bld-wrong-from-top-level',
          modelId: 'sandbox_1',
          mode: 'ai',
          name: '博物馆（顶层名称）',
          featureName: '顶层建筑名',
          createdAt: '2026-12-20T01:00:00.000Z',
        },
      ],
    }
    const entries = collectSnapshotReferenceFeatureOverrides(snapshot)
    expect(entries).toHaveLength(2)
    expect(entries.find(entry => entry.modelId === 'sandbox_1')).toEqual({
      // 模型 userData 中的 featureId/mode 优先于过期顶层字段。
      featureId: 'bld-museum',
      modelId: 'sandbox_1',
      mode: 'converted',
      name: '博物馆（顶层名称）',
      featureName: '中国工艺美术大师博物馆',
      createdAt: '2026-12-20T01:00:00.000Z',
    })
    expect(entries.find(entry => entry.modelId === 'sandbox_2')).toEqual({
      featureId: 'bld-admin',
      modelId: 'sandbox_2',
      mode: 'ai',
      name: '行政楼（AI 优化）',
      featureName: '行政楼',
      createdAt: null,
    })
    expect(entries.some(entry => entry.modelId === 'sandbox_removed')).toBe(false)
  })

  it('顶层记录在模型 userData 缺失时仍可恢复（兼容旧快照/只含顶层字段的版本）', () => {
    const entries = collectSnapshotReferenceFeatureOverrides({
      models: [{ id: 'sandbox_9', name: '旧转换模型', object: { object: { userData: {} } } }],
      referenceFeatureOverrides: [{
        featureId: 'bld-library',
        modelId: 'sandbox_9',
        mode: 'converted',
        name: '图书馆（可编辑）',
        featureName: '图书馆',
        createdAt: '2026-12-20T00:00:00.000Z',
      }],
    })
    expect(entries).toEqual([{
      featureId: 'bld-library',
      modelId: 'sandbox_9',
      mode: 'converted',
      name: '图书馆（可编辑）',
      featureName: '图书馆',
      createdAt: '2026-12-20T00:00:00.000Z',
    }])
  })

  it('空快照/缺失字段安全返回空数组', () => {
    expect(collectSnapshotReferenceFeatureOverrides(null)).toEqual([])
    expect(collectSnapshotReferenceFeatureOverrides({})).toEqual([])
    expect(collectSnapshotReferenceFeatureOverrides({ models: [] })).toEqual([])
  })
})

describe('AI 生成模型对齐参考建筑', () => {
  const geometry = {
    footprintLocal: [
      { x: -10, z: -5 },
      { x: 10, z: -5 },
      { x: 10, z: 5 },
      { x: -10, z: 5 },
    ],
    size: { width: 20, depth: 10, height: 15, wallHeight: 12, floors: 3 },
  }

  function createGeneratedModel() {
    const group = new THREE.Group()
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 2), new THREE.MeshStandardMaterial())
    mesh.position.set(3, 2, -1)
    group.add(mesh)
    return group
  }

  it('按 area 模式贴合 footprint、底面落地 y=0、水平居中并缩放到参考总高度', () => {
    const model = createGeneratedModel()
    const result = alignGeneratedModelToReference(model, geometry, { mode: 'area' })
    expect(result).toMatchObject({ mode: 'area', width: 20, depth: 10, targetHeight: 15 })
    expect(result.scaleX).toBeCloseTo(5, 3)
    expect(result.scaleZ).toBeCloseTo(5, 3)
    expect(result.heightScale).toBeCloseTo(3.75, 3)

    const bounds = new THREE.Box3().setFromObject(model)
    const size = bounds.getSize(new THREE.Vector3())
    expect(size.x).toBeCloseTo(20, 3)
    expect(size.z).toBeCloseTo(10, 3)
    expect(size.y).toBeCloseTo(15, 3)
    expect(bounds.min.y).toBeCloseTo(0, 4)
    const center = bounds.getCenter(new THREE.Vector3())
    expect(center.x).toBeCloseTo(0, 4)
    expect(center.z).toBeCloseTo(0, 4)
  })

  it('按 space 模式等比缩小到 footprint 内且不放大，并忽略异常输入', () => {
    const small = new THREE.Group()
    small.add(new THREE.Mesh(new THREE.BoxGeometry(4, 2, 4), new THREE.MeshStandardMaterial()))
    const result = alignGeneratedModelToReference(small, geometry, { mode: 'space' })
    expect(result.scaleX).toBeCloseTo(1, 5)
    expect(result.scaleZ).toBeCloseTo(1, 5)

    const big = new THREE.Group()
    big.add(new THREE.Mesh(new THREE.BoxGeometry(40, 2, 2), new THREE.MeshStandardMaterial()))
    alignGeneratedModelToReference(big, geometry, { mode: 'space' })
    const bounds = new THREE.Box3().setFromObject(big)
    expect(bounds.max.x - bounds.min.x).toBeLessThanOrEqual(20.001)
    expect(bounds.max.z - bounds.min.z).toBeLessThanOrEqual(10.001)

    expect(alignGeneratedModelToReference(new THREE.Group(), geometry)).toBeNull()
    expect(alignGeneratedModelToReference(createGeneratedModel(), { footprintLocal: [] })).toBeNull()
  })

  it('树节点按真实冠幅/树高合成占地；世界坐标区域/道路网格以包围盒中心为几何中心', () => {
    const tree = new THREE.Group()
    tree.position.set(12, 0, -8)
    tree.userData = { objectType: 'tree', crownRadiusM: 3, heightM: 8, collisionRadius: 0.3 }
    const treeGeometry = collectReferenceFeatureGeometry([tree], {
      featureId: 'tree-1',
      info: { featureId: 'tree-1', name: '阔叶树', featureType: 'object', objectType: 'tree', metrics: { crownRadiusM: 3, treeHeightM: 8 } },
    })
    expect(treeGeometry.center).toMatchObject({ x: 12, z: -8 })
    expect(treeGeometry.size.height).toBeCloseTo(8, 3)
    expect(treeGeometry.size.width).toBeCloseTo(6, 3)
    expect(treeGeometry.size.depth).toBeCloseTo(6, 3)
    expect(treeGeometry.footprintLocal).toHaveLength(4)

    const areaMesh = new THREE.Mesh(new THREE.BoxGeometry(40, 0.05, 20), new THREE.MeshBasicMaterial())
    areaMesh.position.set(100, 0.025, -50)
    const areaGeometry = collectReferenceFeatureGeometry([areaMesh], {
      featureId: 'bld-example-plaza',
      info: { featureId: 'bld-example-plaza', name: '示例广场', featureType: 'plaza', typeLabel: '广场' },
    })
    expect(areaGeometry.center).toMatchObject({ x: 100, z: -50 })
    expect(areaGeometry.size.width).toBeCloseTo(40, 3)
    expect(areaGeometry.size.depth).toBeCloseTo(20, 3)
    expect(areaGeometry.footprintLocal[0]).toMatchObject({ x: -20, z: -10 })
  })

  it('轻量参考模型描述（仅下 referenceModel.featureId）可恢复覆盖关系，无需完整对象或顶层覆盖数组', () => {
    const entries = collectSnapshotReferenceFeatureOverrides({
      models: [
        { id: 'ref_tree-0001', name: '阔叶树', object: { position: [1, 0, 2] }, referenceModel: { version: 1, featureId: 'tree-0001' } },
        { id: 'sandbox_1', name: '旧完整模型', object: { metadata: {}, object: { userData: { referenceFeatureId: 'road-a', referenceFeatureOverrideMode: 'ai', referenceFeatureName: '道路A' } } } },
        { id: 'broken' },
      ],
      referenceFeatureOverrides: [{ featureId: 'ignored', modelId: 'missing' }],
    })
    expect(entries).toEqual([
      { featureId: 'tree-0001', modelId: 'ref_tree-0001', mode: 'converted', name: '阔叶树', featureName: null, createdAt: null },
      { featureId: 'road-a', modelId: 'sandbox_1', mode: 'ai', name: '旧完整模型', featureName: '道路A', createdAt: null },
    ])
  })
})
