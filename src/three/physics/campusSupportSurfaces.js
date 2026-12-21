/**
 * Register explicitly authored campus ground/road meshes as character support surfaces.
 * Decorative meshes are excluded; generated models continue to use their spatial manifests.
 */
export function registerCampusSupportSurfaces(root, collisionWorld, {
  ownerId = 'campus:static-surfaces',
  surfaceId = 'campus:walkable-surfaces',
} = {}) {
  if (!root?.traverse || !collisionWorld?.addSupportSurface || !ownerId || !surfaceId) return 0

  collisionWorld.removeSupportSurfacesByOwner?.(String(ownerId))
  root.updateWorldMatrix?.(true, true)

  const meshes = []
  root.traverse(object => {
    if (!object?.isMesh || !object.geometry) return
    const data = object.userData || {}
    if (data.supportsStanding !== true || data.walkable !== true) return
    for (let current = object; current; current = current.parent) {
      if (current.visible === false) return
    }
    meshes.push(object)
  })

  if (!meshes.length) return 0
  const registered = collisionWorld.addSupportSurface({
    ownerId: String(ownerId),
    surfaceId: String(surfaceId),
    supportsStanding: true,
    walkable: true,
    meshes,
  })
  return registered ? meshes.length : 0
}
