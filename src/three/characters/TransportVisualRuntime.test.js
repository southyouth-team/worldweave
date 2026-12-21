import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { TransportVisualRuntime } from './TransportVisualRuntime.js'

describe('TransportVisualRuntime', () => {
  it('switches between the walking avatar and procedural vehicle models', () => {
    const anchor = new THREE.Group()
    const body = new THREE.Group()
    body.name = 'player-body'
    anchor.add(body)
    const runtime = new TransportVisualRuntime(THREE, anchor)

    expect(body.visible).toBe(true)
    expect(runtime.setMode('bicycle')).toBe(true)
    expect(body.visible).toBe(false)
    expect(anchor.getObjectByName('transport-bicycle').visible).toBe(true)
    const bicycle = anchor.getObjectByName('transport-bicycle')
    const frontWheel = anchor.getObjectByName('bicycle-front-wheel')
    const initialWheelRotation = frontWheel.quaternion.clone()
    expect(runtime.update({ dx: 1, dz: 0 })).toBe(true)
    expect(bicycle.rotation.y).toBeCloseTo(Math.PI / 2)
    expect(frontWheel.quaternion.equals(initialWheelRotation)).toBe(false)
    expect(runtime.setMode('glider')).toBe(true)
    expect(body.visible).toBe(true)
    const glider = anchor.getObjectByName('transport-glider')
    expect(glider.visible).toBe(false)
    expect(runtime.setGliding(true)).toBe(true)
    expect(glider.visible).toBe(true)
    expect(runtime.setMode('walk')).toBe(true)
    expect(glider.visible).toBe(false)
    expect(body.visible).toBe(true)
    runtime.dispose()
    expect(anchor.children.some(child => child.name.startsWith('transport-'))).toBe(false)
  })
})
