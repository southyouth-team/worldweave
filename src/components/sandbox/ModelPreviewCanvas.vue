<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import {
  cloneSandboxObjectResources,
  disposeSandboxObjectResources,
} from '../../three/engine/sandboxModelLifecycle.js'

const props = defineProps({
  model: { type: Object, default: null },
  footprintPoints: { type: Array, default: () => [] },
  label: { type: String, default: '' },
  badge: { type: String, default: '' },
  accent: { type: String, default: '' },
})

const host = ref(null)
let renderer = null
let scene = null
let camera = null
let controls = null
let previewRoot = null
let resizeObserver = null
let frame = 0
let ground = null
let keyLight = null

function disposePreview() {
  if (controls) {
    controls.dispose()
    controls = null
  }
  if (previewRoot) {
    scene?.remove(previewRoot)
    disposeSandboxObjectResources(previewRoot)
    previewRoot = null
  }
  if (ground) {
    scene?.remove(ground)
    ground.geometry?.dispose?.()
    ground.material?.dispose?.()
    ground = null
  }
}

function buildFootprintOutline(points, offsetX, offsetZ) {
  if (!Array.isArray(points) || points.length < 3) return null
  const positions = []
  const y = 0.03
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]
    const next = points[(index + 1) % points.length]
    positions.push(
      Number(current.x) - offsetX, y, Number(current.z) - offsetZ,
      Number(next.x) - offsetX, y, Number(next.z) - offsetZ,
    )
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  const material = new THREE.LineBasicMaterial({ color: '#28b189', transparent: true, opacity: 0.9 })
  const lines = new THREE.LineSegments(geometry, material)
  lines.renderOrder = 5
  return lines
}

function rebuild() {
  if (!scene || !camera || !controls) return
  const previous = previewRoot
  if (previous) {
    scene.remove(previous)
    disposeSandboxObjectResources(previous)
    previewRoot = null
  }
  if (ground) {
    scene.remove(ground)
    ground.geometry?.dispose?.()
    ground.material?.dispose?.()
    ground = null
  }
  if (!props.model?.isObject3D) {
    controls.target.set(0, 0, 0)
    renderer?.render(scene, camera)
    return
  }
  const clone = cloneSandboxObjectResources(props.model)
  clone.visible = true
  clone.position.set(0, 0, 0)
  clone.updateMatrixWorld(true)
  let box = new THREE.Box3().setFromObject(clone)
  if (box.isEmpty()) {
    disposeSandboxObjectResources(clone)
    return
  }
  const center = box.getCenter(new THREE.Vector3())
  clone.position.set(-center.x, -box.min.y, -center.z)
  clone.updateMatrixWorld(true)
  box = new THREE.Box3().setFromObject(clone)
  const size = box.getSize(new THREE.Vector3())
  const centerAfter = box.getCenter(new THREE.Vector3())

  const root = new THREE.Group()
  root.name = 'result-preview-root'
  root.add(clone)
  const outline = buildFootprintOutline(props.footprintPoints, center.x, center.z)
  if (outline) root.add(outline)
  scene.add(root)
  previewRoot = root

  const maxSize = Math.max(size.x, size.y, size.z, 1)
  const discRadius = Math.max(size.x, size.z, maxSize * 0.5) * 0.78
  const groundGeometry = new THREE.CircleGeometry(discRadius, 64)
  const groundMaterial = new THREE.MeshStandardMaterial({ color: '#dfe7e2', roughness: 0.95, metalness: 0 })
  ground = new THREE.Mesh(groundGeometry, groundMaterial)
  ground.rotation.x = -Math.PI / 2
  ground.position.y = -0.03
  ground.receiveShadow = true
  scene.add(ground)

  if (keyLight) {
    const extent = Math.max(12, maxSize * 1.25)
    keyLight.shadow.camera.left = -extent
    keyLight.shadow.camera.right = extent
    keyLight.shadow.camera.top = extent
    keyLight.shadow.camera.bottom = -extent
    keyLight.shadow.camera.far = Math.max(120, maxSize * 8)
    keyLight.shadow.camera.updateProjectionMatrix()
    keyLight.position.set(maxSize * 0.9 + 4, maxSize * 1.4 + 4, maxSize * 1.1 + 4)
    keyLight.target.position.set(centerAfter.x, 0, centerAfter.z)
    keyLight.target.updateMatrixWorld()
    if (!keyLight.target.parent) scene.add(keyLight.target)
  }
  const target = new THREE.Vector3(centerAfter.x, centerAfter.y, centerAfter.z)
  const distance = maxSize * 1.72
  camera.fov = 38
  camera.near = Math.max(0.01, maxSize / 500)
  camera.far = Math.max(500, maxSize * 80)
  camera.position.set(distance * 0.78, centerAfter.y + distance * 0.62, distance * 0.86)
  camera.updateProjectionMatrix()
  controls.target.copy(target)
  controls.minDistance = maxSize * 0.45
  controls.maxDistance = maxSize * 6
  controls.update()
  renderer.render(scene, camera)
}

function resize() {
  if (!renderer || !camera || !host.value) return
  const width = Math.max(1, host.value.clientWidth)
  const height = Math.max(1, host.value.clientHeight)
  renderer.setSize(width, height, false)
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  renderer.render(scene, camera)
}

function animate() {
  controls?.update()
  if (renderer && scene && camera) renderer.render(scene, camera)
  frame = requestAnimationFrame(animate)
}

watch(() => props.model, () => rebuild(), { flush: 'post' })
watch(() => props.footprintPoints, () => rebuild(), { deep: true, flush: 'post' })

onMounted(() => {
  if (!host.value) return
  scene = new THREE.Scene()
  scene.background = new THREE.Color('#edf2ef')
  camera = new THREE.PerspectiveCamera(38, 1, 0.01, 2000)
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.domElement.style.display = 'block'
  host.value.appendChild(renderer.domElement)
  scene.add(new THREE.HemisphereLight(0xffffff, 0x7d9387, 2.2))
  const key = new THREE.DirectionalLight(0xffffff, 2.5)
  key.position.set(9, 14, 11)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.camera.near = 0.5
  key.shadow.camera.far = 120
  key.shadow.camera.left = -40
  key.shadow.camera.right = 40
  key.shadow.camera.top = 40
  key.shadow.camera.bottom = -40
  key.shadow.bias = -0.0008
  keyLight = key
  scene.add(key)
  scene.add(key.target)
  const fill = new THREE.DirectionalLight(0xffffff, 0.6)
  fill.position.set(-8, 6, -7)
  scene.add(fill)
  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.enablePan = false
  controls.maxPolarAngle = Math.PI * 0.495
  controls.autoRotate = false
  resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(host.value)
  rebuild()
  resize()
  frame = requestAnimationFrame(animate)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  resizeObserver?.disconnect()
  resizeObserver = null
  disposePreview()
  renderer?.dispose()
  renderer?.domElement?.remove?.()
  renderer = null
  scene = null
  camera = null
})
</script>

<template>
  <div class="mpc" :class="accent ? 'mpc--' + accent : ''">
    <div ref="host" class="mpc__canvas"></div>
    <div v-if="label" class="mpc__label">
      <span>{{ label }}</span>
      <b v-if="badge">{{ badge }}</b>
    </div>
    <div v-if="!model" class="mpc__empty">模型预览不可用</div>
    <span class="mpc__hint">拖动旋转 · 滚轮缩放</span>
  </div>
</template>

<style scoped>
.mpc { position: relative; min-height: 220px; overflow: hidden; border: 1px solid rgba(15, 42, 34, 0.12); border-radius: 12px; background: #edf2ef; }
.mpc__canvas { position: absolute; inset: 0; }
.mpc__canvas :deep(canvas) { width: 100%; height: 100%; display: block; cursor: grab; }
.mpc__canvas :deep(canvas:active) { cursor: grabbing; }
.mpc__label { position: absolute; top: 10px; left: 10px; z-index: 2; display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 8px; color: var(--ws-ink, #0f2a22); background: rgba(255, 255, 255, 0.9); box-shadow: 0 2px 8px rgba(8, 28, 20, 0.1); font-size: 12px; font-weight: 700; pointer-events: none; }
.mpc__label b { padding: 1px 6px; border-radius: 5px; color: #073b2e; background: var(--ws-mint, #7ff0c8); font-size: 11px; }
.mpc__hint { position: absolute; right: 10px; bottom: 8px; z-index: 2; padding: 2px 7px; border-radius: 6px; color: var(--ws-ink-soft, #4c665a); background: rgba(255, 255, 255, 0.72); font-size: 11px; pointer-events: none; }
.mpc__empty { position: absolute; inset: 0; z-index: 1; display: grid; place-items: center; color: var(--ws-ink-dim, #6f8679); font-size: 12px; pointer-events: none; }
</style>
