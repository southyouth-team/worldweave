/**
 * Maintains a model/part interaction index. Scene-tree traversal and target
 * world-position resolution happen only when a model is registered/refreshed;
 * per-frame queries transform cached local positions by each model root matrix.
 */
export function createSandboxInteractionIndex(THREE) {
  const models = new Map()

  function unregister(id) {
    models.delete(String(id))
  }

  function register(id, model) {
    const key = String(id)
    unregister(key)
    if (!THREE?.Vector3 || !THREE?.Matrix4 || !model?.traverse) return

    model.updateWorldMatrix(true, true)
    const targets = []
    model.traverse(object => {
      if (object.userData?.interactionConfig?.action) targets.push(object)
    })
    // Preserve the legacy model-root interaction when no part declares one.
    if (!targets.length) targets.push(model)

    let inverseRoot = null
    const entries = targets.map(target => {
      const point = target.userData?.interactionPoint
      let localPosition
      if (target === model && !(point && typeof point === 'object')) {
        // 模型根自身的交互点即矩阵原点：局部坐标恒为 0，无需再求逆矩阵。
        localPosition = new THREE.Vector3()
      } else {
        inverseRoot = inverseRoot || new THREE.Matrix4().copy(model.matrixWorld).invert()
        const worldPosition = point && typeof point === 'object'
          ? target.localToWorld(new THREE.Vector3(Number(point.x) || 0, Number(point.y) || 0, Number(point.z) || 0))
          : target.getWorldPosition(new THREE.Vector3())
        localPosition = worldPosition.applyMatrix4(inverseRoot)
      }
      const config = target.userData?.interactionConfig || model.userData?.interactionConfig || {}
      return {
        target,
        localPosition,
        worldPosition: new THREE.Vector3(),
        config,
        radius: Number(config.radius ?? target.userData?.interactionRadius ?? model.userData?.interactionRadius) || 3.5,
      }
    })
    models.set(key, { model, entries })
  }

  function findNearest(player) {
    if (!player) return null
    let nearest = null
    for (const [id, entry] of models) {
      const { model, entries } = entry
      // Update only the model root and its ancestors, never traverse its descendants.
      model.updateWorldMatrix(true, false)
      for (const targetEntry of entries) {
        const { target, localPosition, worldPosition, config, radius } = targetEntry
        worldPosition.copy(localPosition).applyMatrix4(model.matrixWorld)
        const distance = Math.hypot(Number(player.x) - worldPosition.x, Number(player.z) - worldPosition.z)
        if (distance > radius || (nearest && distance >= nearest.distance)) continue
        nearest = {
          id,
          name: target === model ? model.name : (target.userData?.displayName || target.name || model.name),
          modelName: model.name,
          targetPartId: target.userData?.componentId == null ? null : String(target.userData.componentId),
          config,
          distance,
        }
      }
    }
    return nearest
  }

  function getRegistrationSummary(id) {
    const key = String(id ?? '')
    const entry = models.get(key)
    if (!entry) return { registered: false, entryCount: 0, targets: [] }
    return {
      registered: true,
      entryCount: entry.entries.length,
      targets: entry.entries.map(item => ({
        targetPartId: item.target?.userData?.componentId != null
          ? String(item.target.userData.componentId)
          : null,
        action: typeof item.config?.action === 'string' ? item.config.action : null,
        stateKey: typeof item.config?.stateKey === 'string' ? item.config.stateKey : null,
        radius: Number.isFinite(Number(item.radius)) ? Math.round(Number(item.radius) * 1000) / 1000 : null,
      })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))),
    }
  }

  return { register, unregister, findNearest, getRegistrationSummary, clear: () => models.clear() }
}

/**
 * Finds the closest declared part-level interaction in a sandbox model.
 * Interaction declarations are data only; the page applies the supported action.
 */
export function findNearestSandboxInteraction(THREE, sandboxModels, player) {
  if (!THREE?.Vector3 || !(sandboxModels instanceof Map) || !player) return null
  let nearest = null

  for (const [id, model] of sandboxModels) {
    if (!model?.traverse) continue
    model.updateWorldMatrix(true, true)
    const targets = []
    model.traverse(object => {
      if (object.userData?.interactionConfig?.action) targets.push(object)
    })
    // Preserve the legacy model-root interaction when no part declares one.
    if (!targets.length) targets.push(model)

    for (const target of targets) {
      const config = target.userData?.interactionConfig || model.userData?.interactionConfig || {}
      const point = target.userData?.interactionPoint
      const worldPosition = point && typeof point === 'object'
        ? new THREE.Vector3(Number(point.x) || 0, Number(point.y) || 0, Number(point.z) || 0).applyMatrix4(target.matrixWorld)
        : target.getWorldPosition(new THREE.Vector3())
      const radius = Number(config.radius ?? target.userData?.interactionRadius ?? model.userData?.interactionRadius) || 3.5
      const distance = Math.hypot(Number(player.x) - worldPosition.x, Number(player.z) - worldPosition.z)
      if (distance > radius || (nearest && distance >= nearest.distance)) continue

      nearest = {
        id: String(id),
        name: target === model ? model.name : (target.userData?.displayName || target.name || model.name),
        modelName: model.name,
        targetPartId: target.userData?.componentId == null ? null : String(target.userData.componentId),
        config,
        distance,
      }
    }
  }

  return nearest
}
