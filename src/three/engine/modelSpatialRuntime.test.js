import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { collectModelMovementObstacles, collectModelDeclaredMeshColliders, collectModelTraversalTrimeshes, refreshModelPhysicsRegistration, refreshModelSpatialRegistration } from './modelSpatialRuntime.js'
import { CollisionWorld } from '../physics/CollisionWorld.js'
import { applyWorldStateBindings } from './worldStateRuntime.js'

describe('collectModelMovementObstacles', () => {
  it('converts a declared part-local box collider into world-space bounds', () => {
    const root = new THREE.Group()
    root.position.set(10, 0, 5)
    const wall = new THREE.Group()
    wall.userData.componentId = 'wall-a'
    root.add(wall)
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      parameters: [],
      capabilities: { spatial: { colliders: [{
        id: 'wall-collider', targetPartId: 'wall-a', shape: 'box',
        center: { x: 0, y: 1, z: 0 }, size: { x: 4, y: 2, z: 0.4 },
      }] } },
    }
    const result = collectModelMovementObstacles(THREE, root, 'sandbox_1')
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      ownerId: 'sandbox_1', minX: 8, maxX: 12, minZ: 4.8, maxZ: 5.2,
    })
  })

  it('ignores disabled, non-blocking, missing-part and elevated colliders', () => {
    const root = new THREE.Group()
    const part = new THREE.Group()
    part.userData.componentId = 'part'
    part.position.y = 4
    root.add(part)
    root.userData.proceduralModelCapabilityManifest = {
      version: 1, parameters: [], capabilities: { spatial: { colliders: [
        { targetPartId: 'part', shape: 'box', size: { x: 1, y: 1, z: 1 } },
        { targetPartId: 'missing', shape: 'box', size: { x: 1, y: 1, z: 1 } },
        { targetPartId: 'part', shape: 'box', blocksMovement: false, size: { x: 1, y: 1, z: 1 } },
        { targetPartId: 'part', shape: 'box', enabled: false, size: { x: 1, y: 1, z: 1 } },
      ] } },
    }
    expect(collectModelMovementObstacles(THREE, root, 'sandbox_2')).toEqual([])
  })

  it('applies a part-scoped user override without changing the model manifest', () => {
    const root = new THREE.Group()
    const wall = new THREE.Group()
    wall.userData.componentId = 'wall-a'
    root.add(wall)
    root.userData.proceduralModelCapabilityManifest = {
      version: 1, capabilities: { spatial: { colliders: [{
        id: 'wall-a-collider', targetPartId: 'wall-a', shape: 'box',
        size: { x: 2, y: 2, z: 0.3 },
      }] } },
    }
    root.userData.proceduralModelCapabilityControlDocument = {
      version: 1, inference: { proposals: [] }, diagnostics: [],
      overrides: [{
        capabilityId: 'spatial.collider.wall-a-collider.blocksMovement',
        scope: { targetType: 'part', targetId: 'wall-a' },
        action: 'set', value: { blocksMovement: false },
      }],
    }
    expect(collectModelMovementObstacles(THREE, root, 'sandbox_override')).toEqual([])
    expect(root.userData.proceduralModelCapabilityManifest.capabilities.spatial.colliders[0].blocksMovement).toBeUndefined()
  })

  it('keeps overrides isolated to the targeted part and can explicitly enable blocking', () => {
    const root = new THREE.Group()
    for (const id of ['wall-a', 'wall-b']) {
      const part = new THREE.Group()
      part.userData.componentId = id
      root.add(part)
    }
    root.userData.proceduralModelCapabilityManifest = {
      version: 1, capabilities: { spatial: { colliders: ['wall-a', 'wall-b'].map(id => ({
        id: id + '-collider', targetPartId: id, shape: 'box',
        blocksMovement: false, size: { x: 2, y: 2, z: 0.3 },
      })) } },
    }
    root.userData.proceduralModelCapabilityControlDocument = {
      version: 1, inference: { proposals: [] }, diagnostics: [],
      overrides: [{
        capabilityId: 'spatial.collider.wall-a-collider.blocksMovement',
        scope: { targetType: 'part', targetId: 'wall-a' },
        action: 'set', value: { blocksMovement: true },
      }],
    }
    const result = collectModelMovementObstacles(THREE, root, 'sandbox_scope')
    expect(result).toHaveLength(1)
    expect(result[0].ownerId).toBe('sandbox_scope')
  })

  it('keeps an open hinged door solid and rotates its Rapier box with the door part', () => {
    const root = new THREE.Group()
    const door = new THREE.Group()
    door.userData.componentId = 'door-panel'
    door.userData.stateBinding = {
      key: 'doorOpen', property: 'rotationY', enabledValue: -Math.PI / 2, disabledValue: 0,
    }
    root.add(door)
    root.userData.worldState = { doorOpen: false }
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      capabilities: { spatial: { colliders: [{
        id: 'door-leaf-collider', targetPartId: 'door-panel', shape: 'box',
        size: { x: 0.9, y: 2, z: 0.12 }, blocksMovement: true,
      }] } },
    }

    applyWorldStateBindings(root, root.userData.worldState)
    const closed = collectModelMovementObstacles(THREE, root, 'door-model')
    expect(closed).toHaveLength(1)
    expect(Math.abs(closed[0].physicsBox.rotation.y)).toBeCloseTo(0)

    root.userData.worldState = { doorOpen: true }
    applyWorldStateBindings(root, root.userData.worldState)
    const opened = collectModelMovementObstacles(THREE, root, 'door-model')
    expect(opened).toHaveLength(1)
    expect(Math.abs(opened[0].physicsBox.rotation.y)).toBeCloseTo(Math.SQRT1_2)
    expect(opened[0].physicsBox.halfExtents.x).toBeCloseTo(0.45)
    expect(opened[0].physicsBox.halfExtents.z).toBeCloseTo(0.06)
  })

  it('lets an explicit user collider override take precedence over door state', () => {
    const root = new THREE.Group()
    const door = new THREE.Group()
    door.userData.componentId = 'door-panel'
    door.userData.stateBinding = {
      key: 'doorOpen', property: 'rotationY', enabledValue: -Math.PI / 2, disabledValue: 0,
    }
    root.add(door)
    root.userData.worldState = { doorOpen: true }
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      capabilities: { spatial: { colliders: [{
        id: 'door-leaf-collider', targetPartId: 'door-panel', shape: 'box',
        size: { x: 0.9, y: 2, z: 0.12 }, blocksMovement: true,
        stateCondition: { key: 'doorOpen', equals: false, defaultValue: false },
      }] } },
    }
    root.userData.proceduralModelCapabilityControlDocument = {
      version: 1, inference: { proposals: [] }, diagnostics: [],
      overrides: [{
        capabilityId: 'spatial.collider.door-leaf-collider.blocksMovement',
        scope: { targetType: 'part', targetId: 'door-panel' },
        action: 'set', value: { blocksMovement: true },
      }],
    }

    expect(collectModelMovementObstacles(THREE, root, 'door-override')).toHaveLength(1)
  })

  it('lets a dynamic model parameter control a bound spatial collider', () => {
    const root = new THREE.Group()
    const wall = new THREE.Group()
    wall.userData.componentId = 'wall-panel'
    root.add(wall)
    const capabilityId = 'spatial.collider.wall-panel-collider.blocksMovement'
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      parameters: [{
        id: 'wallBlocksPlayer',
        label: '墙体阻挡玩家',
        type: 'boolean',
        default: true,
        bindings: [{ capabilityId, property: 'blocksMovement' }],
      }],
      capabilities: { spatial: { colliders: [{
        id: 'wall-panel-collider', targetPartId: 'wall-panel', shape: 'box',
        size: { x: 2, y: 2, z: 0.25 }, blocksMovement: true,
      }] } },
    }
    root.userData.proceduralModelParameterValues = { wallBlocksPlayer: true }

    expect(collectModelMovementObstacles(THREE, root, 'parameter-bound')).toHaveLength(1)
    root.userData.proceduralModelParameterValues.wallBlocksPlayer = false
    expect(collectModelMovementObstacles(THREE, root, 'parameter-bound')).toEqual([])
  })

  it('keeps explicit user capability overrides above parameter bindings', () => {
    const root = new THREE.Group()
    const wall = new THREE.Group()
    wall.userData.componentId = 'wall-panel'
    root.add(wall)
    const capabilityId = 'spatial.collider.wall-panel-collider.blocksMovement'
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      parameters: [{
        id: 'wallBlocksPlayer', type: 'boolean', default: false,
        bindings: [{ capabilityId, property: 'blocksMovement' }],
      }],
      capabilities: { spatial: { colliders: [{
        id: 'wall-panel-collider', targetPartId: 'wall-panel', shape: 'box',
        size: { x: 2, y: 2, z: 0.25 }, blocksMovement: false,
      }] } },
    }
    root.userData.proceduralModelParameterValues = { wallBlocksPlayer: false }
    root.userData.proceduralModelCapabilityControlDocument = {
      version: 1, inference: { proposals: [] }, diagnostics: [],
      overrides: [{
        capabilityId,
        scope: { targetType: 'part', targetId: 'wall-panel' },
        action: 'set',
        value: { blocksMovement: true },
      }],
    }

    expect(collectModelMovementObstacles(THREE, root, 'parameter-priority')).toHaveLength(1)
  })

  it('keeps models without spatial declarations non-blocking', () => {
    const root = new THREE.Group()
    expect(collectModelMovementObstacles(THREE, root, 'sandbox_3')).toEqual([])
  })
})


describe('refreshModelPhysicsRegistration', () => {
  it('passes the rotated part transform to Rapier for box colliders', () => {
    const root = new THREE.Group()
    root.userData.sandboxModelId = 'hinged-door'
    const door = new THREE.Group()
    door.userData.componentId = 'door-panel'
    door.rotation.y = Math.PI / 2
    root.add(door)
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      capabilities: { spatial: { colliders: [{
        id: 'door-leaf', targetPartId: 'door-panel', shape: 'box',
        size: { x: 0.9, y: 2, z: 0.12 },
      }] } },
    }
    const created = []
    const physicsRuntime = {
      removeOwner() {},
      createStaticBox(options) { created.push(options) },
      createStaticTrimesh() { throw new Error('unexpected trimesh') },
    }

    refreshModelPhysicsRegistration(THREE, root, physicsRuntime)

    expect(created).toHaveLength(1)
    expect(Math.abs(created[0].rotation.y)).toBeCloseTo(Math.SQRT1_2)
    expect(created[0].halfExtents.x).toBeCloseTo(0.45)
    expect(created[0].halfExtents.z).toBeCloseTo(0.06)
  })
})


describe('collectModelDeclaredMeshColliders', () => {
  it('compiles only explicitly declared static Mesh parts with full world transforms', () => {
    const model = new THREE.Group()
    model.position.set(10, 2, -3)
    const wall = new THREE.Group()
    wall.userData.componentId = 'wall-shell'
    wall.position.set(1, 0, 0)
    const left = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.2), new THREE.MeshBasicMaterial())
    left.position.x = -0.75
    const right = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.2), new THREE.MeshBasicMaterial())
    right.position.x = 0.75
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, 0.05), new THREE.MeshBasicMaterial({ transparent: true }))
    glass.userData.collisionMode = 'none'
    glass.position.y = 0.5
    wall.add(left, right, glass)
    model.add(wall)
    model.userData.proceduralModelCapabilityManifest = {
      capabilities: { spatial: { colliders: [
        { id: 'wall-shell-mesh', targetPartId: 'wall-shell', shape: 'mesh' },
      ] } },
    }

    const result = collectModelDeclaredMeshColliders(THREE, model, 'mesh-instance')
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      ownerId: 'mesh-instance',
      colliderId: 'wall-shell-mesh',
      targetPartId: 'wall-shell',
    })
    expect(result[0].indices.length).toBe(72)
    const xs = []
    for (let i = 0; i < result[0].vertices.length; i += 3) xs.push(result[0].vertices[i])
    expect(Math.min(...xs)).toBeCloseTo(9.75)
    expect(Math.max(...xs)).toBeCloseTo(12.25)
    expect(result[0].vertices).not.toContain(10.5)
  })

  it('does not compile undeclared, disabled, non-blocking, duplicate-id or empty Mesh parts', () => {
    const model = new THREE.Group()
    const wall = new THREE.Group()
    wall.userData.componentId = 'wall'
    wall.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()))
    const disabled = new THREE.Group()
    disabled.userData.componentId = 'disabled'
    disabled.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()))
    const empty = new THREE.Group()
    empty.userData.componentId = 'empty'
    const duplicate = new THREE.Group()
    duplicate.userData.componentId = 'duplicate'
    duplicate.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()))
    const duplicateAgain = new THREE.Group()
    duplicateAgain.userData.componentId = 'duplicate'
    duplicateAgain.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()))
    model.add(wall, disabled, empty, duplicate, duplicateAgain)
    model.userData.proceduralModelCapabilityManifest = {
      capabilities: { spatial: { colliders: [
        { id: 'wall', targetPartId: 'wall', shape: 'mesh', enabled: false },
        { id: 'disabled', targetPartId: 'disabled', shape: 'mesh', blocksMovement: false },
        { id: 'empty', targetPartId: 'empty', shape: 'mesh' },
        { id: 'duplicate', targetPartId: 'duplicate', shape: 'mesh' },
        { id: 'undeclared-shape', targetPartId: 'wall', shape: 'convex' },
      ] } },
    }
    expect(collectModelDeclaredMeshColliders(THREE, model, 'mesh-instance')).toEqual([])
  })

  it('honors state-conditioned mesh blockers', () => {
    const model = new THREE.Group()
    const door = new THREE.Group()
    door.userData.componentId = 'door'
    door.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.1), new THREE.MeshBasicMaterial()))
    model.add(door)
    model.userData.proceduralModelCapabilityManifest = {
      capabilities: { spatial: { colliders: [{
        id: 'door-leaf', targetPartId: 'door', shape: 'mesh',
        stateCondition: { key: 'doorOpen', equals: false, defaultValue: false },
      }] } },
    }
    expect(collectModelDeclaredMeshColliders(THREE, model, 'door-instance')).toHaveLength(1)
    model.userData.worldState = { doorOpen: true }
    expect(collectModelDeclaredMeshColliders(THREE, model, 'door-instance')).toEqual([])
  })
})


describe('collectModelSupportSurfaces', () => {
  it('registers real mesh geometry as a standing and walkable surface', async () => {
    const { collectModelSupportSurfaces } = await import('./modelSpatialRuntime.js')
    const root = new THREE.Group()
    const platform = new THREE.Group()
    platform.userData.componentId = 'platform-top'
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4), new THREE.MeshBasicMaterial())
    platform.add(mesh)
    root.add(platform)
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      capabilities: { spatial: { surfaces: [{
        id: 'platform-surface', targetPartId: 'platform-top', shape: 'mesh',
        supportsStanding: true, walkable: true,
      }] } },
    }
    const result = collectModelSupportSurfaces(root, 'sandbox_platform')
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      ownerId: 'sandbox_platform', surfaceId: 'platform-surface',
      targetPartId: 'platform-top', supportsStanding: true, walkable: true,
    })
    expect(result[0].meshes).toEqual([mesh])
  })

  it('ignores disabled, unresolved, empty and unsupported declarations', async () => {
    const { collectModelSupportSurfaces } = await import('./modelSpatialRuntime.js')
    const root = new THREE.Group()
    const group = new THREE.Group()
    group.userData.componentId = 'empty-part'
    root.add(group)
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      capabilities: { spatial: { surfaces: [
        { id: 'disabled', targetPartId: 'empty-part', shape: 'mesh', enabled: false, walkable: true },
        { id: 'unresolved', targetPartId: 'missing', shape: 'mesh', walkable: true },
        { id: 'no-geometry', targetPartId: 'empty-part', shape: 'mesh', walkable: true },
        { id: 'not-surface', targetPartId: 'empty-part', shape: 'mesh' },
        { id: 'unsupported-shape', targetPartId: 'empty-part', shape: 'box', walkable: true },
      ] } },
    }
    expect(collectModelSupportSurfaces(root, 'sandbox_invalid')).toEqual([])
  })

  it('resolves descendant meshes through a stable component group ID', async () => {
    const { collectModelSupportSurfaces } = await import('./modelSpatialRuntime.js')
    const root = new THREE.Group()
    const stairs = new THREE.Group()
    stairs.userData.componentId = 'traversal-part'
    const steps = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 4), new THREE.MeshBasicMaterial())
    stairs.add(steps)
    root.add(stairs)
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      capabilities: { spatial: { surfaces: [{
        id: 'stair-traversal', targetPartId: 'traversal-part', shape: 'mesh',
        supportsStanding: true, walkable: true,
      }] } },
    }
    expect(collectModelSupportSurfaces(root, 'sandbox_stairs')[0].meshes).toEqual([steps])
  })
})


describe('refreshModelSpatialRegistration', () => {
  function createSpatialModel(id = 'instance-a') {
    const root = new THREE.Group()
    root.userData.sandboxModelId = id
    const wall = new THREE.Group()
    wall.userData.componentId = 'wall-v1'
    root.add(wall)
    const floor = new THREE.Group()
    floor.userData.componentId = 'floor-v1'
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4), new THREE.MeshBasicMaterial())
    floor.add(mesh)
    root.add(floor)
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      capabilities: { spatial: {
        colliders: [{ id: 'wall-v1-collider', targetPartId: 'wall-v1', shape: 'box', center: { x: 0, y: 1, z: 0 }, size: { x: 2, y: 2, z: 0.3 } }],
        surfaces: [{ id: 'floor-v1-surface', targetPartId: 'floor-v1', shape: 'mesh', supportsStanding: true, walkable: true }],
      } },
    }
    return { root, mesh }
  }

  it('rebuilds live obstacles and support mesh handles from the replacement manifest', () => {
    const collisionWorld = new CollisionWorld({ minX: -20, maxX: 20, minZ: -20, maxZ: 20 })
    const { root, mesh: oldMesh } = createSpatialModel()
    expect(refreshModelSpatialRegistration(THREE, root, collisionWorld)).toBe(1)
    expect(collisionWorld.obstacles).toHaveLength(1)
    expect(collisionWorld.supportSurfaces).toHaveLength(1)
    expect(collisionWorld.supportSurfaces[0].meshes).toEqual([oldMesh])

    const oldWall = root.children.find(part => part.userData.componentId === 'wall-v1')
    const oldFloor = root.children.find(part => part.userData.componentId === 'floor-v1')
    root.remove(oldWall, oldFloor)
    const newWall = new THREE.Group()
    newWall.userData.componentId = 'wall-v2'
    root.add(newWall)
    const newFloor = new THREE.Group()
    newFloor.userData.componentId = 'floor-v2'
    const newMesh = new THREE.Mesh(new THREE.BoxGeometry(6, 0.2, 6), new THREE.MeshBasicMaterial())
    newFloor.add(newMesh)
    root.add(newFloor)
    root.userData.proceduralModelCapabilityManifest.capabilities.spatial = {
      colliders: [{ id: 'wall-v2-collider', targetPartId: 'wall-v2', shape: 'box', center: { x: 3, y: 1, z: 0 }, size: { x: 2, y: 2, z: 0.3 } }],
      surfaces: [{ id: 'floor-v2-surface', targetPartId: 'floor-v2', shape: 'mesh', supportsStanding: true, walkable: true }],
    }

    expect(refreshModelSpatialRegistration(THREE, root, collisionWorld)).toBe(1)
    expect(collisionWorld.obstacles).toHaveLength(1)
    expect(collisionWorld.obstacles[0]).toMatchObject({ ownerId: 'instance-a', minX: 2, maxX: 4 })
    expect(collisionWorld.supportSurfaces).toHaveLength(1)
    expect(collisionWorld.supportSurfaces[0]).toMatchObject({
      ownerId: 'instance-a', surfaceId: 'floor-v2-surface', targetPartId: 'floor-v2',
    })
    expect(collisionWorld.supportSurfaces[0].meshes).toEqual([newMesh])
    expect(collisionWorld.supportSurfaces[0].meshes).not.toContain(oldMesh)
  })

  it('removes prior registrations when the replacement no longer declares spatial capabilities', () => {
    const collisionWorld = new CollisionWorld({ minX: -20, maxX: 20, minZ: -20, maxZ: 20 })
    const { root } = createSpatialModel()
    refreshModelSpatialRegistration(THREE, root, collisionWorld)
    root.userData.proceduralModelCapabilityManifest.capabilities.spatial = {}
    expect(refreshModelSpatialRegistration(THREE, root, collisionWorld)).toBe(0)
    expect(collisionWorld.obstacles).toEqual([])
    expect(collisionWorld.supportSurfaces).toEqual([])
  })

  it('registers model polygonColliders in world space and removes them by owner', () => {
    const collisionWorld = new CollisionWorld({ minX: -60, maxX: 60, minZ: -60, maxZ: 60 })
    const root = new THREE.Group()
    root.position.set(10, 0, 5)
    root.userData.sandboxModelId = 'water-a'
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      capabilities: { spatial: {
        colliders: [],
        polygonColliders: [{
          id: 'lake-collider',
          polygon: [{ x: -4, z: -3 }, { x: 4, z: -3 }, { x: 4, z: 3 }, { x: -4, z: 3 }],
          holes: [[{ x: -1, z: -1 }, { x: 1, z: -1 }, { x: 1, z: 1 }, { x: -1, z: 1 }]],
        }],
      } },
    }
    expect(refreshModelSpatialRegistration(THREE, root, collisionWorld)).toBe(1)
    expect(collisionWorld.obstacles).toHaveLength(1)
    expect(collisionWorld.obstacles[0]).toMatchObject({
      ownerId: 'water-a', minX: 6, maxX: 14, minZ: 2, maxZ: 8,
    })
    expect(collisionWorld.obstacles[0].holes).toHaveLength(1)
    expect(collisionWorld.isBlocked(11, 5)).toBe(true)
    expect(collisionWorld.isBlocked(10, 5)).toBe(false)

    // 移动模型后多边形随矩阵更新，旧位置不再阻挡。
    root.position.set(30, 0, 20)
    expect(refreshModelSpatialRegistration(THREE, root, collisionWorld)).toBe(1)
    expect(collisionWorld.obstacles).toHaveLength(1)
    expect(collisionWorld.obstacles[0]).toMatchObject({ minX: 26, maxX: 34, minZ: 17, maxZ: 23 })
    expect(collisionWorld.isBlocked(11, 5)).toBe(false)
    expect(collisionWorld.isBlocked(31, 20)).toBe(true)

    root.userData.proceduralModelCapabilityManifest.capabilities.spatial = {}
    expect(refreshModelSpatialRegistration(THREE, root, collisionWorld)).toBe(0)
    expect(collisionWorld.obstacles).toEqual([])
  })

  it('updates world matrices before rebuilding transformed collider bounds', () => {
    const collisionWorld = new CollisionWorld({ minX: -20, maxX: 20, minZ: -20, maxZ: 20 })
    const { root } = createSpatialModel()
    root.position.set(10, 0, 5)
    refreshModelSpatialRegistration(THREE, root, collisionWorld)
    expect(collisionWorld.obstacles[0]).toMatchObject({ minX: 9, maxX: 11, minZ: 4.85, maxZ: 5.15 })
  })
})


describe('spatial registration persistence', () => {
  it('restores the same collider, support surface and user override from Object3D JSON', () => {
    const collisionWorld = new CollisionWorld({ minX: -20, maxX: 20, minZ: -20, maxZ: 20 })
    const root = new THREE.Group()
    root.userData.sandboxModelId = 'persisted-instance'
    const door = new THREE.Group()
    door.userData.componentId = 'door-leaf'
    root.add(door)
    const wall = new THREE.Group()
    wall.userData.componentId = 'wall-main'
    root.add(wall)
    const floor = new THREE.Group()
    floor.userData.componentId = 'floor-main'
    const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 8), new THREE.MeshBasicMaterial())
    floor.add(floorMesh)
    root.add(floor)
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      capabilities: { spatial: {
        colliders: [
          { id: 'door-leaf', targetPartId: 'door-leaf', shape: 'box', center: { x: 0, y: 1, z: 0 }, size: { x: 1, y: 2, z: 0.2 } },
          { id: 'wall-main', targetPartId: 'wall-main', shape: 'box', center: { x: 2, y: 1, z: 0 }, size: { x: 1, y: 2, z: 0.2 } },
        ],
        surfaces: [{ id: 'floor-main-surface', targetPartId: 'floor-main', shape: 'mesh', supportsStanding: true, walkable: true }],
      } },
    }
    root.userData.proceduralModelCapabilityControlDocument = {
      version: 1,
      inference: { proposals: [] },
      overrides: [{
        capabilityId: 'spatial.collider.door-leaf.blocksMovement',
        scope: { targetType: 'part', targetId: 'door-leaf' },
        action: 'set',
        value: { blocksMovement: false },
      }],
      diagnostics: [],
    }

    refreshModelSpatialRegistration(THREE, root, collisionWorld)
    expect(collisionWorld.obstacles).toHaveLength(1)
    expect(collisionWorld.obstacles[0]).toMatchObject({ minX: 1.5, maxX: 2.5 })
    expect(collisionWorld.supportSurfaces).toHaveLength(1)

    const restored = new THREE.ObjectLoader().parse(root.toJSON())
    let restoredFloor = null
    restored.traverse(object => {
      if (object.userData?.componentId === 'floor-main') restoredFloor = object
    })
    expect(restoredFloor).toBeTruthy()
    const restoredFloorMesh = restoredFloor.children[0]
    const restoredWorld = new CollisionWorld({ minX: -20, maxX: 20, minZ: -20, maxZ: 20 })
    expect(refreshModelSpatialRegistration(THREE, restored, restoredWorld)).toBe(1)
    expect(restoredWorld.obstacles).toHaveLength(1)
    expect(restoredWorld.obstacles[0]).toMatchObject({ minX: 1.5, maxX: 2.5 })
    expect(restoredWorld.supportSurfaces).toHaveLength(1)
    expect(restoredWorld.supportSurfaces[0]).toMatchObject({
      ownerId: 'persisted-instance',
      surfaceId: 'floor-main-surface',
      targetPartId: 'floor-main',
      supportsStanding: true,
      walkable: true,
    })
    expect(restoredWorld.supportSurfaces[0].meshes).toEqual([restoredFloorMesh])
    expect(restoredWorld.supportSurfaces[0].meshes).not.toContain(floorMesh)
    expect(restored.userData.proceduralModelCapabilityControlDocument.overrides).toEqual(
      root.userData.proceduralModelCapabilityControlDocument.overrides,
    )
  })
})


describe('refreshModelPhysicsRegistration', () => {
  function createPhysicsModel() {
    const root = new THREE.Group()
    root.userData.sandboxModelId = 'physics-model'
    const upperWall = new THREE.Group()
    upperWall.userData.componentId = 'upper-wall'
    upperWall.position.y = 4
    root.add(upperWall)
    const door = new THREE.Group()
    door.userData.componentId = 'door-panel'
    door.userData.stateBinding = { key: 'doorOpen', property: 'rotationY' }
    root.add(door)
    root.userData.worldState = { doorOpen: false }
    root.userData.proceduralModelCapabilityManifest = {
      version: 1,
      parameters: [],
      capabilities: { spatial: { colliders: [
        { id: 'upper-wall-box', targetPartId: 'upper-wall', shape: 'box', center: { x: 0, y: 0, z: 0 }, size: { x: 4, y: 2, z: 0.4 } },
        { id: 'door-box', targetPartId: 'door-panel', shape: 'box', center: { x: 0, y: 1, z: 0 }, size: { x: 1, y: 2, z: 0.15 }, stateCondition: { key: 'doorOpen', equals: false, defaultValue: false } },
      ] } },
    }
    return root
  }

  it('attaches a collision completeness report before registering model physics', () => {
    const model = createPhysicsModel()
    const calls = []
    const runtime = {
      removeOwner: id => calls.push({ type: 'remove', id }),
      createStaticBox: options => calls.push({ type: 'box', options }),
    }
    refreshModelPhysicsRegistration(THREE, model, runtime)
    expect(model.userData.proceduralModelCollisionAnalysis).toMatchObject({
      status: 'needs-review',
      canRegisterDeclaredColliders: true,
      summary: { blockingIssueCount: 0 },
    })
    expect(model.userData.proceduralModelCollisionAnalysis.issues)
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'collision.policy.unclassified', severity: 'warning' }),
      ]))
  })

  it('registers full-height Rapier boxes, including elevated colliders', () => {
    const model = createPhysicsModel()
    model.position.set(10, 0, 5)
    const calls = []
    const runtime = {
      removeOwner: id => calls.push({ type: 'remove', id }),
      createStaticBox: options => calls.push({ type: 'create', options }),
    }
    expect(refreshModelPhysicsRegistration(THREE, model, runtime)).toBe(2)
    const boxes = calls.filter(item => item.type === 'create').map(item => item.options)
    expect(boxes).toHaveLength(2)
    expect(boxes[0]).toMatchObject({
      ownerId: 'physics-model',
      translation: { x: 10, y: 4, z: 5 },
    })
    expect(boxes[0].halfExtents.x).toBeCloseTo(2)
    expect(boxes[0].halfExtents.y).toBeCloseTo(1)
    expect(boxes[0].halfExtents.z).toBeCloseTo(0.2)
  })

  it('compiles declared stair Mesh geometry into world-space triangle buffers', () => {
    const model = new THREE.Group()
    const stairs = new THREE.Group()
    stairs.userData.componentId = 'stairs-main'
    stairs.position.set(3, 1, 2)
    stairs.add(new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 1), new THREE.MeshBasicMaterial()))
    model.add(stairs)
    model.userData.proceduralModelCapabilityManifest = {
      capabilities: { spatial: {
        traversability: { stairs: [{ id: 'main-stairs', targetPartId: 'stairs-main' }] },
        colliders: [{ id: 'stairs-box', targetPartId: 'stairs-main', shape: 'box', size: { x: 2, y: 0.2, z: 1 } }],
      } },
    }
    const result = collectModelTraversalTrimeshes(THREE, model, 'stairs-instance')
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      ownerId: 'stairs-instance', surfaceId: 'main-stairs',
      targetPartId: 'stairs-main', type: 'stairs',
    })
    expect(result[0].vertices.length).toBeGreaterThanOrEqual(9)
    expect(result[0].indices.length).toBeGreaterThanOrEqual(3)
    expect(result[0].vertices[0]).toBeCloseTo(4)
    expect(result[0].vertices[1]).toBeCloseTo(1.1)
  })

  it('registers stair geometry as a Rapier trimesh instead of an overlapping box', () => {
    const model = new THREE.Group()
    model.userData.sandboxModelId = 'stairs-instance'
    const stairs = new THREE.Group()
    stairs.userData.componentId = 'stairs-main'
    stairs.add(new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 1), new THREE.MeshBasicMaterial()))
    model.add(stairs)
    model.userData.proceduralModelCapabilityManifest = {
      capabilities: { spatial: {
        traversability: { stairs: [{ id: 'main-stairs', targetPartId: 'stairs-main' }] },
        colliders: [{ id: 'stairs-box', targetPartId: 'stairs-main', shape: 'box', size: { x: 2, y: 0.2, z: 1 } }],
      } },
    }
    const calls = []
    const runtime = {
      removeOwner: id => calls.push({ type: 'remove', id }),
      createStaticBox: options => calls.push({ type: 'box', options }),
      createStaticTrimesh: options => calls.push({ type: 'trimesh', options }),
    }
    expect(refreshModelPhysicsRegistration(THREE, model, runtime)).toBe(1)
    expect(calls.filter(item => item.type === 'trimesh')).toHaveLength(1)
    expect(calls.filter(item => item.type === 'box')).toHaveLength(0)
  })


  it('registers declared mesh colliders as Rapier trimeshes and replaces same-part boxes', () => {
    const model = new THREE.Group()
    model.userData.sandboxModelId = 'mesh-instance'
    const shell = new THREE.Group()
    shell.userData.componentId = 'building-shell'
    shell.add(new THREE.Mesh(new THREE.BoxGeometry(4, 3, 0.3), new THREE.MeshBasicMaterial()))
    model.add(shell)
    model.userData.proceduralModelCapabilityManifest = {
      capabilities: { spatial: { colliders: [
        { id: 'shell-mesh', targetPartId: 'building-shell', shape: 'mesh' },
        { id: 'shell-box', targetPartId: 'building-shell', shape: 'box', size: { x: 4, y: 3, z: 0.3 } },
      ] } },
    }
    const calls = []
    const runtime = {
      removeOwner: id => calls.push({ type: 'remove', id }),
      createStaticBox: options => calls.push({ type: 'box', options }),
      createStaticTrimesh: options => calls.push({ type: 'trimesh', options }),
    }

    expect(refreshModelPhysicsRegistration(THREE, model, runtime)).toBe(1)
    expect(calls.filter(item => item.type === 'trimesh')).toHaveLength(1)
    expect(calls.filter(item => item.type === 'box')).toHaveLength(0)
    expect(calls.find(item => item.type === 'trimesh').options.id).toBe('mesh-instance:manifest-trimesh:shell-mesh')

    expect(refreshModelPhysicsRegistration(THREE, model, runtime)).toBe(1)
    expect(calls.filter(item => item.type === 'remove')).toHaveLength(2)
    expect(calls.filter(item => item.type === 'trimesh')).toHaveLength(2)
  })

  it('registers declared walkable support surfaces as Rapier trimeshes', () => {
    const model = new THREE.Group()
    model.userData.sandboxModelId = 'walkable-surface-instance'
    const floor = new THREE.Group()
    floor.userData.componentId = 'floor-main'
    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial())
    floorMesh.rotation.x = -Math.PI / 2
    floor.add(floorMesh)
    model.add(floor)
    model.userData.proceduralModelCapabilityManifest = {
      capabilities: { spatial: {
        surfaces: [{
          id: 'floor-main-support',
          targetPartId: 'floor-main',
          shape: 'mesh',
          supportsStanding: true,
          walkable: true,
        }],
      } },
    }
    const calls = []
    const runtime = {
      removeOwner: id => calls.push({ type: 'remove', id }),
      createStaticBox: options => calls.push({ type: 'box', options }),
      createStaticTrimesh: options => calls.push({ type: 'trimesh', options }),
    }

    expect(refreshModelPhysicsRegistration(THREE, model, runtime)).toBe(1)
    const registered = calls.find(item => item.type === 'trimesh')
    expect(registered).toBeTruthy()
    expect(registered.options.id).toBe('walkable-surface-instance:manifest-trimesh:floor-main-support')
    expect(registered.options.vertices.length).toBeGreaterThanOrEqual(9)
    expect(registered.options.indices.length).toBeGreaterThanOrEqual(3)
    expect(calls.filter(item => item.type === 'box')).toHaveLength(0)
  })

  it('keeps a hinged door leaf collidable and rotates its Rapier collider with the open door', () => {
    const model = createPhysicsModel()
    const calls = []
    const runtime = {
      removeOwner: id => calls.push({ type: 'remove', id }),
      createStaticBox: options => calls.push({ type: 'create', options }),
    }
    expect(refreshModelPhysicsRegistration(THREE, model, runtime)).toBe(2)
    const closedDoor = calls.filter(item => item.type === 'create').find(item => item.options.id.includes('door-box'))
    expect(closedDoor).toBeTruthy()
    expect(closedDoor.options.rotation.y).toBeCloseTo(0)

    const door = model.children.find(item => item.userData.componentId === 'door-panel')
    door.rotation.y = -Math.PI / 2
    model.userData.worldState.doorOpen = true
    expect(refreshModelPhysicsRegistration(THREE, model, runtime)).toBe(2)

    const openDoor = calls.filter(item => item.type === 'create').slice(-2).find(item => item.options.id.includes('door-box'))
    expect(openDoor).toBeTruthy()
    expect(openDoor.options.rotation.y).toBeCloseTo(-Math.SQRT1_2)
    expect(openDoor.options.rotation.w).toBeCloseTo(Math.SQRT1_2)
    expect(calls.filter(item => item.type === 'remove')).toHaveLength(2)
  })
})
