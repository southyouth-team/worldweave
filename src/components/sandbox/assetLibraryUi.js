// 资产库面板纯逻辑：入库资格判断、入库载荷构建、内置素材分组。
// Vue 组件只从 components/sandbox 下的模块取用沙盒能力，这里统一 re-export。
import {
  BUILTIN_CATEGORY_LABELS,
  createBuiltinSandboxModel,
  listBuiltinAssets,
} from '../../three/sandbox/builtinAssetAdapter.js'
import { isStretchableRoadModel } from '../../three/sandbox/roadEndpointMath.js'
import {
  compactSandboxGlbEdits,
  getSandboxModelGlbRef,
  sandboxGlbDisplayName,
} from './sandboxGlb.js'

export {
  BUILTIN_CATEGORY_LABELS,
  createBuiltinSandboxModel,
  isStretchableRoadModel,
  listBuiltinAssets,
}

export const GLB_ASSET_FORMAT = 'glb-model'
export const GLB_ASSET_OBJECT_TYPE = 'GLB 模型'

export function isGlbSandboxModel(model) {
  return Boolean(getSandboxModelGlbRef(model))
}

export function isGlbAssetRecord(item) {
  return Boolean(
    item && (
      item.format === GLB_ASSET_FORMAT
      || item.assetType === 'glb'
      || (item.glb && typeof item.glb === 'object' && item.glb.assetId)
    ),
  )
}

export function canArchiveSandboxModel(model) {
  const source = model?.userData?.proceduralModelSource
  if (typeof source === 'string' && source.trim().length > 0) return true
  return isGlbSandboxModel(model)
}

// 选择态面板的两个按钮资格必须在每个选择边界同源派生，
// 避免 editable / canArchive 两个布尔在不同回调里各自维护而漏刷新。
export function getSelectedModelState(model) {
  const source = model?.userData?.proceduralModelSource
  const isGlb = isGlbSandboxModel(model)
  return {
    editable: Boolean(source) || isGlb,
    canArchive: canArchiveSandboxModel(model),
  }
}

export function createRoadEditPersistence({ save, sync } = {}) {
  return function persistRoadEdit(payload) {
    if (payload?.phase !== 'committed') return null
    sync?.()
    return Boolean(save?.())
  }
}

export function buildProceduralAssetPayload(model, name) {
  const userData = model?.userData || {}
  return {
    name,
    category: 'sandbox-model',
    objectType: userData.proceduralModelConfig?.objectType || '独立 3D 模型',
    sourceCode: userData.proceduralModelSource,
    manifest: userData.proceduralModelCapabilityManifest || { version: 1, capabilities: {} },
    parameters: Array.isArray(userData.proceduralModelParameters) ? userData.proceduralModelParameters : [],
    parts: Array.isArray(userData.proceduralModelParts) ? userData.proceduralModelParts : [],
    environmentBindings: Array.isArray(userData.proceduralModelEnvironmentBindings)
      ? userData.proceduralModelEnvironmentBindings
      : [],
  }
}

export function buildGlbAssetPayload(model, name) {
  const glbRef = getSandboxModelGlbRef(model)
  if (!glbRef?.assetId) throw new Error('GLB 模型缺少 assetId，无法存入资产库')
  const edits = compactSandboxGlbEdits(model?.userData?.sandboxGlbEdits ?? glbRef.edits)
  return {
    name: String(name || model?.name || sandboxGlbDisplayName(glbRef.originalName) || 'GLB 模型').trim() || 'GLB 模型',
    category: 'sandbox-model',
    objectType: GLB_ASSET_OBJECT_TYPE,
    glb: {
      assetId: glbRef.assetId,
      originalName: glbRef.originalName || 'model.glb',
      ...(glbRef.contentUrl ? { contentUrl: glbRef.contentUrl } : {}),
      ...(glbRef.sizeBytes ? { sizeBytes: glbRef.sizeBytes } : {}),
      ...(glbRef.sha256 ? { sha256: glbRef.sha256 } : {}),
    },
    ...(edits ? { edits } : {}),
  }
}

/** 从资产库 GLB 记录构造 loadSandboxGlbModel 输入，复现保存时的编辑数据。 */
export function buildGlbSnapshotLoadInput(assetRecord) {
  if (!isGlbAssetRecord(assetRecord)) return null
  const glb = assetRecord?.glb && typeof assetRecord.glb === 'object' ? assetRecord.glb : null
  if (!glb?.assetId) return null
  const edits = compactSandboxGlbEdits(assetRecord.edits ?? assetRecord.sandboxGlbEdits)
  return {
    name: assetRecord.name || sandboxGlbDisplayName(glb.originalName),
    sandboxGlb: {
      assetId: glb.assetId,
      originalName: glb.originalName || 'model.glb',
      contentUrl: glb.contentUrl || undefined,
      ...(glb.sizeBytes ? { sizeBytes: glb.sizeBytes } : {}),
      ...(glb.sha256 ? { sha256: glb.sha256 } : {}),
      ...(edits ? { edits } : {}),
    },
  }
}

export function groupBuiltinAssetsByCategory(items) {
  return Object.entries(BUILTIN_CATEGORY_LABELS).map(([category, label]) => ({
    category,
    label,
    items: (Array.isArray(items) ? items : []).filter(item => item.category === category),
  }))
}
