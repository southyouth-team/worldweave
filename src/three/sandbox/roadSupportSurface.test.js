import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { createProceduralRoadModel, createPolylineRoadModel } from './proceduralRoadGenerator.js'
import { batchStaticModel } from './staticModelBatcher.js'
import { collectModelSupportSurfaces } from '../engine/modelSpatialRuntime.js'

describe('procedural road support surfaces', () => {
  it('registers the continuous deck of a built-in road without an AI spatial manifest', () => {
    const road = createProceduralRoadModel(THREE, {
      objectType: 'asphalt-road',
      length: 12,
      width: 4,
    })
    const deck = road.getObjectByName('asphalt-surface')

    expect(deck.userData).toMatchObject({
      supportsStanding: true,
      walkable: true,
      supportSurfaceId: 'procedural-road:surface',
    })
    expect(collectModelSupportSurfaces(road, 'road-1')).toEqual([
      expect.objectContaining({
        ownerId: 'road-1',
        surfaceId: 'procedural-road:surface',
        supportsStanding: true,
        walkable: true,
        meshes: [deck],
      }),
    ])
  })

  it('restores support metadata for previously saved procedural roads', () => {
    const road = createProceduralRoadModel(THREE, {
      objectType: 'asphalt-road',
      length: 12,
      width: 4,
    })
    const deck = road.getObjectByName('asphalt-surface')
    delete deck.userData.supportsStanding
    delete deck.userData.walkable
    delete deck.userData.supportSurfaceId

    const surfaces = collectModelSupportSurfaces(road, 'legacy-road')

    expect(deck.userData).toMatchObject({
      supportsStanding: true,
      walkable: true,
      supportSurfaceId: 'procedural-road:surface',
    })
    expect(surfaces.flatMap(item => item.meshes)).toContain(deck)
  })

  it('keeps the support deck attached when decorative meshes are statically batched', () => {
    const road = createProceduralRoadModel(THREE, {
      objectType: 'asphalt-road',
      length: 18,
      width: 5,
    })
    const deck = road.getObjectByName('asphalt-surface')

    batchStaticModel(road)

    expect(deck.parent).toBe(road)
    expect(collectModelSupportSurfaces(road, 'road-2').flatMap(item => item.meshes)).toContain(deck)
  })

  it('registers only the continuous surface strip on a polyline road', () => {
    const road = createPolylineRoadModel(THREE, {
      objectType: 'concrete-road',
      width: 4,
      points: [{ x: 0, z: 0, hw: 2 }, { x: 0, z: 12, hw: 2 }],
    })
    const surfaces = collectModelSupportSurfaces(road, 'road-3')
    const meshes = surfaces.flatMap(item => item.meshes)

    expect(meshes).toHaveLength(1)
    expect(meshes[0].name).toBe('concrete-road-polyline-surface')
    expect(meshes[0].userData.walkable).toBe(true)
  })

  it('restores support metadata for previously saved polyline roads', () => {
    const road = createPolylineRoadModel(THREE, {
      objectType: 'concrete-road',
      width: 4,
      points: [{ x: 0, z: 0, hw: 2 }, { x: 0, z: 12, hw: 2 }],
    })
    const deck = road.getObjectByName('concrete-road-polyline-surface')
    delete deck.userData.supportsStanding
    delete deck.userData.walkable
    delete deck.userData.supportSurfaceId

    const surfaces = collectModelSupportSurfaces(road, 'legacy-polyline-road')

    expect(deck.userData.walkable).toBe(true)
    expect(surfaces.flatMap(item => item.meshes)).toContain(deck)
  })

  it('does not promote untagged road decoration to support geometry', () => {
    const road = createProceduralRoadModel(THREE, {
      objectType: 'asphalt-road',
      length: 12,
      width: 4,
    })
    const surfaces = collectModelSupportSurfaces(road, 'road-4')
    const meshes = surfaces.flatMap(item => item.meshes)

    expect(meshes.map(mesh => mesh.name)).toEqual(['asphalt-surface'])
    expect(meshes.some(mesh => mesh.name.includes('center-yellow'))).toBe(false)
  })
})
