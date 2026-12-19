import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { wgs84ToLocal } from './data/coordinates.js'
import './style.css'

const root = document.querySelector('#app')
root.innerHTML = `
  <main class="shell">
    <header class="topbar">
      <div class="brand"><span class="brand-mark">W</span><div><strong>WORLDWEAVE</strong><small>CAMPUS SPATIAL LAB</small></div></div>
      <div class="top-meta"><span class="live-dot"></span> GIS DATA REVIEW <i>·</i> NANCHANG</div>
    </header>
    <section class="intro">
      <div><p class="eyebrow">CAMPUS RECONSTRUCTION / 01</p><h1>南昌工学院<span> · </span>校园空间底图</h1><p class="sub">优先还原校园整体占地、建筑分布与空间关系的三维示意</p></div>
      <div class="status"><b>ROUND 06</b><small>OSM SPATIAL AUDIT</small></div>
    </section>
    <section class="workspace">
      <div class="viewport"><div id="scene"></div><div class="scene-tag">WGS84 → UTM 50N <span>·</span> LOCAL METRIC SPACE</div><div id="reference-view" class="reference-view" hidden><img src="/data/gis/reference/official-campus-layout-schematic.svg" alt="依据官方校园导览图整理的空间结构示意"><span>参考图结构示意 · 非比例地图 · 未做地理配准</span></div><div id="loading" class="loading">正在载入空间图层…</div><div id="error" class="error" hidden></div></div>
      <aside class="panel">
        <div class="panel-head"><span>图层管理</span><small>LAYERS</small></div>
        <div id="layers"></div>
        <div class="panel-divider"></div>
        <div class="panel-head"><span>数据质量</span><small>QA STATUS</small></div>
        <div class="qa-list">
          <div><span>整体占地布局</span><b class="warn">示意图参考</b></div>
          <div><span>建筑分布</span><b class="warn">组团级参考</b></div>
          <div><span>建筑高度</span><b>演示参数</b></div>
          <div><span>地理配准</span><b>未完成</b></div>
        </div>
        <p class="panel-note">校园导览图用于恢复整体空间关系；建筑按组团占地生成简化体块，高度仅为视觉演示参数，不代表实测。导览图像素坐标与 WGS84 图层尚未完成配准。</p>
        <button id="reset">重置视角 ↗</button><button id="view-mode" class="secondary-action">切换至三维视角 ↗</button><button id="reference-mode" class="secondary-action">查看校园导览结构 ↗</button>
      </aside>
    </section>
    <footer><span>© OpenStreetMap contributors</span><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">数据署名与许可 ↗</a><span class="footer-right">WORLDWEAVE / SOUTHYOUTH</span></footer>
  </main>`

const sceneHost = document.querySelector('#scene')
const scene = new THREE.Scene()
scene.background = new THREE.Color('#111e29')
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 10000)
camera.position.set(-250, 1500, -390)
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.15
sceneHost.appendChild(renderer.domElement)
const controls = new OrbitControls(camera, renderer.domElement)
controls.enableDamping = true
camera.up.set(0, 0, -1)
controls.target.set(-250, 0, -390)
controls.maxPolarAngle = Math.PI / 2
controls.minDistance = 100
controls.maxDistance = 4500
scene.add(new THREE.HemisphereLight(0xdce9ef, 0x263b43, 2.0))
const sun = new THREE.DirectionalLight(0xffe6c5, 2.2)
sun.position.set(-500, 900, 400)
scene.add(sun)
const grid = new THREE.GridHelper(2200, 44, 0x29404b, 0x1c303b)
grid.position.set(-250, -1, -390)
scene.add(grid)
const ground = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), new THREE.MeshStandardMaterial({ color: 0x172832, roughness: 1 }))
ground.rotation.x = -Math.PI / 2
ground.position.y = -2
scene.add(ground)

const groups = {}
const palette = { boundary: 0x90a6a8, buildings: 0xe6c99a, overtureBuildings: 0x8ec7c2, overtureParts: 0xc1a3d8, roads: 0xb1a995, water: 0x4d91a5, sports: 0x8b9c76, pois: 0xf0a66b, greenery: 0x557b65 }
const labels = { boundary: '校园范围候选', buildings: 'OSM 建筑候选', overtureBuildings: 'Overture 建筑候选', overtureParts: 'Overture 建筑分体', roads: '道路', water: '水体', sports: '运动场地', pois: 'POI', greenery: '绿地' }
const paths = {
  boundary: 'round6-campus-boundary.geojson', buildings: 'round6-buildings.geojson',
  overtureBuildings: 'overture-buildings.geojson', overtureParts: 'overture-building-parts.geojson',
  roads: 'roads.geojson', water: 'water.geojson', sports: 'sports.geojson',
  pois: 'pois.geojson', greenery: 'greenery.geojson'
}
const base = '/data/gis/candidates/'
const toXZ = (point) => wgs84ToLocal(point)

function addPolygon(group, coordinates, color, opacity = 0.8, y = 0) {
  const outer = coordinates[0]
  if (!outer || outer.length < 4) return
  const toShapePath = (ring) => {
    const points = ring.map(toXZ)
    const path = new THREE.Path()
    path.moveTo(points[0][0], -points[0][1])
    for (let i = 1; i < points.length; i++) path.lineTo(points[i][0], -points[i][1])
    path.closePath()
    return path
  }
  const shape = new THREE.Shape()
  const outerPath = toShapePath(outer)
  shape.copy(outerPath)
  for (const ring of coordinates.slice(1)) {
    if (ring?.length >= 4) shape.holes.push(toShapePath(ring))
  }
  const points = outer.map(toXZ)
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, side: THREE.DoubleSide, depthWrite: opacity >= 1 }))
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = y
  group.add(mesh)
  const linePoints = points.map(([x, z]) => new THREE.Vector3(x, y + 0.25, z))
  const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(linePoints), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 }))
  group.add(outline)
}
function addLine(group, coordinates, color) {
  const pts = coordinates.map(([lon, lat]) => { const [x, z] = toXZ([lon, lat]); return new THREE.Vector3(x, 0.5, z) })
  if (pts.length < 2) return
  group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.82 })))
}
function addPoint(group, coordinates, color) {
  const [x, z] = toXZ(coordinates)
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(4, 12, 8), new THREE.MeshBasicMaterial({ color }))
  mesh.position.set(x, 5, z)
  group.add(mesh)
}
function renderFeature(group, feature, key) {
  const g = feature.geometry
  if (!g) return
  const color = palette[key]
  if (g.type === 'Polygon') addPolygon(group, g.coordinates, color, key === 'boundary' ? 0.08 : 0.72, key === 'water' ? 1 : 0)
  if (g.type === 'MultiPolygon') g.coordinates.forEach(poly => addPolygon(group, poly, color, 0.72, key === 'water' ? 1 : 0))
  if (g.type === 'LineString') addLine(group, g.coordinates, color)
  if (g.type === 'MultiLineString') g.coordinates.forEach(line => addLine(group, line, color))
  if (g.type === 'Point') addPoint(group, g.coordinates, color)
}
function resize() {
  const w = sceneHost.clientWidth, h = sceneHost.clientHeight
  if (!w || !h) return
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  renderer.setSize(w, h, false)
}
new ResizeObserver(resize).observe(sceneHost)
resize()
let viewMode = 'top'
function setView(mode) {
  viewMode = mode
  controls.target.set(-250, 0, -390)
  if (mode === 'top') {
    camera.up.set(0, 0, -1)
    camera.position.set(-250, 1500, -390)
    document.querySelector('#view-mode').textContent = '切换至三维视角 ↗'
  } else {
    camera.up.set(0, 1, 0)
    camera.position.set(-250, 780, 550)
    document.querySelector('#view-mode').textContent = '切换至二维俯视 ↗'
  }
  controls.update()
}
document.querySelector('#reset').addEventListener('click', () => setView(viewMode))
document.querySelector('#view-mode').addEventListener('click', () => setView(viewMode === 'top' ? '3d' : 'top'))
const referenceView = document.querySelector('#reference-view')
document.querySelector('#reference-mode').addEventListener('click', () => {
  const opening = referenceView.hidden
  referenceView.hidden = !opening
  document.querySelector('#reference-mode').textContent = opening ? '返回 GIS 空间图层 ↗' : '查看校园导览结构 ↗'
})
function animate() { requestAnimationFrame(animate); controls.update(); renderer.render(scene, camera) }
animate()

async function load() {
  const layerHost = document.querySelector('#layers')
  const loading = document.querySelector('#loading')
  const error = document.querySelector('#error')
  try {
    const entries = await Promise.all(Object.entries(paths).map(async ([key, file]) => {
      const response = await fetch(base + file)
      if (!response.ok && (key === 'overtureBuildings' || key === 'overtureParts') && response.status === 404) return [key, null]
      if (!response.ok) throw new Error(`图层读取失败：${file} (${response.status})`)
      return [key, await response.json()]
    }))
    for (const [key, collection] of entries) {
      if (!collection) continue
      const group = new THREE.Group()
      group.name = key
      collection.features.forEach(feature => renderFeature(group, feature, key))
      groups[key] = group
      scene.add(group)
      const row = document.createElement('label')
      row.className = 'layer-row'
      const count = collection.features.length
      row.innerHTML = `<span class="swatch" style="--swatch:#${palette[key].toString(16).padStart(6, '0')}"></span><span class="layer-name">${labels[key]}</span><small>${count}</small><input type="checkbox" ${count ? 'checked' : 'disabled'}>`
      const input = row.querySelector('input')
      input.addEventListener('change', () => { group.visible = input.checked })
      layerHost.appendChild(row)
    }
    // Reference-map digitization is intentionally kept in image coordinates.
    // It is a separate review layer and is NOT geographically registered to OSM.
    const guideResponse = await fetch('/data/campus-layout.json')
    if (!guideResponse.ok) throw new Error(`导览图数字化图层读取失败 (${guideResponse.status})`)
    const guideData = await guideResponse.json()
    const guideGroup = new THREE.Group()
    guideGroup.name = 'guideDigitization'
    // This image-pixel layer is not registered to WGS84; keep it hidden until explicitly enabled.
    guideGroup.visible = false
    const bounds = guideData.source.imageBounds
    const guideScale = 1.35
    const mapPoint = ([px, py]) => [
      -250 + (px - (bounds.xMin + bounds.xMax) / 2) * guideScale,
      -390 + (py - (bounds.yMin + bounds.yMax) / 2) * guideScale
    ]
    const guideColors = {
      water: 0x4d91a5, greenery: 0x557b65, road: 0xb1a995, 'reference-frame': 0x73808a,
      sports: 0x8b9c76, 'building-cluster': 0xe6a18f,
      'landmark-footprint': 0xe6c99a, 'campus-area': 0x8c9f7d
    }
    for (const feature of guideData.features) {
      const color = guideColors[feature.category] ?? 0xb8b8a8
      if (feature.type === 'Polygon') {
        const ring = feature.coordinates?.[0]
        if (!ring || ring.length < 4) continue
        const points = ring.map(mapPoint)
        const shape = new THREE.Shape()
        points.forEach(([x, z], i) => i === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z))
        shape.closePath()
        const isBuilding = feature.category === 'building-cluster' || feature.category === 'landmark-footprint'
        if (isBuilding) {
          // The guide map provides block-level occupancy only. Extrusion is a
          // visual massing proxy, not a surveyed footprint or measured height.
          const height = feature.category === 'landmark-footprint' ? 30 : 18
          const mass = new THREE.Mesh(
            new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 1 }),
            new THREE.MeshStandardMaterial({
              color: feature.category === 'landmark-footprint' ? 0xd9b98f : 0xb9a58b,
              roughness: 0.88, metalness: 0.02
            })
          )
          mass.rotation.x = -Math.PI / 2
          mass.position.y = 0
          guideGroup.add(mass)
          const baseLine = new THREE.LineLoop(
            new THREE.BufferGeometry().setFromPoints(points.map(([x, z]) => new THREE.Vector3(x, 0.35, z))),
            new THREE.LineBasicMaterial({ color: 0x6e6254, transparent: true, opacity: 0.9 })
          )
          const roofLine = new THREE.LineLoop(
            new THREE.BufferGeometry().setFromPoints(points.map(([x, z]) => new THREE.Vector3(x, height + 0.2, z))),
            new THREE.LineBasicMaterial({ color: 0xe5d5bd, transparent: true, opacity: 0.85 })
          )
          guideGroup.add(baseLine, roofLine)
        } else {
          if (['water', 'greenery', 'sports', 'campus-area'].includes(feature.category)) {
            const fill = new THREE.Mesh(
              new THREE.ShapeGeometry(shape),
              new THREE.MeshBasicMaterial({
                color, transparent: true,
                opacity: feature.category === 'campus-area' ? 0.045 : 0.22,
                side: THREE.DoubleSide, depthWrite: false
              })
            )
            fill.rotation.x = -Math.PI / 2
            fill.position.y = feature.category === 'water' ? 0.8 : 0.18
            guideGroup.add(fill)
          }
          const line = new THREE.LineLoop(
            new THREE.BufferGeometry().setFromPoints(points.map(([x, z]) => new THREE.Vector3(x, 1.2, z))),
            new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92 })
          )
          guideGroup.add(line)
        }
      } else if (feature.type === 'LineString') {
        const points = feature.coordinates.map(mapPoint).map(([x, z]) => new THREE.Vector3(x, 1.4, z))
        guideGroup.add(new THREE.Line(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 })
        ))
      }
    }
    scene.add(guideGroup)
    groups.guideDigitization = guideGroup
    const guideRow = document.createElement('label')
    guideRow.className = 'layer-row'
    guideRow.innerHTML = `<span class="swatch" style="--swatch:#c58c79"></span><span class="layer-name">官方导览图相对布局（未配准）</span><small>${guideData.features.length}</small><input type="checkbox">`
    guideRow.querySelector('input').addEventListener('change', event => { guideGroup.visible = event.target.checked })
    layerHost.appendChild(guideRow)
    const qaNote = document.querySelector('.panel-note')
    if (qaNote) qaNote.textContent = `导览图相对布局已载入 ${guideData.features.length} 个要素，默认关闭以避免与 WGS84 图层产生未配准叠加；开启后仅用于观察导览图内部的相对空间关系。建筑高度仍为演示参数。`
    loading.remove()
  } catch (e) {
    loading.remove()
    error.hidden = false
    error.textContent = e.message
  }
}
load()
