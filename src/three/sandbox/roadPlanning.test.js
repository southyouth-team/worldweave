import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  ROAD_PLANNING_LIMITS,
  analyzeRoadConflicts,
  buildCreateRoadPlan,
  buildRoadModelFromSpec,
  buildUpdateRoadPlan,
  collectRoadEndpoints,
  findCenterlineSelfIntersection,
  readRoadModelState,
  snapRoadPlanEndpoints,
  validateRoadModel,
} from './roadPlanning.js'
import { createPolylineRoadModel } from './proceduralRoadGenerator.js'
import {
  areRoadPointsValid,
  getRoadEdgeHandles,
  getRoadEdgeStations,
  getRoadFootprint,
  getRoadStations,
  isPolylineRoadModel,
  pointsTotalLength,
  smoothRoadEdgeStations,
} from './roadEndpointMath.js'

const SQUARE_BOUNDS = { minX: -100, maxX: 100, minZ: -100, maxZ: 100 }

describe('create_road 参数解析与规范校验', () => {
  it('默认柏油路宽 6m，中心点转为中心点+半宽规范，摘要含长度与宽度范围', () => {
    const plan = buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }],
    })
    expect(plan.spec.roadType).toBe('asphalt-road')
    expect(plan.spec.closed).toBe(false)
    expect(plan.spec.width).toBe(6)
    expect(plan.spec.points).toEqual([
      { x: 0, z: 0, hw: 3 },
      { x: 20, z: 0, hw: 3 },
    ])
    expect(plan.summary).toMatchObject({
      controlPoints: 2,
      totalLength: 20,
      widthRange: { min: 6, max: 6 },
      closed: false,
    })
    expect(plan.warnings).toEqual([])
  })

  it('按道路类型取默认宽度，支持逐点 widths、点级 hw/width 与左右边缘点（不对称变宽）', () => {
    const concrete = buildCreateRoadPlan({
      roadType: 'concrete-road',
      points: [{ x: 0, z: 0 }, { x: 10, z: 0 }],
    })
    expect(concrete.spec.points.map(point => point.hw)).toEqual([2, 2])

    const widths = buildCreateRoadPlan({
      roadType: 'asphalt-road',
      points: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 20, z: 0 }],
      widths: [4, 7, 5],
    })
    expect(widths.spec.points.map(point => point.hw)).toEqual([2, 3.5, 2.5])
    expect(widths.summary.widthRange).toEqual({ min: 4, max: 7 })

    const pointLevel = buildCreateRoadPlan({
      points: [{ x: 0, z: 0, hw: 2 }, { x: 10, z: 0, width: 8 }, { x: 20, z: 0 }],
      width: 5,
    })
    expect(pointLevel.spec.points.map(point => point.hw)).toEqual([2, 4, 2.5])

    const edges = buildCreateRoadPlan({
      roadType: 'brick-walkway',
      points: [
        { lx: 0, lz: 2, rx: 0, rz: -3 },
        { lx: 20, lz: 5, rx: 20, rz: -3 },
      ],
    })
    expect(edges.spec.format).toBe('edge')
    expect(edges.spec.points[0]).toEqual({ lx: 0, lz: 2, rx: 0, rz: -3 })
    expect(edges.summary.widthRange).toEqual({ min: 5, max: 8 })
    expect(edges.spec.width).toBe(8)
  })

  it('宽度非法（非有限、过窄、过宽、widths 长度不匹配、混用格式）被拒绝并给出清楚原因', () => {
    expect(() => buildCreateRoadPlan({ points: [{ x: 0, z: 0 }, { x: 10, z: 0 }], width: 0.5 }))
      .toThrow(/小于最小宽度 1m/)
    expect(() => buildCreateRoadPlan({ points: [{ x: 0, z: 0 }, { x: 10, z: 0 }], width: 25 }))
      .toThrow(/超过最大宽度 20m/)
    expect(() => buildCreateRoadPlan({ points: [{ x: 0, z: 0 }, { x: 10, z: 0 }], width: Number.NaN }))
      .toThrow(/有限数值/)
    expect(() => buildCreateRoadPlan({ points: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 20, z: 0 }], widths: [4, 6] }))
      .toThrow(/widths 长度/)
    expect(() => buildCreateRoadPlan({ points: [{ x: 0, z: 0, hw: 0.2 }, { x: 10, z: 0 }] }))
      .toThrow(/小于最小宽度/)
    expect(() => buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { lx: 10, lz: 2, rx: 10, rz: -2 }],
    })).toThrow(/不能混用/)
    expect(() => buildCreateRoadPlan({
      points: [{ lx: 0, lz: 0.2, rx: 0, rz: 0.1 }, { lx: 10, lz: 0.2, rx: 10, rz: 0.1 }],
    })).toThrow(/路宽/)
  })

  it('非法控制点（过少、非有限、超上限、过短段）被拒绝', () => {
    expect(() => buildCreateRoadPlan({ points: [{ x: 0, z: 0 }] })).toThrow(/至少需要 2 个控制点/)
    expect(() => buildCreateRoadPlan({ points: [{ x: 0, z: 0 }, { x: 'abc', z: 0 }] })).toThrow(/有限/)
    expect(() => buildCreateRoadPlan({
      points: Array.from({ length: ROAD_PLANNING_LIMITS.maxPoints + 1 }, (_, index) => ({ x: index * 2, z: 0 })),
    })).toThrow(/超过上限 500/)
    expect(() => buildCreateRoadPlan({ points: [{ x: 0, z: 0 }, { x: 0.6, z: 0 }] })).toThrow(/小于最小段长 1m/)
    expect(() => buildCreateRoadPlan({
      points: Array.from({ length: 26 }, (_, index) => ({ x: index * 210, z: 0 })),
    })).toThrow(/超过上限 5000m/)
  })

  it('重复/过近控制点自动合并并给出提示', () => {
    const plan = buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 0.02, z: 0.01 }, { x: 10, z: 0 }],
    })
    expect(plan.spec.points).toHaveLength(2)
    expect(plan.warnings.join('\n')).toContain('自动合并 1 个重复/过近')
  })

  it('越界拒绝：场景边界 ±250m 以外拒绝，内容边界外给警告；非有限坐标拒绝', () => {
    expect(() => buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 360, z: 0 }],
    }, { sceneBounds: SQUARE_BOUNDS })).toThrow(/超出场景边界/)
    // 校园内容边界外但在 +250m 余量内：允许并警告
    expect(buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 200, z: 0 }],
    }, { sceneBounds: SQUARE_BOUNDS }).warnings.join('\n')).toContain('超出校园内容边界')
    const plan = buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 120, z: 0 }],
    }, { sceneBounds: SQUARE_BOUNDS })
    expect(plan.warnings.join('\n')).toContain('超出校园内容边界')
    expect(() => buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 12000, z: 0 }],
    })).toThrow(/世界坐标范围/)
  })

  it('自交检测：开放道路非相邻段相交拒绝，闭合环路蝴蝶结自交拒绝，正常环路通过', () => {
    expect(() => buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 10, z: 10 }, { x: 10, z: 0 }, { x: 0, z: 10 }],
    })).toThrow(/自交/)
    expect(() => buildCreateRoadPlan({
      closed: true,
      points: [{ x: 0, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }, { x: 10, z: 0 }],
    })).toThrow(/自交/)
    // 仅相邻段共享端点不算自交
    expect(findCenterlineSelfIntersection([
      { x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 },
    ], true)).toBeNull()
    const loop = buildCreateRoadPlan({
      closed: true,
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }, { x: 0, z: 20 }],
    })
    expect(loop.spec.closed).toBe(true)
    expect(loop.spec.points).toHaveLength(4)
    expect(loop.summary.totalLength).toBe(80)
  })

  it('闭合环路：至少 3 个不同控制点，末尾重复首点自动去掉，闭合段过短拒绝', () => {
    expect(() => buildCreateRoadPlan({
      closed: true,
      points: [{ x: 0, z: 0 }, { x: 10, z: 0 }],
    })).toThrow(/闭合环路至少需要 3 个不同控制点/)
    const dup = buildCreateRoadPlan({
      closed: true,
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }, { x: 0.01, z: 0.02 }],
    })
    expect(dup.spec.points).toHaveLength(3)
    expect(dup.spec.closed).toBe(true)
    expect(() => buildCreateRoadPlan({
      closed: true,
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }, { x: 0.4, z: 0 }],
    })).toThrow(/闭合环路首尾控制点/)
  })

  it('逐点宽度突变给出警告但允许生成', () => {
    const plan = buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 20, z: 0 }],
      widths: [2, 8, 2],
    })
    expect(plan.warnings.join('\n')).toContain('宽度突变')
  })
})

describe('平滑重采样（smooth / resampleSpacing）', () => {
  it('闭合环路按间距重采样：控制点变多、全部段≥1m、保持闭合与宽度范围', () => {
    const plan = buildCreateRoadPlan({
      closed: true,
      smooth: true,
      resampleSpacing: 4,
      points: [{ x: 0, z: 0 }, { x: 24, z: 0 }, { x: 24, z: 24 }, { x: 0, z: 24 }],
      widths: [4, 6, 6, 4],
    })
    expect(plan.spec.points.length).toBeGreaterThan(10)
    expect(plan.spec.closed).toBe(true)
    expect(plan.summary.widthRange).toEqual({ min: 4, max: 6 })
    const centers = plan.spec.points.map(point => ({ x: point.x, z: point.z }))
    expect(areRoadPointsValid(plan.spec.points, true)).toBe(true)
    const length = pointsTotalLength(centers, true)
    expect(length).toBeGreaterThan(80)
    expect(length).toBeLessThanOrEqual(115)
    // 重采样点数随间距增大而减少
    const coarse = buildCreateRoadPlan({
      closed: true,
      smooth: true,
      resampleSpacing: 12,
      points: [{ x: 0, z: 0 }, { x: 24, z: 0 }, { x: 24, z: 24 }, { x: 0, z: 24 }],
    })
    expect(plan.spec.points.length).toBeGreaterThan(coarse.spec.points.length)
  })

  it('开放道路平滑保持起终点不变，并支持边缘点不对称路缘', () => {
    const base = [{ x: 0, z: 0 }, { x: 15, z: 5 }, { x: 30, z: 0 }]
    const plan = buildCreateRoadPlan({ points: base, smooth: true, resampleSpacing: 5, width: 4 })
    expect(plan.spec.points[0]).toMatchObject({ x: 0, z: 0 })
    expect(plan.spec.points.at(-1)).toMatchObject({ x: 30, z: 0 })
    expect(plan.spec.points.length).toBeGreaterThan(3)

    const edgePlan = buildCreateRoadPlan({
      smooth: true,
      resampleSpacing: 5,
      points: [
        { lx: 0, lz: 2, rx: 0, rz: -3 },
        { lx: 15, lz: 4, rx: 15, rz: -3 },
        { lx: 30, lz: 2, rx: 30, rz: -3 },
      ],
    })
    expect(edgePlan.spec.format).toBe('edge')
    expect(edgePlan.spec.points[0]).toEqual({ lx: 0, lz: 2, rx: 0, rz: -3 })
    expect(edgePlan.spec.points.at(-1)).toEqual({ lx: 30, lz: 2, rx: 30, rz: -3 })
  })

  it('resampleSpacing 越界 / smooth=false 冲突 / 重采样超过点数上限被拒绝', () => {
    expect(() => buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }],
      resampleSpacing: 0.2,
    })).toThrow(/resampleSpacing/)
    expect(() => buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }],
      smooth: false,
      resampleSpacing: 4,
    })).toThrow(/smooth=false/)
    expect(() => buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 900, z: 0 }],
      smooth: true,
      resampleSpacing: 1,
    })).toThrow(/超过上限 500/)
  })
})

describe('端点吸附已有道路', () => {
  const sceneObjects = [
    {
      id: 'road-existing',
      name: '外环北路',
      category: 'road',
      path: { points: [{ x: 100, z: 0 }, { x: 120, z: 0 }], width: 6, closed: false },
    },
    {
      id: 'road-loop',
      name: '环路',
      category: 'road',
      path: { points: [{ x: 0, z: 30 }, { x: 10, z: 30 }, { x: 10, z: 40 }], width: 4, closed: true },
    },
  ]

  it('开放道路起点/终点在 2.5m 内自动吸附到已有道路端点并记录目标', () => {
    const plan = buildCreateRoadPlan({
      points: [{ x: 99, z: 1 }, { x: 80, z: 0 }],
    }, { sceneObjects })
    expect(plan.snapped.start).toBe(true)
    expect(plan.snapped.end).toBe(false)
    expect(plan.spec.points[0]).toMatchObject({ x: 100, z: 0 })
    expect(plan.snapTargets.start).toMatchObject({ roadId: 'road-existing', roadName: '外环北路' })

    const endSnapped = buildCreateRoadPlan({
      points: [{ x: 80, z: 0 }, { x: 121, z: 1 }],
    }, { sceneObjects })
    expect(endSnapped.snapped).toEqual({ start: false, end: true })
    expect(endSnapped.spec.points.at(-1)).toMatchObject({ x: 120, z: 0 })
  })

  it('超出吸附半径、关闭 snapToRoadEnds、闭合环路或吸附后段长不足时不吸附', () => {
    const far = buildCreateRoadPlan({
      points: [{ x: 96.5, z: 0 }, { x: 80, z: 0 }],
    }, { sceneObjects })
    expect(far.snapped.start).toBe(false)
    const disabled = buildCreateRoadPlan({
      points: [{ x: 99, z: 1 }, { x: 80, z: 0 }],
      snapToRoadEnds: false,
    }, { sceneObjects })
    expect(disabled.snapped.start).toBe(false)
    // 闭合环路不吸附到已有道路端点
    const closed = buildCreateRoadPlan({
      closed: true,
      points: [{ x: 99, z: 1 }, { x: 80, z: 0 }, { x: 80, z: 20 }],
    }, { sceneObjects })
    expect(closed.snapped).toEqual({ start: false, end: false })
    // 吸附后与第二点距离 0.2m < 1m：跳过吸附并警告
    const tooClose = buildCreateRoadPlan({
      points: [{ x: 98.8, z: 0 }, { x: 99.8, z: 0 }],
    }, { sceneObjects })
    expect(tooClose.snapped.start).toBe(false)
    expect(tooClose.warnings.join('\n')).toContain('已跳过吸附')
    // 自定义 snapRadius
    const custom = buildCreateRoadPlan({
      points: [{ x: 94, z: 0 }, { x: 80, z: 0 }],
      snapRadius: 7,
    }, { sceneObjects })
    expect(custom.snapped.start).toBe(true)
    expect(custom.spec.points[0]).toMatchObject({ x: 100, z: 0 })
  })

  it('collectRoadEndpoints 从场景清单提取开放道路端点，跳过闭合环路与排除 ID', () => {
    const candidates = collectRoadEndpoints({ sceneObjects, excludeIds: ['road-existing'] })
    expect(candidates).toEqual([])
    expect(candidates.every(item => item.roadId !== 'road-existing')).toBe(true)
    expect(candidates.every(item => item.roadId !== 'road-loop')).toBe(true)
    const all = collectRoadEndpoints({ sceneObjects })
    expect(all.filter(item => item.roadId === 'road-existing')).toHaveLength(2)
    expect(all.some(item => item.roadId === 'road-loop')).toBe(false)
    // 直接传入 snapRoadPlanEndpoints：非有限候选被忽略
    const snap = snapRoadPlanEndpoints([{ x: 0, z: 0, hw: 2 }, { x: 10, z: 0, hw: 2 }], {
      candidates: [{ x: Number.NaN, z: 0 }, { x: 0.5, z: 0.5, roadId: 'r1', roadName: '路' }],
      radius: 2.5,
    })
    expect(snap.snapped.start).toBe(true)
    expect(snap.points[0]).toMatchObject({ x: 0.5, z: 0.5 })
  })
})

describe('与现有对象关系检查（警告不阻止）', () => {
  it('穿过建筑/校门/水体给出明确警告', () => {
    const sceneObjects = [
      { id: 'b1', name: '图书馆', category: 'building', bounds: { minX: 5, maxX: 15, minZ: -10, maxZ: 10 } },
      { id: 'g1', name: '南门', category: 'building', isGate: true, bounds: { minX: 28, maxX: 32, minZ: -4, maxZ: 4 } },
      {
        id: 'w1',
        name: '镜湖',
        category: 'water',
        bounds: { minX: 38, maxX: 60, minZ: -10, maxZ: 10 },
        polygon: [{ x: 38, z: -10 }, { x: 60, z: -10 }, { x: 60, z: 10 }, { x: 38, z: 10 }],
      },
    ]
    const plan = buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 80, z: 0 }],
      width: 4,
    }, { sceneObjects })
    const text = plan.warnings.join('\n')
    expect(text).toContain('建筑重叠/穿越')
    expect(text).toContain('图书馆')
    expect(text).toContain('校门/出入口')
    expect(text).toContain('南门')
    expect(text).toContain('水体重叠/穿越')
    expect(text).toContain('镜湖')
  })

  it('绕湖闭合环路保持在水体轮廓外时不报水体警告', () => {
    const sceneObjects = [
      {
        id: 'lake',
        name: '镜湖',
        category: 'water',
        bounds: { minX: 0, maxX: 20, minZ: 0, maxZ: 20 },
        polygon: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }, { x: 0, z: 20 }],
      },
    ]
    const plan = buildCreateRoadPlan({
      closed: true,
      smooth: true,
      resampleSpacing: 5,
      width: 4,
      points: [{ x: -6, z: -6 }, { x: 26, z: -6 }, { x: 26, z: 26 }, { x: -6, z: 26 }],
    }, { sceneObjects })
    expect(plan.warnings.join('\n')).not.toContain('水体')
  })

  it('与已有道路大段并行重叠告警；垂直相交/端点相接不视为冲突', () => {
    const parallel = buildCreateRoadPlan({
      points: [{ x: 3, z: 0.5 }, { x: 37, z: 0.5 }],
      width: 4,
    }, {
      sceneObjects: [
        { id: 'r1', name: '主路', category: 'road', path: { points: [{ x: 0, z: 0 }, { x: 40, z: 0 }], width: 6 } },
      ],
    })
    expect(parallel.warnings.join('\n')).toContain('大段重叠')
    expect(parallel.warnings.join('\n')).toContain('主路')

    const crossing = buildCreateRoadPlan({
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }],
      width: 4,
    }, {
      sceneObjects: [
        { id: 'r2', name: '南北路', category: 'road', path: { points: [{ x: 10, z: -20 }, { x: 10, z: 20 }], width: 6 } },
      ],
    })
    expect(crossing.warnings.join('\n')).not.toContain('大段重叠')

    const attached = buildCreateRoadPlan({
      points: [{ x: 40.8, z: 0.4 }, { x: 60, z: 0 }],
      width: 4,
    }, {
      sceneObjects: [
        { id: 'r1', name: '主路', category: 'road', path: { points: [{ x: 0, z: 0 }, { x: 40, z: 0 }], width: 6 } },
      ],
    })
    expect(attached.snapped.start).toBe(true)
    expect(attached.warnings.join('\n')).not.toContain('大段重叠')
  })

  it('analyzeRoadConflicts 可直接用于既有规范点集', () => {
    const warnings = analyzeRoadConflicts({
      format: 'center',
      points: [{ x: 0, z: 0, hw: 2 }, { x: 20, z: 0, hw: 2 }],
      sceneBounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
      sceneObjects: [],
    })
    expect(warnings.join('\n')).toContain('超出校园内容边界')
  })
})

describe('真实 createPolylineRoadModel 生成与执行后自检', () => {
  it('生成弯曲/逐点变宽道路：v4 元数据、端点数学可读出控制点/宽度/手柄', () => {
    const plan = buildCreateRoadPlan({
      roadType: 'asphalt-road',
      name: '弯道',
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 30, z: 12 }],
      widths: [4, 7, 5],
    })
    const model = buildRoadModelFromSpec(plan.spec)
    expect(model.userData.builtinAssetRef).toEqual({ category: 'road', objectType: 'asphalt-road' })
    expect(model.userData.proceduralRoad).toMatchObject({ version: 4, objectType: 'asphalt-road' })
    expect(model.userData.proceduralRoad.closed).toBeUndefined()
    expect(model.userData.proceduralRoad.points).toHaveLength(3)
    expect(isPolylineRoadModel(model)).toBe(true)

    const metrics = validateRoadModel(model, { spec: plan.spec })
    expect(metrics).toMatchObject({
      roadType: 'asphalt-road',
      closed: false,
      controlPoints: 3,
      totalLength: plan.summary.totalLength,
      widthRange: { min: 4, max: 7 },
    })
    expect(metrics.vertexCount).toBeGreaterThan(0)

    const stations = getRoadStations(model)
    expect(stations).toHaveLength(3)
    expect(stations[1].x).toBeCloseTo(20, 5)
    expect(stations[1].z).toBeCloseTo(0, 5)
    expect(stations[1].hw).toBeCloseTo(3.5, 5)
    const edgeStations = getRoadEdgeStations(model)
    expect(edgeStations).toHaveLength(3)
    expect(getRoadEdgeHandles(model)).toHaveLength(6)
    expect(pointsTotalLength(stations, false)).toBeCloseTo(plan.summary.totalLength, 1)
  })

  it('闭合环路模型：closed 元数据、路缘循环平滑首尾重合、占地轮廓闭合、可 ObjectLoader 往返', () => {
    const plan = buildCreateRoadPlan({
      closed: true,
      smooth: true,
      resampleSpacing: 6,
      roadType: 'concrete-road',
      name: '环湖路',
      points: [{ x: -20, z: -20 }, { x: 20, z: -20 }, { x: 20, z: 20 }, { x: -20, z: 20 }],
      widths: [4, 5, 5, 4],
    })
    const model = buildRoadModelFromSpec(plan.spec)
    expect(model.userData.proceduralRoad.closed).toBe(true)
    expect(isPolylineRoadModel(model)).toBe(true)
    const metrics = validateRoadModel(model, { spec: plan.spec })
    expect(metrics.closed).toBe(true)
    expect(metrics.controlPoints).toBe(plan.spec.points.length)
    // 平滑后首尾路缘重合（闭合无缝）
    const stations = plan.spec.points.map(point => ({ left: { x: point.x + 1, z: point.z }, right: { x: point.x - 1, z: point.z } }))
    const cyclic = smoothRoadEdgeStations(stations, { closed: true, subdivisions: 4 })
    expect(cyclic).toHaveLength(stations.length * 4 + 1)
    expect(cyclic.at(-1).left).toEqual(cyclic[0].left)
    expect(cyclic.at(-1).right).toEqual(cyclic[0].right)
    const footprint = getRoadFootprint(model)
    expect(footprint.left.length).toBeGreaterThan(plan.spec.points.length)
    expect(footprint.left.at(-1)).toEqual(footprint.left[0])
    expect(footprint.right.at(-1)).toEqual(footprint.right[0])
    // 存档往返保留闭合与元数据
    const restored = new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(model.toJSON())))
    expect(isPolylineRoadModel(restored)).toBe(true)
    expect(restored.userData.proceduralRoad.closed).toBe(true)
    expect(validateRoadModel(restored, { spec: plan.spec }).closed).toBe(true)
  })

  it('边缘点输入保留左右不对称路缘（逐点不对称变宽）', () => {
    const plan = buildCreateRoadPlan({
      points: [
        { lx: 0, lz: 2, rx: 0, rz: -3 },
        { lx: 20, lz: 6, rx: 20, rz: -3 },
      ],
    })
    const model = buildRoadModelFromSpec(plan.spec)
    validateRoadModel(model, { spec: plan.spec })
    const stations = getRoadEdgeStations(model)
    expect(stations[0].left.z).toBeCloseTo(2, 5)
    expect(stations[0].right.z).toBeCloseTo(-3, 5)
    expect(stations[1].left.z).toBeCloseTo(6, 5)
    expect(stations[1].right.z).toBeCloseTo(-3, 5)
  })

  it('自检会拒绝损坏/非法的道路模型（缺 builtinAssetRef、空几何、类型不一致、闭合点不足）', () => {
    const good = createPolylineRoadModel(THREE, {
      objectType: 'stone-path', width: 2, points: [{ x: 0, z: 0 }, { x: 8, z: 0 }],
    })
    expect(() => validateRoadModel(good)).not.toThrow()
    const missingRef = createPolylineRoadModel(THREE, {
      objectType: 'stone-path', width: 2, points: [{ x: 0, z: 0 }, { x: 8, z: 0 }],
    })
    delete missingRef.userData.builtinAssetRef
    expect(() => validateRoadModel(missingRef)).toThrow(/不是合法折线道路/)

    const empty = createPolylineRoadModel(THREE, {
      objectType: 'stone-path', width: 2, points: [{ x: 0, z: 0 }, { x: 8, z: 0 }],
    })
    for (const child of [...empty.children]) empty.remove(child)
    expect(() => validateRoadModel(empty)).toThrow(/几何为空/)

    const mismatched = createPolylineRoadModel(THREE, {
      objectType: 'stone-path', width: 2, points: [{ x: 0, z: 0 }, { x: 8, z: 0 }],
    })
    mismatched.name = 'stone-path-polyline-root'
    expect(() => validateRoadModel(mismatched, { spec: { roadType: 'asphalt-road' } })).toThrow(/类型与计划不一致/)

    const badClosed = createPolylineRoadModel(THREE, {
      objectType: 'stone-path', width: 2, points: [{ x: 0, z: 0 }, { x: 8, z: 0 }],
    })
    badClosed.userData.proceduralRoad.closed = true
    expect(() => validateRoadModel(badClosed)).toThrow()
  })

  it('createPolylineRoadModel 直接拒绝非法闭合输入（少于 3 点 / 闭合段过短）', () => {
    expect(() => createPolylineRoadModel(THREE, {
      objectType: 'asphalt-road', width: 4, closed: true,
      points: [{ x: 0, z: 0 }, { x: 10, z: 0 }],
    })).toThrow(/闭合环路/)
    expect(() => createPolylineRoadModel(THREE, {
      objectType: 'asphalt-road', width: 4, closed: true,
      points: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0.4, z: 0 }],
    })).toThrow(/闭合环路/)
    expect(areRoadPointsValid([{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }], true)).toBe(true)
    expect(areRoadPointsValid([{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 0.4, z: 0 }], true)).toBe(false)
  })
})

describe('update_road 规划（基于现有道路状态）', () => {
  function currentRoad(overrides = {}) {
    const model = createPolylineRoadModel(THREE, {
      objectType: 'concrete-road',
      width: 6,
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }],
    })
    model.userData.sandboxModelId = 'road-1'
    model.name = '校园路'
    model.position.y = 0.2
    return { ...readRoadModelState(model), ...overrides }
  }

  it('只改宽度时沿用现有控制点与闭合状态；只改控制点默认沿用原宽度', () => {
    const current = currentRoad()
    const wider = buildUpdateRoadPlan({ params: { width: 9 }, current })
    expect(wider.spec.roadType).toBe('concrete-road')
    expect(wider.spec.name).toBe('校园路')
    expect(wider.spec.y).toBe(0.2)
    expect(wider.spec.points).toHaveLength(3)
    expect(wider.summary.widthRange).toEqual({ min: 9, max: 9 })
    expect(wider.spec.closed).toBe(false)

    const perPoint = buildUpdateRoadPlan({ params: { widths: [4, 8, 5] }, current })
    expect(perPoint.summary.widthRange).toEqual({ min: 4, max: 8 })
    expect(() => buildUpdateRoadPlan({ params: { widths: [4, 8] }, current }))
      .toThrow(/widths 长度/)

    const moved = buildUpdateRoadPlan({
      params: { points: [{ x: 0, z: 0 }, { x: 30, z: 5 }, { x: 10, z: 25 }] },
      current,
    })
    expect(moved.spec.points.map(point => point.hw)).toEqual([3, 3, 3])
    expect(moved.summary.controlPoints).toBe(3)
  })

  it('切换闭合/开放与类型；两点闭合自动改为开放；无几何参数被拒绝', () => {
    const openLoop = currentRoad({
      points: [
        { lx: 0, lz: 2, rx: 0, rz: -2 },
        { lx: 20, lz: 2, rx: 20, rz: -2 },
        { lx: 20, lz: 20, rx: 18, rz: 20 },
        { lx: 0, lz: 20, rx: -2, rz: 20 },
      ],
    })
    const closed = buildUpdateRoadPlan({ params: { closed: true }, current: openLoop })
    expect(closed.spec.closed).toBe(true)
    expect(closed.summary.totalLength).toBeCloseTo(80.05, 1)

    const closedCurrent = currentRoad({
      closed: true,
      points: [
        { lx: 0, lz: 2, rx: 0, rz: -2 },
        { lx: 20, lz: 2, rx: 20, rz: -2 },
        { lx: 20, lz: 20, rx: 18, rz: 20 },
        { lx: 0, lz: 20, rx: -2, rz: 20 },
      ],
    })
    const opened = buildUpdateRoadPlan({ params: { points: [{ x: 0, z: 0 }, { x: 20, z: 0 }] }, current: closedCurrent })
    expect(opened.spec.closed).toBe(false)
    expect(opened.warnings.join('\n')).toContain('改为开放道路')

    const retyped = buildUpdateRoadPlan({ params: { roadType: 'asphalt-road', width: 7 }, current: currentRoad() })
    expect(retyped.spec.roadType).toBe('asphalt-road')
    expect(retyped.spec.points.map(point => point.hw)).toEqual([3.5, 3.5, 3.5])

    expect(() => buildUpdateRoadPlan({ params: { name: '新名字' }, current: currentRoad() }))
      .toThrow(/至少需要 points\/width\/widths\/closed\/roadType\/smooth/)
  })

  it('修改后的规范可生成合法折线道路并撤销还原（边缘点保留原逐点宽度）', () => {
    const current = currentRoad({
      points: [
        { lx: 0, lz: 2, rx: 0, rz: -3 },
        { lx: 20, lz: 4, rx: 20, rz: -3 },
        { lx: 22.5, lz: 20, rx: 17.5, rz: 20 },
      ],
    })
    const plan = buildUpdateRoadPlan({ params: { smooth: true, resampleSpacing: 8, closed: false }, current })
    const model = buildRoadModelFromSpec(plan.spec)
    const metrics = validateRoadModel(model, { spec: plan.spec })
    expect(metrics.controlPoints).toBeGreaterThan(3)
    expect(metrics.widthRange.max).toBeCloseTo(7, 0)
    expect(metrics.widthRange.min).toBeGreaterThan(3.5)
    expect(metrics.widthRange.min).toBeLessThanOrEqual(5.1)
    expect(readRoadModelState(model).closed).toBe(false)
  })
})
