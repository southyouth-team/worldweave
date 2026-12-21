import { describe, expect, it } from 'vitest'
import {
  CAMPUS_AREAS,
  CAMPUS_BUILDING_FOOTPRINTS,
  CAMPUS_PLAN_REFERENCE,
  CAMPUS_PLAYER_SPAWN_PIXEL,
  CAMPUS_ROAD_CENTERLINES,
  CAMPUS_ROAD_WIDTHS,
  mapPixelToWorld,
  mapRectToWorld,
  mapPolylineToWorld,
  mapRoadToWorld,
  getCampusFootprintBounds,
  mapPolygonToWorld,
  pointInCampusArea,
  pointInCampusPolygon,
  circleIntersectsCampusPolygon,
  resolveCampusWorldTransform,
} from './campusLayout.js'

describe('示例校园底图占位数据与坐标换算', () => {
  it('使用示例参考图像的图像坐标基准', () => {
    expect(CAMPUS_PLAN_REFERENCE.image).toMatchObject({ width: 1000, height: 500 })
    expect(CAMPUS_PLAN_REFERENCE.image.source).toContain('示例')
    expect(CAMPUS_PLAN_REFERENCE.image.sourcePageUrl).toBeNull()
    const center = mapPixelToWorld(
      (CAMPUS_PLAN_REFERENCE.mapBounds.left + CAMPUS_PLAN_REFERENCE.mapBounds.right) / 2,
      (CAMPUS_PLAN_REFERENCE.mapBounds.top + CAMPUS_PLAN_REFERENCE.mapBounds.bottom) / 2,
    )
    expect(center.x).toBeCloseTo(0)
    expect(center.z).toBeCloseTo(0)
    expect(CAMPUS_PLAN_REFERENCE.worldDepth).toBeGreaterThan(80)
    expect(CAMPUS_PLAN_REFERENCE.worldDepth).toBeLessThan(100)
  })

  it('仓库仅保留最小示例建筑占位数据', () => {
    expect(CAMPUS_BUILDING_FOOTPRINTS.length).toBeGreaterThanOrEqual(2)
    expect(CAMPUS_BUILDING_FOOTPRINTS.length).toBeLessThanOrEqual(5)
    const ids = CAMPUS_BUILDING_FOOTPRINTS.map(item => item.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(CAMPUS_BUILDING_FOOTPRINTS.every(item => item.confidence === 'low')).toBe(true)
    for (const item of CAMPUS_BUILDING_FOOTPRINTS) {
      const [left, top, right, bottom] = item.rect
      expect(right).toBeGreaterThan(left)
      expect(bottom).toBeGreaterThan(top)
      expect(left).toBeGreaterThanOrEqual(CAMPUS_PLAN_REFERENCE.mapBounds.left)
      expect(top).toBeGreaterThanOrEqual(CAMPUS_PLAN_REFERENCE.mapBounds.top)
      expect(right).toBeLessThanOrEqual(CAMPUS_PLAN_REFERENCE.mapBounds.right)
      expect(bottom).toBeLessThanOrEqual(CAMPUS_PLAN_REFERENCE.mapBounds.bottom)
      const world = mapRectToWorld(item.rect)
      expect(world.width).toBeGreaterThan(0)
      expect(world.depth).toBeGreaterThan(0)
    }
  })

  it('示例水体保留可步行岛屿洞区，并将出生点放在示例陆地区域', () => {
    const exampleWater = CAMPUS_AREAS.find(area => area.id === 'example-water')
    expect(exampleWater?.holes).toHaveLength(1)
    expect(exampleWater.holes[0].length).toBeGreaterThanOrEqual(3)
    const [spawnX, spawnY] = CAMPUS_PLAYER_SPAWN_PIXEL
    expect(spawnX).toBeGreaterThan(CAMPUS_PLAN_REFERENCE.mapBounds.left)
    expect(spawnX).toBeLessThan(CAMPUS_PLAN_REFERENCE.mapBounds.right)
    expect(spawnY).toBeGreaterThan(CAMPUS_PLAN_REFERENCE.mapBounds.top)
    expect(spawnY).toBeLessThan(CAMPUS_PLAN_REFERENCE.mapBounds.bottom)
    expect(exampleWater.polygon.some(([x, y]) => Math.hypot(x - spawnX, y - spawnY) < 20)).toBe(false)
    expect(pointInCampusArea([spawnX, spawnY], exampleWater)).toBe(false)
    for (const field of CAMPUS_AREAS.filter(area => area.type === 'sports' && area.rect)) {
      const [left, top, right, bottom] = field.rect
      expect(spawnX > left && spawnX < right && spawnY > top && spawnY < bottom).toBe(false)
    }
  })

  it('建筑 footprint 包围盒兼容矩形与多边形数据', () => {
    expect(getCampusFootprintBounds({ rect: [10, 20, 40, 60] })).toEqual([10, 20, 40, 60])
    expect(getCampusFootprintBounds({ polygon: [[12, 8], [30, 10], [26, 35], [8, 24]] })).toEqual([8, 8, 30, 35])
    expect(getCampusFootprintBounds({ id: 'invalid' })).toBeNull()
  })

  it('建筑多边形可转换到世界空间且保留顶点顺序', () => {
    const polygon = [[153, 49], [200, 49], [190, 90], [153, 80]]
    const mapped = mapPolygonToWorld(polygon)
    expect(mapped).toHaveLength(4)
    expect(mapped[0]).toEqual(mapPixelToWorld(153, 49))
    expect(mapped[2]).toEqual(mapPixelToWorld(190, 90))
  })

  it('道路中心线和宽度可转换为统一的 Three.js 世界空间数据', () => {
    const road = CAMPUS_ROAD_CENTERLINES.find(item => item.id === 'example-main-road')
    const worldRoad = mapRoadToWorld(road)
    expect(worldRoad.id).toBe(road.id)
    expect(worldRoad.points).toEqual(mapPolylineToWorld(road.points))
    expect(worldRoad.points).toHaveLength(road.points.length)
    expect(worldRoad.width).toBeCloseTo(12 * (CAMPUS_PLAN_REFERENCE.worldWidth / 691))
    expect(mapRoadToWorld({ id: 'unknown-road', points: [[153, 49], [844, 466]] }).width).toBeCloseTo(12 * (CAMPUS_PLAN_REFERENCE.worldWidth / 691))
    expect(mapRoadToWorld(null)).toBeNull()
  })

  it('道路和水体控制点均位于校园底图范围内', () => {
    const { width, height } = CAMPUS_PLAN_REFERENCE.image
    for (const road of CAMPUS_ROAD_CENTERLINES) {
      expect(road.points.length).toBeGreaterThanOrEqual(2)
      for (const [x, y] of road.points) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(width)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(height)
      }
    }
    for (const area of CAMPUS_AREAS.filter(item => item.polygon)) {
      expect(area.polygon.length).toBeGreaterThanOrEqual(3)
      for (const [x, y] of area.polygon) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(width)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(height)
      }
    }
  })
  it('区域命中检测会排除示例水体内部的岛屿洞区', () => {
    const exampleWater = CAMPUS_AREAS.find(area => area.id === 'example-water')
    const islandPoint = [210, 120]
    const waterPoint = [185, 95]
    expect(pointInCampusPolygon(islandPoint, exampleWater.holes[0])).toBe(true)
    expect(pointInCampusArea(islandPoint, exampleWater)).toBe(false)
    expect(pointInCampusArea(waterPoint, exampleWater)).toBe(true)
  })

  it('检测角色圆形碰撞体与多边形边界的相交，而不只检测采样点是否在内部', () => {
    const footprint = [[10, 10], [30, 10], [30, 30], [10, 30]]
    expect(circleIntersectsCampusPolygon([8, 20], 2.1, footprint)).toBe(true)
    expect(circleIntersectsCampusPolygon([7, 20], 2.1, footprint)).toBe(false)
    expect(circleIntersectsCampusPolygon([20, 20], 1, footprint)).toBe(true)
    expect(circleIntersectsCampusPolygon([8, 20], -1, footprint)).toBe(false)
  })

  it('resolveCampusWorldTransform 默认沿用旧校园 150 宽换算，并支持参考数据集声明 1 世界单位 = 1 m', () => {
    const legacy = resolveCampusWorldTransform(null)
    expect(legacy.isMetricReference).toBe(false)
    expect(legacy.worldUnitsPerPixel).toBeCloseTo(CAMPUS_PLAN_REFERENCE.worldWidth / 691, 8)
    expect(legacy.worldWidth).toBeCloseTo(CAMPUS_PLAN_REFERENCE.worldWidth, 6)
    expect(legacy.worldDepth).toBeCloseTo(CAMPUS_PLAN_REFERENCE.worldDepth, 6)
    const legacyPoint = legacy.pixelToWorld(420, 315)
    expect(legacyPoint).toEqual(mapPixelToWorld(420, 315))
    expect(legacy.rectToWorld([153, 49, 844, 466]).width).toBeCloseTo(mapRectToWorld([153, 49, 844, 466]).width, 8)

    const scalePxPerMeter = 417 / 1010
    const metricCollection = {
      metadata: {
        bounds: { ...CAMPUS_PLAN_REFERENCE.mapBounds },
        coordinateTransform: {
          scalePxPerMeter,
          worldUnitsPerPixel: 1 / scalePxPerMeter,
          worldUnitsPerMeter: 1,
        },
      },
    }
    const metric = resolveCampusWorldTransform(metricCollection)
    expect(metric.isMetricReference).toBe(true)
    expect(metric.worldUnitsPerPixel).toBeCloseTo(1 / scalePxPerMeter, 8)
    expect(metric.worldDepth).toBeCloseTo(1010, 4)
    expect(metric.worldWidth).toBeCloseTo(691 / scalePxPerMeter, 2)
    // 100 px 差距对应 100 / pxPerMeter 米 = 同样数值的世界单位。
    const a = metric.pixelToWorld(300, 200)
    const b = metric.pixelToWorld(400, 200)
    expect(b.x - a.x).toBeCloseTo(100 / scalePxPerMeter, 6)
  })

})
