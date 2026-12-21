/**
 * 参考校园（1 世界单位 = 1 m）按相机距离的建筑 LOD 控制器。
 *
 * 建筑按到相机（扣除建筑包围球半径）的距离分三档：
 * - near（≤ 320 m）：完整细节（墙体、屋顶、窗框+玻璃、檐口、层间线、门/雨棚、屋脊等）；
 * - mid（320–780 m）：隐藏窗框/檐口/层间线/门/屋脊等小部件，仅保留玻璃窗；
 * - far（> 780 m）：隐藏全部窗与装饰，只保留建筑体量（墙体 + 屋顶 + 基座）。
 *
 * 总览相机距校园约 900–1600 m，因此总览只绘制建筑体量；跟随/第一人称近景保留完整细节。
 * 细节 Mesh 不投射阴影（见 core / campusAssetLibrary 中 metricScale 分支），切换可见性不需要重算阴影贴图。
 *
 * 除校园底景建筑外，也支持登记沙盒中的可编辑参考建筑模型（addRoot/removeRoot/refreshRoot），
 * 让 89 栋预转换模型沿用同一套距离 LOD，避免总览 draw call 随可编辑化暴涨。
 */
export const REFERENCE_CAMPUS_LOD = Object.freeze({
  nearDistance: 320,
  midDistance: 780,
})

export function createReferenceCampusLod(THREE, root, options = {}) {
  const nearDistance = Number(options.nearDistance) > 0 ? Number(options.nearDistance) : REFERENCE_CAMPUS_LOD.nearDistance
  const midDistance = Math.max(nearDistance + 1, Number(options.midDistance) > 0 ? Number(options.midDistance) : REFERENCE_CAMPUS_LOD.midDistance)
  const buildings = []
  const records = new Map()

  function collectRecord(object) {
    if (!object?.traverse) return null
    const detailMeshes = []
    const windowMeshes = []
    object.traverse(child => {
      if (!child.isMesh) return
      if (child.userData?.lodTier === 'detail') detailMeshes.push(child)
      else if (child.userData?.lodTier === 'window') windowMeshes.push(child)
    })
    if (!detailMeshes.length && !windowMeshes.length) return null
    const bounds = new THREE.Box3().setFromObject(object)
    if (bounds.isEmpty()) return null
    const center = bounds.getCenter(new THREE.Vector3())
    const radius = bounds.getSize(new THREE.Vector3()).length() * 0.5
    return {
      root: object,
      detailMeshes,
      windowMeshes,
      center,
      radius,
      tier: -1,
      distance: Infinity,
    }
  }

  function addRoot(object) {
    if (!object?.traverse) return false
    if (records.has(object)) return refreshRoot(object)
    const record = collectRecord(object)
    if (!record) return false
    records.set(object, record)
    buildings.push(record)
    return true
  }

  function removeRoot(object) {
    const record = records.get(object)
    if (!record) return false
    records.delete(object)
    const index = buildings.indexOf(record)
    if (index >= 0) buildings.splice(index, 1)
    return true
  }

  function refreshRoot(object) {
    const record = records.get(object)
    if (!record) return false
    const fresh = collectRecord(object)
    if (!fresh) return false
    record.detailMeshes = fresh.detailMeshes
    record.windowMeshes = fresh.windowMeshes
    record.center = fresh.center
    record.radius = fresh.radius
    // 位置/尺寸已变：下次 update 必须重新计算档位并应用可见性。
    record.tier = -1
    record.distance = Infinity
    return true
  }

  root?.traverse?.(object => {
    if (object.parent !== root || object.userData?.objectType !== 'building') return
    addRoot(object)
  })

  let stats = {
    nearDistance,
    midDistance,
    buildingCount: buildings.length,
    nearBuildings: 0,
    midBuildings: 0,
    farBuildings: 0,
    detailMeshesVisible: 0,
    detailMeshesHidden: 0,
    lastUpdateMs: 0,
  }

  function update(cameraPosition) {
    if (!cameraPosition || !buildings.length) return false
    const startedAt = typeof performance !== 'undefined' ? performance.now() : 0
    let changed = false
    let nearBuildings = 0
    let midBuildings = 0
    let farBuildings = 0
    let detailMeshesVisible = 0
    let detailMeshesHidden = 0
    for (const building of buildings) {
      const distance = Math.max(0, cameraPosition.distanceTo(building.center) - building.radius)
      building.distance = distance
      const tier = distance <= nearDistance ? 0 : distance <= midDistance ? 1 : 2
      if (tier === 0) nearBuildings += 1
      else if (tier === 1) midBuildings += 1
      else farBuildings += 1
      if (tier !== building.tier) {
        changed = true
        building.tier = tier
        const showDetail = tier === 0
        const showWindows = tier <= 1
        for (const mesh of building.detailMeshes) {
          if (mesh.visible !== showDetail) mesh.visible = showDetail
        }
        for (const mesh of building.windowMeshes) {
          if (mesh.visible !== showWindows) mesh.visible = showWindows
        }
      }
      detailMeshesVisible += building.detailMeshes.filter(mesh => mesh.visible).length
      detailMeshesHidden += building.detailMeshes.filter(mesh => !mesh.visible).length
    }
    const finishedAt = typeof performance !== 'undefined' ? performance.now() : 0
    stats = {
      nearDistance,
      midDistance,
      buildingCount: buildings.length,
      nearBuildings,
      midBuildings,
      farBuildings,
      detailMeshesVisible,
      detailMeshesHidden,
      lastUpdateMs: Number((finishedAt - startedAt).toFixed(4)),
    }
    return changed
  }

  function getStats() {
    return {
      ...stats,
      buildingCount: buildings.length,
    }
  }

  return {
    update,
    getStats,
    addRoot,
    removeRoot,
    refreshRoot,
    thresholds: { nearDistance, midDistance },
    get buildingCount() { return buildings.length },
  }
}
