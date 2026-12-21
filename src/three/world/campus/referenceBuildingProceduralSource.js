/**
 * 把参考校园底景建筑的解析配方生成一份自包含、可继续编辑的 Three.js 程序化模型源码，
 * 并提供同一份算法（referenceBuildingModelCore.js）的主线程直接构建入口：
 * - 直接构建：沙盒打开时批量把 89 栋参考建筑/校门初始化为原生可编辑沙盒模型；
 * - 自包含源码：导出 createModel(THREE, params = {})、modelParameters、modelParts、
 *   modelCapabilityManifest、environmentBindings，供模型编辑器、资产库与快照持久化使用。
 *
 * 两条路径共享 referenceBuildingModelCore.js：直接构建导入模块，源码生成通过 ?raw 把同一段
 * 纯函数内嵌进自包含模块，避免两份实现漂移。配色由底景材质传入（校园 Demo 配色，referenceCampusPalette），
 * reference-v2 原始数据保持不变。
 */
import * as THREE from 'three'
import { createCapabilityControlDocument } from '../../sandbox/capabilityControl.js'
import {
  createReferenceBuildingModelCore,
  REFERENCE_BUILDING_PART_DEFINITIONS,
  REFERENCE_BUILDING_PART_IDS,
} from './referenceBuildingModelCore.js'
import coreSource from './referenceBuildingModelCore.js?raw'
import { REFERENCE_CAMPUS_PALETTE } from './referenceCampusPalette.js'

const DEFAULT_BUILDING_DETAILS = REFERENCE_CAMPUS_PALETTE.building.details
const DEFAULT_ROOF_COLOR = REFERENCE_CAMPUS_PALETTE.building.defaultRoof

function finiteOr(value, fallback) {
  if (value === '' || value === null || value === undefined) return fallback
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function cleanRecipe(recipe = {}) {
  const colors = recipe.colors || {}
  const roofGlass = recipe.roofGlass === true
  return {
    version: 1,
    featureId: String(recipe.featureId || ''),
    name: String(recipe.name || '参考校园建筑'),
    template: String(recipe.template || '教学楼'),
    footprint: Array.isArray(recipe.footprint) ? recipe.footprint.map(point => ({ x: Number(point.x), y: Number(point.y) })) : [],
    hasFootprintShape: recipe.hasFootprintShape !== false,
    width: Number(recipe.width) || 0,
    depth: Number(recipe.depth) || 0,
    height: Number(recipe.height) || 4,
    floors: Number(recipe.floors) || 1,
    roofStyle: String(recipe.roofStyle || 'flat'),
    roofRise: Number(recipe.roofRise) || 0,
    roofGlass,
    wallRoughness: finiteOr(recipe.wallRoughness, 0.82),
    wallMetalness: finiteOr(recipe.wallMetalness, 0),
    roofRoughness: finiteOr(recipe.roofRoughness, roofGlass ? 0.62 : 0.84),
    roofMetalness: finiteOr(recipe.roofMetalness, roofGlass ? 0.05 : 0),
    windowDensity: Number(recipe.windowDensity) || 1,
    windowWidthRatio: Number(recipe.windowWidthRatio) || (0.48 / 0.62),
    metricWindowHeightRatio: Number(recipe.metricWindowHeightRatio) || 0.42,
    doorWidth: Number(recipe.doorWidth) || 0.9,
    entranceEdgeIndex: Number.isInteger(Number(recipe.entranceEdgeIndex)) ? Number(recipe.entranceEdgeIndex) : null,
    buildingBaseY: Number.isFinite(Number(recipe.buildingBaseY)) ? Number(recipe.buildingBaseY) : 0.16,
    foundationY: Number.isFinite(Number(recipe.foundationY)) ? Number(recipe.foundationY) : 0.08,
    colors: {
      // 兜底色取参考校园「校园 Demo」配色；正常路径由底景材质读取到每栋的真实墙/屋顶色。
      wall: String(colors.wall || REFERENCE_CAMPUS_PALETTE.building.kindWalls.default[2]),
      roof: String(colors.roof || DEFAULT_ROOF_COLOR),
      window: String(colors.window || DEFAULT_BUILDING_DETAILS.window),
      trim: String(colors.trim || DEFAULT_BUILDING_DETAILS.trim),
      door: String(colors.door || DEFAULT_BUILDING_DETAILS.door),
      roofDark: String(colors.roofDark || '#bab6ab'),
      stone: String(colors.stone || DEFAULT_BUILDING_DETAILS.stone),
      stoneLight: String(colors.stoneLight || DEFAULT_BUILDING_DETAILS.stoneLight),
    },
  }
}

export function buildReferenceBuildingParameters(recipeInput = {}) {
  const recipe = cleanRecipe(recipeInput)
  return [
    { id: 'wallColor', label: '墙面色', type: 'color', default: recipe.colors.wall, group: '外观' },
    { id: 'roofColor', label: '屋顶色', type: 'color', default: recipe.colors.roof, group: '外观' },
    { id: 'windowColor', label: '玻璃色', type: 'color', default: recipe.colors.window, group: '外观' },
    { id: 'heightScale', label: '高度比例', type: 'number', default: 1, min: 0.6, max: 1.5, step: 0.05, group: '体量', description: '在参考高度基础上整体缩放楼体高度' },
    { id: 'floors', label: '楼层数', type: 'number', default: recipe.floors, min: 1, max: 30, step: 1, group: '体量', description: '重新排布窗带与层间线' },
    { id: 'windowDensity', label: '窗户密度', type: 'number', default: recipe.windowDensity, min: 0.1, max: 3, step: 0.05, group: '立面' },
  ]
}

export { REFERENCE_BUILDING_PART_IDS }

/** 生成自包含的程序化建筑源码（纯字符串，可在 Worker 或主线程模块中直接执行）。 */
export function buildReferenceBuildingProceduralSource(recipeInput = {}) {
  const recipe = cleanRecipe(recipeInput)
  const parameters = buildReferenceBuildingParameters(recipe)
  const defaultParams = Object.fromEntries(parameters.map(item => [item.id, item.default]))
  const parts = REFERENCE_BUILDING_PART_DEFINITIONS.map(({ id, name }) => ({ id, name }))
  const recipeLiteral = JSON.stringify(recipe)
  const parametersLiteral = JSON.stringify(parameters, null, 2)
  const partsLiteral = JSON.stringify(parts, null, 2)
  const defaultsLiteral = JSON.stringify(defaultParams, null, 2)
  // 核心文件只有声明与一个函数；去掉顶层 export 后原样内嵌，保证生成源码完全自包含。
  const embeddedCore = String(coreSource || '').replace(/^export\s+/gm, '')

  return `// 参考校园底景建筑程序化重建源码（自动生成；featureId: ${recipe.featureId}，${recipe.name}）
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
  const built = createReferenceBuildingModelCore(THREE, RECIPE, { ...DEFAULT_PARAMS, ...(params || {}) });
  modelCapabilityManifest.capabilities.spatial.colliders = built.colliders;
  built.root.userData.assetName = RECIPE.name;
  return built.root;
}
`
}

/**
 * 主线程直接构建参考建筑模型（与自包含源码 createModel 使用同一份核心算法），
 * 并补齐与 executeProceduralModel 产物一致的编辑/入库/持久化元数据。
 */
export function createReferenceBuildingModel(recipeInput = {}, params = {}) {
  const recipe = cleanRecipe(recipeInput)
  const parameters = buildReferenceBuildingParameters(recipe)
  const parameterValues = {}
  for (const definition of parameters) {
    const hasOverride = params && Object.prototype.hasOwnProperty.call(params, definition.id)
      && params[definition.id] !== undefined && params[definition.id] !== null
    parameterValues[definition.id] = hasOverride ? params[definition.id] : definition.default
  }
  const { root, colliders } = createReferenceBuildingModelCore(THREE, recipe, parameterValues)
  const parts = REFERENCE_BUILDING_PART_DEFINITIONS.map(({ id, name }) => ({ id, name }))
  const manifest = {
    version: 1,
    parameters,
    capabilities: {
      spatial: { colliders },
    },
  }
  const source = buildReferenceBuildingProceduralSource(recipe)
  root.name = recipe.name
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
  }
  return root
}
