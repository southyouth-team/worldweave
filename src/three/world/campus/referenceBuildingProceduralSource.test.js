import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  buildReferenceBuildingParameters,
  buildReferenceBuildingProceduralSource,
  REFERENCE_BUILDING_PART_IDS,
} from './referenceBuildingProceduralSource.js'
import { analyzeModelCollisionCompleteness } from '../../sandbox/modelCollisionAnalyzer.js'

function sampleRecipe(overrides = {}) {
  return {
    version: 1,
    featureId: 'bld-unit-test',
    name: '测试参考楼',
    template: '办公楼',
    footprint: [
      { x: -10, y: -5 },
      { x: 10, y: -5 },
      { x: 10, y: 5 },
      { x: -10, y: 5 },
    ],
    hasFootprintShape: true,
    width: 20,
    depth: 10,
    height: 12,
    floors: 3,
    roofStyle: 'gable',
    roofRise: 2.4,
    roofGlass: false,
    windowDensity: 0.35,
    windowWidthRatio: 0.58 / 0.72,
    metricWindowHeightRatio: 0.4,
    doorWidth: 0.86,
    entranceEdgeIndex: 3,
    buildingBaseY: 0.16,
    foundationY: 0.08,
    colors: {
      wall: '#e7d2a5',
      roof: '#a85f4e',
      window: '#8bc3c5',
      trim: '#f3dfb5',
      door: '#76533d',
      roofDark: '#784b43',
      stone: '#b9ad91',
      stoneLight: '#ded1ad',
    },
    ...overrides,
  }
}

async function importGeneratedModule(source) {
  const url = 'data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64')
  return import(/* @vite-ignore */ url)
}

describe('参考校园建筑程序化重建源码', () => {
  it('生成自包含 ES 模块：含 createModel、参数、部件和有效碰撞声明，且在源码长度限制内', async () => {
    const recipe = sampleRecipe()
    const source = buildReferenceBuildingProceduralSource(recipe)
    expect(source.length).toBeLessThan(120000)
    expect(source).not.toContain('${')
    const mod = await importGeneratedModule(source)
    expect(typeof mod.createModel).toBe('function')
    expect(mod.modelParameters.map(item => item.id)).toEqual([
      'wallColor', 'roofColor', 'windowColor', 'heightScale', 'floors', 'windowDensity',
    ])
    expect(mod.modelParameters).toEqual(buildReferenceBuildingParameters(recipe))
    expect(mod.modelParts.map(item => item.id)).toEqual([...REFERENCE_BUILDING_PART_IDS])

    const model = mod.createModel(THREE, {})
    const colliders = mod.modelCapabilityManifest.capabilities.spatial.colliders
    expect(colliders.length).toBeGreaterThan(0)
    expect(colliders.every(item => item.targetPartId === 'building-walls' && item.shape === 'box')).toBe(true)
    expect(model.isGroup).toBe(true)
    expect(model.userData.assetName).toBe('测试参考楼')
    expect(model.parent).toBeNull()

    const bounds = new THREE.Box3().setFromObject(model)
    // 主体墙体/屋面贴合约 20×10 的 footprint；入口雨棚/窗框按原算法外挑少量。
    expect(bounds.min.x).toBeLessThanOrEqual(-10)
    expect(bounds.max.x).toBeGreaterThanOrEqual(10)
    expect(bounds.min.z).toBeLessThanOrEqual(-5)
    expect(bounds.max.z).toBeGreaterThanOrEqual(5)
    expect(bounds.max.x - bounds.min.x).toBeLessThan(24)
    expect(bounds.max.z - bounds.min.z).toBeLessThan(12)
    // 基座平面位于 0.08，屋面最高点约 0.16 + 12 + 2.4（屋脊压顶再高出 0.1）。
    expect(bounds.min.y).toBeCloseTo(0.08, 3)
    expect(bounds.max.y).toBeCloseTo(0.16 + 12 + 2.4 + 0.1, 1)

    for (const partId of REFERENCE_BUILDING_PART_IDS) {
      const part = model.children.concat(...model.children.map(child => child.children || []))
        .find(item => item.userData?.componentId === partId)
      expect(part, '缺少部件 ' + partId).toBeTruthy()
      expect(['required', 'none']).toContain(part.userData.collisionPolicy)
    }

    model.userData.proceduralModelCapabilityManifest = mod.modelCapabilityManifest
    const collisionReport = analyzeModelCollisionCompleteness(model)
    expect(collisionReport.status).toBe('complete')
    expect(collisionReport.issues).toEqual([])
    expect(collisionReport.summary.boundColliderCount).toBe(colliders.length)
  })

  it('建筑基座经 toJSON→ObjectLoader 往返（Worker 重建路径）后仍保持水平', async () => {
    const mod = await importGeneratedModule(buildReferenceBuildingProceduralSource(sampleRecipe()))
    const model = mod.createModel(THREE, {})
    const roundTripped = new THREE.ObjectLoader().parse(model.toJSON())
    let foundation = null
    roundTripped.traverse(object => { if (!foundation && object.isMesh && object.name === '建筑基座') foundation = object })
    expect(foundation).toBeTruthy()
    foundation.geometry.computeBoundingBox()
    const size = foundation.geometry.boundingBox.getSize(new THREE.Vector3())
    expect(foundation.geometry.type).toBe('BufferGeometry')
    expect(size.y).toBeLessThan(0.01)
    expect(size.x).toBeCloseTo(20, 1)
    expect(size.z).toBeCloseTo(10, 1)
  })

  it('参数可编辑：墙面色、楼层数与高度比例会重建模型并保持碰撞声明完整', async () => {
    const source = buildReferenceBuildingProceduralSource(sampleRecipe())
    const mod = await importGeneratedModule(source)
    const base = mod.createModel(THREE, {})
    const baseBounds = new THREE.Box3().setFromObject(base)
    const model = mod.createModel(THREE, { wallColor: '#ff0000', floors: 5, heightScale: 1.2 })
    const nextBounds = new THREE.Box3().setFromObject(model)
    expect(nextBounds.max.y).toBeGreaterThan(baseBounds.max.y + 1)

    let wallMesh = null
    model.traverse(object => {
      if (!wallMesh && object.isMesh && object.parent?.userData?.componentId === 'building-walls') wallMesh = object
    })
    expect(wallMesh).toBeTruthy()
    expect('#' + wallMesh.material.color.getHexString()).toBe('#ff0000')
    model.userData.proceduralModelCapabilityManifest = mod.modelCapabilityManifest
    const report = analyzeModelCollisionCompleteness(model)
    expect(report.status).toBe('complete')
  })

  it('玻璃屋顶变体使用玻璃感材质并生成屋面框架', async () => {
    const source = buildReferenceBuildingProceduralSource(sampleRecipe({
      roofStyle: 'glass',
      roofGlass: true,
      colors: { ...sampleRecipe().colors, roof: '#8bc3c5' },
    }))
    const mod = await importGeneratedModule(source)
    const model = mod.createModel(THREE, {})
    const details = []
    model.traverse(object => {
      if (object.isMesh && object.parent?.userData?.componentId === 'building-details') details.push(object)
    })
    expect(details.length).toBeGreaterThan(0)
    model.userData.proceduralModelCapabilityManifest = mod.modelCapabilityManifest
    const report = analyzeModelCollisionCompleteness(model)
    expect(report.status).toBe('complete')
  })
})
