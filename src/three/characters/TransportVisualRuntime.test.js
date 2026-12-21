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
    expect(runtime.setMode('fly')).toBe(true)
    expect(anchor.getObjectByName('transport-bicycle').visible).toBe(false)
    expect(runtime.setMode('walk')).toBe(true)
    expect(body.visible).toBe(true)
    runtime.dispose()
    expect(anchor.children.some(child => child.name.startsWith('transport-'))).toBe(false)
  })
})
