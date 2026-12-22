import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import {
  buildModelStructureSnapshot,
  describeOverallSizeProblems,
  describeProtectedPartChanges,
  diffModelSnapshots,
  snapshotsEqual,
  summarizeModelSnapshot,
} from './modelPartFingerprint.js'

function recolorPart(model, componentId, color) {
  model.traverse(object => {
    if (object.userData?.componentId !== componentId) return
    object.traverse(child => {
      if (child.isMesh && child.material?.color) child.material.color.set(color)
    })
  })
}

function createPartModel() {
  const root = new THREE.Group()
  root.name = 'test-building'

  const body = new THREE.Group()
  body.userData.componentId = 'body'
  const bodyMesh = new THREE.Mesh(
    new THREE.BoxGeometry(8, 6, 6),
    new THREE.MeshStandardMaterial({ color: '#e6ddd0', roughness: 0.85, metalness: 0 }),
  )
  bodyMesh.position.y = 3
  body.add(bodyMesh)

  const windows = new THREE.Group()
  windows.userData.componentId = 'windows'
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(3, 2, 0.1),
    new THREE.MeshStandardMaterial({ color: '#7ca9c9', roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.55 }),
  )
  glass.position.set(0, 3.5, 3.05)
  windows.add(glass)
  body.add(windows)

  const roof = new THREE.Group()
  roof.userData.componentId = 'roof'
  const roofMesh = new THREE.Mesh(
    new THREE.BoxGeometry(8.6, 0.8, 6.6),
    new THREE.MeshStandardMaterial({ color: '#7d4b3a', roughness: 0.8, metalness: 0 }),
  )
  roofMesh.position.y = 6.4
  roof.add(roofMesh)

  root.add(body, roof)
  return root
}

describe('model structure snapshots', () => {
  it('captures part ids, visibility, transforms, geometry and PBR materials', () => {
    const model = createPartModel()
    const snapshot = buildModelStructureSnapshot(THREE, model)
    expect(snapshot.partIds).toEqual(['body', 'windows', 'roof'])
    expect(snapshot.visiblePartIds).toEqual(['body', 'windows', 'roof'])
    expect(snapshot.bounds.width).toBeCloseTo(8.6, 2)
    expect(snapshot.bounds.height).toBeCloseTo(6.8, 2)
    expect(snapshot.parts.body.meshCount).toBe(1)
    expect(snapshot.parts.body.childPartIds).toEqual(['windows'])
    expect(snapshot.parts.windows.meshes[0].material).toMatchObject({
      color: '#7ca9c9', roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.55,
    })
    expect(snapshot.parts.roof.meshes[0].geometry.vertexCount).toBe(24)
    expect(summarizeModelSnapshot(snapshot)).toContain('部件 3 个')
    expect(snapshotsEqual(snapshot, buildModelStructureSnapshot(THREE, createPartModel()))).toBe(true)
    const hidden = createPartModel()
    hidden.traverse(object => { if (object.userData?.componentId === 'windows') object.visible = false })
    const hiddenSnapshot = buildModelStructureSnapshot(THREE, hidden)
    expect(hiddenSnapshot.visiblePartIds).toEqual(['body', 'roof'])
  })

  it('detects target-only changes as allowed and reports protected part modifications', () => {
    const before = buildModelStructureSnapshot(THREE, createPartModel())
    const allowedModel = createPartModel()
    recolorPart(allowedModel, 'roof', '#1a4f9c')
    const afterAllowed = buildModelStructureSnapshot(THREE, allowedModel)
    const diff = diffModelSnapshots(before, afterAllowed)
    expect(diff.changedPartIds).toEqual(['roof'])
    expect(describeProtectedPartChanges(before, afterAllowed, { allowedPartIds: ['roof'] })).toEqual([])

    const badModel = createPartModel()
    recolorPart(badModel, 'roof', '#1a4f9c')
    recolorPart(badModel, 'body', '#000000')
    const afterBad = buildModelStructureSnapshot(THREE, badModel)
    const problems = describeProtectedPartChanges(before, afterBad, { allowedPartIds: ['roof'] })
    expect(problems.join('；')).toContain('计划外部件被改动：body')
    expect(problems.join('；')).toContain('材质')
  })

  it('reports deleted, newly added unplanned and visibility-changed parts', () => {
    const before = buildModelStructureSnapshot(THREE, createPartModel())
    const removedModel = createPartModel()
    removedModel.traverse(object => {
      if (object.userData?.componentId === 'windows' && object.parent) {
        object.parent.remove(object)
      }
    })
    const removed = buildModelStructureSnapshot(THREE, removedModel)
    expect(describeProtectedPartChanges(before, removed, { allowedPartIds: ['roof'] }).join('；'))
      .toContain('计划外部件被删除：windows')

    const addedModel = createPartModel()
    const extra = new THREE.Group()
    extra.userData.componentId = 'extra'
    extra.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#ffffff' })))
    addedModel.add(extra)
    const added = buildModelStructureSnapshot(THREE, addedModel)
    expect(describeProtectedPartChanges(before, added, { allowedPartIds: ['roof'] }).join('；'))
      .toContain('新增了计划外部件：extra')

    const hiddenModel = createPartModel()
    hiddenModel.traverse(object => { if (object.userData?.componentId === 'roof') object.visible = false })
    const hidden = buildModelStructureSnapshot(THREE, hiddenModel)
    expect(describeProtectedPartChanges(before, hidden, { allowedPartIds: ['windows'] }).join('；'))
      .toContain('计划外部件被改动：roof')
  })

  it('flags pathological overall size changes unless explicitly allowed', () => {
    const before = buildModelStructureSnapshot(THREE, createPartModel())
    const hugeModel = createPartModel()
    hugeModel.scale.setScalar(20)
    hugeModel.updateMatrixWorld(true)
    const after = buildModelStructureSnapshot(THREE, hugeModel)
    const problems = describeOverallSizeProblems(before, after)
    expect(problems.join('；')).toContain('整体尺寸异常变化')
    expect(describeOverallSizeProblems(before, after, { allowOverallChange: true })).toEqual([])
  })
})
