import { describe, expect, it } from 'vitest'
import {
  REFERENCE_SANDBOX_ANCHOR_CHUNK,
  REFERENCE_SANDBOX_MAX_CHUNKS,
  REFERENCE_SANDBOX_SCENE_TYPE,
  addReferenceSandboxChunk,
  canAddReferenceSandboxChunk,
  createReferenceSandboxWorldState,
  isReferenceCampusSnapshot,
  isReferenceSandboxWorldState,
  isValidReferenceSandboxWorldState,
  normalizeReferenceSandboxWorldState,
  referenceSandboxChunkAtPoint,
  removeReferenceSandboxChunk,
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

  it('把约 1600×1010 m 参考校园描述为 5×3 粗粒度地块网格（15 块），bounds 按地块范围重算', () => {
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

  it('可向初始参考地块四邻单块扩建空地块，并同步扩展 bounds；初始与扩建地块均可回收', () => {
    const base = createReferenceSandboxWorldState(referenceBounds)
    expect(canAddReferenceSandboxChunk(base, 3, 0)).toBe(true)
    expect(canAddReferenceSandboxChunk(base, 0, 2)).toBe(true)
    // 已存在的参考底景地块、不相邻、越界、非整数均不可添加。
    expect(canAddReferenceSandboxChunk(base, 0, 0)).toBe(false)
    expect(canAddReferenceSandboxChunk(base, 2, 0)).toBe(false)
    expect(canAddReferenceSandboxChunk(base, 5, 5)).toBe(false)
    expect(canAddReferenceSandboxChunk(base, 51, 0)).toBe(false)
    expect(canAddReferenceSandboxChunk(base, 3.5, 0)).toBe(false)

    const expanded = addReferenceSandboxChunk(base, 3, 0, referenceBounds)
    expect(expanded.chunks).toHaveLength(base.chunks.length + 1)
    expect(expanded.chunks).toContainEqual({ x: 3, z: 0 })
    expect(expanded.chunkSize).toEqual(base.chunkSize)
    expect(expanded.bounds).toEqual({ ...base.bounds, maxX: 1120 })
    expect(isReferenceSandboxWorldState(expanded)).toBe(true)
    expect(isValidReferenceSandboxWorldState(expanded, referenceBounds)).toBe(true)
    expect(addReferenceSandboxChunk(expanded, 3, 0, referenceBounds)).toBeNull()

    // 可连续从新增地块继续扩建。
    const twice = addReferenceSandboxChunk(expanded, 4, 0, referenceBounds)
    expect(twice.chunks).toHaveLength(base.chunks.length + 2)
    expect(twice.bounds.maxX).toBe(1440)

    // 扩展后的 world 中，坐标点可命中新增地块，仍可交给 referenceSandboxChunkAtPoint 选中。
    expect(referenceSandboxChunkAtPoint({ x: 900, z: 0 }, expanded)).toEqual({ x: 3, z: 0 })
    expect(referenceSandboxChunkAtPoint({ x: 1500, z: 0 }, expanded)).toBeNull()

    // 新增地块可移除，回到初始状态。
    expect(removeReferenceSandboxChunk(expanded, 3, 0, referenceBounds)).toEqual(base)
    expect(removeReferenceSandboxChunk(expanded, 4, 0, referenceBounds)).toBeNull()
    expect(removeReferenceSandboxChunk(base, 3, 0, referenceBounds)).toBeNull()

    // 初始地块同样可回收；锚点 (0,0) 不可回收。
    const withoutBase = removeReferenceSandboxChunk(base, 2, 0, referenceBounds)
    expect(withoutBase.chunks).toHaveLength(base.chunks.length - 1)
    expect(withoutBase.chunks).not.toContainEqual({ x: 2, z: 0 })
    expect(withoutBase.chunks).toContainEqual({ x: 0, z: 0 })
    expect(removeReferenceSandboxChunk(base, 0, 0, referenceBounds)).toBeNull()

    // 回收最东侧整列初始地块后 bounds 随之收缩。
    const shrunk = removeReferenceSandboxChunk(
      removeReferenceSandboxChunk(withoutBase, 2, -1, referenceBounds),
      2,
      1,
      referenceBounds,
    )
    expect(shrunk.chunks).toHaveLength(base.chunks.length - 3)
    expect(shrunk.bounds).toEqual({ minX: -799.9999, maxX: 480, minZ: -505, maxZ: 505 })
  })

  it('校验恢复世界：允许缺少被回收的初始地块，仍拒绝非法地块规格与缺少锚点', () => {
    const base = createReferenceSandboxWorldState(referenceBounds)
    expect(normalizeReferenceSandboxWorldState(base, referenceBounds)).toEqual(base)

    const expanded = addReferenceSandboxChunk(base, 3, 0, referenceBounds)
    expect(normalizeReferenceSandboxWorldState(expanded, referenceBounds)).toEqual(expanded)

    // 缺少初始参考地块的合法状态可恢复，并按现存地块重算 bounds。
    const missingBaseChunk = base.chunks.find(chunk => !(chunk.x === 0 && chunk.z === 0))
    const normalizedMissing = normalizeReferenceSandboxWorldState({
      ...base,
      chunks: base.chunks.filter(chunk => chunk !== missingBaseChunk),
    }, referenceBounds)
    expect(normalizedMissing).toBeTruthy()
    expect(normalizedMissing.chunks).toHaveLength(base.chunks.length - 1)
    expect(normalizedMissing.chunks).not.toContainEqual(missingBaseChunk)
    expect(normalizedMissing.chunks).toContainEqual({ x: 0, z: 0 })
    expect(isReferenceSandboxWorldState(normalizedMissing)).toBe(true)

    // 仅保留锚点地块也是合法参考世界，bounds 收缩到该地块范围。
    const anchorOnly = normalizeReferenceSandboxWorldState({
      ...base,
      chunks: [{ x: 0, z: 0 }],
    }, referenceBounds)
    expect(anchorOnly.chunks).toEqual([{ x: 0, z: 0 }])
    expect(anchorOnly.bounds).toEqual({ minX: -160, maxX: 160, minZ: -168.5, maxZ: 168.5 })

    // 回收整个最东侧初始列后 bounds 收缩。
    const noEastColumn = normalizeReferenceSandboxWorldState({
      ...base,
      chunks: base.chunks.filter(chunk => chunk.x !== 2),
    }, referenceBounds)
    expect(noEastColumn.bounds).toEqual({ minX: -799.9999, maxX: 480, minZ: -505, maxZ: 505 })

    expect(normalizeReferenceSandboxWorldState({
      ...base,
      chunks: base.chunks.filter(chunk => !(chunk.x === 0 && chunk.z === 0)),
    }, referenceBounds)).toBeNull()
    expect(normalizeReferenceSandboxWorldState({
      ...base,
      chunks: [...base.chunks, { x: 0, z: 0 }],
    }, referenceBounds)).toBeNull()
    expect(normalizeReferenceSandboxWorldState({
      ...base,
      chunks: [...base.chunks, { x: 51, z: 0 }],
    }, referenceBounds)).toBeNull()
    expect(normalizeReferenceSandboxWorldState({
      ...base,
      chunks: [...base.chunks, { x: 0.5, z: 0 }],
    }, referenceBounds)).toBeNull()
    expect(normalizeReferenceSandboxWorldState({
      ...base,
      chunkSize: { width: 54, depth: 42 },
    }, referenceBounds)).toBeNull()
    expect(normalizeReferenceSandboxWorldState({ ...base, sceneType: 'blank-sandbox' }, referenceBounds)).toBeNull()
    expect(normalizeReferenceSandboxWorldState({ ...base, version: 2 }, referenceBounds)).toBeNull()
    expect(normalizeReferenceSandboxWorldState(null, referenceBounds)).toBeNull()

    // 达到 2500 块上限后继续扩建被拒绝。
    const chunks = base.chunks.map(chunk => ({ ...chunk }))
    const seen = new Set(chunks.map(chunk => chunk.x + ':' + chunk.z))
    const reservedNeighbor = { x: 3, z: 0 }
    for (let z = -50; z <= 50 && chunks.length < REFERENCE_SANDBOX_MAX_CHUNKS; z += 1) {
      for (let x = -50; x <= 50 && chunks.length < REFERENCE_SANDBOX_MAX_CHUNKS; x += 1) {
        if (x === reservedNeighbor.x && z === reservedNeighbor.z) continue
        const key = x + ':' + z
        if (seen.has(key)) continue
        seen.add(key)
        chunks.push({ x, z })
      }
    }
    const fullState = { ...base, chunks }
    expect(fullState.chunks).toHaveLength(REFERENCE_SANDBOX_MAX_CHUNKS)
    expect(isReferenceSandboxWorldState(fullState)).toBe(true)
    expect(canAddReferenceSandboxChunk(fullState, reservedNeighbor.x, reservedNeighbor.z)).toBe(false)
    expect(addReferenceSandboxChunk(fullState, reservedNeighbor.x, reservedNeighbor.z, referenceBounds)).toBeNull()
    expect(normalizeReferenceSandboxWorldState({ ...fullState, chunks: [...chunks, { x: 3, z: 0 }] }, referenceBounds)).toBeNull()
  })
})
