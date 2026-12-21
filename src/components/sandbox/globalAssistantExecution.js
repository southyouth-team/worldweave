/**
 * 全局 AI 管理助手的批量修改执行链路（可单测，不依赖 Vue 组件）。
 *
 * 统一生命周期：
 * 生成结果 → 构建验证（Worker 执行）→ 实例替换 → 场景引用同步 → 空间注册同步 →
 * 渲染更新 → 结果验收 → 报告成功。验收失败由引擎回滚，失败项不计入成功数量并可重试。
 */
import { createCapabilityControlDocument } from '../../three/sandbox/capabilityControl.js'
import { executeEditedProceduralModel } from '../../three/sandbox/proceduralModelEdit.js'
import {
  reconcileProceduralParameterValues,
  valuesEqual,
} from '../../three/sandbox/proceduralModelParameterSync.js'
import { canRetryWithDefaultParameters } from '../../three/sandbox/modelEditVerification.js'

function clonePlainData(value, fallback = null) {
  if (value === undefined || value === null) return fallback
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    return fallback
  }
}

function nowIso() {
  return new Date().toISOString()
}

async function buildGlobalAssistantReplacement({
  result,
  current,
  userData,
  targetId,
  instruction,
  previousDefinitions,
  previousValues,
  previousControl,
  executeSource,
  resetToDefaults,
}) {
  const built = await executeEditedProceduralModel({
    source: result.generatedCode,
    result,
    currentUserData: userData,
    previousDefinitions,
    previousValues,
    explicitValues: {},
    resetToDefaults,
    capabilityControlDocument: previousControl,
    executeSource,
  })
  const replacement = built.replacement
  const definitions = built.definitions
  const manifest = built.manifest || {
    version: 1,
    parameters: definitions,
    capabilities: built.environmentBindings?.length ? { environmentBindings: built.environmentBindings } : {},
  }
  const timestamp = nowIso()
  replacement.userData = {
    ...userData,
    ...(replacement.userData || {}),
    sandboxModelId: targetId,
    proceduralModelSource: result.generatedCode,
    proceduralModelParameters: definitions,
    proceduralModelParts: built.parts,
    proceduralModelEnvironmentBindings: built.environmentBindings,
    proceduralModelCapabilityManifest: manifest,
    proceduralModelCapabilityControlDocument: replacement.userData?.proceduralModelCapabilityControlDocument
      || createCapabilityControlDocument({ manifest, previousDocument: previousControl }),
    proceduralModelParameterValues: built.values,
    proceduralModelConfig: { ...(userData.proceduralModelConfig || {}), updatedAt: timestamp },
    proceduralModelChatHistory: [
      ...(Array.isArray(userData.proceduralModelChatHistory) ? userData.proceduralModelChatHistory : []),
      { id: 'global-' + Date.now() + '-user', role: 'user', text: instruction, at: timestamp },
      {
        id: 'global-' + Date.now() + '-assistant',
        role: 'assistant',
        text: result.changeSummary || '全局 AI 已完成模型修改',
        at: timestamp,
      },
    ],
  }
  replacement.name = current.name
  replacement.position.set(current.position.x, current.position.y, current.position.z)
  replacement.quaternion.set(current.quaternion.x, current.quaternion.y, current.quaternion.z, current.quaternion.w)
  replacement.scale.set(current.scale.x, current.scale.y, current.scale.z)
  replacement.updateMatrixWorld(true)
  return built
}

export async function executeGlobalAssistantOperation(operation, { engine, requestModification, executeSource } = {}) {
  const targetId = String(operation?.targetId || '')
  const current = engine?.getSandboxModel?.(targetId)
  const userData = current?.userData || {}
  const source = typeof userData.proceduralModelSource === 'string' ? userData.proceduralModelSource : ''
  const targetName = current?.name || operation?.targetName || targetId
  const fail = (error, verification = null) => ({
    result: {
      targetId,
      targetName,
      success: false,
      status: 'failed',
      error,
      verification,
    },
    snapshot: null,
    applied: false,
    replacement: null,
  })
  if (!current || !source || !targetId || typeof operation?.instruction !== 'string' || !operation.instruction.trim()) {
    return fail('目标已不存在或不具备可编辑程序化源码')
  }
  const instruction = operation.instruction.trim()
  const beforeState = typeof engine.captureSandboxModelVerificationState === 'function'
    ? engine.captureSandboxModelVerificationState(targetId)
    : null
  const snapshot = {
    id: targetId,
    name: current.name,
    userData: clonePlainData(userData, {}),
    position: { x: current.position.x, y: current.position.y, z: current.position.z },
    quaternion: { x: current.quaternion.x, y: current.quaternion.y, z: current.quaternion.z, w: current.quaternion.w },
    scale: { x: current.scale.x, y: current.scale.y, z: current.scale.z },
    modelState: beforeState?.model || null,
  }

  try {
    const previousValues = { ...(userData.proceduralModelParameterValues || {}) }
    const previousDefinitions = Array.isArray(userData.proceduralModelParameters)
      ? userData.proceduralModelParameters
      : (Array.isArray(userData.proceduralModelCapabilityManifest?.parameters)
        ? userData.proceduralModelCapabilityManifest.parameters
        : [])
    const previousControl = userData.proceduralModelCapabilityControlDocument || null
    const result = await requestModification({
      targetId,
      source,
      instruction,
      objectType: userData.proceduralModelConfig?.objectType || '独立 3D 模型',
      parameters: previousDefinitions,
      parameterValues: previousValues,
      parts: userData.proceduralModelParts || [],
      environmentBindings: userData.proceduralModelEnvironmentBindings || [],
      modelCapabilityManifest: userData.proceduralModelCapabilityManifest || null,
      geometryDiagnostics: userData.proceduralModelGeometryDiagnostics || null,
    })
    if (!result || typeof result.generatedCode !== 'string' || !result.generatedCode.trim()) {
      throw new Error('AI 未返回可用模型源码')
    }

    const build = resetToDefaults => buildGlobalAssistantReplacement({
      result,
      current,
      userData,
      targetId,
      instruction,
      previousDefinitions,
      previousValues,
      previousControl,
      executeSource,
      resetToDefaults,
    })
    const replaceWith = built => engine.replaceSandboxModelVerified(targetId, built.replacement, {
      name: current.name,
      instruction,
      changeSummary: result.changeSummary || '',
      beforeState,
    })

    let built = await build(false)
    let outcome = replaceWith(built)
    if (!outcome?.ok && canRetryWithDefaultParameters(outcome?.report)) {
      const defaults = reconcileProceduralParameterValues({
        previousDefinitions,
        previousValues,
        nextDefinitions: built.definitions,
        explicitValues: {},
        resetToDefaults: true,
      })
      if (!valuesEqual(defaults.values, built.values)) {
        const retried = await build(true)
        const retryOutcome = replaceWith(retried)
        if (retryOutcome?.ok) {
          built = retried
          outcome = retryOutcome
        } else {
          outcome = retryOutcome?.ok === false
            ? retryOutcome
            : { ok: false, status: 'failed', error: retryOutcome?.error || outcome?.error || '模型替换后验收失败，已恢复原模型', report: outcome?.report || null, verification: retryOutcome?.verification || outcome?.verification || null }
        }
      }
    }
    if (!outcome?.ok) {
      const error = outcome?.error || '模型替换后验收失败，已恢复原模型'
      return fail(error, outcome?.verification || null)
    }
    const committed = engine.getSandboxModel?.(targetId) || built.replacement
    const status = outcome.status === 'pending' ? 'pending' : 'success'
    return {
      result: {
        targetId,
        targetName,
        success: status === 'success',
        status,
        error: '',
        pendingReason: status === 'pending'
          ? (outcome.report?.summary || '修改已应用，待视觉验收')
          : '',
        verification: outcome.verification || null,
      },
      snapshot,
      applied: true,
      replacement: committed,
    }
  } catch (error) {
    return fail(error?.message || '模型修改失败')
  }
}

export async function runGlobalAssistantOperations({
  operations = [],
  engine,
  requestModification,
  executeSource,
  onProgress = null,
  onOperationApplied = null,
} = {}) {
  const list = Array.isArray(operations) ? operations : []
  const results = []
  const snapshots = []
  const failedOperations = []
  for (const operation of list) {
    const outcome = await executeGlobalAssistantOperation(operation, { engine, requestModification, executeSource })
    results.push(outcome.result)
    if (outcome.applied && outcome.snapshot) {
      snapshots.push(outcome.snapshot)
      onOperationApplied?.({
        targetId: outcome.result.targetId,
        model: outcome.replacement,
        result: outcome.result,
      })
    }
    if (outcome.result.status === 'failed') failedOperations.push(operation)
    onProgress?.({
      processed: results.length,
      total: list.length,
      results: [...results],
      failedOperations: [...failedOperations],
    })
  }
  return { results, snapshots, failedOperations }
}

export async function undoGlobalAssistantSnapshots({
  snapshots = [],
  engine,
  executeSource,
  onProgress = null,
} = {}) {
  const results = []
  const failedSnapshots = []
  const list = [...(Array.isArray(snapshots) ? snapshots : [])].reverse()
  for (const snapshot of list) {
    const targetId = String(snapshot?.id || '')
    const targetName = snapshot?.name || targetId
    try {
      const current = engine?.getSandboxModel?.(targetId)
      if (!current) throw new Error('目标模型已不存在')
      const data = snapshot.userData || {}
      const source = typeof data.proceduralModelSource === 'string' ? data.proceduralModelSource : ''
      if (!source) throw new Error('历史版本缺少程序化源码')
      const restored = await executeSource(source, {
        timeoutMs: 60000,
        parameters: data.proceduralModelParameterValues || {},
        capabilityControlDocument: data.proceduralModelCapabilityControlDocument || null,
      })
      restored.userData = clonePlainData(data, {})
      restored.name = snapshot.name
      restored.position.set(snapshot.position.x, snapshot.position.y, snapshot.position.z)
      restored.quaternion.set(snapshot.quaternion.x, snapshot.quaternion.y, snapshot.quaternion.z, snapshot.quaternion.w)
      restored.scale.set(snapshot.scale.x, snapshot.scale.y, snapshot.scale.z)
      restored.updateMatrixWorld(true)
      const outcome = engine.replaceSandboxModelVerified(targetId, restored, {
        name: snapshot.name,
        transform: {
          position: snapshot.position,
          quaternion: snapshot.quaternion,
          scale: snapshot.scale,
        },
        verificationMode: snapshot.modelState ? 'restore' : 'sync-only',
        targetState: snapshot.modelState || null,
        compareTransform: true,
        instruction: '',
      })
      if (!outcome?.ok) throw new Error(outcome?.error || '引擎拒绝恢复历史模型')
      results.push({
        targetId,
        targetName,
        success: true,
        status: 'success',
        error: '',
        verification: outcome.verification || null,
      })
    } catch (error) {
      results.push({
        targetId,
        targetName,
        success: false,
        status: 'failed',
        error: error?.message || '恢复失败',
        verification: null,
      })
      if (snapshot) failedSnapshots.push(snapshot)
    }
    onProgress?.({
      processed: results.length,
      total: list.length,
      results: [...results],
    })
  }
  return { results, failedSnapshots }
}
