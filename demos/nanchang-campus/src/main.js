import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import './style.css'

const root = document.querySelector('#app')
root.innerHTML = `
<main class="shell">
  <header class="topbar"><div class="brand"><span class="brand-mark">W</span><div><strong>WORLDWEAVE</strong><small>3D CAMPUS BUILDER</small></div></div><div class="top-meta"><span class="live-dot"></span> PURE 3D SCENE <i>·</i> NANCHANG</div></header>
  <section class="intro"><div><p class="eyebrow">WORLD RECONSTRUCTION / 3D BLOCKOUT</p><h1>南昌工学院 <span>·</span> 三维校园场景</h1><p class="sub">基于现有校园导览数字化数据构建的 3D 空间底稿；建筑体量为待校准模型</p></div><div class="status"><b>3D BLOCKOUT</b><small>IMAGE-SPACE / NOT GEOREFERENCED</small></div></section>
  <section class="workspace"><div class="viewport"><div id="scene"></div><div class="scene-tag">IMAGE-SPACE LOCAL METRIC <span>·</span> ORBIT / PAN / ZOOM</div><div id="loading" class="loading">正在构建三维校园…</div><div id="error" class="error" hidden></div><div id="selection" class="selection">选择建筑查看模型信息</div></div>
  <aside class="panel"><div class="panel-head"><span>场景图层</span><small>SCENE</small></div><div id="layers"></div><div class="panel-divider"></div><div class="panel-head"><span>模型信息</span><small>INSPECTOR</small></div><div id="inspector" class="inspector"><b>未选择对象</b><p>点击建筑体块查看对象信息。</p></div><div class="panel-divider"></div><div class="panel-head"><span>视图控制</span><small>VIEW</small></div><button id="reset">重置视角 ↗</button><button id="top-view" class="secondary-action">俯视校园 ↗</button><button id="toggle-wire" class="secondary-action">切换建筑线框 ↗</button><button id="calibrated-view" class="secondary-action">查看校准空间候选 ↗</button><p class="panel-note">当前阶段为纯 3D 空间构建：建筑按导览图中的组团/地标占地生成可交互体量，层数与高度为演示参数；道路、水体、运动区和绿地均为相对布局。尚未与卫星影像或 WGS84 坐标配准。</p></aside></section>
  <footer><span>数据：南昌工学院校园导览图数字化层</span><span>模型精度：空间关系示意 / 非测绘成果</span><span class="footer-right">WORLDWEAVE / SOUTHYOUTH</span></footer>
</main>`

const host = document.querySelector('#scene')
const scene = new THREE.Scene()
scene.background = new THREE.Color('#b9c8c3')
scene.fog = new THREE.Fog('#b9c8c3', 1700, 4200)
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 10000)
camera.position.set(1180, 1050, 1420)
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.12
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFSoftShadowMap
host.appendChild(renderer.domElement)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
controls.dampingFactor = 0.06
controls.target.set(0, 0, 0)
controls.maxPolarAngle = Math.PI * 0.49
controls.minDistance = 160
controls.maxDistance = 3600
scene.add(new THREE.HemisphereLight(0xe8f0ed, 0x65766f, 2.0))
const sun = new THREE.DirectionalLight(0xfff1d9, 2.6)
sun.position.set(-600, 1400, 800)
sun.castShadow = true
sun.shadow.mapSize.set(2048, 2048)
sun.shadow.camera.left = -1500; sun.shadow.camera.right = 1500
sun.shadow.camera.top = 1500; sun.shadow.camera.bottom = -1500
scene.add(sun)
const ambient = new THREE.AmbientLight(0xffffff, 0.35)
scene.add(ambient)

const world = new THREE.Group()
scene.add(world)
const calibratedRoot = new THREE.Group()
calibratedRoot.name = 'calibrated-local-candidates'
calibratedRoot.visible = false
world.add(calibratedRoot)
const layerGroups = {}
const raycaster = new THREE.Raycaster()
const pointer = new THREE.Vector2()
const selectable = []
const palette = { building: 0xd6c7ad, landmark: 0xc7b18f, water: 0x6ea8b4, greenery: 0x799b78, sports: 0xb7a58a, road: 0xe4ddc9 }
const layerNames = { buildings: '建筑体量', roads: '道路系统', water: '水体', sports: '运动场地', greenery: '绿化与开放空间', campus: '校园空间范围' }
const bounds = { xMin: 125, yMin: 159, xMax: 1315, yMax: 877 }
const SCALE = 1.55
const point = ([px, py]) => new THREE.Vector3((px - (bounds.xMin + bounds.xMax) / 2) * SCALE, 0, (py - (bounds.yMin + bounds.yMax) / 2) * SCALE)
function makeShape(ring) {
  const s = new THREE.Shape()
  ring.forEach((p, i) => { const v = point(p); if (!i) s.moveTo(v.x, -v.z); else s.lineTo(v.x, -v.z) })
  s.closePath()
  return s
}
function polygonMesh(ring, material, y = 0) {
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(makeShape(ring)), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = y
  mesh.receiveShadow = true
  return mesh
}
function addOutline(group, ring, color, y = 0.8) {
  const pts = ring.map(p => { const v = point(p); return new THREE.Vector3(v.x, y, v.z) })
  group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.75 })))
}
function extrudeBuilding(group, feature) {
  const ring = feature.coordinates?.[0]
  if (!ring || ring.length < 4) return
  const landmark = feature.category === 'landmark-footprint'
  // Heights are visual placeholders, not surveyed storey counts.
  const height = landmark ? 54 : 30 + (feature.id?.length % 3) * 6
  const floors = Math.max(2, Math.round(height / 12))
  const shape = makeShape(ring)
  const material = new THREE.MeshStandardMaterial({ color: landmark ? palette.landmark : palette.building, roughness: 0.78, metalness: 0.03 })
  const body = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, steps: 1 }), material)
  body.rotation.x = -Math.PI / 2
  body.castShadow = true
  body.receiveShadow = true
  body.userData = {
    id: feature.id || 'unidentified',
    name: feature.name || '未命名建筑',
    category: landmark ? '导览图标注地标占地' : '组团级建筑体量',
    height,
    floors,
    confidence: feature.confidence || '未标注',
    source: feature.source || 'campus guide digitization',
    note: feature.note || '导览图数字化占地；非测绘级单体建筑轮廓'
  }
  group.add(body)
  selectable.push(body)
  const roof = polygonMesh(ring, new THREE.MeshStandardMaterial({ color: landmark ? 0xb89b72 : 0xcbb99a, roughness: 0.88 }), height + 0.5)
  group.add(roof)
  // Subtle floor bands provide readable 3D scale without pretending to model real facades.
  for (let floor = 1; floor < floors; floor++) addOutline(group, ring, 0x887b67, (height / floors) * floor)
  addOutline(group, ring, 0x665b4d, 1)
}
function addRoad(group, coords, major = false) {
  if (!coords || coords.length < 2) return
  const pts = coords.map(p => { const v = point(p); return new THREE.Vector3(v.x, 1.8, v.z) })
  const curve = new THREE.CatmullRomCurve3(pts)
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(24, pts.length * 8), major ? 7 : 3.2, 7, false), new THREE.MeshStandardMaterial({ color: palette.road, roughness: 1 }))
  mesh.receiveShadow = true
  group.add(mesh)
}
function addTree(group, x, z, scale = 1) {
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(1.2 * scale, 1.8 * scale, 9 * scale, 6), new THREE.MeshStandardMaterial({ color: 0x806d55 }))
  trunk.position.set(x, 4.5 * scale, z)
  const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(7.5 * scale, 1), new THREE.MeshStandardMaterial({ color: 0x648765, roughness: 1 }))
  crown.position.set(x, 12 * scale, z)
  crown.castShadow = true
  group.add(trunk, crown)
}
function pointInRing(x, y, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    const crosses = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi)
    if (crosses) inside = !inside
  }
  return inside
}
function normalizeFeature(feature) {
  const properties = feature.properties || feature
  const geometry = feature.geometry || feature
  return {
    ...feature,
    id: properties.id || properties.candidate_id || feature.id || 'feature',
    name: properties.name || properties.label || '未命名对象',
    category: properties.category || properties.layer || properties.dataset_role || properties.feature_type || 'unclassified',
    type: geometry.type || feature.type,
    coordinates: geometry.coordinates || feature.coordinates,
    confidence: properties.confidence,
    source: properties.source,
    note: properties.note
  }
}
function featureRing(feature) {
  if (feature.type === 'Polygon') return feature.coordinates?.[0] || []
  if (feature.type === 'MultiPolygon') return feature.coordinates?.[0]?.[0] || []
  return []
}
function makeLayer(name) { const g = new THREE.Group(); g.name = name; world.add(g); layerGroups[name] = g; return g }
function addGround() {
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2500, 1700), new THREE.MeshStandardMaterial({ color: 0x9daf91, roughness: 1 }))
  ground.rotation.x = -Math.PI / 2; ground.position.y = -5; ground.receiveShadow = true; world.add(ground)
  const edge = new THREE.GridHelper(2500, 50, 0x81927e, 0x9aaa94)
  edge.position.y = -4.7; edge.material.transparent = true; edge.material.opacity = 0.16; world.add(edge)
}
function renderGuide(data) {
  addGround()
  const buildings = makeLayer('buildings'), roads = makeLayer('roads'), water = makeLayer('water'), sports = makeLayer('sports'), greenery = makeLayer('greenery'), campus = makeLayer('campus')
  for (const f of data.features) {
    const ring = featureRing(f)
    if (f.type === 'Polygon' && ring.length < 4) continue
    if (f.category === 'building-cluster' || f.category === 'landmark-footprint') extrudeBuilding(buildings, f)
    else if (f.category === 'water' && f.type === 'Polygon') {
      water.add(polygonMesh(ring, new THREE.MeshStandardMaterial({ color: palette.water, roughness: 0.28, metalness: 0.12, transparent: true, opacity: 0.94 }), 0.7))
      addOutline(water, ring, 0x4f8994, 1.1)
    } else if (f.category === 'sports' && f.type === 'Polygon') {
      sports.add(polygonMesh(ring, new THREE.MeshStandardMaterial({ color: palette.sports, roughness: 0.95 }), 0.2))
      addOutline(sports, ring, 0x8e8068, 1.1)
    } else if ((f.category === 'greenery' || f.category === 'campus-area') && f.type === 'Polygon') {
      greenery.add(polygonMesh(ring, new THREE.MeshStandardMaterial({ color: f.category === 'campus-area' ? 0x91a985 : palette.greenery, roughness: 1, transparent: f.category === 'campus-area', opacity: f.category === 'campus-area' ? 0.24 : 1 }), 0.1))
      if (f.category === 'greenery') {
        const xs = ring.map(p => p[0]), ys = ring.map(p => p[1])
        const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
        let planted = 0
        for (let y = minY + 18; y < maxY && planted < 22; y += 43) {
          for (let x = minX + 18; x < maxX && planted < 22; x += 47) {
            if (!pointInRing(x, y, ring)) continue
            const v = point([x, y])
            addTree(greenery, v.x, v.z, 0.62 + (planted % 4) * 0.1)
            planted++
          }
        }
      }
    } else if (f.category === 'road' && f.type === 'LineString') addRoad(roads, f.coordinates, /外围|主通道/.test(f.name))
    else if (f.category === 'reference-frame' && f.type === 'Polygon') addOutline(campus, ring, 0x657d70, 2)
  }
}
function localPoint([x, y]) {
  const scale = 1.35
  return new THREE.Vector3(x * scale, 0, -y * scale)
}
function addLocalPolygon(group, coordinates, material, y = 0) {
  const ring = coordinates?.[0]
  if (!ring || ring.length < 4) return
  const shape = new THREE.Shape()
  ring.forEach(([x, yy], i) => {
    const v = localPoint([x, yy])
    if (!i) shape.moveTo(v.x, -v.z)
    else shape.lineTo(v.x, -v.z)
  })
  shape.closePath()
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), material)
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = y
  mesh.receiveShadow = true
  group.add(mesh)
}
function addLocalOutline(group, coordinates, color, y = 1.2) {
  const ring = coordinates?.[0]
  if (!ring || ring.length < 4) return
  const points = ring.map(p => { const v = localPoint(p); return new THREE.Vector3(v.x, y, v.z) })
  group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.94 })))
}
function renderCalibratedCandidates(data) {
  const roofLayer = new THREE.Group(), osmBuildings = new THREE.Group(), roads = new THREE.Group()
  const context = new THREE.Group()
  calibratedRoot.add(context, roads, osmBuildings, roofLayer)
  for (const feature of data.features) {
    const role = feature.properties?.dataset_role
    const geometry = feature.geometry || {}
    const coords = geometry.coordinates
    if (role === 'building-roof-candidate' && geometry.type === 'Polygon') {
      addLocalPolygon(roofLayer, coords, new THREE.MeshStandardMaterial({ color: 0xe3a34b, transparent: true, opacity: 0.34, side: THREE.DoubleSide, roughness: 1 }), 0.7)
      addLocalOutline(roofLayer, coords, 0xb87928, 1.8)
    } else if (role === 'osm-building-candidate' && geometry.type === 'Polygon') {
      addLocalPolygon(osmBuildings, coords, new THREE.MeshStandardMaterial({ color: 0x71869a, transparent: true, opacity: 0.32, side: THREE.DoubleSide }), 0.8)
      addLocalOutline(osmBuildings, coords, 0x405a70, 2.4)
    } else if (role === 'road' && geometry.type === 'LineString') {
      const points = coords.map(p => { const v = localPoint(p); return new THREE.Vector3(v.x, 1.5, v.z) })
      if (points.length > 1) roads.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), Math.max(24, points.length * 8), 3.2, 7, false), new THREE.MeshStandardMaterial({ color: palette.road, roughness: 1 })))
    } else if (role === 'water' && geometry.type === 'Polygon') {
      addLocalPolygon(context, coords, new THREE.MeshStandardMaterial({ color: palette.water, transparent: true, opacity: 0.82, roughness: 0.3 }), 0.4)
      addLocalOutline(context, coords, 0x3e7e8b, 1.2)
    } else if (role === 'sports' && geometry.type === 'Polygon') {
      addLocalPolygon(context, coords, new THREE.MeshStandardMaterial({ color: palette.sports, roughness: 0.95 }), 0.2)
      addLocalOutline(context, coords, 0x8e8068, 1.1)
    } else if (role === 'campus-boundary' && geometry.type === 'Polygon') {
      addLocalOutline(context, coords, 0x607b68, 0.9)
    } else if (role === 'campus-boundary' && geometry.type === 'MultiPolygon') {
      for (const polygon of coords) addLocalOutline(context, polygon, 0x607b68, 0.9)
    } else if (role === 'landuse' && geometry.type === 'Polygon') {
      addLocalPolygon(context, coords, new THREE.MeshStandardMaterial({ color: 0x799b78, transparent: true, opacity: 0.22 }), 0.12)
    }
  }
  calibratedRoot.userData.layerCounts = { roofCandidates: data.features.filter(f => f.properties?.dataset_role === 'building-roof-candidate').length, osmBuildings: data.features.filter(f => f.properties?.dataset_role === 'osm-building-candidate').length }
}
function resize() {
  const w = host.clientWidth, h = host.clientHeight
  if (!w || !h) return
  camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h, false)
}
new ResizeObserver(resize).observe(host); resize()
function fitView(top = false) {
  controls.target.set(0, 0, 0)
  camera.up.set(0, 1, 0)
  camera.position.set(top ? 0 : 1180, top ? 2050 : 1050, top ? 1 : 1420)
  controls.update()
}
document.querySelector('#reset').addEventListener('click', () => fitView(false))
document.querySelector('#top-view').addEventListener('click', () => fitView(true))
let wire = false
document.querySelector('#toggle-wire').addEventListener('click', () => {
  wire = !wire
  layerGroups.buildings?.traverse(o => { if (o.isMesh && o.material?.isMaterial) o.material.wireframe = wire })
})
let calibratedMode = false
document.querySelector('#calibrated-view').addEventListener('click', async () => {
  const button = document.querySelector('#calibrated-view')
  if (!calibratedRoot.children.length) {
    button.disabled = true
    button.textContent = '正在加载校准候选…'
    try {
      const response = await fetch('/data/georeferenced/campus-local-candidates-v1.geojson')
      if (!response.ok) throw new Error('校准空间数据加载失败：' + response.status)
      renderCalibratedCandidates(await response.json())
    } catch (error) {
      document.querySelector('#error').hidden = false
      document.querySelector('#error').textContent = error.message
      button.disabled = false
      button.textContent = '查看校准空间候选 ↗'
      return
    }
    button.disabled = false
  }
  calibratedMode = !calibratedMode
  calibratedRoot.visible = calibratedMode
  Object.values(layerGroups).forEach(group => { group.visible = !calibratedMode })
  button.textContent = calibratedMode ? '返回导览图空间 ↗' : '查看校准空间候选 ↗'
  document.querySelector('.scene-tag').textContent = calibratedMode
    ? 'CALIBRATED LOCAL SPACE · ROOF OUTLINES ARE UNVERIFIED'
    : 'IMAGE-SPACE LOCAL METRIC · ORBIT / PAN / ZOOM'
  document.querySelector('#selection').textContent = calibratedMode
    ? '校准空间候选：屋顶轮廓仅供核验，不代表最终建筑模型'
    : '选择建筑查看模型信息'
  fitView(false)
})
host.addEventListener('pointerdown', event => {
  const rect = host.getBoundingClientRect()
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
  raycaster.setFromCamera(pointer, camera)
  const hit = raycaster.intersectObjects(selectable, false)[0]
  const data = hit?.object.userData
  const inspector = document.querySelector('#inspector')
  if (data?.name) {
    inspector.replaceChildren()
    const title = document.createElement('b')
    title.textContent = data.name
    inspector.appendChild(title)
    for (const value of [
      `对象编号：${data.id}`,
      data.category,
      `演示体量：约 ${data.floors} 层 / ${data.height} 场景单位`,
      `数据置信度：${data.confidence}`
    ]) {
      const line = document.createElement('p')
      line.textContent = value
      inspector.appendChild(line)
    }
    const note = document.createElement('small')
    note.textContent = data.note
    inspector.appendChild(note)
    document.querySelector('#selection').textContent = data.name
  }
})
function addLayerControls() {
  const host = document.querySelector('#layers')
  for (const [key, group] of Object.entries(layerGroups)) {
    const row = document.createElement('label'); row.className = 'layer-row'
    row.innerHTML = `<span class="swatch" style="--swatch:#${({buildings:0xd6c7ad,roads:0xe4ddc9,water:0x6ea8b4,sports:0xb7a58a,greenery:0x799b78,campus:0x657d70})[key].toString(16)}"></span><span class="layer-name">${layerNames[key]}</span><input type="checkbox" checked>`
    row.querySelector('input').addEventListener('change', e => { group.visible = e.target.checked })
    host.appendChild(row)
  }
}
function animate() { requestAnimationFrame(animate); controls.update(); renderer.render(scene, camera) }
animate()
async function load() {
  try {
    const response = await fetch('/data/campus-layout.json')
    if (!response.ok) throw new Error('校园空间数据加载失败：' + response.status)
    const data = await response.json()
    if (!Array.isArray(data.features)) throw new Error('校园空间数据格式不正确：缺少 features 数组')
    data.features = data.features.map(normalizeFeature)
    renderGuide(data)
    addLayerControls()
    document.querySelector('#loading').remove()
  } catch (e) {
    document.querySelector('#loading').remove()
    const error = document.querySelector('#error'); error.hidden = false; error.textContent = e.message
  }
}
load()
