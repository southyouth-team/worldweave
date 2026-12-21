import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createReferenceCampusLod, REFERENCE_CAMPUS_LOD } from './campusReferenceLod.js'

function createLodTierRoot(x, z) {
  const root = new THREE.Group()
  root.position.set(x, 0, z)
  const wall = new THREE.Mesh(new THREE.BoxGeometry(10, 8, 10), new THREE.MeshBasicMaterial())
  wall.position.y = 4
  const windowMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 0.2), new THREE.MeshBasicMaterial())
  windowMesh.position.set(0, 4, 5.1)
  windowMesh.userData.lodTier = 'window'
  const detail = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
  detail.position.set(0, 8, 0)
  detail.userData.lodTier = 'detail'
  root.add(wall, windowMesh, detail)
  return { root, windowMesh, detail }
}

describe('参考校园距离 LOD 注册/刷新/移除', () => {
  it('支持运行时登记/刷新/移除沙盒参考模型，并在总览/中景/近景切换窗与细节可见性', () => {
    const scene = new THREE.Group()
    const lod = createReferenceCampusLod(THREE, scene)
    expect(lod.buildingCount).toBe(0)

    const model = createLodTierRoot(0, 0)
    expect(lod.addRoot(model.root)).toBe(true)
    expect(lod.addRoot(model.root)).toBe(true)
    expect(lod.buildingCount).toBe(1)

    // 远景：细节与窗隐藏，只留体量。
    expect(lod.update(new THREE.Vector3(0, 1200, 1200))).toBe(true)
    expect(model.detail.visible).toBe(false)
    expect(model.windowMesh.visible).toBe(false)
    expect(lod.getStats()).toMatchObject({ buildingCount: 1, farBuildings: 1, nearBuildings: 0, midBuildings: 0 })

    // 中景：窗可见、细节隐藏。
    lod.update(new THREE.Vector3(0, 0, REFERENCE_CAMPUS_LOD.nearDistance + 200))
    expect(model.windowMesh.visible).toBe(true)
    expect(model.detail.visible).toBe(false)

    // 近景：细节恢复；同一相机再次更新不产生变化。
    const nearCamera = new THREE.Vector3(0, 30, 30)
    expect(lod.update(nearCamera)).toBe(true)
    expect(model.windowMesh.visible).toBe(true)
    expect(model.detail.visible).toBe(true)
    expect(lod.update(nearCamera)).toBe(false)

    // 刷新根节点位置后按新距离重新分档（移到远离相机处 → 远景隐藏细节）。
    model.root.position.set(2000, 0, 0)
    expect(lod.refreshRoot(model.root)).toBe(true)
    lod.update(nearCamera)
    expect(model.detail.visible).toBe(false)
    expect(model.windowMesh.visible).toBe(false)

    expect(lod.removeRoot(model.root)).toBe(true)
    expect(lod.removeRoot(model.root)).toBe(false)
    expect(lod.buildingCount).toBe(0)
    expect(lod.getStats().buildingCount).toBe(0)
  })
})
