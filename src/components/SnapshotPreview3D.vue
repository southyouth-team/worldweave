<template>
  <div ref="container" class="snapshot-preview">
    <div class="snapshot-toolbar">
      <button type="button" @click="setView('iso')">斜视</button>
      <button type="button" @click="setView('top')">俯视</button>
      <button type="button" @click="fitCurrentView">适应</button>
    </div>
    <div class="snapshot-hint">拖动旋转 · 滚轮缩放 · 右键平移 · 点击模型查看位置</div>
    <div v-if="empty" class="snapshot-empty">这份快照没有可渲染的模型</div>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { applyTextPlates } from '../three/sandbox/textPlateRuntime.js'
import { extractSandboxGlbRef, loadSandboxGlbModel } from './sandbox/sandboxGlb.js'
import {
  buildModelFromAsset,
  isAssetBackedSnapshot,
  loadSnapshotAssets,
  readInstanceTransform,
} from '../sandbox/modelAssets.js'
import {
  createMetricTreeCrownGeometry,
  createMetricTreeTrunkGeometry,
} from '../three/world/campus/campusAssetLibrary.js'

const props = defineProps({
  snapshot: { type: Object, default: null },
  apiBase: { type: String, default: '' },
  // id -> 'added' | 'modified'，用于在预览里标出本次改动
  highlights: { type: Object, default: () => ({}) },
  // 单模型详情：直接以这个模型为取景主体
  focusModelId: { type: String, default: '' },
  // 详情里标题已经写明模型名，不再在模型上方重复浮动名字
  showLabels: { type: Boolean, default: true },
})
const emit = defineEmits(['ready', 'select'])

const container = ref(null)
const empty = ref(false)
let renderer = null
let scene = null
let camera = null
let controls = null
let raycaster = null
let contentGroup = null
let selectionHelper = null
let highlightHelpers = []
let resizeObserver = null
let frameId = 0
let modelRecords = []
let pointerStart = null
let disposed = false
let loadToken = 0

const resolvedApiBase = () => props.apiBase || import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001/api/v1'

function disposeObject(object) {
  object.traverse(child => {
    if (child.geometry) child.geometry.dispose?.()
    const materials = Array.isArray(child.material) ? child.material : (child.material ? [child.material] : [])
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value && value.isTexture) value.dispose?.()
      }
      material.dispose?.()
    }
  })
}

function createLabel(text) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = 'rgba(11, 32, 25, 0.78)'
  const radius = 26
  ctx.beginPath()
  ctx.roundRect(8, 18, 496, 92, radius)
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,.28)'
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.fillStyle = '#f2efe3'
  ctx.font = '600 34px "Noto Sans SC", "Microsoft YaHei", sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const label = String(text || '模型')
  ctx.fillText(label.length > 16 ? label.slice(0, 15) + '…' : label, 256, 66)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }))
  sprite.scale.set(7.2, 1.8, 1)
  return sprite
}

function computeWorldBounds(snapshot) {
  const world = snapshot?.world
  if (world?.bounds && Number.isFinite(Number(world.bounds.minX))) {
    return {
      minX: Number(world.bounds.minX),
      maxX: Number(world.bounds.maxX),
      minZ: Number(world.bounds.minZ),
      maxZ: Number(world.bounds.maxZ),
    }
  }
  const width = Number(world?.chunkSize?.width) || 54
  const depth = Number(world?.chunkSize?.depth) || 42
  const chunks = Array.isArray(world?.chunks) && world.chunks.length ? world.chunks : [{ x: 0, z: 0 }]
  const xs = chunks.map(chunk => Number(chunk.x) || 0)
  const zs = chunks.map(chunk => Number(chunk.z) || 0)
  return {
    minX: Math.min(...xs) * width - width / 2,
    maxX: Math.max(...xs) * width + width / 2,
    minZ: Math.min(...zs) * depth - depth / 2,
    maxZ: Math.max(...zs) * depth + depth / 2,
  }
}

function clearHighlights() {
  for (const helper of highlightHelpers) {
    helper.parent?.remove(helper)
    disposeObject(helper)
  }
  highlightHelpers = []
}

function applyHighlights() {
  if (!contentGroup) return
  clearHighlights()
  for (const record of modelRecords) {
    const kind = props.highlights?.[record.id]
    if (kind !== 'added' && kind !== 'modified' && kind !== 'deleted') continue
    const color = kind === 'added' ? 0x2fbf94 : kind === 'deleted' ? 0xd46a5f : 0xe6a35e
    const helper = new THREE.BoxHelper(record.object, color)
    helper.name = 'snapshot-highlight-' + record.id
    contentGroup.add(helper)
    highlightHelpers.push(helper)
    const box = new THREE.Box3().setFromObject(record.object)
    const badge = createLabel(kind === 'added' ? '新增' : kind === 'deleted' ? '已删除' : '修改')
    if (badge) {
      badge.scale.set(3.4, 0.85, 1)
      badge.position.set((box.min.x + box.max.x) / 2, Math.max(3.4, box.max.y + 2.7), (box.min.z + box.max.z) / 2)
      contentGroup.add(badge)
      highlightHelpers.push(badge)
    }
  }
}

function clearContent() {
  if (selectionHelper && scene) {
    scene.remove(selectionHelper)
    selectionHelper.geometry?.dispose?.()
    selectionHelper.material?.dispose?.()
    selectionHelper = null
  }
  clearHighlights()
  if (!contentGroup) return
  scene.remove(contentGroup)
  disposeObject(contentGroup)
  contentGroup = null
  modelRecords = []
}

function previewReadyPayload(snapshot, chunks, chunkWidth, chunkDepth) {
  return {
    models: modelRecords.map(record => ({
      id: record.id,
      name: record.name,
      position: { ...record.position },
    })),
    world: {
      chunks: chunks.length,
      chunkWidth,
      chunkDepth,
      bounds: computeWorldBounds(snapshot),
    },
  }
}

function finishPreviewFocus(token, focusModelId) {
  if (disposed || token !== loadToken) return
  empty.value = modelRecords.length === 0
  applyHighlights()
  const focusRecord = focusModelId
    ? modelRecords.find(record => record.id === String(focusModelId))
    : null
  if (focusRecord) {
    frameBox(new THREE.Box3().setFromObject(focusRecord.object), 'iso', 4)
  } else {
    fitCurrentView()
  }
}

function addInstancedPreviewTrees(treeRecords) {
  if (!treeRecords.length || !contentGroup) return
  const group = new THREE.Group()
  group.name = 'snapshot-preview-trees'
  const crownGeometries = [
    createMetricTreeCrownGeometry(THREE, 0),
    createMetricTreeCrownGeometry(THREE, 1),
  ]
  const crownMaterial = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0, flatShading: true })
  const trunkGeometry = createMetricTreeTrunkGeometry(THREE)
  const trunkMaterial = new THREE.MeshStandardMaterial({ color: '#6e5641', roughness: 0.92, metalness: 0, flatShading: true })
  const buckets = [[], []]
  const color = new THREE.Color()
  for (const record of treeRecords) {
    const variant = Math.abs(Number(record.variant) || 0) % 2
    buckets[variant].push(record)
  }
  for (let variant = 0; variant < 2; variant += 1) {
    const records = buckets[variant]
    if (!records.length) continue
    const mesh = new THREE.InstancedMesh(crownGeometries[variant], crownMaterial, records.length)
    mesh.name = 'snapshot-preview-trees-crown-' + variant
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    records.forEach((record, index) => {
      mesh.setMatrixAt(index, record.matrix)
      color.set(record.color || '#5d8f5a')
      mesh.setColorAt(index, color)
    })
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    group.add(mesh)
  }
  const trunkMesh = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, treeRecords.length)
  trunkMesh.name = 'snapshot-preview-trees-trunk'
  trunkMesh.castShadow = true
  trunkMesh.receiveShadow = true
  trunkMesh.frustumCulled = false
  treeRecords.forEach((record, index) => trunkMesh.setMatrixAt(index, record.matrix))
  trunkMesh.instanceMatrix.needsUpdate = true
  group.add(trunkMesh)
  contentGroup.add(group)
}

async function addAssetSnapshotModels(snapshot, token, chunks, chunkWidth, chunkDepth, addPreviewModelFn) {
  let loaded
  try {
    loaded = await loadSnapshotAssets(snapshot, { apiBase: resolvedApiBase() })
  } catch (error) {
    console.warn('[SnapshotPreview] 模型资产读取失败', error)
    if (disposed || token !== loadToken) return
    empty.value = true
    emit('ready', previewReadyPayload(snapshot, chunks, chunkWidth, chunkDepth))
    return
  }
  if (disposed || token !== loadToken || !contentGroup) return
  const { assets, missing } = loaded
  const loader = new THREE.ObjectLoader()
  const pendingGlbLoads = []
  const treeRecords = []
  let failed = 0
  if (missing.length) console.warn('[SnapshotPreview] 部分模型资产缺失：', missing.slice(0, 8))
  for (const item of Array.isArray(snapshot.models) ? snapshot.models : []) {
    if (!item || item.id === undefined || item.id === null) continue
    if (item.assetRef) {
      const asset = assets.get(String(item.assetRef.assetId))
      if (!asset) {
        failed += 1
        continue
      }
      if (asset.assetType === 'recipe' && asset.metadata?.recipeKind === 'tree' && !item.overrides?.object) {
        const recipe = asset.payload?.recipe || {}
        const transform = readInstanceTransform(item)
        const matrix = new THREE.Matrix4().compose(
          new THREE.Vector3(transform.position[0], transform.position[1], transform.position[2]),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(transform.rotation[0], transform.rotation[1], transform.rotation[2])),
          new THREE.Vector3(transform.scale[0], transform.scale[1], transform.scale[2]),
        )
        treeRecords.push({
          variant: Math.abs(Number(recipe.variant) || 0) % 2,
          color: item.overrides?.appearance?.crownColor || recipe.crownColor || '#5d8f5a',
          matrix,
        })
        continue
      }
      try {
        const { model } = buildModelFromAsset(THREE, asset, item, { treeProxy: false, name: item.name || '' })
        if (item.name) model.name = item.name
        if (item.overrides?.object) model.userData.previewModelId = String(item.id)
        applyTextPlates(THREE, model)
        addPreviewModelFn(model, { ...item, previewModelId: String(item.id) })
      } catch (error) {
        failed += 1
        console.warn('[SnapshotPreview] 模型资产实例渲染失败', item?.id, error)
      }
      continue
    }
    if (extractSandboxGlbRef(item)) {
      pendingGlbLoads.push((async () => {
        try {
          const { model } = await loadSandboxGlbModel(item, { apiBase: resolvedApiBase() })
          if (disposed || token !== loadToken || !contentGroup) {
            disposeObject(model)
            return
          }
          addPreviewModelFn(model, item)
        } catch (error) {
          console.warn('[SnapshotPreview] GLB 模型加载失败', item?.id, error)
        }
      })())
      continue
    }
    if (item.object && (item.object.object || item.object.metadata)) {
      try {
        const model = loader.parse(item.object)
        model.name = item.name || model.name || '模型'
        applyTextPlates(THREE, model)
        addPreviewModelFn(model, item)
      } catch (error) {
        failed += 1
        console.warn('[SnapshotPreview] 模型渲染失败', item?.id, error)
      }
    }
  }
  addInstancedPreviewTrees(treeRecords)
  if (failed) console.info('[SnapshotPreview] 有 ' + failed + ' 个模型实例未渲染（资产缺失或格式不支持）')
  await Promise.all(pendingGlbLoads)
  if (disposed || token !== loadToken) return
  // 树实例批量渲染也计入可渲染内容。
  if (treeRecords.length && modelRecords.length === 0) empty.value = false
  applyHighlights()
  emit('ready', previewReadyPayload(snapshot, chunks, chunkWidth, chunkDepth))
  finishPreviewFocus(token, props.focusModelId)
}

function loadSnapshot(snapshot) {
  if (!scene) return
  const token = ++loadToken
  clearContent()
  empty.value = false
  contentGroup = new THREE.Group()
  contentGroup.name = 'snapshot-preview-content'
  scene.add(contentGroup)
  if (!snapshot) {
    empty.value = true
    return
  }

  const world = snapshot.world || {}
  const worldBounds = computeWorldBounds(snapshot)
  const worldSpan = Math.max(worldBounds.maxX - worldBounds.minX, worldBounds.maxZ - worldBounds.minZ, 20)
  const labelWidth = Math.max(6, Math.min(22, worldSpan * 0.12))
  const chunkWidth = Number(world.chunkSize?.width) || 54
  const chunkDepth = Number(world.chunkSize?.depth) || 42
  const chunks = Array.isArray(world.chunks) && world.chunks.length ? world.chunks : [{ x: 0, z: 0 }]
  const groundMaterial = new THREE.MeshStandardMaterial({ color: '#c9d6c3', roughness: 0.96, metalness: 0 })
  const borderMaterial = new THREE.LineBasicMaterial({ color: '#7e9586', transparent: true, opacity: 0.45 })
  for (const chunk of chunks) {
    const x = (Number(chunk.x) || 0) * chunkWidth
    const z = (Number(chunk.z) || 0) * chunkDepth
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(chunkWidth, chunkDepth), groundMaterial)
    ground.rotation.x = -Math.PI / 2
    ground.position.set(x, 0, z)
    ground.receiveShadow = true
    contentGroup.add(ground)
    const border = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(chunkWidth, chunkDepth)), borderMaterial)
    border.rotation.x = -Math.PI / 2
    border.position.set(x, 0.03, z)
    contentGroup.add(border)
  }

  const loader = new THREE.ObjectLoader()
  const models = Array.isArray(snapshot.models) ? snapshot.models : []
  const pendingGlbLoads = []

  function addPreviewModel(model, item) {
    model.userData = { ...(model.userData || {}), previewModelId: String(item.id) }
    contentGroup.add(model)
    if (props.showLabels) {
      const box = new THREE.Box3().setFromObject(model)
      const label = createLabel(model.name)
      if (label) {
        label.scale.set(labelWidth, labelWidth * 0.25, 1)
        label.position.set((box.min.x + box.max.x) / 2, Math.max(2, box.max.y + 1.6), (box.min.z + box.max.z) / 2)
        contentGroup.add(label)
      }
    }
    modelRecords.push({
      id: String(item.id),
      name: model.name,
      object: model,
      position: { x: model.position.x, y: model.position.y, z: model.position.z },
    })
  }

  if (isAssetBackedSnapshot(snapshot)) {
    // 新格式快照：从模型资产库按 assetRef 构建实例；树实例用 InstancedMesh 批量渲染保证预览流畅。
    empty.value = false
    void addAssetSnapshotModels(snapshot, token, chunks, chunkWidth, chunkDepth, addPreviewModel)
    return
  }

  for (const item of models) {
    // 未修改的参考要素使用轻量描述（referenceModel），预览中跳过（完整发布回放由首页参考底景承担）。
    if (item?.referenceModel) continue
    if (extractSandboxGlbRef(item)) {
      // GLB 条目只保存资源引用，异步加载后再加入预览与取景。
      pendingGlbLoads.push((async () => {
        try {
          const { model } = await loadSandboxGlbModel(item, { apiBase: resolvedApiBase() })
          if (disposed || token !== loadToken || !contentGroup) {
            disposeObject(model)
            return
          }
          addPreviewModel(model, item)
        } catch (error) {
          console.warn('[SnapshotPreview] GLB 模型加载失败', item?.id, error)
        }
      })())
      continue
    }
    if (!item?.object) continue
    try {
      const model = loader.parse(item.object)
      model.name = item.name || model.name || '模型'
      applyTextPlates(THREE, model)
      model.traverse(child => {
        if (child.isMesh) {
          child.castShadow = true
          child.receiveShadow = true
        }
      })
      addPreviewModel(model, item)
    } catch (error) {
      console.warn('[SnapshotPreview] 模型渲染失败', item?.id, error)
    }
  }

  empty.value = modelRecords.length === 0 && pendingGlbLoads.length === 0
  void Promise.all(pendingGlbLoads).then(() => {
    if (disposed || token !== loadToken) return
    empty.value = modelRecords.length === 0
    applyHighlights()
    emit('ready', previewReadyPayload(snapshot, chunks, chunkWidth, chunkDepth))
    finishPreviewFocus(token, props.focusModelId)
  })
}

function boundsForView() {
  const bounds = computeWorldBounds(props.snapshot)
  const box = new THREE.Box3(
    new THREE.Vector3(bounds.minX, 0, bounds.minZ),
    new THREE.Vector3(bounds.maxX, 0, bounds.maxZ),
  )
  for (const record of modelRecords) {
    box.expandByObject(record.object)
  }
  return box
}

function frameBox(box, mode = 'iso', minSize = 18) {
  if (!camera || !controls) return
  const center = new THREE.Vector3()
  box.getCenter(center)
  const size = Math.max(box.getSize(new THREE.Vector3()).x, box.getSize(new THREE.Vector3()).z, minSize)
  const distance = size * 0.82
  if (mode === 'top') {
    camera.position.set(center.x, size * 1.65, center.z + 0.01)
  } else {
    camera.position.set(center.x + distance, size * 0.95, center.z + distance)
  }
  camera.near = Math.max(0.1, size / 500)
  camera.far = size * 12
  camera.updateProjectionMatrix()
  controls.target.set(center.x, Math.max(0, center.y), center.z)
  controls.minDistance = Math.max(4, size * 0.15)
  controls.maxDistance = size * 5
  controls.update()
}

function fitCurrentView() {
  if (!camera || !controls) return
  frameBox(boundsForView(), 'iso')
}

function setView(mode) {
  if (!camera || !controls) return
  const box = boundsForView()
  frameBox(box, mode === 'top' ? 'top' : 'iso')
}

function selectRecord(record) {
  if (!scene) return
  if (selectionHelper) {
    scene.remove(selectionHelper)
    selectionHelper.geometry?.dispose?.()
    selectionHelper.material?.dispose?.()
    selectionHelper = null
  }
  if (!record) return
  const kind = props.highlights?.[record.id]
  selectionHelper = new THREE.BoxHelper(
    record.object,
    kind === 'modified' ? 0xe6a35e : kind === 'deleted' ? 0xd46a5f : 0x2fbf94,
  )
  scene.add(selectionHelper)
  emit('select', {
    id: record.id,
    name: record.name,
    position: { ...record.position },
  })
}

function focusModel(id) {
  const record = modelRecords.find(item => item.id === String(id))
  if (!record) return
  selectRecord(record)
  const box = new THREE.Box3().setFromObject(record.object)
  frameBox(box, 'iso', 4)
}

defineExpose({ focusModel, setView, fitCurrentView })

function onPointerDown(event) {
  pointerStart = { x: event.clientX, y: event.clientY }
}

function onPointerUp(event) {
  if (!pointerStart || !renderer || !camera) return
  const moved = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y)
  pointerStart = null
  if (moved > 5) return
  const rect = renderer.domElement.getBoundingClientRect()
  const pointer = new THREE.Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1,
  )
  raycaster.setFromCamera(pointer, camera)
  const hits = raycaster.intersectObjects(modelRecords.map(record => record.object), true)
  if (!hits.length) {
    selectRecord(null)
    return
  }
  let target = hits[0].object
  while (target && !target.userData.previewModelId && target.parent) target = target.parent
  if (target?.userData.previewModelId) {
    selectRecord(modelRecords.find(record => record.id === target.userData.previewModelId) || null)
  }
}

function resize() {
  if (!renderer || !camera || !container.value) return
  const width = container.value.clientWidth
  const height = container.value.clientHeight
  if (!width || !height) return
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(width, height, false)
  camera.aspect = width / height
  camera.updateProjectionMatrix()
}

function animate() {
  if (disposed) return
  frameId = requestAnimationFrame(animate)
  controls?.update()
  if (selectionHelper) selectionHelper.update()
  renderer?.render(scene, camera)
}

onMounted(() => {
  if (!container.value) return
  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(42, 1, 0.1, 5000)
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.NoToneMapping
  container.value.appendChild(renderer.domElement)
  renderer.domElement.addEventListener('pointerdown', onPointerDown)
  renderer.domElement.addEventListener('pointerup', onPointerUp)

  const hemisphere = new THREE.HemisphereLight('#ffffff', '#6f8474', 1.5)
  scene.add(hemisphere)
  const sun = new THREE.DirectionalLight('#fff2d8', 2.2)
  sun.position.set(80, 140, 60)
  scene.add(sun)
  const fill = new THREE.DirectionalLight('#d9f4ea', 0.6)
  fill.position.set(-60, 80, -40)
  scene.add(fill)

  controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.screenSpacePanning = false
  controls.maxPolarAngle = Math.PI / 2 - 0.04

  raycaster = new THREE.Raycaster()
  resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(container.value)
  resize()
  loadSnapshot(props.snapshot)
  animate()
})

watch(() => props.snapshot, snapshot => {
  loadSnapshot(snapshot)
})

watch(() => props.highlights, () => {
  applyHighlights()
}, { deep: true })

watch(() => props.focusModelId, id => {
  if (!id) return
  const record = modelRecords.find(item => item.id === String(id))
  if (!record) return
  frameBox(new THREE.Box3().setFromObject(record.object), 'iso', 4)
})

onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(frameId)
  resizeObserver?.disconnect()
  resizeObserver = null
  if (renderer) {
    renderer.domElement.removeEventListener('pointerdown', onPointerDown)
    renderer.domElement.removeEventListener('pointerup', onPointerUp)
  }
  clearContent()
  controls?.dispose()
  controls = null
  if (scene) disposeObject(scene)
  renderer?.dispose()
  renderer?.domElement?.remove()
  renderer = null
  scene = null
  camera = null
})
</script>

<style scoped>
.snapshot-preview {
  position: relative;
  width: 100%;
  height: min(52vh, 520px);
  min-height: 300px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.7);
  border-radius: 16px;
  background:
    radial-gradient(ellipse at 50% 0%, rgba(255, 255, 255, 0.7), transparent 60%),
    linear-gradient(160deg, #dfeae3, #c9d9d0 60%, #d9e6df);
}
.snapshot-preview :deep(canvas) { display: block; width: 100%; height: 100%; }
.snapshot-toolbar { position: absolute; z-index: 2; top: 10px; left: 10px; display: flex; gap: 6px; }
.snapshot-toolbar button {
  padding: 6px 10px;
  border: 1px solid rgba(255, 255, 255, 0.7);
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.66);
  color: #0f2e26;
  font: inherit;
  font-size: 10px;
  cursor: pointer;
  backdrop-filter: blur(8px);
}
.snapshot-toolbar button:hover { background: rgba(255, 255, 255, 0.9); }
.snapshot-hint {
  position: absolute;
  z-index: 2;
  left: 10px;
  bottom: 10px;
  padding: 5px 9px;
  border: 1px solid rgba(255, 255, 255, 0.6);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.55);
  color: #3f5a4e;
  font-size: 9px;
  pointer-events: none;
}
.snapshot-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: #5d7a6c;
  font-size: 11px;
  pointer-events: none;
}
</style>
