/**
 * Worker 序列化前的几何烘焙。
 *
 * Worker 通过 Object3D.toJSON() 把程序化模型交给页面 ObjectLoader 重建。参数化几何
 * （ShapeGeometry / BoxGeometry / ExtrudeGeometry 等）的 toJSON 只保存构造参数，
 * ObjectLoader 按参数重建，不会保留 geometry.rotateX / translate / applyMatrix4
 * 烘焙进顶点的变换——例如已压平的运动场底垫、铺装/水体面、建筑基座会因此立起来。
 * 序列化前把这些几何统一烘焙为普通 BufferGeometry，让顶点随 attributes 原样往返。
 */
export function bakeGeometryForSerialization(THREE, geometry) {
  if (!geometry || !geometry.isBufferGeometry || geometry.type === 'BufferGeometry') return geometry
  const baked = new THREE.BufferGeometry()
  Object.keys(geometry.attributes || {}).forEach(name => {
    const attribute = geometry.getAttribute(name)
    if (attribute) baked.setAttribute(name, attribute.clone())
  })
  const index = geometry.getIndex ? geometry.getIndex() : null
  if (index) baked.setIndex(index.clone())
  ;(geometry.groups || []).forEach(group => baked.addGroup(group.start, group.count, group.materialIndex || 0))
  baked.userData = { ...(geometry.userData || {}) }
  baked.computeBoundingBox()
  baked.computeBoundingSphere()
  return baked
}

export function bakeParametricGeometriesForSerialization(THREE, root) {
  root?.traverse?.(object => {
    if (!object?.geometry) return
    const baked = bakeGeometryForSerialization(THREE, object.geometry)
    if (baked !== object.geometry) object.geometry = baked
  })
  return root
}
