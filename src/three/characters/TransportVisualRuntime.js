/**
 * Procedural transport presentation for the campus explorer.
 * Vehicle meshes are intentionally lightweight and follow the existing player anchor,
 * so they share the current movement/camera/collision runtime.
 */
export class TransportVisualRuntime {
  constructor(THREE, anchor) {
    if (!THREE || !anchor?.isObject3D) throw new TypeError('交通工具运行时需要 THREE 和有效角色锚点')
    this.THREE = THREE
    this.anchor = anchor
    this.body = anchor.getObjectByName('player-body')
    this.originalBodyVisible = this.body?.visible !== false
    this.groups = new Map()
    this.wheels = []
    this.wheelSpinAxis = new this.THREE.Vector3(1, 0, 0)
    this.wheelSpinQuaternion = new this.THREE.Quaternion()
    this.disposed = false
    this.groups.set('bicycle', this.createBicycle())
    this.groups.set('scooter', this.createScooter())
    this.groups.set('shuttle', this.createShuttle())
    this.groups.set('glider', this.createGlider())
    for (const group of this.groups.values()) {
      group.visible = false
      anchor.add(group)
    }
    this.mode = 'walk'
  }

  material(color, roughness = 0.82, metalness = 0.05) {
    return new this.THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: true })
  }

  mesh(geometry, material, parent, position, name) {
    const object = new this.THREE.Mesh(geometry, material)
    object.name = name
    object.position.set(...position)
    object.castShadow = true
    object.receiveShadow = true
    parent.add(object)
    return object
  }

  bar(parent, start, end, radius, material, name) {
    const a = new this.THREE.Vector3(...start)
    const b = new this.THREE.Vector3(...end)
    const direction = new this.THREE.Vector3().subVectors(b, a)
    const object = this.mesh(
      new this.THREE.CylinderGeometry(radius, radius, direction.length(), 8),
      material,
      parent,
      [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2],
      name,
    )
    object.quaternion.setFromUnitVectors(new this.THREE.Vector3(0, 1, 0), direction.normalize())
    return object
  }

  wheel(parent, x, y, z, radius, tire, rim, name) {
    const group = new this.THREE.Group()
    group.name = name
    group.position.set(x, y, z)
    group.rotation.z = Math.PI / 2
    parent.add(group)
    this.wheels.push({ group, radius, name })
    this.mesh(new this.THREE.CylinderGeometry(radius, radius, 0.13, 12), tire, group, [0, 0, 0], name + '-tire')
    this.mesh(new this.THREE.CylinderGeometry(radius * 0.58, radius * 0.58, 0.145, 10), rim, group, [0, 0, 0], name + '-rim')
    return group
  }

  createBicycle() {
    const T = this.THREE
    const group = new T.Group()
    group.name = 'transport-bicycle'
    const frame = this.material('#315e57')
    const dark = this.material('#202b2a')
    const metal = this.material('#b8c5bf', 0.42, 0.55)
    const rubber = this.material('#202321')
    const seat = this.material('#292e2c')
    this.wheel(group, 0, 0.38, -0.62, 0.34, rubber, metal, 'bicycle-rear-wheel')
    this.wheel(group, 0, 0.38, 0.62, 0.34, rubber, metal, 'bicycle-front-wheel')
    const rear = [0, 0.38, -0.62], crank = [0, 0.38, -0.08], front = [0, 0.38, 0.62]
    const seatPost = [0, 0.88, -0.3], handle = [0, 1.02, 0.54]
    this.bar(group, rear, crank, 0.035, frame, 'bicycle-frame-rear')
    this.bar(group, crank, front, 0.035, frame, 'bicycle-frame-front')
    this.bar(group, rear, seatPost, 0.035, frame, 'bicycle-seat-stay')
    this.bar(group, seatPost, crank, 0.035, frame, 'bicycle-seat-tube')
    this.bar(group, seatPost, handle, 0.035, frame, 'bicycle-top-tube')
    this.bar(group, front, handle, 0.035, metal, 'bicycle-fork')
    this.bar(group, handle, [0, 1.1, 0.7], 0.035, dark, 'bicycle-handlebar')
    this.mesh(new T.BoxGeometry(0.34, 0.08, 0.16), seat, group, [0, 0.94, -0.3], 'bicycle-seat')
    this.mesh(new T.CylinderGeometry(0.08, 0.08, 0.12, 10), metal, group, [0, 0.38, -0.08], 'bicycle-crank')
    return group
  }

  createScooter() {
    const T = this.THREE
    const group = new T.Group()
    group.name = 'transport-scooter'
    const body = this.material('#d5a64d')
    const dark = this.material('#262b2b')
    const metal = this.material('#9ca9a4', 0.38, 0.55)
    const rubber = this.material('#202321')
    this.wheel(group, 0, 0.22, -0.55, 0.2, rubber, metal, 'scooter-rear-wheel')
    this.wheel(group, 0, 0.22, 0.55, 0.2, rubber, metal, 'scooter-front-wheel')
    this.mesh(new T.BoxGeometry(0.38, 0.12, 0.92), body, group, [0, 0.35, 0], 'scooter-deck')
    this.bar(group, [0, 0.28, 0.48], [0, 1.16, 0.62], 0.045, metal, 'scooter-stem')
    this.bar(group, [-0.34, 1.16, 0.62], [0.34, 1.16, 0.62], 0.04, dark, 'scooter-handlebar')
    this.mesh(new T.BoxGeometry(0.18, 0.08, 0.16), dark, group, [0, 0.27, -0.43], 'scooter-rear-fender')
    return group
  }

  createGlider() {
    const T = this.THREE
    const group = new T.Group()
    group.name = 'transport-glider'
    const fabric = new T.MeshStandardMaterial({ color: '#d86b48', roughness: 0.78, side: T.DoubleSide, flatShading: true })
    const dark = this.material('#283b3c', 0.78)
    const metal = this.material('#aeb9b2', 0.42, 0.48)
    const positions = []
    const indices = []
    const spanSegments = 20
    const chordSegments = 4
    for (let i = 0; i <= spanSegments; i += 1) {
      const u = i / spanSegments
      const x = (u - 0.5) * 4.2
      const arch = Math.sin(Math.PI * u) * 0.42
      for (let j = 0; j <= chordSegments; j += 1) {
        const v = j / chordSegments
        const z = (v - 0.5) * 0.92
        const camber = Math.sin(Math.PI * v) * 0.12
        positions.push(x, 2.85 + arch + camber, z - 0.18)
      }
    }
    for (let i = 0; i < spanSegments; i += 1) for (let j = 0; j < chordSegments; j += 1) {
      const a = i * (chordSegments + 1) + j
      const b = a + chordSegments + 1
      indices.push(a, b, a + 1, b, b + 1, a + 1)
    }
    const canopyGeometry = new T.BufferGeometry()
    canopyGeometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    canopyGeometry.setIndex(indices)
    canopyGeometry.computeVertexNormals()
    this.mesh(canopyGeometry, fabric, group, [0, 0, 0], 'glider-canopy')
    for (const x of [-1.65, -0.65, 0.65, 1.65]) {
      this.bar(group, [x, 2.95 + Math.sin((x / 4.2 + 0.5) * Math.PI) * 0.35, -0.18], [Math.sign(x) * 0.2, 1.12, 0], 0.012, metal, 'glider-suspension-line')
    }
    this.mesh(new T.BoxGeometry(0.62, 0.12, 0.28), dark, group, [0, 1.05, -0.02], 'glider-harness')
    this.bar(group, [-0.28, 1.08, 0], [-0.2, 0.72, -0.04], 0.035, dark, 'glider-left-riser')
    this.bar(group, [0.28, 1.08, 0], [0.2, 0.72, -0.04], 0.035, dark, 'glider-right-riser')
    return group
  }

  createShuttle() {
    const T = this.THREE
    const group = new T.Group()
    group.name = 'transport-campus-shuttle'
    const shell = this.material('#e7e2d4')
    const accent = this.material('#477c69')
    const glass = new T.MeshStandardMaterial({ color: '#a9c8c5', roughness: 0.28, metalness: 0.12, transparent: true, opacity: 0.82 })
    const rubber = this.material('#242725')
    const metal = this.material('#aeb9b2', 0.4, 0.5)
    for (const x of [-0.55, 0.55]) for (const z of [-0.58, 0.58]) {
      this.wheel(group, x, 0.3, z, 0.27, rubber, metal, 'shuttle-wheel-' + x + '-' + z)
    }
    this.mesh(new T.BoxGeometry(1.3, 0.62, 1.72), shell, group, [0, 0.83, 0], 'shuttle-body')
    this.mesh(new T.BoxGeometry(1.16, 0.42, 0.07), glass, group, [0, 1.02, 0.87], 'shuttle-windshield')
    this.mesh(new T.BoxGeometry(1.38, 0.1, 1.8), accent, group, [0, 1.19, 0], 'shuttle-roof')
    for (const x of [-0.58, 0.58]) for (const z of [-0.72, 0.72]) {
      this.bar(group, [x, 0.95, z], [x, 1.18, z], 0.035, accent, 'shuttle-roof-post')
    }
    this.mesh(new T.BoxGeometry(0.96, 0.12, 0.82), accent, group, [0, 0.51, -0.08], 'shuttle-seat')
    return group
  }

  update({ dx = 0, dz = 0 } = {}) {
    if (this.disposed || !['bicycle', 'scooter', 'shuttle', 'glider'].includes(this.mode)) return false
    const vehicle = this.groups.get(this.mode)
    if (!vehicle?.visible) return false
    const travelDistance = Math.hypot(Number(dx) || 0, Number(dz) || 0)
    if (travelDistance <= 0.0001) return false
    vehicle.rotation.y = Math.atan2(dx, dz)
    for (const wheel of this.wheels) {
      if (!wheel.name.startsWith(`${this.mode}-`)) continue
      this.wheelSpinQuaternion.setFromAxisAngle(this.wheelSpinAxis, -travelDistance / Math.max(wheel.radius, 0.01))
      wheel.group.quaternion.premultiply(this.wheelSpinQuaternion)
    }
    return true
  }

  setGliding(enabled) {
    if (this.disposed) return false
    const glider = this.groups.get('glider')
    if (!glider) return false
    glider.visible = this.mode === 'glider' && enabled === true
    return glider.visible
  }

  setMode(mode) {
    if (!['walk', 'bicycle', 'scooter', 'shuttle', 'glider'].includes(mode)) return false
    if (this.disposed) return false
    this.mode = mode
    if (this.body) this.body.visible = mode === 'walk' || mode === 'glider' ? this.originalBodyVisible : false
    for (const [key, group] of this.groups) group.visible = key === mode && key !== 'glider'
    return true
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    for (const group of this.groups.values()) {
      group.traverse(object => {
        object.geometry?.dispose?.()
        if (Array.isArray(object.material)) object.material.forEach(material => material.dispose())
        else object.material?.dispose?.()
      })
      this.anchor.remove(group)
    }
    this.groups.clear()
    this.wheels.length = 0
    if (this.body) this.body.visible = this.originalBodyVisible
  }
}
