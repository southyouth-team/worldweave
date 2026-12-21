import {
  CAMPUS_PLAYER_SPAWN_PIXEL, getCampusFootprintBounds, resolveCampusWorldTransform,
} from '../../../data/campus/campusLayout.js'
import { createCampusSceneRenderData } from './campusSceneData.js'
import { resolveCampusBuildingDesign } from '../../../data/campus/campusAssetManifest.js'
import { createCampusPlayer, REFERENCE_PLAYER_LOCOMOTION } from './createCampusPlayer.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

import {
  createCampusMaterials, addPixelTree, addPixelFlowerPatch,
  addPixelBench, addPixelLamp, createPixelBuilding,
  createMetricTreeCrownGeometry, createMetricTreeTrunkGeometry, getMetricTreeCollisionRadius,
} from './campusAssetLibrary.js'
import {
  REFERENCE_CAMPUS_PALETTE,
  referenceBuildingColors, referencePlazaColor,
  referenceRoadSurfaceKey, referenceRoofDetailColor, referenceSportsColors,
  referenceTreeColors, referenceTreeIndexFromFeatureId,
} from './referenceCampusPalette.js'

// 等距像素风 2.5D 校园原型。空间轮廓来自示意图，程序化建筑不代表真实楼体测绘。
export function createCampusScene(THREE, featureCollection = null, visualAssets = {}) {
  const root = new THREE.Group()
  root.name = 'NanchangInstituteCampus'
  // 像素 -> 世界换算由数据集声明驱动：旧校园 150 宽世界；参考数据 v2 为 1 世界单位 = 1 m。
  // 场景内渲染、碰撞多边形、内容边界与出生点全部使用这一份换算。
  const worldTransform = resolveCampusWorldTransform(featureCollection || undefined)
  const { worldWidth, worldDepth, worldUnitsPerPixel, isMetricReference } = worldTransform
  const mapPixelToWorld = worldTransform.pixelToWorld
  const mapRectToWorld = worldTransform.rectToWorld
  const mats = createCampusMaterials(THREE)
  // 参考校园（1 世界单位 = 1 m）按校园 Demo 纯色/色板着色：同色材质按颜色+粗糙度缓存复用，
  // 避免逐栋/逐要素重复创建材质实例；旧校园继续使用 createCampusMaterials 的像素色板。
  const referencePalette = REFERENCE_CAMPUS_PALETTE
  const referenceMaterialCache = new Map()
  const referenceMaterial = (color, options = {}) => {
    const roughness = options.roughness === undefined ? 1 : Number(options.roughness)
    const metalness = options.metalness === undefined ? 0 : Number(options.metalness)
    const key = String(color) + '|' + roughness + '|' + metalness
    let material = referenceMaterialCache.get(key)
    if (!material) {
      material = new THREE.MeshStandardMaterial({ color, roughness, metalness, flatShading: true })
      referenceMaterialCache.set(key, material)
    }
    return material
  }
  const referenceGreenMaterials = {
    woodland: mats.referenceGreenWoodland,
    island: mats.referenceGreenIsland,
    garden: mats.referenceGreenGarden,
    greenbelt: mats.referenceGreenGreenbelt,
    turf: mats.referenceGreenTurf,
  }
  const referenceRoadMaterials = {
    arterial: mats.referenceRoadArterial,
    main: mats.referenceRoadMain,
    road: mats.referenceRoadRoad,
    path: mats.referenceRoadPath,
    timber: mats.referenceRoadTimber,
  }
  const spatialLayers = createCampusSceneRenderData(featureCollection || undefined).layers
  const { areas: CAMPUS_AREAS, roads: CAMPUS_ROAD_CENTERLINES, buildings: CAMPUS_BUILDING_FOOTPRINTS, objects: CAMPUS_OBJECTS } = spatialLayers

  function addBox(name, x, y, z, w, h, d, material, parent = root) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material)
    mesh.name = name
    mesh.position.set(x, y + h / 2, z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
    return mesh
  }
  function addGroundPatch(name, rect, material, y = 0.015, featureId = null, options = {}) {
    const bounds = mapRectToWorld(rect)
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(bounds.width, 0.08, bounds.depth), material)
    mesh.name = name
    mesh.position.set(bounds.x, y, bounds.z)
    mesh.receiveShadow = true
    if (featureId !== null) { mesh.userData.featureId = featureId; mesh.userData.featureCategory = 'areas' }
    if (options.walkable === true) {
      mesh.userData.supportsStanding = true
      mesh.userData.walkable = true
      mesh.userData.supportSurfaceId = 'area:' + String(featureId || name)
    }
    root.add(mesh)
    return mesh
  }
  function addPolygon(name, polygon, material, y = 0.08, holes = [], featureId = null, options = {}) {
    if (!Array.isArray(polygon) || polygon.length < 3) return null
    const points = polygon.map(([px, py]) => {
      const point = mapPixelToWorld(px, py)
      return new THREE.Vector2(point.x, -point.z)
    })
    const shape = new THREE.Shape(points)
    for (const hole of holes) {
      if (!Array.isArray(hole) || hole.length < 3) continue
      const path = new THREE.Path(hole.map(([px, py]) => {
        const point = mapPixelToWorld(px, py)
        return new THREE.Vector2(point.x, -point.z)
      }))
      shape.holes.push(path)
    }
    const geometry = new THREE.ShapeGeometry(shape)
    geometry.rotateX(-Math.PI / 2)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = name
    mesh.position.y = y
    mesh.receiveShadow = true
    if (featureId !== null) { mesh.userData.featureId = featureId; mesh.userData.featureCategory = 'areas' }
    if (options.walkable === true) {
      mesh.userData.supportsStanding = true
      mesh.userData.walkable = true
      mesh.userData.supportSurfaceId = 'area:' + String(featureId || name)
    }
    root.add(mesh)
    return mesh
  }

  addBox('campus-ground-soil', 0, -0.9, 0, worldWidth + 4, 0.9, worldDepth + 4, mats.trunk)
  // 校园底板外扩展远景地面，避免低角度旋转时露出矩形底板边缘。
  // 参考校园改用校园 Demo 的纯色地面（校外远景为 Demo sea 色 #c6d5d1），旧校园保留像素草地。
  const horizonGround = new THREE.Mesh(
    new THREE.PlaneGeometry(20000, 20000),
    isMetricReference ? mats.referenceHorizon : mats.grassPlain,
  )
  horizonGround.name = 'campus-horizon-ground'
  horizonGround.rotation.x = -Math.PI / 2
  // 放在土壤底板顶面上方，保证斜视时底板外仍有连续地面填充。
  horizonGround.position.y = 0.001
  horizonGround.receiveShadow = true
  horizonGround.userData.supportsStanding = true
  horizonGround.userData.walkable = true
  horizonGround.userData.supportSurfaceId = 'campus:horizon-ground'
  root.add(horizonGround)
  // 参考校园草地为 Demo 纯色 #93ab7d（去掉像素草地贴图）；旧校园仍铺像素纹理。
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(worldWidth, worldDepth),
    isMetricReference ? mats.referenceGround : mats.grass,
  )
  ground.name = isMetricReference ? 'campus-ground-plain' : 'campus-grass-pixel-ground'
  ground.rotation.x = -Math.PI / 2
  ground.position.y = 0.015
  ground.receiveShadow = true
  ground.userData.supportsStanding = true
  ground.userData.walkable = true
  ground.userData.supportSurfaceId = 'campus:ground'
  root.add(ground)

  const border = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(worldWidth, 0.04, worldDepth)),
    new THREE.LineBasicMaterial({ color: '#d6c49d' }),
  )
  border.position.y = 0.04
  root.add(border)

  const referenceGreenMaterialFor = (area) => {
    const kind = area.properties?.originalKind || area.properties?.kind || area.type
    return referenceGreenMaterials[kind] || mats.referenceGreenDefault
  }
  for (const area of CAMPUS_AREAS) {
    if (area.type === 'water' && area.polygon?.length) {
      // 参考场景水体与预转换水体模型一致使用校园 Demo 纯色（水面 #2f849f / 岸线 #cbbf9c）；
      // 旧校园保留像素水纹贴图与原岸线色。
      addPolygon(
        'campus-' + area.id + '-bed',
        area.polygon,
        isMetricReference ? mats.referenceShore : mats.waterEdge,
        0.065, area.holes, area.id,
      )
      addPolygon(
        'campus-' + area.id + '-water',
        area.polygon,
        isMetricReference ? mats.waterPlain : mats.water,
        0.13, area.holes, area.id,
      )
      continue
    }
    if (!area.rect && area.polygon?.length >= 3) {
      const areaFeatureType = area.properties?.featureType
      let polygonMaterial = mats.grassPlain
      if (isMetricReference) {
        if (area.type === 'sports') {
          const sportsColors = referenceSportsColors(area.properties)
          polygonMaterial = referenceMaterial(sportsColors.surface, { roughness: referencePalette.sports.roughness })
        } else if (area.type === 'plaza' || areaFeatureType === 'plaza') {
          polygonMaterial = referenceMaterial(referencePlazaColor(area.properties), { roughness: referencePalette.plaza.roughness })
        } else if (areaFeatureType === 'green') {
          polygonMaterial = referenceGreenMaterialFor(area)
        } else {
          polygonMaterial = mats.referenceGreenDefault
        }
      } else if (area.type === 'sports') polygonMaterial = mats.sports
      else if (area.type === 'plaza' || areaFeatureType === 'plaza') polygonMaterial = mats.plaza || mats.pathEdge
      else if (areaFeatureType === 'green') polygonMaterial = mats.greenArea || mats.grassPlain
      addPolygon('area-' + area.id, area.polygon, polygonMaterial, 0.025, area.holes, area.id, { walkable: area.walkable !== false })
      continue
    }
    if (!area.rect) continue
    if (area.type === 'sports') {
      // 校园 Demo：track 场地外圈 #b56d58 + 内场 #5f8d69；其它平面运动场使用属性 color。
      const sportsColors = isMetricReference ? referenceSportsColors(area.properties) : null
      const earthMaterial = isMetricReference
        ? referenceMaterial(sportsColors.surface, { roughness: referencePalette.sports.roughness })
        : mats.sports
      const insetMaterial = isMetricReference
        ? referenceMaterial(sportsColors.inset, { roughness: referencePalette.sports.roughness })
        : mats.pathEdge
      const fieldMaterial = isMetricReference
        ? referenceMaterial(sportsColors.field, { roughness: referencePalette.sports.roughness })
        : mats.grassPlain
      if (area.polygon?.length >= 3) addPolygon('area-' + area.id + '-earth', area.polygon, earthMaterial, 0.035, area.holes, area.id, { walkable: area.walkable !== false })
      else addGroundPatch('area-' + area.id + '-earth', area.rect, earthMaterial, 0.035, area.id, { walkable: area.walkable !== false })
      const bounds = mapRectToWorld(area.rect)
      const inset = new THREE.Mesh(new THREE.BoxGeometry(bounds.width - 0.9, 0.035, bounds.depth - 0.9), insetMaterial)
      inset.position.set(bounds.x, 0.09, bounds.z)
      inset.userData.featureId = area.id
      inset.userData.featureCategory = 'areas'
      root.add(inset)
      const field = new THREE.Mesh(new THREE.BoxGeometry(bounds.width - 1.15, 0.04, bounds.depth - 1.15), fieldMaterial)
      field.position.set(bounds.x, 0.12, bounds.z)
      field.userData.featureId = area.id
      field.userData.featureCategory = 'areas'
      if (area.walkable !== false) {
        field.userData.supportsStanding = true
        field.userData.walkable = true
        field.userData.supportSurfaceId = 'area:' + area.id + ':field'
      }
      root.add(field)
    } else if (area.type !== 'building-cluster') {
      const patchMaterial = isMetricReference
        ? (area.type === 'plaza' || area.properties?.featureType === 'plaza'
          ? referenceMaterial(referencePlazaColor(area.properties), { roughness: referencePalette.plaza.roughness })
          : area.properties?.featureType === 'green' ? referenceGreenMaterialFor(area) : mats.referenceGround)
        : mats.grassPlain
      addGroundPatch('area-' + area.id, area.rect, patchMaterial, 0.025, area.id, { walkable: area.walkable !== false })
    }
  }

  // 低对比度像素水纹，使用固定坐标避免每次刷新随机跳动。
  // 旧校园的固定像素水纹坐标不适用于参考数据湖体位置，参考场景按水体外包框中心放置米制水纹。
  const waterRippleMaterial = isMetricReference ? mats.referenceWaterRipple : mats.waterShallow
  if (!isMetricReference) {
    const waterRipples = [
      [520, 135, 1.15], [610, 220, 0.85], [530, 318, 1.05], [470, 235, 0.72],
      [188, 92, 0.8], [245, 122, 1.0], [220, 150, 0.7],
    ]
    waterRipples.forEach(([pixelX, pixelY, size], index) => {
      const point = mapPixelToWorld(pixelX, pixelY)
      const ripple = new THREE.Mesh(
        new THREE.BoxGeometry(0.9 * size, 0.035, 0.12 * size),
        waterRippleMaterial,
      )
      ripple.name = 'pixel-water-ripple-' + index
      ripple.position.set(point.x, 0.155, point.z)
      root.add(ripple)
    })
  } else {
    let rippleIndex = 0
    for (const area of CAMPUS_AREAS) {
      if (area.type !== 'water' || !area.polygon?.length) continue
      const xs = area.polygon.map(point => point[0])
      const ys = area.polygon.map(point => point[1])
      const center = mapPixelToWorld((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2)
      const size = Math.max(1, Math.min(4, (Math.max(...xs) - Math.min(...xs)) * worldUnitsPerPixel * 0.08))
      for (const [offsetX, offsetZ, scale] of [[-size * 1.4, -size * 0.5, 1], [size * 1.1, size * 0.65, 0.75]]) {
        const ripple = new THREE.Mesh(
          new THREE.BoxGeometry(2.8 * size * scale, 0.06, 0.45 * size * scale),
          waterRippleMaterial,
        )
        ripple.name = 'pixel-water-ripple-' + rippleIndex++
        ripple.position.set(center.x + offsetX, 0.17, center.z + offsetZ)
        ripple.userData.featureId = area.id
        ripple.userData.featureCategory = 'areas'
        root.add(ripple)
      }
    }
  }

  // 道路采用硬边像素铺装：底层路缘 + 内层路面，避免圆管道路破坏等距像素风格。
  // 同一条道路的连续板块合并为单个网格，保持原有分层造型同时显著降低 draw call。
  function addPixelRoadLayer(roadId, sampledPoints, width, height, y, material, suffix, options = {}) {
    const geometries = []
    const rotation = new THREE.Quaternion()
    const position = new THREE.Vector3()
    const scale = new THREE.Vector3(1, 1, 1)
    const matrix = new THREE.Matrix4()
    const upAxis = new THREE.Vector3(0, 1, 0)
    for (let index = 0; index < sampledPoints.length - 1; index += 1) {
      const from = sampledPoints[index]
      const to = sampledPoints[index + 1]
      const dx = to.x - from.x
      const dz = to.z - from.z
      const length = Math.hypot(dx, dz)
      if (length < 0.025) continue
      const geometry = new THREE.BoxGeometry(length + width * 0.34, height, width)
      rotation.setFromAxisAngle(upAxis, Math.atan2(-dz, dx))
      position.set((from.x + to.x) / 2, y, (from.z + to.z) / 2)
      matrix.compose(position, rotation, scale)
      geometry.applyMatrix4(matrix)
      geometries.push(geometry)
    }
    if (!geometries.length) return null
    const mergedGeometry = geometries.length > 1 ? mergeGeometries(geometries, false) : geometries[0]
    if (geometries.length > 1) geometries.forEach(geometry => geometry.dispose())
    if (!mergedGeometry) return null
    const slab = new THREE.Mesh(mergedGeometry, material)
    slab.name = 'pixel-road-' + suffix + '-' + roadId
    slab.userData.featureId = roadId
    slab.userData.featureCategory = 'roads'
    if (suffix === 'surface' && options.walkable === true) {
      slab.userData.supportsStanding = true
      slab.userData.walkable = true
      slab.userData.supportSurfaceId = 'road:' + String(roadId)
    }
    slab.receiveShadow = true
    root.add(slab)
    return slab
  }

  for (const road of CAMPUS_ROAD_CENTERLINES) {
    const points = road.points.map(([px, py]) => {
      const point = mapPixelToWorld(px, py)
      return new THREE.Vector3(point.x, 0, point.z)
    })
    if (points.length < 2) continue
    const curve = new THREE.CatmullRomCurve3(points)
    const segments = Math.max(16, (points.length - 1) * 5)
    const sampledPoints = curve.getPoints(segments)
    const metricRoadWidth = Number(road.properties?.width_m)
    const rawRoadWidth = isMetricReference && Number.isFinite(metricRoadWidth) && metricRoadWidth > 0
      // 参考场景：道路世界宽度严格等于 width_m（米），1 世界单位 = 1 m。
      ? metricRoadWidth * (worldTransform.worldUnitsPerMeter || 1)
      : Number(road.width || 12) * worldUnitsPerPixel * 0.95
    // 旧校园道路像素宽度约 2.5 世界单位以上，不受下限影响；参考数据按真实米制宽度（3–32 m）。
    const roadWidth = Math.max(isMetricReference ? 1 : 0.45, rawRoadWidth)
    const heightFactor = Math.min(1, Math.max(0.35, roadWidth / 1.1))
    const curbHeight = 0.16 * heightFactor
    const surfaceHeight = 0.12 * heightFactor
    // 底边贴地、逐层抬升；heightFactor=1 时与既有坐标完全一致。
    const roadProps = road.properties || {}
    const isBridge = roadProps.category === 'bridge' || roadProps.isBridge === true
    // 参考场景路缘/桥缘与路面配色取自校园 Demo：普通道路路缘 #cfc5ae、桥缘 #9c8c6f；
    // 路面按 kind/surface 映射 ROAD_MATS（arterial/main/road/path/timber），桥面 #bfae8b。
    // 旧校园/其他场景继续使用原像素路缘 pathEdge 与像素路面贴图/纯色 stoneLight。
    const curbMaterial = isMetricReference
      ? (isBridge ? mats.referenceBridgeCurb : mats.referenceRoadCurb)
      : mats.pathEdge
    addPixelRoadLayer(road.id, sampledPoints, roadWidth * 1.22, curbHeight, 0.025 + curbHeight / 2, curbMaterial, 'curb')
    let surfaceMaterial
    if (isMetricReference) {
      if (isBridge) surfaceMaterial = mats.referenceBridgeSurface
      else {
        const surfaceKey = referenceRoadSurfaceKey({
          kind: roadProps.originalKind || roadProps.kind || roadProps.category || 'road',
          surface: roadProps.surface,
        })
        surfaceMaterial = referenceRoadMaterials[surfaceKey] || mats.pathPlain
      }
    } else {
      surfaceMaterial = isBridge ? (mats.stoneLight || mats.path) : mats.path
    }
    const surfaceTop = 0.025 + 0.12 * heightFactor + surfaceHeight
    addPixelRoadLayer(road.id, sampledPoints, roadWidth, surfaceHeight, surfaceTop, surfaceMaterial, 'surface', { walkable: road.walkable !== false })
    // 校园 Demo 的 arterial 主干道额外绘制中央绿化带（#6f9a5f；宽度 = 路宽 16%，上限约 4.3 m）。
    if (isMetricReference && !isBridge && (roadProps.originalKind || roadProps.kind) === 'arterial') {
      const medianWidth = Math.min(roadWidth * 0.16, 0.56 / 0.13)
      if (medianWidth > 0.2) {
        addPixelRoadLayer(road.id, sampledPoints, medianWidth, 0.04, surfaceTop + 0.03, mats.referenceRoadMedian, 'median')
      }
    }
  }

  // 运动场边线与中心标记：让校园远景中的场地具备明确的运动设施识别度。
  function addSportsMarkings(rect, id) {
    const [left, top, right, bottom] = rect
    // 旧校园边线内缩 4 px（约 0.87 世界单位）；参考场景按约 3 m 真实内缩换算回像素。
    const inset = isMetricReference ? 3 / worldUnitsPerPixel : 4
    const corners = [
      [left + inset, top + inset], [right - inset, top + inset],
      [right - inset, bottom - inset], [left + inset, bottom - inset],
    ]
    const toVector = ([x, y]) => {
      const point = mapPixelToWorld(x, y)
      return new THREE.Vector3(point.x, 0.19, point.z)
    }
    const material = new THREE.LineBasicMaterial({
      color: isMetricReference ? referencePalette.sports.line : '#f1e8cf',
      transparent: true,
      opacity: isMetricReference ? referencePalette.sports.lineOpacity : 0.82,
    })
    const addLine = (points, loop = false) => {
      const geometry = new THREE.BufferGeometry().setFromPoints(points.map(toVector))
      const line = loop ? new THREE.LineLoop(geometry, material) : new THREE.Line(geometry, material)
      line.name = 'sports-marking-' + id
      line.userData.objectType = 'sports-marking'
      line.userData.featureId = id
      line.userData.featureCategory = 'areas'
      root.add(line)
    }
    addLine(corners, true)
    const centerX = (left + right) / 2
    const centerY = (top + bottom) / 2
    addLine([[centerX, top + inset], [centerX, bottom - inset]])
    const radius = Math.min(right - left, bottom - top) * 0.16
    const circle = Array.from({ length: 25 }, (_, index) => {
      const angle = index / 24 * Math.PI * 2
      return [centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius]
    })
    addLine(circle)
    const boxDepth = (bottom - top) * 0.12
    addLine([[left + inset, centerY - boxDepth], [left + inset + (right - left) * 0.18, centerY - boxDepth], [left + inset + (right - left) * 0.18, centerY + boxDepth], [left + inset, centerY + boxDepth]])
    addLine([[right - inset, centerY - boxDepth], [right - inset - (right - left) * 0.18, centerY - boxDepth], [right - inset - (right - left) * 0.18, centerY + boxDepth], [right - inset, centerY + boxDepth]])
  }
  CAMPUS_AREAS.filter(area => area.type === 'sports' && area.rect).forEach(area => addSportsMarkings(area.rect, area.id))

  // 重要公共空间使用原创像素字牌标注，帮助玩家建立校园方位感。
  // 只在空间图层确实包含对应区域时才标注，避免空白/发布沙盒场景残留旧校园地点标注。
  function addPixelLandmarkLabel(name, text, pixelX, pixelY, width = 10) {
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 64
    const context = canvas.getContext('2d')
    context.font = 'bold 30px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.lineJoin = 'round'
    context.lineWidth = 7
    context.strokeStyle = '#42533e'
    context.strokeText(text, 128, 32)
    context.fillStyle = '#fff4d4'
    context.fillText(text, 128, 32)
    const texture = new THREE.CanvasTexture(canvas)
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestFilter
    texture.colorSpace = THREE.SRGBColorSpace
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: texture, transparent: true, depthWrite: false, depthTest: true,
    }))
    const point = mapPixelToWorld(pixelX, pixelY)
    sprite.name = 'campus-landmark-' + name
    sprite.position.set(point.x, 3.1, point.z)
    sprite.scale.set(width, width * 0.25, 1)
    sprite.userData.objectType = 'landmark-label'
    sprite.userData.displayName = text
    root.add(sprite)
  }
  const areaIds = new Set(CAMPUS_AREAS.map(area => area.id))
  const landmarkLabels = [
    ['central-lake', 'central-lake', '中央湖区', 545, 222, 10.5],
    ['west-lake', 'west-lake', '西侧湖区', 220, 112, 8.5],
    ['north-east-sports-field', 'north-east-sports', '运动场', 802, 105, 7.5],
    ['south-central-sports-field', 'south-sports', '运动场', 475, 390, 8.5],
  ]
  for (const [areaId, name, text, pixelX, pixelY, width] of landmarkLabels) {
    if (areaIds.has(areaId)) addPixelLandmarkLabel(name, text, pixelX, pixelY, width)
  }

  const wallPalette = [mats.wall, mats.wallPeach, mats.wallMint, mats.wallCream]
  // 参考校园建筑细节材质（校园 Demo 浅色系）。底景与预转换模型共用同一组颜色：
  // 玻璃 #6f9ca5、线脚 #f0ece1、门 #7b6a58、基座 #cfc8b8；屋脊/雨棚取屋顶暗化色。
  const referenceDetailMaterials = {
    ...mats,
    window: mats.referenceWindow,
    windowTrim: mats.referenceWindowTrim,
    door: mats.referenceDoor,
    stone: mats.referenceStone,
    stoneLight: mats.referenceStoneLight,
  }
  function addCampusBuilding(item, index) {
    const footprintBounds = getCampusFootprintBounds(item)
    if (!footprintBounds) return
    const bounds = mapRectToWorld(footprintBounds)
    const width = Math.max(4.2, bounds.width)
    const depth = Math.max(2.4, bounds.depth)
    const buildingTemplate = visualAssets.buildingTemplates?.find(entry => entry.templateId === item.modelTemplateId && entry.status === 'ready') || null
    const buildingDesign = buildingTemplate?.modelType === 'procedural' ? buildingTemplate.buildingDesign : resolveCampusBuildingDesign(visualAssets.manifest, item.id)
    const template = buildingDesign?.template || item.template || ['街区楼 A', '街区楼 B', '庭院楼', '坡顶楼'][index % 4]
    let buildingWallMaterial
    let buildingRoofMaterial = null
    let buildingMaterials = mats
    if (isMetricReference) {
      // 参考校园逐栋对齐 5180 校园 Demo：按同一 feature id + originalKind 走 Demo 的墙面色板/特例色。
      const referenceBuilding = referenceBuildingColors(
        item.id,
        item.properties?.originalKind || item.properties?.kind || 'building',
      )
      buildingWallMaterial = referenceMaterial(referenceBuilding.wall, {
        roughness: referenceBuilding.wallRoughness,
        metalness: referenceBuilding.wallMetalness,
      })
      buildingRoofMaterial = referenceMaterial(referenceBuilding.roof, {
        roughness: referenceBuilding.roofRoughness,
        metalness: referenceBuilding.roofMetalness,
      })
      buildingMaterials = {
        ...referenceDetailMaterials,
        roofRed: buildingRoofMaterial,
        roofDark: referenceMaterial(referenceRoofDetailColor(referenceBuilding.roof)),
      }
    } else {
      // 旧校园：墙色声明在 properties.wall（如 wallCream/wallMint/wallPeach）；
      // 优先读取要素自身的 wall，缺失时保留按索引轮换色板的回退。
      const featureWall = item.wall || item.properties?.wall
      buildingWallMaterial = buildingDesign
        ? (mats[buildingDesign.wallPalette] || mats.wallCream)
        : (mats[featureWall] || wallPalette[index % wallPalette.length])
    }
    const localFootprint = item.polygon
      ? new THREE.Shape(item.polygon.map(([px, py]) => new THREE.Vector2(
        (px - (footprintBounds[0] + footprintBounds[2]) / 2) * worldUnitsPerPixel,
        -(py - (footprintBounds[1] + footprintBounds[3]) / 2) * worldUnitsPerPixel,
      )))
      : undefined
    const featureWindowDensity = Number(item.properties?.windowDensity)
    const windowDensityOverride = buildingDesign?.windowDensity
      ?? item.windowDensity
      ?? (Number.isFinite(featureWindowDensity) ? featureWindowDensity : undefined)
    const group = createPixelBuilding(THREE, {
      width, depth, footprint: localFootprint, height: buildingDesign?.height ?? item.height, template, materials: buildingMaterials,
      wallMaterial: buildingWallMaterial,
      ...(buildingRoofMaterial ? { roofMaterial: buildingRoofMaterial } : {}),
      label: item.label || item.id,
      confidence: item.confidence || 'unverified',
      entranceEdgeIndex: item.entranceEdgeIndex,
      floors: buildingDesign?.floors ?? item.floors,
      roofStyle: buildingDesign?.roofStyle ?? item.roofStyle,
      roofRise: buildingDesign?.roofRise ?? item.roofRise,
      metricScale: isMetricReference,
      windowDensity: windowDensityOverride,
      windowWidth: buildingDesign?.windowWidth ?? item.windowWidth,
      windowHeight: buildingDesign?.windowHeight ?? item.windowHeight,
      doorWidth: buildingDesign?.doorWidth ?? item.doorWidth,
    })
    const buildingHeight = group.userData.buildingHeight || 3.8
    const foundationMaterial = isMetricReference ? mats.referenceStone : mats.stone
    let foundation
    if (localFootprint) {
      const foundationGeometry = new THREE.ShapeGeometry(localFootprint)
      foundationGeometry.rotateX(-Math.PI / 2)
      foundation = new THREE.Mesh(foundationGeometry, foundationMaterial)
      foundation.position.set(bounds.x, 0.08, bounds.z)
    } else {
      foundation = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.55, 0.16, depth + 0.55),
        foundationMaterial,
      )
      foundation.position.set(bounds.x, 0.08, bounds.z)
    }
    foundation.name = 'building-foundation-' + item.id
    foundation.receiveShadow = true
    // 基座独立挂在 campus 根下；附带 featureId 使点击基座边缘也能选中所属建筑
    // （不写 buildingId/objectType，避免被碰撞与旧建筑查找逻辑当成第二栋建筑）。
    foundation.userData.featureId = item.id
    foundation.userData.featureCategory = 'buildings'
    root.add(foundation)
    group.position.set(bounds.x, 0.16, bounds.z)
    if (buildingDesign) group.userData.buildingDesign = buildingDesign
    group.userData.buildingId = item.id
    group.userData.featureId = item.id
    group.userData.featureCategory = 'buildings'
    group.userData.walkable = item.walkable === true
    group.userData.objectType = 'building'
    group.userData.displayName = item.label
    group.userData.footprintType = item.polygon ? 'polygon' : 'rect'
    if (item.polygon) {
      group.userData.collisionPolygon = item.polygon.map(([pixelX, pixelY]) => {
        const point = mapPixelToWorld(pixelX, pixelY)
        return [point.x, point.z]
      })
    }
    group.userData.rebuildOptions = {
      materials: buildingMaterials,
      wallMaterial: buildingWallMaterial,
      ...(buildingRoofMaterial ? { roofMaterial: buildingRoofMaterial } : {}),
      template,
      label: item.label || item.id,
      confidence: item.confidence || 'unverified',
      height: buildingDesign?.height ?? item.height,
      floors: buildingDesign?.floors ?? item.floors,
      roofStyle: buildingDesign?.roofStyle ?? item.roofStyle,
      roofRise: buildingDesign?.roofRise ?? item.roofRise,
      metricScale: isMetricReference,
      windowDensity: windowDensityOverride,
      windowWidth: buildingDesign?.windowWidth ?? item.windowWidth,
      windowHeight: buildingDesign?.windowHeight ?? item.windowHeight,
      doorWidth: buildingDesign?.doorWidth ?? item.doorWidth,
      entranceEdgeIndex: group.userData.entrance?.edgeIndex ?? item.entranceEdgeIndex,
      footprint: localFootprint,
    }
    group.userData.foundationMesh = foundation
    if (localFootprint) {
      // 米制参考建筑省略逐栋轮廓 LineLoop（89 个额外 draw call 且远景几乎不可见）。
      if (!isMetricReference) {
        const outlinePoints = localFootprint.getPoints(1).map(point => new THREE.Vector3(point.x, 0.01, -point.y))
        const outlineGeometry = new THREE.BufferGeometry().setFromPoints(outlinePoints)
        const outline = new THREE.LineLoop(outlineGeometry, new THREE.LineBasicMaterial({ color: '#6c5947' }))
        outline.position.y = buildingHeight
        group.add(outline)
      }
    } else {
      const outline = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(width, buildingHeight, depth)),
        new THREE.LineBasicMaterial({ color: '#6c5947' }),
      )
      outline.position.y = buildingHeight / 2
      group.add(outline)
    }
    root.add(group)

    // 同一套真实 3D Mesh 同时服务 2.5D 与 3D；参考图只用于 AI 识别和工坊审核，不进入运行时场景。
    group.userData.visualAssetSource = buildingTemplate?.modelType === 'glb' ? 'published-glb-template' : buildingDesign ? 'ai-reference-derived-procedural-3d' : 'procedural-3d'
    group.userData.modelTemplateId = buildingTemplate?.templateId || null
    group.userData.referenceAssetId = visualAssets.manifest?.bindings?.find(binding => String(binding.featureId) === String(item.id))?.assetId || null
    if (buildingTemplate?.modelType === 'glb' && buildingTemplate.modelFile?.url && visualAssets.assetBaseUrl) {
      const modelUrl = new URL(buildingTemplate.modelFile.url, visualAssets.assetBaseUrl).toString()
      new GLTFLoader().load(modelUrl, gltf => {
        const model = gltf.scene
        const modelBounds = new THREE.Box3().setFromObject(model)
        const modelSize = modelBounds.getSize(new THREE.Vector3())
        const fit = Math.min(width / Math.max(modelSize.x, 0.001), depth / Math.max(modelSize.z, 0.001), Math.max(2, buildingDesign?.height || item.height || 20) / Math.max(modelSize.y, 0.001))
        model.scale.setScalar(fit)
        const fittedBounds = new THREE.Box3().setFromObject(model)
        const center = fittedBounds.getCenter(new THREE.Vector3())
        model.position.set(-center.x, -fittedBounds.min.y, -center.z)
        model.traverse(node => { if (node.isMesh) { node.castShadow = true; node.receiveShadow = true } })
        group.traverse(node => {
          if (node === group) return
          if (node.geometry) node.geometry.dispose()
        })
        group.clear()
        group.add(model)
        group.userData.visualAssetSource = 'published-glb-template'
      }, undefined, error => console.warn('[BuildingTemplate] GLB 加载失败，保留程序化建筑回退：', buildingTemplate.templateId, error))
    }
  }
  CAMPUS_BUILDING_FOOTPRINTS.forEach(addCampusBuilding)

  // 参考校园 1527 棵树按真实冠幅/树高用 InstancedMesh 批量绘制：2 个树冠变体（逐棵按校园 Demo 树型色板
  // instanceColor 着色）+ 1 个共享树干实例网格（Demo 树干色 #6e5641）+ 1 个接触阴影实例网格。
  // 每棵树仍保留带 featureId/碰撞半径的 Feature 节点供碰撞、审计与拾取使用。
  const metricTreeBatches = isMetricReference
    ? {
        geometries: [createMetricTreeCrownGeometry(THREE, 0), createMetricTreeCrownGeometry(THREE, 1)],
        trunkGeometry: createMetricTreeTrunkGeometry(THREE),
        matrices: [[], []],
        colors: [[], []],
        // InstancedMesh 的 instanceId 顺序与 matrices 一一对应；记录 featureId 供拾取时从命中实例映射回树木要素。
        featureIds: [[], []],
        trunkMatrices: [],
        trunkFeatureIds: [],
        shadowMatrices: [],
        shadowFeatureIds: [],
      }
    : null
  // 用户编辑的 Point Feature 直接参与主场景构建，位置和属性不再只存在于编辑器预览层。
  CAMPUS_OBJECTS.forEach((item, index) => {
    const point = mapPixelToWorld(item.position[0], item.position[1])
    let object
    if (item.type === 'tree' && metricTreeBatches) {
      const crownRadiusM = Number(item.properties?.crownRadiusM) > 0 ? Number(item.properties.crownRadiusM) : 3
      const heightM = Number(item.properties?.heightM) > 0 ? Number(item.properties.heightM) : Math.max(6, crownRadiusM * 2.2)
      object = new THREE.Group()
      object.position.set(point.x, 0, point.z)
      object.userData.objectType = 'tree'
      object.userData.metricTree = true
      object.userData.instancedRenderable = true
      object.userData.crownRadiusM = crownRadiusM
      object.userData.heightM = heightM
      object.userData.collisionRadius = getMetricTreeCollisionRadius(crownRadiusM)
      const variant = index % 2
      const treeMatrix = new THREE.Matrix4().compose(
        new THREE.Vector3(point.x, 0, point.z),
        new THREE.Quaternion(),
        new THREE.Vector3(crownRadiusM, heightM, crownRadiusM),
      )
      metricTreeBatches.matrices[variant].push(treeMatrix)
      metricTreeBatches.trunkMatrices.push(treeMatrix)
      metricTreeBatches.trunkFeatureIds.push(item.id)
      // 与沙盒预转换树配方同一套 Demo 取色规则：Demo 索引取自 tree-0001 格式的 feature id。
      const treeColors = referenceTreeColors({
        index: referenceTreeIndexFromFeatureId(item.id, index),
        group: item.properties?.treeGroup ?? null,
        type: item.properties?.treeType ?? null,
      })
      metricTreeBatches.colors[variant].push(treeColors.crown)
      metricTreeBatches.featureIds[variant].push(item.id)
      metricTreeBatches.shadowMatrices.push(new THREE.Matrix4().compose(
        new THREE.Vector3(point.x, 0, point.z),
        new THREE.Quaternion(),
        new THREE.Vector3(crownRadiusM, 1, crownRadiusM),
      ))
      metricTreeBatches.shadowFeatureIds.push(item.id)
      root.add(object)
    } else if (item.type === 'tree') object = addPixelTree(THREE, root, point.x, point.z, 1, index, mats)
    else if (item.type === 'flower') object = addPixelFlowerPatch(THREE, root, point.x, point.z, mats, index % 2 ? 4 : 6)
    else if (['bench', 'seat'].includes(item.type)) object = addPixelBench(THREE, root, point.x, point.z, mats)
    else if (['streetlight', 'lamp'].includes(item.type)) object = addPixelLamp(THREE, root, point.x, point.z, mats)
    else {
      object = new THREE.Group()
      const marker = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.2, 0.8), mats.stone)
      marker.position.y = 0.6
      object.add(marker)
      object.position.set(point.x, 0, point.z)
      root.add(object)
    }
    if (object) {
      object.name = 'campus-feature-' + item.id
      object.userData.featureId = item.id
      object.userData.featureCategory = 'objects'
      object.userData.displayName = item.name || item.type
      object.userData.objectType = item.type
      object.userData.walkable = item.walkable === true
      object.rotation.y = Number(item.rotation || 0) * Math.PI / 180
      // 米制参考树已按 crownRadiusM / heightM 生成真实尺寸（scale = 1），不再叠加像素缩放系数。
      if (!object.userData.metricTree) object.scale.multiplyScalar(item.scale || 1)
    }
  })
  if (metricTreeBatches) {
    const instanceColor = new THREE.Color()
    metricTreeBatches.matrices.forEach((matrices, variant) => {
      if (!matrices.length) return
      const mesh = new THREE.InstancedMesh(metricTreeBatches.geometries[variant], mats.referenceTreeCrown, matrices.length)
      matrices.forEach((matrix, index) => {
        mesh.setMatrixAt(index, matrix)
        instanceColor.set(metricTreeBatches.colors[variant][index])
        mesh.setColorAt(index, instanceColor)
      })
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      mesh.name = 'metric-tree-instances-variant-' + variant
      mesh.userData.instanceFeatureIds = metricTreeBatches.featureIds[variant].slice()
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      root.add(mesh)
    })
    if (metricTreeBatches.trunkMatrices.length) {
      const trunkMesh = new THREE.InstancedMesh(
        metricTreeBatches.trunkGeometry,
        mats.referenceTreeTrunk,
        metricTreeBatches.trunkMatrices.length,
      )
      metricTreeBatches.trunkMatrices.forEach((matrix, index) => trunkMesh.setMatrixAt(index, matrix))
      trunkMesh.instanceMatrix.needsUpdate = true
      trunkMesh.name = 'metric-tree-trunk-instances'
      // 与树冠变体实例一致记录 featureId，供发布覆盖等按要素隐藏单棵树的实例。
      trunkMesh.userData.instanceFeatureIds = metricTreeBatches.trunkFeatureIds.slice()
      trunkMesh.castShadow = true
      trunkMesh.receiveShadow = true
      trunkMesh.frustumCulled = false
      trunkMesh.userData.selectionIgnore = true
      root.add(trunkMesh)
    }
    if (metricTreeBatches.shadowMatrices.length) {
      const shadowGeometry = new THREE.BoxGeometry(2.4, 0.05, 2.1)
      shadowGeometry.translate(0, 0.04, 0)
      const shadowMesh = new THREE.InstancedMesh(shadowGeometry, mats.treeShadow, metricTreeBatches.shadowMatrices.length)
      metricTreeBatches.shadowMatrices.forEach((matrix, index) => shadowMesh.setMatrixAt(index, matrix))
      shadowMesh.instanceMatrix.needsUpdate = true
      shadowMesh.name = 'metric-tree-shadow-instances'
      shadowMesh.userData.instanceFeatureIds = metricTreeBatches.shadowFeatureIds.slice()
      shadowMesh.castShadow = false
      shadowMesh.receiveShadow = false
      shadowMesh.frustumCulled = false
      // 接触阴影覆盖整片树冠，不参与拾取，避免抢占地面/道路的点击。
      shadowMesh.userData.selectionIgnore = true
      root.add(shadowMesh)
    }
  }

  // 环境资产全部由统一 FeatureCollection 驱动；不再在渲染器内维护独立坐标清单。


  const character = createCampusPlayer(THREE, isMetricReference ? { locomotion: REFERENCE_PLAYER_LOCOMOTION } : undefined)
  const datasetSpawnPixel = Array.isArray(featureCollection?.metadata?.spawnPixel)
    && featureCollection.metadata.spawnPixel.length >= 2
    && featureCollection.metadata.spawnPixel.slice(0, 2).every(value => Number.isFinite(Number(value)))
    ? featureCollection.metadata.spawnPixel.map(Number)
    : CAMPUS_PLAYER_SPAWN_PIXEL
  const spawn = mapPixelToWorld(...datasetSpawnPixel)
  character.position.set(spawn.x, 0, spawn.z)
  root.add(character)
  root.userData.playerSpawn = { x: spawn.x, z: spawn.z }
  root.userData.playerSprite = character
  root.userData.updatePlayerAnimation = (moving, seconds, dx = 0, dz = 0) => {
    character.userData.updateAnimation?.call(character, moving, seconds, dx, dz)
  }

  // 活动边界以所有空间要素的真实几何范围计算，而不是以底图矩形计算。
  // 这样湖泊、操场、建筑和外围道路即使超出参考底图边框，也仍在可活动区域内。
  const contentBounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity }
  const includePixelCoordinate = coordinate => {
    if (!Array.isArray(coordinate) || coordinate.length < 2 ||
      !Number.isFinite(Number(coordinate[0])) || !Number.isFinite(Number(coordinate[1]))) return
    const point = mapPixelToWorld(Number(coordinate[0]), Number(coordinate[1]))
    contentBounds.minX = Math.min(contentBounds.minX, point.x)
    contentBounds.maxX = Math.max(contentBounds.maxX, point.x)
    contentBounds.minZ = Math.min(contentBounds.minZ, point.z)
    contentBounds.maxZ = Math.max(contentBounds.maxZ, point.z)
  }
  const includeCoordinates = value => {
    if (!Array.isArray(value)) return
    if (value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
      includePixelCoordinate(value)
      return
    }
    value.forEach(includeCoordinates)
  }
  const includePixelRect = rect => {
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) return
    const [left, top, right, bottom] = rect
    includePixelCoordinate([left, top])
    includePixelCoordinate([right, bottom])
  }
  CAMPUS_AREAS.forEach(area => {
    includeCoordinates(area.polygon || [])
    includeCoordinates(area.holes || [])
    includePixelRect(area.rect)
  })
  CAMPUS_BUILDING_FOOTPRINTS.forEach(building => {
    includeCoordinates(building.polygon || building.footprint || [])
    includePixelRect(building.rect)
  })
  includeCoordinates(CAMPUS_ROAD_CENTERLINES.map(road => road.points || []))
  includeCoordinates(CAMPUS_OBJECTS.map(object => object.position || []))
  includeCoordinates(spatialLayers.boundary?.geometry?.coordinates || [])
  includeCoordinates(spatialLayers.gates.map(gate => gate.position || []))
  const maxRoadHalfWidth = Math.max(0, ...CAMPUS_ROAD_CENTERLINES.map(road => {
    const metricWidth = Number(road.properties?.width_m)
    if (isMetricReference && Number.isFinite(metricWidth) && metricWidth > 0) {
      return metricWidth * (worldTransform.worldUnitsPerMeter || 1) * 0.7
    }
    return Number(road.width || 12) * worldUnitsPerPixel * 0.7
  }))
  const contentMargin = Math.max(2.5, maxRoadHalfWidth + 1.25)
  if (Number.isFinite(contentBounds.minX) && Number.isFinite(contentBounds.minZ)) {
    // 首屏构图与漫游边界使用同一份实际内容包络；相机聚焦不应把底图原点误当成校园中心。
    root.userData.contentBounds = {
      minX: contentBounds.minX,
      maxX: contentBounds.maxX,
      minZ: contentBounds.minZ,
      maxZ: contentBounds.maxZ,
      centerX: (contentBounds.minX + contentBounds.maxX) / 2,
      centerZ: (contentBounds.minZ + contentBounds.maxZ) / 2,
      width: contentBounds.maxX - contentBounds.minX,
      depth: contentBounds.maxZ - contentBounds.minZ,
    }
    root.userData.walkableBounds = {
      minX: contentBounds.minX - contentMargin,
      maxX: contentBounds.maxX + contentMargin,
      minZ: contentBounds.minZ - contentMargin,
      maxZ: contentBounds.maxZ + contentMargin,
    }
  } else {
    // 防御性回退：正常校园数据应始终包含边界 Polygon。
    root.userData.walkableBounds = {
      minX: -worldWidth / 2 - contentMargin,
      maxX: worldWidth / 2 + contentMargin,
      minZ: -worldDepth / 2 - contentMargin,
      maxZ: worldDepth / 2 + contentMargin,
    }
  }
  root.userData.isVisualPrototype = true
  root.userData.assetStyle = 'isometric-pixel-campus'
  root.userData.coordinateSystem = 'campus-plan-pixel-to-world'
  root.userData.worldTransform = {
    worldUnitsPerPixel,
    worldUnitsPerMeter: worldTransform.worldUnitsPerMeter,
    worldWidth,
    worldDepth,
    isMetricReference,
  }
  root.userData.referenceTheme = isMetricReference
  return root
}
