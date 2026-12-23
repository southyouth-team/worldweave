import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  buildReferenceSceneFeatureProceduralSource,
  createReferenceSceneFeatureModel,
} from './referenceSceneFeatureProceduralSource.js'
import { buildReferenceRoadRecipeFromModel } from './referenceSceneFeatureRecipes.js'
import {
  getRoadEdgeHandles,
  getRoadStations,
  isPolylineRoadModel,
} from '../../sandbox/roadEndpointMath.js'
import { createPolylineRoadModel } from '../../sandbox/proceduralRoadGenerator.js'

function profileRoadRecipe(overrides = {}) {
  return {
    kind: 'road',
    featureId: 'road-width-profile',
    name: '变宽测试路',
    isBridge: false,
    widthM: 8,
    objectType: 'asphalt-road',
    samples: [
      { x: -10, z: 0 },
      { x: -5, z: 0 },
      { x: 0, z: 0 },
      { x: 5, z: 0 },
      { x: 10, z: 0 },
    ],
    controlPoints: [
      { x: -10, z: 0 },
      { x: 0, z: 0 },
      { x: 10, z: 0 },
    ],
    widthProfile: [8, 10, 8],
    footprint: [
      { x: -10, z: -4 },
      { x: 10, z: -4 },
      { x: 10, z: 4 },
      { x: -10, z: 4 },
    ],
    surfaceColor: '#777875',
    curbColor: '#c9c2ad',
    typeLabel: '道路',
    relayoutVersion: 1,
    ...overrides,
  }
}

function stationWidths(points) {
  return points.map(point => Number(Math.hypot(
    Number(point.rx) - Number(point.lx),
    Number(point.rz) - Number(point.lz),
  ).toFixed(3)))
}

function boundsOf(model) {
  const box = new THREE.Box3().setFromObject(model)
  return box.getSize(new THREE.Vector3()).toArray().map(value => Math.round(value * 100) / 100)
}

async function importSource(source) {
  const url = 'data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64')
  return import(/* @vite-ignore */ url)
}

describe('recipe 道路逐点宽度（widthProfile）构建', () => {
  it('旧 recipe 无 widthProfile 时仍按 widthM 均匀宽，保持既有 v4 输出契约', () => {
    const recipe = profileRoadRecipe()
    delete recipe.widthProfile
    delete recipe.relayoutVersion
    const model = createReferenceSceneFeatureModel(recipe, {})
    expect(model.userData.proceduralRoad.version).toBe(4)
    expect(model.userData.proceduralRoad.width).toBe(8)
    expect(stationWidths(model.userData.proceduralRoad.points)).toEqual([8, 8, 8])
    expect(isPolylineRoadModel(model)).toBe(true)
  })

  it('按逐控制点 widthProfile 输出 v4 左右边缘点与逐点半宽，可继续用折线道路编辑', () => {
    const model = createReferenceSceneFeatureModel(profileRoadRecipe(), {})
    const road = model.userData.proceduralRoad
    expect(road.version).toBe(4)
    expect(road.width).toBe(10)
    expect(stationWidths(road.points)).toEqual([8, 10, 8])
    expect(isPolylineRoadModel(model)).toBe(true)

    const stations = getRoadStations(model)
    expect(stations.map(station => Number(station.hw.toFixed(4)))).toEqual([4, 5, 4])
    expect(getRoadEdgeHandles(model)).toHaveLength(6)
    // 路面网格在中段加宽到 10m（z 方向总宽）。
    const surface = model.getObjectByName('道路路面')
    surface.geometry.computeBoundingBox()
    const size = surface.geometry.boundingBox.getSize(new THREE.Vector3())
    expect(size.z).toBeCloseTo(10, 2)

    // v4 边缘点可直接交给 createPolylineRoadModel 重建（引擎端点/路缘编辑路径）。
    const rebuilt = createPolylineRoadModel(THREE, {
      objectType: 'asphalt-road',
      width: road.width,
      points: road.points,
    })
    expect(isPolylineRoadModel(rebuilt)).toBe(true)
    expect(getRoadStations(rebuilt).map(station => Number(station.hw.toFixed(4)))).toEqual([4, 5, 4])
  })

  it('widthProfile 随 widthScale 缩放；非法或长度不匹配时回退均匀宽', () => {
    const recipe = profileRoadRecipe()
    const wider = createReferenceSceneFeatureModel(recipe, { widthScale: 1.5 })
    expect(wider.userData.proceduralRoad.width).toBeCloseTo(15, 5)
    expect(stationWidths(wider.userData.proceduralRoad.points)).toEqual([12, 15, 12])
    expect(boundsOf(wider)[2]).toBeGreaterThan(boundsOf(createReferenceSceneFeatureModel(recipe, {}))[2] - 0.01)

    const wrongLength = createReferenceSceneFeatureModel(
      profileRoadRecipe({ widthProfile: [8, 10] }),
      {},
    )
    expect(stationWidths(wrongLength.userData.proceduralRoad.points)).toEqual([8, 8, 8])

    const invalid = createReferenceSceneFeatureModel(
      profileRoadRecipe({ widthProfile: [8, -1, 8] }),
      {},
    )
    expect(stationWidths(invalid.userData.proceduralRoad.points)).toEqual([8, 8, 8])
  })

  it('自包含程序化源码保留 widthProfile，源码构建与直接构建一致', async () => {
    const recipe = profileRoadRecipe()
    const source = buildReferenceSceneFeatureProceduralSource(recipe)
    expect(source).toContain('widthProfile')
    const mod = await importSource(source)
    const fromSource = mod.createModel(THREE, {})
    const direct = createReferenceSceneFeatureModel(recipe, {})
    expect(boundsOf(fromSource)).toEqual(boundsOf(direct))
    expect(fromSource.userData.proceduralRoad).toEqual(direct.userData.proceduralRoad)
  })

  it('道路编辑后从模型重建 recipe 时保留逐点宽度分布', () => {
    const model = createReferenceSceneFeatureModel(profileRoadRecipe(), {})
    const rebuilt = buildReferenceRoadRecipeFromModel(model, {
      featureId: 'road-width-profile',
      name: '编辑后的变宽路',
    })
    expect(rebuilt).toBeTruthy()
    expect(rebuilt.widthM).toBeCloseTo(8, 3)
    expect(rebuilt.widthProfile).toEqual([8, 10, 8])
    expect(rebuilt.controlPoints).toHaveLength(3)
    expect(rebuilt.samples.length).toBe(17)
    expect(rebuilt.footprint.length).toBeGreaterThan(4)

    // 用重建的 recipe 再构建，仍保持逐点宽度。
    const next = createReferenceSceneFeatureModel(rebuilt, {})
    expect(stationWidths(next.userData.proceduralRoad.points)).toEqual([8, 10, 8])
  })
})
