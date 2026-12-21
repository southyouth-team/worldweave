import { describe, expect, it, vi } from 'vitest'
import { CollisionWorld } from './CollisionWorld.js'
import { registerCampusSupportSurfaces } from './campusSupportSurfaces.js'

function createMesh(name, userData = {}, parent = null) {
  return { name, isMesh: true, geometry: {}, userData, parent, visible: true }
}

describe('registerCampusSupportSurfaces', () => {
  it('registers only explicitly walkable ground and road meshes', () => {
    const ground = createMesh('campus-ground', { supportsStanding: true, walkable: true })
    const road = createMesh('road-main', { supportsStanding: true, walkable: true })
    const water = createMesh('water', { supportsStanding: true, walkable: false })
    const decorative = createMesh('curb', {})
    const root = {
      updateWorldMatrix: vi.fn(),
      traverse(callback) { [ground, road, water, decorative].forEach(callback) },
    }
    const world = new CollisionWorld({ minX: -10, maxX: 10, minZ: -10, maxZ: 10 })

    expect(registerCampusSupportSurfaces(root, world)).toBe(2)
    expect(root.updateWorldMatrix).toHaveBeenCalledWith(true, true)
    expect(world.supportSurfaces).toHaveLength(1)
    expect(world.supportSurfaces[0]).toMatchObject({
      ownerId: 'campus:static-surfaces',
      surfaceId: 'campus:walkable-surfaces',
      supportsStanding: true,
      walkable: true,
      meshes: [ground, road],
    })
  })

  it('ignores hidden meshes and replaces the previous registration atomically', () => {
    const visible = createMesh('visible', { supportsStanding: true, walkable: true })
    const hidden = createMesh('hidden', { supportsStanding: true, walkable: true })
    hidden.visible = false
    const root = { traverse(callback) { [visible, hidden].forEach(callback) } }
    const world = new CollisionWorld({ minX: -10, maxX: 10, minZ: -10, maxZ: 10 })
    world.addSupportSurface({
      ownerId: 'campus:static-surfaces',
      surfaceId: 'old',
      supportsStanding: true,
      walkable: true,
      meshes: [hidden],
    })

    expect(registerCampusSupportSurfaces(root, world)).toBe(1)
    expect(world.supportSurfaces).toHaveLength(1)
    expect(world.supportSurfaces[0].meshes).toEqual([visible])
  })

  it('does not register a decorative root without explicit support declarations', () => {
    const root = { traverse(callback) { callback(createMesh('tree', {})) } }
    const world = new CollisionWorld({ minX: -10, maxX: 10, minZ: -10, maxZ: 10 })
    expect(registerCampusSupportSurfaces(root, world)).toBe(0)
    expect(world.supportSurfaces).toHaveLength(0)
  })
})
