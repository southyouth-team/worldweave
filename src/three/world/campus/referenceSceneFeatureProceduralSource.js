/**
 * 参考校园非建筑要素（道路/桥、水体、绿地、运动场、广场、树木）的自包含程序化源码与主线程直接构建入口。
 * 与 referenceBuildingProceduralSource 同一模式：共享 referenceSceneFeatureModelCore.js，
 * 源码生成通过 ?raw 把同一段纯函数内嵌进自包含 ES 模块，供 Worker 编辑器 / AI 修改 / 资产库使用。
 * 默认配色取自 referenceCampusPalette（校园 Demo 配色）；reference-v2 原始数据保持不变。
 */
import * as THREE from 'three'
import { createCapabilityControlDocument } from '../../sandbox/capabilityControl.js'
import { REFERENCE_CAMPUS_PALETTE } from './referenceCampusPalette.js'
import {
  buildReferenceSceneFeatureColliders,
  buildReferenceSceneFeaturePolygonColliders,
  createReferenceSceneFeatureModelCore,
} from './referenceSceneFeatureModelCore.js'
import coreSource from './referenceSceneFeatureModelCore.js?raw'

// 参考树逻辑代理共享的隐藏选中包围标记：逐棵仅缩放，避免 1527 份重复几何/材质；禁用 dispose 防止误释放。
const SHARED_TREE_MARKER_GEOMETRY = new THREE.BoxGeometry(1, 1, 1)
SHARED_TREE_MARKER_GEOMETRY.translate(0, 0.5, 0)
SHARED_TREE_MARKER_GEOMETRY.dispose = () => {}
const SHARED_TREE_MARKER_MATERIAL = new THREE.MeshBasicMaterial({ visible: false })
SHARED_TREE_MARKER_MATERIAL.dispose = () => {}

const AREA_TYPE_LABELS = Object.freeze({
  water: '水体',
  green: '绿地',
  sports: '运动场',
  plaza: '广场',
})

export function getReferenceSceneFeatureTypeLabel(recipe = {}) {
  if (recipe.kind === 'road') return recipe.isBridge ? '道路（桥）' : '道路'
  if (recipe.kind === 'tree') return '树木 · ' + (recipe.treeTypeName || '树木')
  return AREA_TYPE_LABELS[recipe.areaType] || '参考场景要素'
}

export function getReferenceSceneFeatureParts(recipe = {}) {
  if (recipe.kind === 'road') {
    return [
      { id: 'road-curb', name: '路缘', collisionPolicy: 'none' },
      { id: 'road-surface', name: '路面', collisionPolicy: 'none' },
    ]
  }
  if (recipe.kind === 'tree') {
    return [
      { id: 'tree-trunk', name: '树干', collisionPolicy: 'required' },
      { id: 'tree-crown', name: '树冠', collisionPolicy: 'none' },
    ]
  }
  if (recipe.kind === 'area') {
    if (recipe.areaType === 'water') {
      return [
        { id: 'water-bed', name: '湖床与岸线', collisionPolicy: 'none' },
        { id: 'water-surface', name: '水体表面', collisionPolicy: 'none' },
        { id: 'water-ripples', name: '水纹', collisionPolicy: 'none' },
      ]
    }
    if (recipe.areaType === 'sports') return [{ id: 'sports-surface', name: '运动场地面', collisionPolicy: 'none' }]
    if (recipe.areaType === 'plaza') return [{ id: 'plaza-surface', name: '广场铺装', collisionPolicy: 'none' }]
    return [{ id: 'green-surface', name: '绿地表面', collisionPolicy: 'none' }]
  }
  return []
}

export function buildReferenceSceneFeatureParameters(recipe = {}) {
  if (recipe.kind === 'tree') {
    return [
      { id: 'crownRadius', label: '冠幅半径(m)', type: 'number', default: Number(recipe.crownRadiusM) || 3, min: 0.5, max: 20, step: 0.1, group: '体量' },
      { id: 'height', label: '树高(m)', type: 'number', default: Number(recipe.heightM) || 8, min: 1, max: 40, step: 0.1, group: '体量' },
      { id: 'trunkColor', label: '树干色', type: 'color', default: recipe.trunkColor || REFERENCE_CAMPUS_PALETTE.trees.trunk, group: '外观' },
      { id: 'crownDarkColor', label: '深色树冠', type: 'color', default: recipe.crownDarkColor || REFERENCE_CAMPUS_PALETTE.trees.palette.b[0], group: '外观' },
      { id: 'crownColor', label: '主树冠色', type: 'color', default: recipe.crownColor || REFERENCE_CAMPUS_PALETTE.trees.palette.b[0], group: '外观' },
      { id: 'crownLightColor', label: '浅色树冠', type: 'color', default: recipe.crownLightColor || REFERENCE_CAMPUS_PALETTE.trees.palette.b[1], group: '外观' },
    ]
  }
  if (recipe.kind === 'road') {
    return [
      { id: 'surfaceColor', label: '路面颜色', type: 'color', default: recipe.surfaceColor || REFERENCE_CAMPUS_PALETTE.roads.road, group: '外观' },
      { id: 'curbColor', label: '路缘颜色', type: 'color', default: recipe.curbColor || REFERENCE_CAMPUS_PALETTE.roads.curb, group: '外观' },
      { id: 'widthScale', label: '宽度比例', type: 'number', default: 1, min: 0.4, max: 3, step: 0.05, group: '体量' },
      { id: 'thicknessScale', label: '铺装厚度比例', type: 'number', default: 1, min: 0.4, max: 3, step: 0.05, group: '体量' },
    ]
  }
  if (recipe.kind === 'area' && recipe.areaType === 'water') {
    return [
      { id: 'waterColor', label: '水体颜色', type: 'color', default: recipe.waterColor || REFERENCE_CAMPUS_PALETTE.water.surface, group: '外观' },
      { id: 'bedColor', label: '岸线/湖床颜色', type: 'color', default: recipe.bedColor || REFERENCE_CAMPUS_PALETTE.water.shore, group: '外观' },
      { id: 'rippleColor', label: '水纹颜色', type: 'color', default: recipe.rippleColor || REFERENCE_CAMPUS_PALETTE.water.ripple, group: '外观' },
      { id: 'opacity', label: '水体透明度', type: 'number', default: 1, min: 0.15, max: 1, step: 0.05, group: '外观' },
    ]
  }
  const colorByArea = {
    green: recipe.surfaceColor || REFERENCE_CAMPUS_PALETTE.green.default,
    plaza: recipe.surfaceColor || REFERENCE_CAMPUS_PALETTE.plaza.surface,
    sports: recipe.surfaceColor || REFERENCE_CAMPUS_PALETTE.sports.trackOuter,
  }
  return [
    { id: 'surfaceColor', label: '表面颜色', type: 'color', default: colorByArea[recipe.areaType] || recipe.surfaceColor || REFERENCE_CAMPUS_PALETTE.green.default, group: '外观' },
    { id: 'roughness', label: '粗糙度', type: 'number', default: 1, min: 0, max: 1, step: 0.05, group: '外观' },
    { id: 'opacity', label: '透明度', type: 'number', default: 1, min: 0.15, max: 1, step: 0.05, group: '外观' },
  ]
}

function cleanRecipeForRecipeLiteral(recipe = {}) {
  // 只保留几何/外观字段；明确丢弃运行时/临时字段，保持源码与快照稳定。
  const allowed = [
    'kind', 'featureId', 'name', 'areaType', 'polygon', 'holes', 'ripples', 'rect',
    'surfaceColor', 'curbColor', 'medianColor', 'medianWidthM', 'bedColor', 'waterColor', 'rippleColor',
    'borderColor', 'fieldColor', 'markColor',
    'widthM', 'widthProfile', 'relayoutVersion', 'isBridge', 'objectType', 'samples', 'controlPoints',
    'crownRadiusM', 'heightM', 'variant', 'treeType', 'treeTypeName',
    'trunkColor', 'crownDarkColor', 'crownColor', 'crownLightColor',
    'footprint', 'width', 'depth', 'typeLabel',
  ]
  const result = {}
  for (const key of allowed) {
    if (recipe[key] !== undefined) result[key] = recipe[key]
  }
  return result
}

function buildPrompt(recipe) {
  const typeLabel = getReferenceSceneFeatureTypeLabel(recipe)
  const lines = [
    '请为 Worldweave 参考校园底景中的' + typeLabel + '生成/编辑一个可独立编辑的 Three.js 程序化模型。',
    '要素名称：' + String(recipe.name || recipe.featureId || '参考要素'),
    '要素类型：' + typeLabel,
    '参考数据为只读非测绘数据；请保持参考校园的校园 Demo 浅色配色与低多边形块面风格，不要新增环境、灯光或相机。',
    '输出完整自包含 ES 模块，导出 createModel(THREE, params = {})、modelParameters、modelParts、modelCapabilityManifest、environmentBindings；每个部件带稳定 componentId 与 collisionPolicy。',
  ]
  if (recipe.kind === 'road') {
    lines.push('道路为折线带状模型，根节点 userData 需保留 proceduralRoad（version 4 端点）与 builtinAssetRef（category: road），以支持端点/断点编辑。')
  } else if (recipe.kind === 'area' && recipe.areaType === 'water') {
    lines.push('水体包含湖床/岸线、水面与水纹；manifest.capabilities.spatial.polygonColliders 保留多边形（含岛洞）碰撞。')
  } else if (recipe.kind === 'tree') {
    lines.push('树木包含树干（required 碰撞）与三层树冠（none），以树木占地中心为原点，底面落在 y=0。')
  }
  return lines.join('\n')
}

export function buildReferenceSceneFeatureProceduralSource(recipeInput = {}) {
  const recipe = cleanRecipeForRecipeLiteral(recipeInput)
  const parameters = buildReferenceSceneFeatureParameters(recipe)
  const defaultParams = Object.fromEntries(parameters.map(item => [item.id, item.default]))
  const parts = getReferenceSceneFeatureParts(recipe)
  const recipeLiteral = JSON.stringify(recipe)
  const parametersLiteral = JSON.stringify(parameters, null, 2)
  const partsLiteral = JSON.stringify(parts, null, 2)
  const defaultsLiteral = JSON.stringify(defaultParams, null, 2)
  const embeddedCore = String(coreSource || '').replace(/^export\s+/gm, '')

  return `// 参考校园场景要素程序化源码（自动生成；kind: ${recipe.kind} ${recipe.areaType || ''}；featureId: ${recipe.featureId || ''}，${recipe.name || ''}）
// 可在模型编辑器中继续做 AI 对话修改、参数/部件编辑、视觉质检与资产库存档。
const RECIPE = ${recipeLiteral};
const DEFAULT_PARAMS = ${defaultsLiteral};

${embeddedCore}

export const modelParameters = ${parametersLiteral};
export const modelParts = ${partsLiteral};
export const environmentBindings = [];
export const modelCapabilityManifest = {
  version: 1,
  parameters: modelParameters,
  capabilities: {
    spatial: { colliders: [] },
  },
};

export function createModel(THREE, params = {}) {
  const built = createReferenceSceneFeatureModelCore(THREE, RECIPE, { ...DEFAULT_PARAMS, ...(params || {}) });
  modelCapabilityManifest.capabilities.spatial.colliders = built.colliders;
  if (Array.isArray(built.polygonColliders) && built.polygonColliders.length) {
    modelCapabilityManifest.capabilities.spatial.polygonColliders = built.polygonColliders;
  }
  return built.root;
}
`
}

function buildFootprint(recipe) {
  if (recipe.kind === 'area' && Array.isArray(recipe.polygon) && recipe.polygon.length >= 3) {
    return { mode: 'area', points: recipe.polygon.map(point => ({ x: Number(point.x), z: Number(point.z) })) }
  }
  if (recipe.kind === 'road' && Array.isArray(recipe.footprint) && recipe.footprint.length >= 3) {
    return { mode: 'area', points: recipe.footprint.map(point => ({ x: Number(point.x), z: Number(point.z) })) }
  }
  return null
}

/**
 * 直接构建参考场景要素模型（与自包含源码 createModel 共用核心算法）。
 * options.treeProxy=true 时为 1527 棵树构建轻量逻辑模型（仅隐藏选中包围标记，几何由 InstancedMesh 代理渲染），
 * 编辑/复制/AI 替换时再按需物化为完整网格模型。
 */
export function createReferenceSceneFeatureModel(recipeInput = {}, params = {}, options = {}) {
  const recipe = cleanRecipeForRecipeLiteral(recipeInput)
  const parameters = buildReferenceSceneFeatureParameters(recipe)
  const parameterValues = {}
  for (const definition of parameters) {
    const hasOverride = params && Object.prototype.hasOwnProperty.call(params, definition.id)
      && params[definition.id] !== undefined && params[definition.id] !== null
    parameterValues[definition.id] = hasOverride ? params[definition.id] : definition.default
  }
  const parts = getReferenceSceneFeatureParts(recipe)
  const lazySource = recipe.kind === 'tree' && options.treeProxy === true && options.lazySource === true
  const source = lazySource ? '' : buildReferenceSceneFeatureProceduralSource(recipe)
  let built
  if (recipe.kind === 'tree' && options.treeProxy === true) {
    const root = new THREE.Group()
    root.name = recipe.name
    const crownRadius = Math.max(0.5, Number(parameterValues.crownRadius) || Number(recipe.crownRadiusM) || 3)
    const height = Math.max(1, Number(parameterValues.height) || Number(recipe.heightM) || 8)
    const variant = Number(recipe.variant) % 2
    const markerWidth = (variant ? 1.72 : 2.0) * crownRadius
    const marker = new THREE.Mesh(SHARED_TREE_MARKER_GEOMETRY, SHARED_TREE_MARKER_MATERIAL)
    // 第三层树冠中心 0.86*height、半高 0.17*height → 总高 1.03*height，与完整树模型包围盒一致。
    marker.scale.set(markerWidth, height * 1.03, markerWidth)
    marker.name = 'reference-tree-selection-marker'
    marker.visible = false
    marker.castShadow = false
    marker.receiveShadow = false
    marker.raycast = () => {}
    marker.userData.selectionMarker = true
    root.add(marker)
    root.userData = {
      assetName: recipe.name,
      // 逻辑代理以根节点承担 tree-trunk（required）部件，避免 1527 棵树重复创建空部件组拖慢场景遍历。
      componentId: 'tree-trunk',
      collisionPolicy: 'required',
      referenceTreeProxy: true,
      referenceTreeVariant: Number(recipe.variant) % 2,
      treeCrownRadiusM: crownRadius,
      treeHeightM: height,
      treeVegetation: {
        variant: Number(recipe.variant) % 2,
        crownRadiusM: crownRadius,
        heightM: height,
        treeType: recipe.treeType || null,
        treeTypeName: recipe.treeTypeName || '树木',
      },
    }
    built = {
      root,
      colliders: buildReferenceSceneFeatureColliders(recipe, { ...parameterValues, crownRadius, height }),
      polygonColliders: [],
    }
  } else {
    built = createReferenceSceneFeatureModelCore(THREE, recipe, parameterValues)
  }
  const root = built.root
  const colliders = Array.isArray(built.colliders) ? built.colliders : []
  const polygonColliders = Array.isArray(built.polygonColliders) ? built.polygonColliders : []
  const manifest = {
    version: 1,
    parameters,
    capabilities: {
      spatial: {
        colliders,
        ...(polygonColliders.length ? { polygonColliders } : {}),
      },
    },
  }
  const footprint = buildFootprint(recipe)
  const typeLabel = getReferenceSceneFeatureTypeLabel(recipe)
  root.userData = {
    ...(root.userData || {}),
    assetName: recipe.name,
    proceduralModelSource: source,
    proceduralModelParameters: parameters,
    proceduralModelParts: parts,
    proceduralModelPartsSource: 'module',
    proceduralModelEnvironmentBindings: [],
    proceduralModelCapabilityManifest: manifest,
    proceduralModelCapabilityManifestSource: 'module',
    proceduralModelCapabilityControlDocument: createCapabilityControlDocument({ manifest }),
    proceduralModelParameterValues: parameterValues,
    proceduralModelConfig: {
      protocol: 'threejs-procedural-v1',
      generator: 'reference-campus-scene-auto',
      objectType: typeLabel,
      visualStyle: 'stylized',
      prompt: buildPrompt(recipe),
      generatedAt: new Date().toISOString(),
      sourceFeatureId: recipe.featureId,
      sourceFeatureName: recipe.name,
      footprint,
    },
    ...(footprint ? { sandboxFootprintPolygon: footprint } : {}),
    referenceSceneFeatureKind: recipe.kind,
    ...(recipe.kind === 'area' ? { referenceAreaType: recipe.areaType } : {}),
    ...(recipe.kind === 'road' ? { referenceRoadIsBridge: recipe.isBridge === true } : {}),
    ...(recipe.kind === 'tree' ? { referenceTreeRecipe: { ...recipe } } : {}),
    interactionRadius: 4.5,
  }
  return root
}
