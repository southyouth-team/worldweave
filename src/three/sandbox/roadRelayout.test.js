import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const relayout = require('../../../server/scripts/road-relayout-lib.cjs')
const migrationLib = require('../../../server/scripts/model-assets-migration-lib.cjs')

function roadAsset({ widthM, objectType = 'concrete-road', isBridge = false, samples, controlPoints, typeLabel }) {
  return migrationLib.buildAssetRecord({
    assetType: 'recipe',
    payload: {
      recipeKind: 'road',
      recipe: {
        kind: 'road',
        isBridge,
        widthM,
        objectType,
        samples: samples.map(point => ({ x: Number(point[0]), z: Number(point[1]) })),
        controlPoints: (controlPoints || samples).map(point => ({ x: Number(point[0]), z: Number(point[1]) })),
        footprint: [],
        surfaceColor: '#999999',
        curbColor: '#cccccc',
        typeLabel: typeLabel || (isBridge ? '道路（桥）' : '道路'),
      },
    },
    metadata: {
      recipeKind: 'road',
      objectType,
      isBridge,
      typeLabel: typeLabel || (isBridge ? '道路（桥）' : '道路'),
      featureType: 'road',
    },
  })
}

function waterAsset(polygon) {
  return migrationLib.buildAssetRecord({
    assetType: 'recipe',
    payload: {
      recipeKind: 'area',
      recipe: { kind: 'area', areaType: 'water', polygon, holes: [], typeLabel: '水体' },
    },
    metadata: { recipeKind: 'area', maybe: true, featureType: 'water' },
  })
}

function serializedGateAsset() {
  return migrationLib.buildAssetRecord({
    assetType: 'serialized',
    payload: { object: { metadata: { version: 4.7 }, object: { uuid: 'gate-uuid', type: 'Group', name: '东门', children: [] } } },
    metadata: { typeLabel: '模型' },
  })
}

function roadModel(id, name, asset, { kind = 'road', featureId = id, position = [0, 0, 0] } = {}) {
  const recipe = asset.payload.recipe
  return {
    id,
    name,
    assetRef: { assetId: asset.assetId, hash: asset.hash, version: 1 },
    object: { position },
    info: {
      featureId,
      name,
      featureType: 'road',
      objectType: 'road',
      kind,
      typeLabel: recipe.typeLabel,
      metrics: { widthM: recipe.widthM, lengthM: 0 },
    },
  }
}

function areaModel(id, name, asset, { featureType = 'water', kind = 'lake', position = [0, 0, 0] } = {}) {
  return {
    id,
    name,
    assetRef: { assetId: asset.assetId, hash: asset.hash, version: 1 },
    object: { position },
    info: { featureId: id, name, featureType, objectType: featureType, kind, typeLabel: featureType === 'water' ? '水体' : '绿地' },
  }
}

function gateModel(id, name, asset, position = [5, 0, 5]) {
  return {
    id,
    name,
    assetRef: { assetId: asset.assetId, hash: asset.hash, version: 1 },
    object: { position },
    info: { featureId: id, name, featureType: 'building', objectType: 'model', typeLabel: '模型' },
  }
}

function buildSnapshot(models, assetRecords) {
  const assetMap = new Map(assetRecords.map(asset => [asset.assetId, asset]))
  const manifestById = new Map()
  for (const model of models) {
    if (!model.assetRef) continue
    const asset = assetMap.get(model.assetRef.assetId)
    manifestById.set(model.assetRef.assetId, {
      assetId: model.assetRef.assetId,
      hash: model.assetRef.hash,
      version: model.assetRef.version,
      ...(asset?.assetType ? { assetType: asset.assetType } : {}),
    })
  }
  return {
    snapshot: {
      version: 5,
      sceneType: 'campus-reference',
      assetFormatVersion: 1,
      world: {
        version: 1,
        sceneType: 'campus-reference',
        chunks: [{ x: 0, z: 0 }],
        bounds: { minX: -120, maxX: 120, minZ: -120, maxZ: 120 },
      },
      environment: { time: 14, weather: 'clear' },
      models,
      assets: Array.from(manifestById.values()).sort((a, b) => a.assetId.localeCompare(b.assetId)),
    },
    assetMap,
  }
}

function recipeOf(result, assetsById, modelId) {
  const model = result.snapshot.models.find(item => item.id === modelId)
  const asset = result.assets?.find(item => item.assetId === model.assetRef.assetId)
    || assetsById.get(model.assetRef.assetId)
  return asset.payload.recipe
}

function edgeWidthsOf(recipe) {
  return recipe.widthProfile
}

describe('道路重铺规整纯逻辑（server/scripts/road-relayout-lib.cjs）', () => {
  it('清理重复点、加密长线段且保持形状/端点', () => {
    const cleaned = relayout.cleanConsecutivePoints([
      { x: 0, z: 0 },
      { x: 0.02, z: 0 },
      { x: 2, z: 0 },
      { x: 2.03, z: 0.01 },
      { x: 10, z: 0 },
    ], 0.08)
    expect(cleaned).toEqual([{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 10, z: 0 }])

    const dense = relayout.densifyPolyline([{ x: 0, z: 0 }, { x: 10, z: 0 }], 2.5)
    expect(dense[0]).toEqual({ x: 0, z: 0 })
    expect(dense[dense.length - 1]).toEqual({ x: 10, z: 0 })
    let maxSpacing = 0
    for (let index = 1; index < dense.length; index += 1) {
      maxSpacing = Math.max(maxSpacing, Math.hypot(dense[index].x - dense[index - 1].x, dense[index].z - dense[index - 1].z))
    }
    expect(maxSpacing).toBeLessThanOrEqual(2.5 + 1e-9)
    expect(relayout.polylineLength(dense)).toBeCloseTo(10, 6)

    const bowtie = [
      { x: 0, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }, { x: 10, z: 0 },
    ]
    expect(relayout.findPolylineSelfIntersections(bowtie).length).toBe(1)
  })

  it('路口平滑加宽、端点延伸连通、合法尽端保留，且非道路实例与幂等性正确', () => {
    const mainRoad = roadAsset({
      widthM: 10,
      objectType: 'asphalt-road',
      samples: [[-60, 0], [-20, 0], [20, 0], [60, 0]],
      controlPoints: [[-60, 0], [60, 0]],
    })
    const sidePath = roadAsset({
      widthM: 4,
      objectType: 'concrete-road',
      samples: [[0, -25], [0, -8]],
      controlPoints: [[0, -25], [0, -8]],
    })
    const deadEnd = roadAsset({
      widthM: 4,
      objectType: 'concrete-road',
      samples: [[50, 60], [50, 90]],
      controlPoints: [[50, 60], [50, 90]],
    })
    const gate = serializedGateAsset()
    const { snapshot, assetMap } = buildSnapshot([
      roadModel('ref_main', '主干测试路', mainRoad, { kind: 'road' }),
      roadModel('ref_side', '接入步道', sidePath, { kind: 'path' }),
      roadModel('ref_dead', '合法尽端路', deadEnd, { kind: 'road' }),
      gateModel('east-gate', '东门', gate),
    ], [mainRoad, sidePath, deadEnd, gate])

    const result = relayout.relayoutSnapshotRoads({ snapshot, assetsById: assetMap })
    expect(result.alreadyRelayout).toBe(false)
    expect(result.validation, JSON.stringify(result.validation.errors)).toEqual({ ok: true, errors: [], warnings: [] })
    expect(result.stats.roadInstanceCount).toBe(3)
    expect(result.stats.assetCount).toBe(3)
    expect(result.stats.extendedEndpointCount).toBe(1)
    expect(result.stats.snappedEndpointCount).toBe(1)
    // 保留尽端：主干路两端 + 合法尽端路两端 + 接入步道起点（目标在端点后方，不强行回头连接）。
    expect(result.stats.keptDeadEndCount).toBe(5)
    expect(result.stats.junctionCount).toBe(2)
    const sideStartDeadEnd = result.plan.keptDeadEnds.find(item => item.roadId === 'ref_side' && item.end === 'start')
    expect(sideStartDeadEnd?.reason).toBe('target-behind')

    const mainRecipe = recipeOf(result, assetMap, 'ref_main')
    expect(mainRecipe.relayoutVersion).toBe(1)
    expect(Math.max(...mainRecipe.widthProfile)).toBeCloseTo(12.5, 3)
    expect(Math.min(...mainRecipe.widthProfile)).toBeCloseTo(10, 3)
    expect(mainRecipe.widthProfile[0]).toBeCloseTo(10, 3)
    expect(mainRecipe.widthProfile[mainRecipe.widthProfile.length - 1]).toBeCloseTo(10, 3)

    const sideRecipe = recipeOf(result, assetMap, 'ref_side')
    expect(edgeWidthsOf(sideRecipe)[0]).toBeCloseTo(4, 3)
    expect(edgeWidthsOf(sideRecipe)[edgeWidthsOf(sideRecipe).length - 1]).toBeCloseTo(4.6, 3)
    expect(Math.max(...sideRecipe.widthProfile)).toBeCloseTo(4.6, 3)
    const sideModel = result.snapshot.models.find(model => model.id === 'ref_side')
    const sideEnd = sideRecipe.samples[sideRecipe.samples.length - 1]
    expect(sideEnd.x + sideModel.object.position[0]).toBeCloseTo(0, 1)
    expect(sideEnd.z + sideModel.object.position[2]).toBeCloseTo(-5, 1)
    expect(sideModel.info.metrics.lengthM).toBeGreaterThan(snapshot.models.find(model => model.id === 'ref_side').info.metrics.lengthM)

    const deadRecipe = recipeOf(result, assetMap, 'ref_dead')
    expect(deadRecipe.widthProfile.every(width => Math.abs(width - 4) < 1e-6)).toBe(true)
    expect(relayout.polylineLength(deadRecipe.samples)).toBeCloseTo(30, 1)
    const deadEnds = result.plan.keptDeadEnds.filter(item => item.roadId === 'ref_dead')
    expect(deadEnds).toHaveLength(2)
    expect(deadEnds.every(item => item.reason === 'gap-beyond-threshold')).toBe(true)

    // 非道路实例与旧资产保持不变；新快照清单只引用新道路资产。
    expect(JSON.stringify(result.snapshot.models.find(model => model.id === 'east-gate')))
      .toBe(JSON.stringify(snapshot.models.find(model => model.id === 'east-gate')))
    const manifestIds = new Set(result.snapshot.assets.map(entry => entry.assetId))
    for (const model of result.snapshot.models.filter(item => item.info.featureType === 'road')) {
      expect(manifestIds.has(model.assetRef.assetId)).toBe(true)
      expect(model.assetRef.assetId).not.toBe(snapshot.models.find(item => item.id === model.id).assetRef.assetId)
    }
    expect(result.snapshot.models).toHaveLength(snapshot.models.length)
    expect(result.snapshot.models.map(model => model.id)).toEqual(snapshot.models.map(model => model.id))

    // 幂等：对重铺后的快照再跑一次直接识别 alreadyRelayout。
    const nextAssetMap = new Map(assetMap)
    for (const asset of result.assets) nextAssetMap.set(asset.assetId, asset)
    const again = relayout.relayoutSnapshotRoads({ snapshot: result.snapshot, assetsById: nextAssetMap })
    expect(again.alreadyRelayout).toBe(true)
    expect(again.snapshot).toBe(result.snapshot)
    expect(again.assets).toEqual([])

    // 混合状态（部分已重铺）必须报错，避免重复加宽。
    const mixed = JSON.parse(JSON.stringify(result.snapshot))
    const sideIndex = mixed.models.findIndex(model => model.id === 'ref_side')
    mixed.models[sideIndex].assetRef = snapshot.models.find(model => model.id === 'ref_side').assetRef
    expect(() => relayout.relayoutSnapshotRoads({ snapshot: mixed, assetsById: nextAssetMap }))
      .toThrow(/混合重铺状态/)
  })

  it('平行并排道路（如大道东西幅）不横跨误连，尽端原因记录为 parallel-alongside', () => {
    const first = roadAsset({ widthM: 4, samples: [[0, 0], [0, -60]], controlPoints: [[0, 0], [0, -60]] })
    const second = roadAsset({ widthM: 4, samples: [[18, 0], [18, -60]], controlPoints: [[18, 0], [18, -60]] })
    const { snapshot, assetMap } = buildSnapshot([
      roadModel('ref_parallel_a', '平行步道 A', first, { kind: 'path' }),
      roadModel('ref_parallel_b', '平行步道 B', second, { kind: 'path' }),
    ], [first, second])
    const result = relayout.relayoutSnapshotRoads({ snapshot, assetsById: assetMap })
    expect(result.validation.ok, JSON.stringify(result.validation.errors)).toBe(true)
    expect(result.stats.extendedEndpointCount).toBe(0)
    expect(result.stats.skippedEndpointCount).toBeGreaterThan(0)
    expect(result.stats.totalLengthDeltaM).toBeCloseTo(0, 3)
    const skipped = result.plan.snappedEndpoints.filter(event => event.mode === 'skipped')
    expect(skipped.length).toBeGreaterThan(0)
    expect(skipped.every(event => event.warning === 'parallel-alongside')).toBe(true)
    expect(result.plan.keptDeadEnds.some(item => item.reason === 'parallel-alongside')).toBe(true)
  })

  it('桥头允许更长间隙吸附（≤40m）且桥面保持原宽不加宽', () => {
    const target = roadAsset({
      widthM: 10,
      objectType: 'asphalt-road',
      samples: [[-100, 90], [100, 90]],
      controlPoints: [[-100, 90], [100, 90]],
    })
    const bridge = roadAsset({
      widthM: 5,
      objectType: 'concrete-road',
      isBridge: true,
      samples: [[0, 0], [0, 50]],
      controlPoints: [[0, 0], [0, 50]],
    })
    const normal = roadAsset({
      widthM: 5,
      objectType: 'concrete-road',
      samples: [[30, 0], [30, 50]],
      controlPoints: [[30, 0], [30, 50]],
    })
    const { snapshot, assetMap } = buildSnapshot([
      roadModel('ref_target', '目标道路', target, { kind: 'road' }),
      roadModel('ref_bridge', '测试桥', bridge, { kind: 'boardwalk-bridge' }),
      roadModel('ref_normal', '普通短路', normal, { kind: 'road' }),
    ], [target, bridge, normal])
    const result = relayout.relayoutSnapshotRoads({ snapshot, assetsById: assetMap })
    expect(result.validation.ok, JSON.stringify(result.validation.errors)).toBe(true)

    const bridgeRecipe = recipeOf(result, assetMap, 'ref_bridge')
    expect(bridgeRecipe.widthProfile.every(width => Math.abs(width - 5) < 1e-6)).toBe(true)
    expect(bridgeRecipe.relayoutVersion).toBe(1)
    const bridgeModel = result.snapshot.models.find(model => model.id === 'ref_bridge')
    const bridgeEnd = bridgeRecipe.samples[bridgeRecipe.samples.length - 1]
    expect(bridgeEnd.z + bridgeModel.object.position[2]).toBeCloseTo(85, 1)

    const targetRecipe = recipeOf(result, assetMap, 'ref_target')
    expect(Math.max(...targetRecipe.widthProfile)).toBeCloseTo(12.5, 3)

    const normalRecipe = recipeOf(result, assetMap, 'ref_normal')
    expect(normalRecipe.widthProfile.every(width => Math.abs(width - 5) < 1e-6)).toBe(true)
    expect(relayout.polylineLength(normalRecipe.samples)).toBeCloseTo(50, 1)
  })

  it('环湖/环岛步道沿水体轮廓外侧偏移闭合成环路：首尾相接、无自交、不穿越水体', () => {
    const centerX = 20
    const centerZ = -10
    const lakeRadius = 40
    const lakePolygon = []
    for (let index = 0; index < 24; index += 1) {
      const angle = (index / 24) * Math.PI * 2
      lakePolygon.push({ x: Math.cos(angle) * lakeRadius, z: Math.sin(angle) * lakeRadius })
    }
    const water = waterAsset(lakePolygon)
    const loopRadius = 52
    const startAngle = (50 * Math.PI) / 180
    const endAngle = (310 * Math.PI) / 180
    const loopLocal = []
    const loopWorld = []
    for (let index = 0; index <= 32; index += 1) {
      const angle = startAngle + ((endAngle - startAngle) * index) / 32
      const worldPoint = {
        x: centerX + Math.cos(angle) * loopRadius,
        z: centerZ + Math.sin(angle) * loopRadius,
      }
      loopWorld.push(worldPoint)
      loopLocal.push([worldPoint.x - centerX, worldPoint.z - centerZ])
    }
    const loop = roadAsset({
      widthM: 3,
      objectType: 'brick-walkway',
      samples: loopLocal,
      controlPoints: loopLocal.filter((_, index) => index % 4 === 0 || index === loopLocal.length - 1),
    })
    const { snapshot, assetMap } = buildSnapshot([
      areaModel('ref_lake', '测试湖', water, { position: [centerX, 0, centerZ] }),
      roadModel('ref_loop', '测试环湖步道', loop, {
        kind: 'path',
        featureId: 'path-island-loop',
        position: [centerX, 0, centerZ],
      }),
    ], [water, loop])

    const result = relayout.relayoutSnapshotRoads({ snapshot, assetsById: assetMap })
    expect(result.validation.ok, JSON.stringify(result.validation.errors)).toBe(true)
    expect(result.stats.closedLoopCount).toBe(1)
    expect(result.plan.closedLoops).toHaveLength(1)
    const closureInfo = result.plan.closedLoops[0].closure
    expect(closureInfo.method).toBe('water-outer-offset')
    expect(closureInfo.waterCrossings).toBe(0)
    expect(closureInfo.greenCrossings).toBe(0)
    expect(closureInfo.buildingCrossings).toBe(0)
    expect(closureInfo.selfIntersections).toBe(0)
    expect(closureInfo.closureLengthM).toBeGreaterThan(50)
    expect(closureInfo.minWaterDistanceM).toBeGreaterThanOrEqual(3)

    const loopRecipe = recipeOf(result, assetMap, 'ref_loop')
    expect(loopRecipe.relayoutVersion).toBe(1)
    expect(loopRecipe.samples[0]).toEqual(loopRecipe.samples[loopRecipe.samples.length - 1])
    expect(loopRecipe.controlPoints[0]).toEqual(loopRecipe.controlPoints[loopRecipe.controlPoints.length - 1])
    expect(loopRecipe.widthProfile[0]).toBeCloseTo(loopRecipe.widthProfile[loopRecipe.widthProfile.length - 1], 6)

    const loopModel = result.snapshot.models.find(model => model.id === 'ref_loop')
    const worldSamples = loopRecipe.samples.map(point => ({
      x: point.x + loopModel.object.position[0],
      z: point.z + loopModel.object.position[2],
    }))
    expect(relayout.findPolylineSelfIntersections(worldSamples, { closed: true })).toHaveLength(0)
    expect(relayout.polylineCrossesPolygon(worldSamples, lakePolygon.map(point => ({
      x: point.x + centerX,
      z: point.z + centerZ,
    })))).toBe(false)
    const loopLength = relayout.polylineLength(worldSamples)
    expect(loopLength).toBeGreaterThan(236 + 50)

    // 非道路水体实例保持不变。
    expect(JSON.stringify(result.snapshot.models.find(model => model.id === 'ref_lake')))
      .toBe(JSON.stringify(snapshot.models.find(model => model.id === 'ref_lake')))
    // 闭合后环路端点不再出现在保留尽端清单里。
    expect(result.plan.keptDeadEnds.filter(item => item.roadId === 'ref_loop')).toHaveLength(0)
  })
})
