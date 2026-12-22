/**
 * Reusable component kit for generated procedural Three.js models.
 *
 * The isolation Worker injects `createProceduralModelKit(THREE)` as the third
 * argument of `createModel(THREE, params = {}, kit = {})`, so generated source
 * stays self-contained (no imports) while reusing stable, parameterized
 * building/campus components instead of re-inventing geometry every time.
 *
 * Conventions: every helper returns a THREE.Group centered on X/Z with its
 * bottom at local y=0 (unless documented otherwise), made of real meshes and
 * MeshStandardMaterial (PBR). Helpers never set componentId/collisionPolicy;
 * the generated model assigns those on its own part groups.
 */

function toNumber(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function toColor(value, fallback) {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) return value.trim()
  return fallback
}

export function createProceduralModelKit(THREE) {
  if (!THREE || !THREE.Group || !THREE.Mesh) {
    throw new TypeError('createProceduralModelKit 需要 THREE 命名空间')
  }

  function createMaterial(options = {}) {
    const {
      color = '#c8c3b8',
      roughness = 0.75,
      metalness = 0.05,
      opacity = 1,
      transparent = false,
      emissive,
      emissiveIntensity = 1,
    } = options || {}
    const materialOptions = {
      color: toColor(color, '#c8c3b8'),
      roughness: toNumber(roughness, 0.75, 0, 1),
      metalness: toNumber(metalness, 0.05, 0, 1),
      opacity: toNumber(opacity, 1, 0.05, 1),
      transparent: Boolean(transparent) || Number(opacity) < 1,
      depthWrite: !(Boolean(transparent) || Number(opacity) < 1),
    }
    if (emissive !== undefined) {
      materialOptions.emissive = toColor(emissive, '#000000')
      materialOptions.emissiveIntensity = toNumber(emissiveIntensity, 1, 0, 10)
    }
    return new THREE.MeshStandardMaterial(materialOptions)
  }

  function addBox(parent, width, height, depth, material, x, y, z, name = '') {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.001, width), Math.max(0.001, height), Math.max(0.001, depth)),
      material,
    )
    mesh.position.set(x, y, z)
    if (name) mesh.name = name
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  function addCylinder(parent, radiusTop, radiusBottom, height, segments, material, x, yBase, z, name = '') {
    const safeHeight = Math.max(0.001, height)
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(
        Math.max(0.001, radiusTop),
        Math.max(0.001, radiusBottom),
        safeHeight,
        Math.max(3, Math.round(segments)),
      ),
      material,
    )
    mesh.position.set(x, yBase + safeHeight / 2, z)
    if (name) mesh.name = name
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }

  function createGroup(name) {
    const group = new THREE.Group()
    group.name = name
    return group
  }

  function windowHelper(options = {}) {
    const width = toNumber(options.width, 1.2, 0.1, 20)
    const height = toNumber(options.height, 1.6, 0.1, 20)
    const frameThickness = toNumber(options.frameThickness, 0.08, 0.02, Math.min(width, height) / 4)
    const depth = Math.max(0.06, frameThickness * 0.9)
    const frameColor = toColor(options.frameColor, '#e8e4da')
    const glassColor = toColor(options.glassColor, '#7ca9c9')
    const glassOpacity = toNumber(options.glassOpacity, 0.55, 0.1, 1)
    const mullions = options.mullions !== false
    const group = createGroup('window')
    const frameMaterial = createMaterial({ color: frameColor, roughness: 0.7, metalness: 0.1 })
    const glassMaterial = createMaterial({
      color: glassColor,
      roughness: 0.15,
      metalness: 0.1,
      opacity: glassOpacity,
      transparent: glassOpacity < 1,
    })
    addBox(group, frameThickness, height, depth, frameMaterial, -width / 2 + frameThickness / 2, height / 2, 0, 'window-frame-left')
    addBox(group, frameThickness, height, depth, frameMaterial, width / 2 - frameThickness / 2, height / 2, 0, 'window-frame-right')
    addBox(group, width, frameThickness, depth, frameMaterial, 0, frameThickness / 2, 0, 'window-frame-bottom')
    addBox(group, width, frameThickness, depth, frameMaterial, 0, height - frameThickness / 2, 0, 'window-frame-top')
    const innerWidth = Math.max(0.02, width - frameThickness * 2)
    const innerHeight = Math.max(0.02, height - frameThickness * 2)
    addBox(group, innerWidth, innerHeight, 0.02, glassMaterial, 0, height / 2, 0, 'window-glass')
    if (mullions) {
      addBox(group, frameThickness * 0.5, innerHeight, 0.03, frameMaterial, 0, height / 2, 0, 'window-mullion-v')
      addBox(group, innerWidth, frameThickness * 0.5, 0.03, frameMaterial, 0, height / 2, 0, 'window-mullion-h')
    }
    return group
  }

  function windowGridHelper(options = {}) {
    const columns = Math.round(toNumber(options.columns, 3, 1, 12))
    const rows = Math.round(toNumber(options.rows, 2, 1, 8))
    const cellWidth = toNumber(options.cellWidth, 1.4, 0.2, 10)
    const cellHeight = toNumber(options.cellHeight, 1.7, 0.2, 10)
    const gapX = toNumber(options.gapX, 0.4, 0, 10)
    const gapY = toNumber(options.gapY, 0.5, 0, 10)
    const sill = options.sill === true
    const group = createGroup('window-grid')
    const overallWidth = columns * cellWidth + (columns - 1) * gapX
    const baseY = sill ? 0.1 : 0
    if (sill) {
      const sillMaterial = createMaterial({ color: toColor(options.frameColor, '#e8e4da'), roughness: 0.75, metalness: 0.05 })
      addBox(group, overallWidth + 0.3, 0.1, 0.22, sillMaterial, 0, 0.05, 0.06, 'window-sill')
    }
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const cell = windowHelper({
          width: cellWidth,
          height: cellHeight,
          frameColor: options.frameColor,
          glassColor: options.glassColor,
          frameThickness: options.frameThickness,
          glassOpacity: options.glassOpacity,
          mullions: options.mullions,
        })
        cell.position.set(
          -overallWidth / 2 + cellWidth / 2 + column * (cellWidth + gapX),
          baseY + row * (cellHeight + gapY),
          0,
        )
        cell.name = `window-${column + 1}-${row + 1}`
        group.add(cell)
      }
    }
    return group
  }

  function doorHelper(options = {}) {
    const width = toNumber(options.width, 1.2, 0.3, 20)
    const height = toNumber(options.height, 2.2, 0.5, 20)
    const frameThickness = toNumber(options.frameThickness, 0.09, 0.03, Math.min(width, height) / 5)
    const leafColor = toColor(options.color, '#7a5c3e')
    const frameColor = toColor(options.frameColor, '#d8d2c4')
    const glassColor = toColor(options.glassColor, '#9cc7e0')
    const double = options.double === true
    const group = createGroup('door')
    const frameMaterial = createMaterial({ color: frameColor, roughness: 0.7, metalness: 0.05 })
    const leafMaterial = createMaterial({ color: leafColor, roughness: 0.65, metalness: 0.05 })
    const glassMaterial = createMaterial({ color: glassColor, roughness: 0.15, metalness: 0.1, opacity: 0.5, transparent: true })
    const handleMaterial = createMaterial({ color: '#c9c2b4', roughness: 0.3, metalness: 0.85 })
    addBox(group, frameThickness, height, 0.14, frameMaterial, -width / 2 + frameThickness / 2, height / 2, 0, 'door-frame-left')
    addBox(group, frameThickness, height, 0.14, frameMaterial, width / 2 - frameThickness / 2, height / 2, 0, 'door-frame-right')
    addBox(group, width, frameThickness, 0.14, frameMaterial, 0, height - frameThickness / 2, 0, 'door-frame-top')
    const innerWidth = Math.max(0.05, width - frameThickness * 2 - 0.02)
    const innerHeight = Math.max(0.05, height - frameThickness - 0.02)
    const leafWidth = double ? Math.max(0.05, innerWidth / 2 - 0.01) : innerWidth
    const leafCenters = double
      ? [-leafWidth / 2 - 0.005, leafWidth / 2 + 0.005]
      : [0]
    for (let index = 0; index < leafCenters.length; index += 1) {
      const centerX = leafCenters[index]
      addBox(group, leafWidth, innerHeight, 0.06, leafMaterial, centerX, innerHeight / 2, 0.02, 'door-leaf')
      if (options.glass === true) {
        const glassHeight = Math.max(0.05, innerHeight * 0.42)
        addBox(
          group,
          Math.max(0.05, leafWidth * 0.55),
          glassHeight,
          0.02,
          glassMaterial,
          centerX,
          innerHeight * 0.68,
          0.06,
          'door-glass',
        )
      }
      const handleX = double
        ? centerX + (index === 0 ? leafWidth / 2 - 0.1 : -leafWidth / 2 + 0.1)
        : leafWidth / 2 - 0.12
      addBox(group, 0.04, 0.16, 0.05, handleMaterial, handleX, innerHeight * 0.45, 0.09, 'door-handle')
    }
    return group
  }

  function canopyHelper(options = {}) {
    const width = toNumber(options.width, 3, 0.3, 40)
    const depth = toNumber(options.depth, 1.4, 0.2, 20)
    const thickness = toNumber(options.thickness, 0.18, 0.04, 2)
    const columns = options.columns === true
    const columnHeight = toNumber(options.columnHeight, 2.6, 0.2, 20)
    const columnRadius = toNumber(options.columnRadius, 0.12, 0.03, 1)
    const color = toColor(options.color, '#d8d2c4')
    const group = createGroup('canopy')
    const slabMaterial = createMaterial({ color, roughness: 0.7, metalness: 0.08 })
    const slabY = columns ? columnHeight : 0
    addBox(group, width, thickness, depth, slabMaterial, 0, slabY + thickness / 2, 0, 'canopy-slab')
    if (columns) {
      const columnMaterial = createMaterial({ color, roughness: 0.6, metalness: 0.1 })
      const offsetX = Math.max(0.05, width / 2 - columnRadius * 1.5)
      const offsetZ = Math.max(0.05, depth / 2 - columnRadius * 1.5)
      for (const x of [-offsetX, offsetX]) {
        for (const z of [-offsetZ, offsetZ]) {
          addCylinder(group, columnRadius, columnRadius, columnHeight, 12, columnMaterial, x, 0, z, 'canopy-column')
        }
      }
    }
    return group
  }

  function stepsHelper(options = {}) {
    const width = toNumber(options.width, 3, 0.3, 40)
    const depth = toNumber(options.depth, 1.5, 0.1, 20)
    const height = toNumber(options.height, 0.6, 0.04, 10)
    const steps = Math.round(toNumber(options.steps, 4, 1, 24))
    const color = toColor(options.color, '#bdb7a8')
    const group = createGroup('steps')
    const material = createMaterial({ color, roughness: 0.85, metalness: 0.02 })
    const treadDepth = depth / steps
    for (let index = 0; index < steps; index += 1) {
      const stepHeight = (height * (index + 1)) / steps
      addBox(
        group,
        width,
        stepHeight,
        treadDepth,
        material,
        0,
        stepHeight / 2,
        (index + 0.5) * treadDepth,
        'step-' + (index + 1),
      )
    }
    return group
  }

  function columnHelper(options = {}) {
    const radius = toNumber(options.radius, 0.25, 0.03, 5)
    const height = toNumber(options.height, 3.2, 0.1, 40)
    const segments = Math.round(toNumber(options.segments, 16, 5, 48))
    const color = toColor(options.color, '#e6e1d5')
    const capital = options.capital !== false
    const base = options.base !== false
    const group = createGroup('column')
    const material = createMaterial({ color, roughness: 0.7, metalness: 0.05 })
    const baseHeight = base ? Math.min(0.28, height * 0.12) : 0
    const capitalHeight = capital ? Math.min(0.24, height * 0.1) : 0
    const shaftHeight = Math.max(0.05, height - baseHeight - capitalHeight)
    if (base) {
      addBox(group, radius * 2.8, baseHeight, radius * 2.8, material, 0, baseHeight / 2, 0, 'column-base')
    }
    addCylinder(group, radius * 0.88, radius, shaftHeight, segments, material, 0, baseHeight, 0, 'column-shaft')
    if (capital) {
      addBox(group, radius * 2.7, capitalHeight, radius * 2.7, material, 0, baseHeight + shaftHeight + capitalHeight / 2, 0, 'column-capital')
    }
    return group
  }

  function railingHelper(options = {}) {
    const length = toNumber(options.length, 3, 0.2, 80)
    const height = toNumber(options.height, 1.05, 0.1, 10)
    const posts = Math.round(toNumber(options.posts, 4, 2, 60))
    const postRadius = toNumber(options.postRadius, 0.04, 0.01, 0.5)
    const horizontalRails = Math.round(toNumber(options.horizontalRails, 2, 1, 5))
    const color = toColor(options.color, '#4a4a4a')
    const group = createGroup('railing')
    const material = createMaterial({ color, roughness: 0.45, metalness: 0.55 })
    for (let index = 0; index < posts; index += 1) {
      const x = posts === 1 ? 0 : -length / 2 + (length * index) / (posts - 1)
      addBox(group, postRadius * 2, height, postRadius * 2, material, x, height / 2, 0, 'railing-post')
    }
    const railSize = Math.max(postRadius * 1.6, 0.035) * 2
    for (let index = 0; index < horizontalRails; index += 1) {
      const y = height - (height / Math.max(1, horizontalRails)) * index
      addBox(group, length, railSize, railSize, material, 0, Math.max(railSize / 2, y), 0, 'railing-rail')
    }
    return group
  }

  function balconyHelper(options = {}) {
    const width = toNumber(options.width, 3, 0.4, 40)
    const depth = toNumber(options.depth, 1.2, 0.3, 20)
    const slabThickness = toNumber(options.slabThickness, 0.14, 0.05, 2)
    const railingHeight = toNumber(options.railingHeight, 1.05, 0.2, 5)
    const color = toColor(options.color, '#d8d2c4')
    const railingColor = toColor(options.railingColor, '#4a4a4a')
    const group = createGroup('balcony')
    const slabMaterial = createMaterial({ color, roughness: 0.75, metalness: 0.05 })
    addBox(group, width, slabThickness, depth, slabMaterial, 0, slabThickness / 2, depth / 2, 'balcony-slab')
    const front = railingHelper({ length: width, height: railingHeight, posts: Math.max(2, Math.round(width / 0.9) + 1), color: railingColor })
    front.position.set(0, slabThickness, depth)
    front.name = 'balcony-railing-front'
    group.add(front)
    for (const side of [-1, 1]) {
      const sideRail = railingHelper({ length: depth, height: railingHeight, posts: Math.max(2, Math.round(depth / 0.9) + 1), color: railingColor })
      sideRail.rotation.y = Math.PI / 2
      sideRail.position.set(side * (width / 2), slabThickness, depth / 2)
      sideRail.name = 'balcony-railing-side'
      group.add(sideRail)
    }
    return group
  }

  function pitchedRoofHelper(options = {}) {
    const width = toNumber(options.width, 8, 0.5, 120)
    const depth = toNumber(options.depth, 6, 0.5, 120)
    const height = toNumber(options.height, 2.2, 0.1, 40)
    const overhang = toNumber(options.overhang, 0.5, 0, 10)
    const color = toColor(options.color, '#7d4b3a')
    const roughness = toNumber(options.roughness, 0.8, 0, 1)
    const group = createGroup('pitched-roof')
    const totalWidth = width + overhang * 2
    const totalDepth = depth + overhang * 2
    const shape = new THREE.Shape()
    shape.moveTo(-totalWidth / 2, 0)
    shape.lineTo(0, height)
    shape.lineTo(totalWidth / 2, 0)
    shape.closePath()
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: totalDepth, bevelEnabled: false, steps: 1 })
    geometry.translate(0, 0, -totalDepth / 2)
    geometry.computeVertexNormals()
    const mesh = new THREE.Mesh(geometry, createMaterial({ color, roughness, metalness: 0.05 }))
    mesh.name = 'pitched-roof-solid'
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    return group
  }

  function corniceHelper(options = {}) {
    const width = toNumber(options.width, 8, 0.3, 120)
    const depth = toNumber(options.depth, 6, 0.3, 120)
    const height = toNumber(options.height, 0.25, 0.04, 5)
    const overhang = toNumber(options.overhang, 0.25, 0, 5)
    const color = toColor(options.color, '#e8e4da')
    const group = createGroup('cornice')
    const material = createMaterial({ color, roughness: 0.75, metalness: 0.05 })
    addBox(group, width + overhang * 2, height, depth + overhang * 2, material, 0, height / 2, 0, 'cornice-band')
    return group
  }

  function parapetHelper(options = {}) {
    const width = toNumber(options.width, 8, 0.4, 120)
    const depth = toNumber(options.depth, 6, 0.4, 120)
    const height = toNumber(options.height, 0.8, 0.05, 10)
    const thickness = toNumber(options.thickness, 0.25, 0.03, Math.min(width, depth) / 3)
    const color = toColor(options.color, '#e8e4da')
    const group = createGroup('parapet')
    const material = createMaterial({ color, roughness: 0.8, metalness: 0.03 })
    addBox(group, width, height, thickness, material, 0, height / 2, depth / 2 - thickness / 2, 'parapet-front')
    addBox(group, width, height, thickness, material, 0, height / 2, -depth / 2 + thickness / 2, 'parapet-back')
    const sideDepth = Math.max(0.01, depth - thickness * 2)
    addBox(group, thickness, height, sideDepth, material, width / 2 - thickness / 2, height / 2, 0, 'parapet-right')
    addBox(group, thickness, height, sideDepth, material, -width / 2 + thickness / 2, height / 2, 0, 'parapet-left')
    return group
  }

  function treeHelper(options = {}) {
    const height = toNumber(options.height, 5, 0.4, 60)
    const trunkHeight = toNumber(options.trunkHeight, Math.min(height * 0.45, 2.2), 0.1, height * 0.8)
    const trunkRadius = toNumber(options.trunkRadius, 0.18, 0.02, 2)
    const crownRadius = toNumber(options.crownRadius, 1.5, 0.1, 20)
    const layers = Math.round(toNumber(options.layers, 3, 1, 6))
    const trunkColor = toColor(options.trunkColor, '#6b4a2f')
    const leafColor = toColor(options.leafColor, '#3f7d3a')
    const group = createGroup('tree')
    const trunkMaterial = createMaterial({ color: trunkColor, roughness: 0.92, metalness: 0 })
    addCylinder(group, trunkRadius * 0.8, trunkRadius, trunkHeight, 10, trunkMaterial, 0, 0, 0, 'tree-trunk')
    const leafMaterial = createMaterial({ color: leafColor, roughness: 0.88, metalness: 0 })
    const crownHeight = Math.max(0.2, height - trunkHeight)
    for (let index = 0; index < layers; index += 1) {
      const ratio = layers === 1 ? 1 : index / (layers - 1)
      const radius = crownRadius * (1 - ratio * 0.42)
      const layerHeight = crownHeight / layers
      const geometry = new THREE.SphereGeometry(Math.max(0.08, radius), 10, 7)
      const mesh = new THREE.Mesh(geometry, leafMaterial)
      mesh.scale.y = 0.78
      mesh.position.set(0, trunkHeight + layerHeight * (index + 0.55), 0)
      mesh.name = 'tree-crown-' + (index + 1)
      mesh.castShadow = true
      mesh.receiveShadow = true
      group.add(mesh)
    }
    return group
  }

  function streetLightHelper(options = {}) {
    const height = toNumber(options.height, 4.5, 0.8, 30)
    const armLength = toNumber(options.armLength, 1.1, 0.2, 8)
    const poleColor = toColor(options.poleColor, '#3b4045')
    const lampColor = toColor(options.lampColor, '#fff2cc')
    const lampEmissive = options.lampEmissive !== false
    const group = createGroup('street-light')
    const poleMaterial = createMaterial({ color: poleColor, roughness: 0.5, metalness: 0.6 })
    const radius = Math.max(0.06, height * 0.04)
    addCylinder(group, radius * 1.2, radius * 1.6, 0.26, 12, poleMaterial, 0, 0, 0, 'street-light-base')
    addCylinder(group, radius * 0.7, radius, height, 12, poleMaterial, 0, 0, 0, 'street-light-pole')
    addBox(group, armLength, radius * 1.4, radius * 1.4, poleMaterial, armLength / 2, height - radius, 0, 'street-light-arm')
    const lampMaterial = createMaterial({
      color: lampColor,
      roughness: 0.35,
      metalness: 0.1,
      ...(lampEmissive ? { emissive: lampColor, emissiveIntensity: 0.9 } : {}),
    })
    addBox(group, Math.max(0.32, armLength * 0.6), 0.14, 0.24, lampMaterial, armLength, height - 0.16, 0, 'street-light-lamp')
    return group
  }

  function benchHelper(options = {}) {
    const width = toNumber(options.width, 1.8, 0.4, 10)
    const depth = toNumber(options.depth, 0.55, 0.2, 4)
    const seatHeight = toNumber(options.seatHeight, 0.45, 0.15, 2)
    const color = toColor(options.color, '#9b6b43')
    const legColor = toColor(options.legColor, '#3d3d3d')
    const backrest = options.backrest !== false
    const group = createGroup('bench')
    const seatMaterial = createMaterial({ color, roughness: 0.72, metalness: 0.03 })
    const legMaterial = createMaterial({ color: legColor, roughness: 0.45, metalness: 0.55 })
    const seatThickness = Math.min(0.08, seatHeight * 0.35)
    const legHeight = Math.max(0.05, seatHeight - seatThickness)
    addBox(group, width, seatThickness, depth, seatMaterial, 0, legHeight + seatThickness / 2, 0, 'bench-seat')
    const legSize = 0.07
    for (const x of [-width / 2 + 0.12, width / 2 - 0.12]) {
      for (const z of [-depth / 2 + 0.08, depth / 2 - 0.08]) {
        addBox(group, legSize, legHeight, legSize, legMaterial, x, legHeight / 2, z, 'bench-leg')
      }
    }
    if (backrest) {
      const backHeight = Math.min(0.5, seatHeight * 1.1)
      addBox(group, width, backHeight, 0.06, seatMaterial, 0, seatHeight + backHeight / 2 - 0.02, -depth / 2 + 0.03, 'bench-backrest')
      for (const x of [-width / 2 + 0.16, width / 2 - 0.16]) {
        addBox(group, legSize, backHeight, legSize, legMaterial, x, seatHeight + backHeight / 2 - 0.02, -depth / 2 + 0.03, 'bench-backrest-post')
      }
    }
    return group
  }

  function roadMarkingHelper(options = {}) {
    const length = toNumber(options.length, 3, 0.1, 200)
    const width = toNumber(options.width, 0.15, 0.02, 3)
    const thickness = toNumber(options.thickness, 0.02, 0.005, 0.2)
    const color = toColor(options.color, '#f2f2f2')
    const dashed = options.dashed === true
    const group = createGroup('road-marking')
    const material = createMaterial({ color, roughness: 0.6, metalness: 0.02 })
    if (!dashed) {
      addBox(group, length, thickness, width, material, 0, thickness / 2, 0, 'road-marking-line')
    } else {
      const dashLength = toNumber(options.dashLength, 1, 0.1, length)
      const gap = toNumber(options.gap, 1, 0.05, 20)
      let cursor = 0
      let index = 0
      while (cursor + dashLength <= length + 1e-6 && index < 200) {
        addBox(
          group,
          dashLength,
          thickness,
          width,
          material,
          -length / 2 + cursor + dashLength / 2,
          thickness / 2,
          0,
          'road-marking-dash-' + (index + 1),
        )
        cursor += dashLength + gap
        index += 1
      }
    }
    return group
  }

  return {
    createMaterial,
    window: windowHelper,
    windowGrid: windowGridHelper,
    door: doorHelper,
    canopy: canopyHelper,
    steps: stepsHelper,
    column: columnHelper,
    railing: railingHelper,
    balcony: balconyHelper,
    pitchedRoof: pitchedRoofHelper,
    cornice: corniceHelper,
    parapet: parapetHelper,
    tree: treeHelper,
    streetLight: streetLightHelper,
    bench: benchHelper,
    roadMarking: roadMarkingHelper,
  }
}
