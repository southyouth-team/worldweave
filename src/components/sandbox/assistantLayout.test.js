import { describe, expect, it } from 'vitest'
import {
  ASSISTANT_MAX_INSTANCES_PER_ACTION,
  expandDuplicateSpec,
  expandPathPlacements,
  expandPlacementSpec,
  expandTransformAssignments,
  polylineLength,
} from './assistantLayout.js'

describe('全局 AI 助手批量布局展开', () => {
  it('沿直线路径等距排布：切线旋转 + 法线 offset + 间距计数', () => {
    const placements = expandPathPlacements({
      points: [{ x: 0, z: 0 }, { x: 120, z: 0 }],
      spacing: 6,
      offset: 2,
    })
    expect(placements).toHaveLength(21)
    expect(placements[0].position).toMatchObject({ x: 0, y: 0, z: 2 })
    expect(placements[20].position).toMatchObject({ x: 120, y: 0, z: 2 })
    // +X 方向：rotY = atan2(-dz, dx) = 0，局部 +Z 法线 = (-dz, dx) = (0, 1)
    expect(placements[0].rotY).toBeCloseTo(0, 6)
    expect(placements[0].scale).toEqual({ x: 1, y: 1, z: 1 })
  })

  it('沿折线/闭合路径排布：法线随切线旋转、支持两端留空与精确数量', () => {
    const placements = expandPathPlacements({
      points: [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }],
      spacing: 10,
      offset: -1,
      startOffset: 10,
      endOffset: 10,
    })
    // 总长 200，扣除两端各 10 → 180，10m 间距 => 19 个
    expect(placements).toHaveLength(19)
    expect(placements[0].position).toMatchObject({ x: 10, y: 0, z: -1 })
    expect(placements[0].rotY).toBeCloseTo(0, 6)
    // 拐角后的点沿 -Z 方向前进时 rotY = atan2(-dz, dx) = atan2(-1, 0) = -π/2
    const cornerIndex = placements.findIndex(item => item.position.x > 100)
    expect(cornerIndex).toBe(10)
    expect(placements[cornerIndex].position).toMatchObject({ x: 101, z: 10 })
    expect(placements[cornerIndex].rotY).toBeCloseTo(-Math.PI / 2, 5)

    const fitted = expandPathPlacements({
      points: [{ x: 0, z: 0 }, { x: 0, z: 50 }],
      spacing: 6,
      count: 5,
      offset: 3,
      y: 0.2,
    })
    expect(fitted.map(item => item.position.z)).toEqual([0, 12.5, 25, 37.5, 50])
    // 沿 +Z 方向：法线 (-dz, dx) = (-1, 0)，offset=3 → x=-3
    expect(fitted[0].position).toMatchObject({ x: -3, y: 0.2, z: 0 })
    expect(fitted[0].rotY).toBeCloseTo(-Math.PI / 2, 6)

    const closed = expandPathPlacements({
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }, { x: 0, z: 20 }],
      spacing: 5,
      closed: true,
    })
    expect(polylineLength([{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 20 }, { x: 0, z: 20 }], true)).toBe(80)
    expect(closed).toHaveLength(16)
  })

  it('超单动作实例上限时报错并提示拆分', () => {
    expect(() => expandPathPlacements({
      points: [{ x: 0, z: 0 }, { x: 1000, z: 0 }],
      spacing: 1,
    })).toThrow(/超过单动作上限/)
    expect(() => expandPlacementSpec({
      placements: Array.from({ length: ASSISTANT_MAX_INSTANCES_PER_ACTION + 1 }, (_, index) => ({ position: { x: index, z: 0 } })),
    })).toThrow(/上限/)
  })

  it('展开显式 placements / positions，并合并多条路径', () => {
    const explicit = expandPlacementSpec({
      namePrefix: '墙段',
      placements: [
        { position: { x: 1, y: 0, z: 2 }, rotY: Math.PI / 2, scale: 1.5 },
        { position: [3, 0, 4], rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 2, z: 1 } },
      ],
    })
    expect(explicit).toHaveLength(2)
    expect(explicit[0]).toMatchObject({
      name: '墙段 1',
      position: { x: 1, y: 0, z: 2 },
      rotation: { x: 0, y: Math.PI / 2, z: 0 },
      scale: { x: 1.5, y: 1.5, z: 1.5 },
    })
    expect(explicit[1].position).toMatchObject({ x: 3, y: 0, z: 4 })

    const multi = expandPlacementSpec({
      y: 0.5,
      scale: { x: 1, y: 1, z: 1 },
      paths: [
        { points: [{ x: 0, z: 0 }, { x: 12, z: 0 }], spacing: 6 },
        { points: [{ x: 0, z: 10 }, { x: 6, z: 10 }], spacing: 6 },
      ],
    })
    expect(multi).toHaveLength(5)
    expect(multi.every(item => item.position.y === 0.5)).toBe(true)
  })

  it('复制实例：count+offset 步进、显式 copies、沿路径复制', () => {
    const source = {
      name: '教学楼',
      position: { x: 10, y: 0, z: 20 },
      rotation: { x: 0, y: 0.5, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    }
    const stepped = expandDuplicateSpec(source, { count: 3, offset: { x: 12, y: 0, z: 0 } })
    expect(stepped.map(item => item.position.x)).toEqual([22, 34, 46])
    expect(stepped.every(item => item.rotation.y === 0.5)).toBe(true)
    expect(stepped.map(item => item.name)).toEqual(['教学楼 副本 1', '教学楼 副本 2', '教学楼 副本 3'])

    const copies = expandDuplicateSpec(source, {
      copies: [
        { offset: { x: 0, z: 5 }, rotYDelta: Math.PI / 2 },
        { position: { x: 99, y: 1, z: 88 }, scale: 2 },
      ],
    })
    expect(copies[0].position).toMatchObject({ x: 10, y: 0, z: 25 })
    expect(copies[0].rotation.y).toBeCloseTo(0.5 + Math.PI / 2, 6)
    expect(copies[1].position).toMatchObject({ x: 99, y: 1, z: 88 })
    expect(copies[1].scale).toEqual({ x: 2, y: 2, z: 2 })

    const alongPath = expandDuplicateSpec(source, {
      paths: [{ points: [{ x: 0, z: 0 }, { x: 10, z: 0 }], spacing: 5 }],
    })
    expect(alongPath.map(item => item.position.x)).toEqual([0, 5, 10])

    expect(() => expandDuplicateSpec(source, {})).toThrow()
  })

  it('变换实例：相对偏移/旋转/缩放、绝对单目标与按路径对齐', () => {
    const models = [
      { id: 'a', model: { position: { x: 1, y: 0, z: 2 }, rotation: { x: 0, y: 0.2, z: 0 }, scale: { x: 1, y: 1, z: 1 } } },
      { id: 'b', model: { position: { x: 5, y: 0, z: 6 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 2, z: 1 } } },
    ]
    const relative = expandTransformAssignments(models, {
      offset: { x: 0, y: 0, z: 6 },
      rotYDelta: 1.5708,
      scaleFactor: 2,
    })
    expect(relative[0].position).toMatchObject({ x: 1, y: 0, z: 8 })
    expect(relative[0].rotation.y).toBeCloseTo(0.2 + 1.5708, 4)
    expect(relative[0].scale).toEqual({ x: 2, y: 2, z: 2 })
    expect(relative[1].scale).toEqual({ x: 2, y: 4, z: 2 })

    expect(() => expandTransformAssignments(models, { position: { x: 0, y: 0, z: 0 } })).toThrow(/单个目标/)
    const single = expandTransformAssignments([models[0]], { position: { x: 9, y: 1, z: 8 }, rotY: 0 })
    expect(single[0]).toMatchObject({ id: 'a', position: { x: 9, y: 1, z: 8 }, rotation: { x: 0, y: 0, z: 0 } })

    const aligned = expandTransformAssignments(models, {
      paths: [{ points: [{ x: 0, z: 0 }, { x: 10, z: 0 }], spacing: 10, offset: 1 }],
    })
    expect(aligned.map(item => item.position)).toEqual([
      { x: 0, y: 0, z: 1 },
      { x: 10, y: 0, z: 1 },
    ])
    expect(() => expandTransformAssignments(models, {
      paths: [{ points: [{ x: 0, z: 0 }, { x: 10, z: 0 }], spacing: 2 }],
    })).toThrow(/一致/)
  })
})
