import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { bakeGeometryForSerialization, bakeParametricGeometriesForSerialization } from './geometrySerializationBake.js'
import { createSceneAssetGeneratorRegistry } from '../world/campus/sceneAssetGeneratorRegistry.js'
import { createBuiltinSandboxModel } from './builtinAssetAdapter.js'

function flatShapeGeometry() {
  const shape = new THREE.Shape([
    new THREE.Vector2(-55, -85),
    new THREE.Vector2(55, -85),
    new THREE.Vector2(55, 85),
    new THREE.Vector2(-55, 85),
  ])
  const geometry = new THREE.ShapeGeometry(shape)
  geometry.rotateX(-Math.PI / 2)
  return geometry
}

function sizeOf(geometry) {
  geometry.computeBoundingBox()
  return geometry.boundingBox.getSize(new THREE.Vector3())
}

describe('Worker 序列化前的几何烘焙', () => {
  it('未烘焙的 ShapeGeometry 经 toJSON→ObjectLoader 往返会丢掉 rotateX，变成竖直面', () => {
    const mesh = new THREE.Mesh(flatShapeGeometry(), new THREE.MeshStandardMaterial())
    mesh.name = '运动场底垫'
    const restored = new THREE.ObjectLoader().parse(mesh.toJSON())
    const size = sizeOf(restored.geometry)
    expect(size.x).toBeCloseTo(110, 1)
    expect(size.y).toBeCloseTo(170, 1)
    expect(size.z).toBeCloseTo(0, 1)
  })

  it('烘焙为普通 BufferGeometry 后往返保持水平（顶点随 attributes 原样往返）', () => {
    const mesh = new THREE.Mesh(flatShapeGeometry(), new THREE.MeshStandardMaterial())
    mesh.name = '运动场底垫'
    bakeParametricGeometriesForSerialization(THREE, mesh)
    expect(mesh.geometry.type).toBe('BufferGeometry')
    const restored = new THREE.ObjectLoader().parse(mesh.toJSON())
    const size = sizeOf(restored.geometry)
    expect(restored.geometry.type).toBe('BufferGeometry')
    expect(size.x).toBeCloseTo(110, 1)
    expect(size.y).toBeCloseTo(0, 1)
    expect(size.z).toBeCloseTo(170, 1)
    // 顶点法线保持朝上，材质为单面渲染时不会消失。
    const normal = restored.geometry.getAttribute('normal')
    expect(normal.getY(0)).toBeGreaterThan(0.9)
  })

  it('只转换参数化几何（非 BufferGeometry），不改变普通 BufferGeometry 与对象变换', () => {
    const box = new THREE.BoxGeometry(2, 3, 4)
    expect(bakeGeometryForSerialization(THREE, box).type).toBe('BufferGeometry')
    const plain = new THREE.BufferGeometry()
    plain.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3))
    const same = bakeGeometryForSerialization(THREE, plain)
    expect(same).toBe(plain)

    const group = new THREE.Group()
    const mesh = new THREE.Mesh(flatShapeGeometry(), new THREE.MeshStandardMaterial())
    mesh.position.set(650, 0.03, -275)
    group.add(mesh)
    group.updateMatrixWorld(true)
    bakeParametricGeometriesForSerialization(THREE, group)
    const restored = new THREE.ObjectLoader().parse(group.toJSON())
    let restoredMesh = null
    restored.traverse(object => { if (object.isMesh) restoredMesh = object })
    expect(restoredMesh.position.x).toBeCloseTo(650, 3)
    expect(restoredMesh.position.z).toBeCloseTo(-275, 3)
    expect(sizeOf(restoredMesh.geometry).y).toBeCloseTo(0, 1)
  })
})

describe('快照保存/恢复路径（内置素材）', () => {
  const registry = createSceneAssetGeneratorRegistry(THREE)
  const cases = [
    ['campus', 'east-gate'],
    ['campus', 'sports-field'],
    ['campus', 'zhiyuan-building'],
    ['road', 'asphalt-road'],
    ['facility', 'bench'],
    ['structure', 'pavilion'],
  ]
  for (const [category, objectType] of cases) {
    it(`${category}:${objectType} 烘焙后经 toJSON→ObjectLoader 往返包围盒不变`, () => {
      const model = createBuiltinSandboxModel(THREE, registry, { category, objectType })
      model.updateMatrixWorld(true)
      const before = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3())
      // 对照组：未烘焙直接往返会丢失 geometry 级烘焙变换（内置素材的庑殿顶/跑道环等）。
      const naiveRestored = new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(model.toJSON())))
      const naive = new THREE.Box3().setFromObject(naiveRestored).getSize(new THREE.Vector3())
      const naiveDrift = Math.abs(naive.x - before.x) + Math.abs(naive.y - before.y) + Math.abs(naive.z - before.z)
      bakeParametricGeometriesForSerialization(THREE, model)
      const restored = new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(model.toJSON())))
      const after = new THREE.Box3().setFromObject(restored).getSize(new THREE.Vector3())
      expect(after.x, category + ':' + objectType + ' x (naiveDrift=' + naiveDrift.toFixed(2) + ')').toBeCloseTo(before.x, 2)
      expect(after.y, category + ':' + objectType + ' y (naiveDrift=' + naiveDrift.toFixed(2) + ')').toBeCloseTo(before.y, 2)
      expect(after.z, category + ':' + objectType + ' z (naiveDrift=' + naiveDrift.toFixed(2) + ')').toBeCloseTo(before.z, 2)
    })
  }
})
