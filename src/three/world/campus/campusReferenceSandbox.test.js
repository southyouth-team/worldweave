import { describe, expect, it } from 'vitest'
import {
  REFERENCE_SANDBOX_ANCHOR_CHUNK,
  REFERENCE_SANDBOX_SCENE_TYPE,
  createReferenceSandboxWorldState,
  isReferenceCampusSnapshot,
  isReferenceSandboxWorldState,
  referenceSandboxChunkAtPoint,
} from './campusReferenceSandbox.js'
import { modelChunkKey } from '../../../collab/sharedWorkspace.js'

describe('参考校园 v2 沙盒世界描述', () => {
  const referenceBounds = {
    minX: -799.9999,
    maxX: 799.9999,
    minZ: -505,
    maxZ: 505,
    centerX: 0,
    centerZ: 0,
    width: 1599.9998,
    depth: 1010,
  }

  it('把约 1600×1010 m 参考校园描述为 5×3 粗粒度固定地块网格（15 块）', () => {
    const state = createReferenceSandboxWorldState(referenceBounds)
    expect(state.version).toBe(1)
    expect(state.sceneType).toBe(REFERENCE_SANDBOX_SCENE_TYPE)
    expect(state.chunkSize).toEqual({ width: 320, depth: 337 })
    expect(state.chunks).toHaveLength(15)
    expect(state.chunks).toContainEqual({ ...REFERENCE_SANDBOX_ANCHOR_CHUNK })
    expect(state.chunks.map(chunk => chunk.x).sort((a, b) => a - b)).toEqual([-2, -2, -2, -1, -1, -1, 0, 0, 0, 1, 1, 1, 2, 2, 2])
    expect(state.bounds).toEqual({
      minX: -799.9999,
      maxX: 799.9999,
      minZ: -505,
      maxZ: 505,
    })
    expect(isReferenceSandboxWorldState(state)).toBe(true)
    // 兼容空白沙盒世界字段结构（version/chunkSize/chunks/bounds），发布后首页可按既有读取逻辑解析。
    expect(state.bounds.maxX - state.bounds.minX).toBeCloseTo(1600, 1)
    expect(state.bounds.maxZ - state.bounds.minZ).toBeCloseTo(1010, 1)
  })

  it('缺少内容包络时回退 1600×1010 米制范围，且不会细分出大量地块', () => {
    const state = createReferenceSandboxWorldState(null)
    expect(state.chunkSize).toEqual({ width: 320, depth: 337 })
    expect(state.chunks.length).toBeGreaterThan(0)
    expect(state.chunks.length).toBeLessThanOrEqual(20)
    expect(state.chunks).toContainEqual({ x: 0, z: 0 })
    expect(isReferenceSandboxWorldState(state)).toBe(true)
  })

  it('拒绝旧版 54×42 空白沙盒世界字段与非法参考世界字段', () => {
    expect(isReferenceSandboxWorldState({ version: 1, chunkSize: { width: 54, depth: 42 }, chunks: [{ x: 0, z: 0 }] })).toBe(false)
    expect(isReferenceSandboxWorldState({ version: 1, sceneType: REFERENCE_SANDBOX_SCENE_TYPE, chunkSize: { width: 320, depth: 337 }, chunks: [{ x: 1, z: 0 }] })).toBe(false)
    expect(isReferenceSandboxWorldState({ version: 2, sceneType: REFERENCE_SANDBOX_SCENE_TYPE, chunkSize: { width: 320, depth: 337 }, chunks: [{ x: 0, z: 0 }] })).toBe(false)
    expect(isReferenceSandboxWorldState(null)).toBe(false)
  })

  it('识别参考校园快照并区分旧版空白沙盒快照', () => {
    const world = createReferenceSandboxWorldState(referenceBounds)
    expect(isReferenceCampusSnapshot({ version: 4, sceneType: REFERENCE_SANDBOX_SCENE_TYPE, world })).toBe(true)
    expect(isReferenceCampusSnapshot({ version: 4, world })).toBe(true)
    expect(isReferenceCampusSnapshot({ version: 4, world: { version: 1, chunkSize: { width: 54, depth: 42 }, chunks: [{ x: 0, z: 0 }] } })).toBe(false)
    expect(isReferenceCampusSnapshot(null)).toBe(false)
  })

  it('世界坐标点映射到对应粗粒度地块，网格之外不命中', () => {
    const state = createReferenceSandboxWorldState(referenceBounds)
    expect(referenceSandboxChunkAtPoint({ x: 0, z: 0 }, state)).toEqual({ x: 0, z: 0 })
    expect(referenceSandboxChunkAtPoint({ x: 205, z: 348 }, state)).toEqual({ x: 1, z: 1 })
    expect(referenceSandboxChunkAtPoint({ x: -305, z: -193 }, state)).toEqual({ x: -1, z: -1 })
    expect(referenceSandboxChunkAtPoint({ x: 900, z: 0 }, state)).toBeNull()
    expect(referenceSandboxChunkAtPoint({ x: 0, z: -600 }, state)).toBeNull()
    expect(referenceSandboxChunkAtPoint({ x: 0, z: 0 }, { version: 1, chunkSize: { width: 54, depth: 42 }, chunks: [{ x: 0, z: 0 }] })).toBeNull()
  })

  it('协作地块键按 15 块网格分组模型，不再退化为单一 0:0 或数百块', () => {
    const world = createReferenceSandboxWorldState(referenceBounds)
    const keys = [
      { object: { object: { position: [-305, 0, -193] } } },
      { object: { position: [205, 0, 348] } },
      { object: { object: { position: [0, 0, 0] } } },
    ].map(model => modelChunkKey(model, world))
    expect(keys).toEqual(['-1:-1', '1:1', '0:0'])
    // 位于参考世界外的模型仍能落入相邻地块键（用于协作锁，不生成实体地块）。
    expect(modelChunkKey({ object: { object: { position: [900, 0, 0] } } }, world)).toBe('3:0')
  })
})
