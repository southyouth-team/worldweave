import * as THREE from 'three'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createProceduralModelKit } from './proceduralModelKit.js'
import { assertSandboxModelSubtreeAssetOnly } from './modelSubtreePolicy.js'
import { describeProceduralSourceProblems } from '../../../server/src/shared/procedural-model-validation.ts'

const kit = createProceduralModelKit(THREE)

function boundsOf(object) {
  object.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(object)
  return { box, size: box.getSize(new THREE.Vector3()) }
}

function expectFiniteGeometry(group) {
  expect(group.isGroup).toBe(true)
  let meshCount = 0
  group.traverse(object => {
    if (!object.isMesh) return
    meshCount += 1
    expect(object.geometry).toBeTruthy()
    expect(object.material?.isMeshStandardMaterial).toBe(true)
    const { size } = boundsOf(object)
    expect([size.x, size.y, size.z].every(Number.isFinite)).toBe(true)
  })
  expect(meshCount).toBeGreaterThan(0)
}

describe('procedural model component kit', () => {
  it('window and windowGrid produce framed glass assemblies with expected overall dimensions', () => {
    const single = kit.window({ width: 1.4, height: 1.8 })
    expectFiniteGeometry(single)
    const singleBounds = boundsOf(single)
    expect(singleBounds.size.x).toBeCloseTo(1.4, 1)
    expect(singleBounds.size.y).toBeCloseTo(1.8, 1)
    expect(singleBounds.box.min.y).toBeCloseTo(0, 2)

    const grid = kit.windowGrid({ columns: 4, rows: 2, cellWidth: 1.5, cellHeight: 1.6, gapX: 0.4, gapY: 0.5, sill: true })
    expectFiniteGeometry(grid)
    const gridBounds = boundsOf(grid)
    const expectedWidth = 4 * 1.5 + 3 * 0.4
    expect(gridBounds.size.x).toBeGreaterThan(expectedWidth)
    expect(gridBounds.size.x).toBeCloseTo(expectedWidth + 0.3, 1)
    expect(gridBounds.size.y).toBeGreaterThan(2 * 1.6 + 0.5)
    expect(gridBounds.box.min.y).toBeCloseTo(0, 2)
  })

  it('door, canopy, steps, column and railing keep bottom-center origin conventions', () => {
    const door = kit.door({ width: 1.6, height: 2.4, double: true, glass: true })
    expectFiniteGeometry(door)
    const doorBounds = boundsOf(door)
    expect(doorBounds.size.x).toBeCloseTo(1.6, 1)
    expect(doorBounds.size.y).toBeCloseTo(2.4, 1)
    expect(doorBounds.box.min.y).toBeCloseTo(0, 2)

    const canopy = kit.canopy({ width: 3, depth: 1.4, columns: true, columnHeight: 2.6 })
    expectFiniteGeometry(canopy)
    const canopyBounds = boundsOf(canopy)
    expect(canopyBounds.box.min.y).toBeCloseTo(0, 2)
    expect(canopyBounds.size.y).toBeGreaterThan(2.6)
    expect(canopyBounds.size.x).toBeGreaterThanOrEqual(3)

    const flatCanopy = kit.canopy({ width: 3, depth: 1.4, thickness: 0.2 })
    expectFiniteGeometry(flatCanopy)
    expect(boundsOf(flatCanopy).box.min.y).toBeCloseTo(0, 2)

    const steps = kit.steps({ width: 3, depth: 1.6, height: 0.6, steps: 4 })
    expectFiniteGeometry(steps)
    const stepsBounds = boundsOf(steps)
    expect(stepsBounds.box.min.y).toBeCloseTo(0, 2)
    expect(stepsBounds.size.x).toBeCloseTo(3, 1)
    expect(stepsBounds.size.y).toBeCloseTo(0.6, 2)
    expect(stepsBounds.size.z).toBeCloseTo(1.6, 2)

    const column = kit.column({ radius: 0.25, height: 3.2 })
    expectFiniteGeometry(column)
    expect(boundsOf(column).size.y).toBeCloseTo(3.2, 1)
    expect(boundsOf(column).box.min.y).toBeCloseTo(0, 2)

    const railing = kit.railing({ length: 3, height: 1.05, posts: 4 })
    expectFiniteGeometry(railing)
    const railingBounds = boundsOf(railing)
    expect(railingBounds.size.x).toBeGreaterThanOrEqual(3)
    expect(railingBounds.size.x).toBeLessThan(3.2)
    expect(railingBounds.size.y).toBeGreaterThanOrEqual(1.05)
    expect(railingBounds.size.y).toBeLessThan(1.2)
  })

  it('roof, cornice, parapet, balcony and tree helpers build complete silhouettes', () => {
    const roof = kit.pitchedRoof({ width: 8, depth: 6, height: 2.2, overhang: 0.5 })
    expectFiniteGeometry(roof)
    const roofBounds = boundsOf(roof)
    expect(roofBounds.size.x).toBeCloseTo(9, 1)
    expect(roofBounds.size.z).toBeCloseTo(7, 1)
    expect(roofBounds.size.y).toBeCloseTo(2.2, 1)
    expect(roofBounds.box.min.y).toBeCloseTo(0, 2)

    const cornice = kit.cornice({ width: 8, depth: 6, height: 0.25, overhang: 0.25 })
    expectFiniteGeometry(cornice)
    expect(boundsOf(cornice).size.x).toBeCloseTo(8.5, 2)

    const parapet = kit.parapet({ width: 8, depth: 6, height: 0.8, thickness: 0.25 })
    expectFiniteGeometry(parapet)
    const parapetBounds = boundsOf(parapet)
    expect(parapetBounds.size.x).toBeCloseTo(8, 1)
    expect(parapetBounds.size.z).toBeCloseTo(6, 1)
    expect(parapetBounds.size.y).toBeCloseTo(0.8, 2)

    const balcony = kit.balcony({ width: 3, depth: 1.2, railingHeight: 1.05 })
    expectFiniteGeometry(balcony)
    const balconyBounds = boundsOf(balcony)
    expect(balconyBounds.box.min.y).toBeCloseTo(0, 2)
    expect(balconyBounds.size.z).toBeGreaterThanOrEqual(1.2)
    expect(balconyBounds.size.y).toBeGreaterThan(1)

    const tree = kit.tree({ height: 5, trunkHeight: 2.2, crownRadius: 1.5, layers: 3 })
    expectFiniteGeometry(tree)
    const treeBounds = boundsOf(tree)
    expect(treeBounds.box.min.y).toBeCloseTo(0, 2)
    expect(treeBounds.size.y).toBeGreaterThan(3)
    expect(treeBounds.size.y).toBeLessThanOrEqual(5.5)
  })

  it('campus props: street light, bench, road marking', () => {
    const lamp = kit.streetLight({ height: 4.5, armLength: 1.1 })
    expectFiniteGeometry(lamp)
    const lampBounds = boundsOf(lamp)
    expect(lampBounds.box.min.y).toBeCloseTo(0, 2)
    expect(lampBounds.size.x).toBeGreaterThan(1)
    expect(lampBounds.size.y).toBeGreaterThanOrEqual(4.5)

    const bench = kit.bench({ width: 1.8, depth: 0.55, seatHeight: 0.45, backrest: true })
    expectFiniteGeometry(bench)
    const benchBounds = boundsOf(bench)
    expect(benchBounds.box.min.y).toBeCloseTo(0, 2)
    expect(benchBounds.size.x).toBeCloseTo(1.8, 1)
    expect(benchBounds.size.y).toBeGreaterThan(0.6)

    const solid = kit.roadMarking({ length: 4, width: 0.2, thickness: 0.02 })
    expectFiniteGeometry(solid)
    const solidBounds = boundsOf(solid)
    expect(solidBounds.size.x).toBeCloseTo(4, 2)
    expect(solidBounds.box.min.y).toBeCloseTo(0, 3)

    const dashed = kit.roadMarking({ length: 6, width: 0.15, dashed: true, dashLength: 1, gap: 1 })
    expectFiniteGeometry(dashed)
    let dashCount = 0
    dashed.traverse(object => { if (object.isMesh) dashCount += 1 })
    expect(dashCount).toBeGreaterThan(1)
  })

  it('accepts a generated module using kit helpers through the static gate and executes with the worker contract', () => {
    const source = [
      'export const modelCapabilityManifest = { version: 1, parameters: [], capabilities: {} };',
      'export const modelParameters = [];',
      'export const modelParts = [',
      '  { id: "body", name: "主体" },',
      '  { id: "windows-front", name: "正面窗带" },',
      '  { id: "roof", name: "屋顶" },',
      '  { id: "entrance-steps", name: "入口台阶" },',
      '];',
      'export const environmentBindings = [];',
      'export function createModel(THREE, params = {}, kit = {}) {',
      '  const root = new THREE.Group();',
      '  root.userData.assetName = "kit demo building";',
      '  const body = new THREE.Group(); body.name = "body"; body.userData.componentId = "body"; body.userData.collisionPolicy = "required";',
      '  const shell = new THREE.Mesh(new THREE.BoxGeometry(10, 6, 8), new THREE.MeshStandardMaterial({ color: "#e6ddd0", roughness: 0.85 }));',
      '  shell.position.y = 3; body.add(shell); root.add(body);',
      '  const windows = kit.windowGrid({ columns: 3, rows: 2, cellWidth: 1.5, cellHeight: 1.5 });',
      '  windows.name = "windows-front"; windows.userData.componentId = "windows-front"; windows.userData.collisionPolicy = "none";',
      '  windows.position.set(0, 1.2, 4.06); root.add(windows);',
      '  const roof = kit.pitchedRoof({ width: 10, depth: 8, height: 2, overhang: 0.4 });',
      '  roof.name = "roof"; roof.userData.componentId = "roof"; roof.userData.collisionPolicy = "required"; roof.position.y = 6; root.add(roof);',
      '  const steps = kit.steps({ width: 2.6, depth: 1.4, height: 0.45, steps: 3 });',
      '  steps.name = "entrance-steps"; steps.userData.componentId = "entrance-steps"; steps.userData.collisionPolicy = "none";',
      '  steps.position.set(0, 0, 4.02); root.add(steps);',
      '  return root;',
      '}',
    ].join('\n')

    // Server-side fail-closed static gate accepts the kit-based module.
    expect(describeProceduralSourceProblems(source)).toEqual([])

    // Emulate the worker call contract: createModel(THREE, parameters, kit).
    const executable = source
      .replace(/\bexport\s+(?=(?:function|class|const|let|var)\b)/g, '')
    // eslint-disable-next-line no-new-func
    const factory = new Function('THREE', 'params', 'kit', executable + '\nreturn createModel;')
    const createModel = factory(THREE, {}, kit)
    const root = createModel(THREE, {}, kit)
    expect(root.isGroup).toBe(true)
    const ids = []
    root.traverse(object => {
      if (typeof object.userData?.componentId === 'string') ids.push(object.userData.componentId)
    })
    expect(ids).toEqual(expect.arrayContaining(['body', 'windows-front', 'roof', 'entrance-steps']))
    const bounds = boundsOf(root)
    expect(bounds.size.x).toBeGreaterThan(8)
    expect(bounds.size.y).toBeGreaterThan(6)
    // 构件库产物满足 Worker 的资产边界契约（无场景/全局光源/环境物体）
    expect(() => assertSandboxModelSubtreeAssetOnly(root)).not.toThrow()
  })

  it('keeps the worker wired to inject the kit as the third factory argument', () => {
    const workerSource = readFileSync(new URL('./proceduralModel.worker.js', import.meta.url), 'utf8')
    expect(workerSource).toContain("import { createProceduralModelKit } from './proceduralModelKit.js'")
    expect(workerSource).toContain('createProceduralModelKit(THREE)')
    expect(workerSource).toContain('modelModule.createModel(THREE, parameters, kit)')
  })
})
