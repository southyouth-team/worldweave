import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  buildReferenceSceneFeatureParameters,
  buildReferenceSceneFeatureProceduralSource,
  createReferenceSceneFeatureModel,
  getReferenceSceneFeatureParts,
} from './referenceSceneFeatureProceduralSource.js'
import { analyzeModelCollisionCompleteness } from '../../sandbox/modelCollisionAnalyzer.js'

function sampleRecipes() {
  return {
    road: {
      kind: 'road',
      featureId: 'road-unit',
      name: '测试道路',
      isBridge: false,
      widthM: 8,
      objectType: 'asphalt-road',
      samples: [{ x: -20, z: 0 }, { x: 0, z: 2 }, { x: 20, z: 0 }],
      controlPoints: [{ x: -20, z: 0 }, { x: 0, z: 2 }, { x: 20, z: 0 }],
      footprint: [{ x: -20, z: -4 }, { x: 20, z: -4 }, { x: 20, z: 4 }, { x: -20, z: 4 }],
      surfaceColor: '#777875',
      curbColor: '#c9c2ad',
      typeLabel: '道路',
    },
    water: {
      kind: 'area',
      areaType: 'water',
      featureId: 'water-unit',
      name: '测试湖',
      polygon: [{ x: -12, z: -8 }, { x: 12, z: -8 }, { x: 12, z: 8 }, { x: -12, z: 8 }],
      holes: [[{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 2 }, { x: -2, z: 2 }]],
      ripples: [{ x: 0, z: 0, width: 5, depth: 0.9 }],
      waterColor: '#68b9b5',
      bedColor: '#e8d7a7',
      rippleColor: '#91d0c0',
      typeLabel: '水体',
    },
    green: {
      kind: 'area',
      areaType: 'green',
      featureId: 'green-unit',
      name: '测试绿地',
      polygon: [{ x: -10, z: -6 }, { x: 10, z: -6 }, { x: 10, z: 6 }, { x: -10, z: 6 }],
      holes: [],
      surfaceColor: '#6f9354',
      typeLabel: '绿地',
    },
    plaza: {
      kind: 'area',
      areaType: 'plaza',
      featureId: 'plaza-unit',
      name: '测试广场',
      polygon: [{ x: -10, z: -6 }, { x: 10, z: -6 }, { x: 10, z: 6 }, { x: -10, z: 6 }],
      holes: [],
      surfaceColor: '#d6cbb4',
      typeLabel: '广场',
    },
    sports: {
      kind: 'area',
      areaType: 'sports',
      featureId: 'sports-unit',
      name: '测试运动场',
      polygon: [{ x: -15, z: -9 }, { x: 15, z: -9 }, { x: 15, z: 9 }, { x: -15, z: 9 }],
      holes: [],
      rect: { width: 30, depth: 18 },
      surfaceColor: '#bd9d76',
      borderColor: '#c9c2ad',
      fieldColor: '#87a966',
      markColor: '#f1e8cf',
      typeLabel: '运动场',
    },
    tree: {
      kind: 'tree',
      featureId: 'tree-unit',
      name: '测试树',
      crownRadiusM: 3.2,
      heightM: 8.4,
      variant: 1,
      treeType: 'b',
      treeTypeName: '阔叶树',
      trunkColor: '#806044',
      crownDarkColor: '#365f45',
      crownColor: '#4f8050',
      crownLightColor: '#79a65b',
    },
  }
}

function boundsOf(model) {
  const box = new THREE.Box3().setFromObject(model)
  const size = box.getSize(new THREE.Vector3())
  const clean = value => Math.round(value * 100) / 100 + 0
  return {
    min: box.min.toArray().map(clean),
    max: box.max.toArray().map(clean),
    size: size.toArray().map(clean),
  }
}

async function importSource(source) {
  const url = 'data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64')
  return import(/* @vite-ignore */ url)
}

describe('参考场景非建筑要素程序化源码与直接构建', () => {
  it('六类要素源码均自包含、直接构建与 Worker 源码结果一致，且碰撞声明完整', async () => {
    const recipes = sampleRecipes()
    for (const [kind, recipe] of Object.entries(recipes)) {
      const source = buildReferenceSceneFeatureProceduralSource(recipe)
      expect(source.length, kind).toBeLessThan(120000)
      expect(source, kind).toContain('export function createModel')
      const mod = await importSource(source)
      expect(Array.isArray(mod.modelParameters), kind).toBe(true)
      expect(mod.modelParts.map(part => part.id), kind).toEqual(getReferenceSceneFeatureParts(recipe).map(part => part.id))
      const fromSource = mod.createModel(THREE, {})
      const direct = createReferenceSceneFeatureModel(recipe, {})
      expect(boundsOf(direct), kind + ' bounds').toEqual(boundsOf(fromSource))
      expect(direct.userData.proceduralModelSource, kind).toBe(source)
      expect(direct.userData.proceduralModelParameters.length, kind)
        .toBe(buildReferenceSceneFeatureParameters(recipe).length)
      expect(direct.userData.proceduralModelParts.length, kind).toBe(getReferenceSceneFeatureParts(recipe).length)
      const report = analyzeModelCollisionCompleteness(direct)
      expect(report.status, kind + ': ' + JSON.stringify(report.issues)).toBe('complete')
      expect(direct.userData.proceduralModelParameterValues, kind).toMatchObject(
        Object.fromEntries(buildReferenceSceneFeatureParameters(recipe).map(item => [item.id, item.default])),
      )
    }
  })

  it('道路输出 version 4 端点元数据与 builtinAssetRef，参数可调且保持可拉伸道路契约', async () => {
    const recipe = sampleRecipes().road
    const model = createReferenceSceneFeatureModel(recipe, {})
    expect(model.userData.proceduralRoad).toMatchObject({
      version: 4,
      objectType: 'asphalt-road',
      width: 8,
    })
    expect(model.userData.proceduralRoad.points.length).toBeGreaterThanOrEqual(3)
    expect(model.userData.builtinAssetRef).toEqual({ category: 'road', objectType: 'asphalt-road' })
    const wider = createReferenceSceneFeatureModel(recipe, { widthScale: 1.5, surfaceColor: '#ff0000' })
    expect(wider.userData.proceduralRoad.width).toBeCloseTo(12, 5)
    const sourceWidth = buildReferenceSceneFeatureProceduralSource(recipe)
    const mod = await importSource(sourceWidth)
    const widerSource = mod.createModel(THREE, { widthScale: 1.5, surfaceColor: '#ff0000' })
    expect(boundsOf(wider)).toEqual(boundsOf(widerSource))
  })

  it('水体保留多边形（含岛洞）碰撞声明；运动场重建多层内场与标线', () => {
    const water = createReferenceSceneFeatureModel(sampleRecipes().water, {})
    const polygonCollider = water.userData.proceduralModelCapabilityManifest.capabilities.spatial.polygonColliders[0]
    expect(polygonCollider.polygon).toHaveLength(4)
    expect(polygonCollider.holes).toHaveLength(1)
    expect(water.userData.waterBody).toBe(true)

    const sports = createReferenceSceneFeatureModel(sampleRecipes().sports, {})
    const meshes = []
    sports.traverse(object => { if (object.isMesh || object.isLineSegments) meshes.push(object.name) })
    expect(meshes).toEqual(expect.arrayContaining(['运动场底垫', '运动场边线底座', '运动场内场草坪', '运动场标线']))
    expect(boundsOf(sports).max[1]).toBeCloseTo(0.19, 2)
  })

  it('运动场/水体/绿地/广场表面经 toJSON→ObjectLoader 往返（Worker 重建路径）后仍保持水平，不会立成竖面', () => {
    const recipes = sampleRecipes()
    for (const kind of ['sports', 'water', 'green', 'plaza']) {
      const model = createReferenceSceneFeatureModel(recipes[kind], {})
      const roundTripped = new THREE.ObjectLoader().parse(model.toJSON())
      const findSurface = root => {
        const names = kind === 'sports' ? ['运动场底垫'] : kind === 'water' ? ['水体表面'] : kind === 'green' ? ['绿地表面'] : ['广场铺装']
        let mesh = null
        root.traverse(object => { if (!mesh && object.isMesh && names.includes(object.name)) mesh = object })
        return mesh
      }
      const before = findSurface(model)
      const after = findSurface(roundTripped)
      expect(before, kind).toBeTruthy()
      expect(after, kind).toBeTruthy()
      before.geometry.computeBoundingBox()
      after.geometry.computeBoundingBox()
      const beforeSize = before.geometry.boundingBox.getSize(new THREE.Vector3())
      const afterSize = after.geometry.boundingBox.getSize(new THREE.Vector3())
      expect(after.geometry.type, kind).toBe('BufferGeometry')
      // 水平面：X/Z 有跨度、Y 厚度≈0；修复前 ShapeGeometry 往返会变成 Y 方向的竖直面。
      expect(afterSize.y, kind).toBeLessThan(0.01)
      expect(afterSize.x, kind).toBeCloseTo(beforeSize.x, 3)
      expect(afterSize.z, kind).toBeCloseTo(beforeSize.z, 3)
    }
  })

  it('参考树逻辑代理延迟生成源码且共享隐藏包围标记，完整模型/代理尺寸一致；参数变更重建几何', async () => {
    const recipe = sampleRecipes().tree
    const proxy = createReferenceSceneFeatureModel(recipe, {}, { treeProxy: true, lazySource: true })
    expect(proxy.userData.referenceTreeProxy).toBe(true)
    expect(proxy.userData.proceduralModelSource).toBe('')
    expect(proxy.userData.proceduralModelParts.map(part => part.id)).toEqual(['tree-trunk', 'tree-crown'])
    expect(analyzeModelCollisionCompleteness(proxy).status).toBe('complete')
    const proxyMarker = proxy.getObjectByName('reference-tree-selection-marker')
    expect(proxyMarker?.visible).toBe(false)
    expect(proxyMarker?.raycast).toBeTypeOf('function')
    const proxyBounds = boundsOf(proxy)
    expect(proxyBounds.size[1]).toBeCloseTo(8.4 * 1.03, 2)

    const full = createReferenceSceneFeatureModel(recipe, {})
    expect(full.userData.referenceTreeProxy).toBeUndefined()
    expect(full.userData.proceduralModelSource).toContain('createModel')
    expect(boundsOf(full)).toEqual(proxyBounds)
    const taller = createReferenceSceneFeatureModel(recipe, { height: 12, crownRadius: 4 })
    expect(boundsOf(taller).size[1]).toBeGreaterThan(proxyBounds.size[1] + 2)
  })
})
