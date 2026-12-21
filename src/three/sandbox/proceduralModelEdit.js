/**
 * 程序化模型编辑的通用执行阶段：用对账后的参数值构建候选模型，
 * 并解析模块 Manifest / 参数定义 / 部件 / 环境绑定。
 * 不直接挂载到场景；场景替换与验收由引擎的 replaceSandboxModelVerified 负责。
 */
import { resolveProceduralModelParts } from './modelCapabilityManifest.js'
import {
  reconcileProceduralParameterValues,
  valuesEqual,
} from './proceduralModelParameterSync.js'

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function firstObject(...values) {
  return values.find(isPlainObject) || null
}

function definitionsFromResult(result) {
  if (!isPlainObject(result)) return []
  if (Array.isArray(result.parameters)) return result.parameters
  if (Array.isArray(result.modelParameters)) return result.modelParameters
  return []
}

export function resolveExecutedProceduralMetadata({ replacement, result = null, currentUserData = {} }) {
  const resultPayload = isPlainObject(result) ? result : {}
  const moduleManifest = firstObject(replacement?.userData?.proceduralModelCapabilityManifest)
  const hasModuleManifest = replacement?.userData?.proceduralModelCapabilityManifestSource === 'module'
  const resultManifest = firstObject(resultPayload.modelCapabilityManifest)
  const currentManifest = firstObject(currentUserData?.proceduralModelCapabilityManifest)
  const manifest = hasModuleManifest
    ? moduleManifest
    : (resultManifest || currentManifest || moduleManifest || null)

  const moduleDefinitions = Array.isArray(replacement?.userData?.proceduralModelParameters)
    ? replacement.userData.proceduralModelParameters
    : []
  const resultDefinitions = definitionsFromResult(resultPayload)
  const definitions = Array.isArray(manifest?.parameters)
    ? manifest.parameters
    : (resultDefinitions.length ? resultDefinitions : moduleDefinitions)

  const manifestCapabilities = isPlainObject(manifest?.capabilities) ? manifest.capabilities : {}
  const moduleEnvironmentBindings = Array.isArray(replacement?.userData?.proceduralModelEnvironmentBindings)
    ? replacement.userData.proceduralModelEnvironmentBindings
    : []
  const resultEnvironmentBindings = Array.isArray(resultPayload.environmentBindings)
    ? resultPayload.environmentBindings
    : []
  const currentEnvironmentBindings = Array.isArray(currentUserData?.proceduralModelEnvironmentBindings)
    ? currentUserData.proceduralModelEnvironmentBindings
    : []
  const environmentBindings = Array.isArray(manifestCapabilities.environmentBindings)
    ? manifestCapabilities.environmentBindings
    : (resultEnvironmentBindings.length
      ? resultEnvironmentBindings
      : (moduleEnvironmentBindings.length ? moduleEnvironmentBindings : currentEnvironmentBindings))

  const moduleParts = Array.isArray(replacement?.userData?.proceduralModelParts)
    ? replacement.userData.proceduralModelParts
    : []
  const responseParts = Array.isArray(resultPayload.parts)
    ? resultPayload.parts
    : (Array.isArray(resultPayload.modelParts) ? resultPayload.modelParts : [])
  const parts = resolveProceduralModelParts({
    moduleParts,
    modulePartsSource: replacement?.userData?.proceduralModelPartsSource,
    responseParts,
    currentParts: Array.isArray(currentUserData?.proceduralModelParts)
      ? currentUserData.proceduralModelParts
      : [],
  })
  const finalManifest = manifest || {
    version: 1,
    parameters: definitions,
    capabilities: environmentBindings.length ? { environmentBindings } : {},
  }
  return {
    manifest: finalManifest,
    definitions,
    parts,
    environmentBindings,
    moduleDefinitions,
    manifestSource: hasModuleManifest ? 'module' : (resultManifest ? 'response' : (currentManifest ? 'current' : (moduleManifest ? 'module' : 'fallback'))),
  }
}

/**
 * 执行一轮 AI 源码修改：根据前后参数定义对账参数值；若模块导出定义导致参数值需要再次调整，
 * 会使用最终参数值重新执行一次源码，保证「实际渲染结果」与写入实例的参数值一致。
 */
export async function executeEditedProceduralModel({
  source,
  result = null,
  currentUserData = {},
  previousDefinitions = null,
  previousValues = null,
  explicitValues = {},
  resetToDefaults = false,
  capabilityControlDocument = null,
  executeSource,
  timeoutMs = 60000,
} = {}) {
  if (typeof executeSource !== 'function') throw new TypeError('缺少程序化模型执行函数')
  const current = isPlainObject(currentUserData) ? currentUserData : {}
  const previousDefs = Array.isArray(previousDefinitions)
    ? previousDefinitions
    : (Array.isArray(current.proceduralModelParameters)
      ? current.proceduralModelParameters
      : (Array.isArray(current.proceduralModelCapabilityManifest?.parameters)
        ? current.proceduralModelCapabilityManifest.parameters
        : []))
  const prevValues = isPlainObject(previousValues)
    ? previousValues
    : (isPlainObject(current.proceduralModelParameterValues) ? current.proceduralModelParameterValues : {})
  const explicit = isPlainObject(explicitValues) ? explicitValues : {}
  const resultPayload = isPlainObject(result) ? result : {}
  const returnedDefinitions = Array.isArray(resultPayload.modelCapabilityManifest?.parameters)
    ? resultPayload.modelCapabilityManifest.parameters
    : definitionsFromResult(resultPayload)
  let values = reconcileProceduralParameterValues({
    previousDefinitions: previousDefs,
    previousValues: prevValues,
    nextDefinitions: returnedDefinitions,
    explicitValues: explicit,
    resetToDefaults,
  }).values
  let replacement = null
  let metadata = null
  for (let attempt = 0; attempt < 3; attempt += 1) {
    replacement = await executeSource(source, {
      timeoutMs,
      parameters: values,
      capabilityControlDocument: capabilityControlDocument || null,
    })
    metadata = resolveExecutedProceduralMetadata({ replacement, result: resultPayload, currentUserData: current })
    const next = reconcileProceduralParameterValues({
      previousDefinitions: previousDefs,
      previousValues: prevValues,
      nextDefinitions: metadata.definitions,
      explicitValues: explicit,
      resetToDefaults,
    }).values
    if (valuesEqual(next, values)) break
    if (attempt === 2) break
    values = next
  }
  return {
    replacement,
    values,
    ...metadata,
  }
}
