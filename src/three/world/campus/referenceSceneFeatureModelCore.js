/**
 * 参考校园非建筑要素（道路/桥、水体、绿地、运动场、广场、树木）的纯几何构建核心。
 * - 无外部依赖、无模块级可变状态；可被直接导入，也会通过 ?raw 原样内嵌进
 *   buildReferenceSceneFeatureProceduralSource 生成的自包含源码，保证同一份算法；
 * - 颜色由配方传入（referenceCampusPalette 的校园 Demo 配色，与参考底景一致），仅保留兜底默认值；
 * - 每类模型输出稳定部件（componentId + collisionPolicy）与空间声明：
 *   树 = 树干 required + 树冠 none；水体额外提供多边形碰撞声明（含岛洞）；
 *   道路输出 version 4 折线道路元数据（proceduralRoad / builtinAssetRef），直接支持道路端点/断点编辑。
 */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function makeMaterial(THREE, color, options) {
  const opts = options || {};
  const opacity = clamp(opts.opacity === undefined ? 1 : Number(opts.opacity), 0.15, 1);
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness === undefined ? 1 : Number(opts.roughness),
    metalness: opts.metalness === undefined ? 0 : Number(opts.metalness),
    flatShading: true,
    ...(opacity < 1 ? { transparent: true, opacity } : {}),
    ...(opts.side !== undefined ? { side: opts.side } : {}),
  });
}

function createPart(THREE, parent, id, name, collisionPolicy) {
  const group = new THREE.Group();
  group.name = name;
  group.userData = { componentId: id, collisionPolicy };
  parent.add(group);
  return group;
}

function buildRibbonGeometry(THREE, samples, halfWidth, topY, bottomY) {
  const count = samples.length;
  const lefts = [];
  const rights = [];
  const closed = count > 3
    && Math.abs(samples[0].x - samples[count - 1].x) < 1e-6
    && Math.abs(samples[0].z - samples[count - 1].z) < 1e-6;
  const uniqueCount = closed ? count - 1 : count;
  for (let index = 0; index < uniqueCount; index += 1) {
    const prev = closed ? samples[(index - 1 + uniqueCount) % uniqueCount] : samples[Math.max(0, index - 1)];
    const next = closed ? samples[(index + 1) % uniqueCount] : samples[Math.min(count - 1, index + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const length = Math.hypot(tx, tz) || 1;
    tx /= length;
    tz /= length;
    const nx = -tz;
    const nz = tx;
    const half = Array.isArray(halfWidth)
      ? (Number.isFinite(halfWidth[index]) ? halfWidth[index] : halfWidth[0])
      : halfWidth;
    lefts.push({ x: samples[index].x + nx * half, z: samples[index].z + nz * half });
    rights.push({ x: samples[index].x - nx * half, z: samples[index].z - nz * half });
  }
  if (closed) {
    lefts.push({ ...lefts[0] });
    rights.push({ ...rights[0] });
  }
  const hasBottom = bottomY !== null && bottomY !== undefined;
  const segmentCount = Math.max(0, count - 1);
  const positions = new Float32Array(segmentCount * (hasBottom ? 6 : 2) * 9);
  let cursor = 0;
  const tri = (ax, ay, az, bx, by, bz, cx, cy, cz) => {
    positions[cursor] = ax; positions[cursor + 1] = ay; positions[cursor + 2] = az;
    positions[cursor + 3] = bx; positions[cursor + 4] = by; positions[cursor + 5] = bz;
    positions[cursor + 6] = cx; positions[cursor + 7] = cy; positions[cursor + 8] = cz;
    cursor += 9;
  };
  for (let index = 1; index < count; index += 1) {
    const a = index - 1;
    const b = index;
    const la = lefts[a], lb = lefts[b], ra = rights[a], rb = rights[b];
    // Winding must produce an upward-facing top deck (+Y); support raycasts use its face normal.
    tri(la.x, topY, la.z, rb.x, topY, rb.z, ra.x, topY, ra.z);
    tri(la.x, topY, la.z, lb.x, topY, lb.z, rb.x, topY, rb.z);
    if (hasBottom) {
      tri(la.x, topY, la.z, la.x, bottomY, la.z, lb.x, bottomY, lb.z);
      tri(la.x, topY, la.z, lb.x, bottomY, lb.z, lb.x, topY, lb.z);
      tri(ra.x, topY, ra.z, rb.x, topY, rb.z, rb.x, bottomY, rb.z);
      tri(ra.x, topY, ra.z, rb.x, bottomY, rb.z, ra.x, bottomY, ra.z);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

// 控制点逐点左右边缘点：halfWidths 可为统一数值（旧 recipe）或与 controlPoints 等长的逐点半宽数组。
function computeRoadEdgeStations(controlPoints, halfWidths) {
  const points = Array.isArray(controlPoints) ? controlPoints : [];
  const closed = points.length > 3
    && Math.abs(points[0].x - points[points.length - 1].x) < 1e-6
    && Math.abs(points[0].z - points[points.length - 1].z) < 1e-6;
  const uniqueCount = closed ? points.length - 1 : points.length;
  const stations = [];
  for (let index = 0; index < uniqueCount; index += 1) {
    const point = points[index];
    const prev = closed ? points[(index - 1 + uniqueCount) % uniqueCount] : points[Math.max(0, index - 1)];
    const next = closed ? points[(index + 1) % uniqueCount] : points[Math.min(points.length - 1, index + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const length = Math.hypot(tx, tz) || 1;
    tx /= length;
    tz /= length;
    const nx = -tz;
    const nz = tx;
    const rawHalf = Array.isArray(halfWidths) ? Number(halfWidths[index]) : Number(halfWidths);
    const halfWidth = Number.isFinite(rawHalf) && rawHalf > 0 ? rawHalf : 1;
    stations.push({
      lx: Number((point.x + nx * halfWidth).toFixed(4)),
      lz: Number((point.z + nz * halfWidth).toFixed(4)),
      rx: Number((point.x - nx * halfWidth).toFixed(4)),
      rz: Number((point.z - nz * halfWidth).toFixed(4)),
    });
  }
  // 闭合环路首尾控制点重合：直接复制首站边缘点，保证接缝处左右边缘完全重合。
  if (closed) stations.push({ ...stations[0] });
  return stations;
}

/**
 * 逐控制点宽度分布（RECIPE.widthProfile，对齐 controlPoints 的整幅宽度，单位米）。
 * 兼容旧 recipe：缺少 widthProfile / 长度不匹配 / 数值非法时返回 null，按 widthM 均匀宽处理。
 */
function resolveRoadWidthProfile(RECIPE, controlPoints, widthScale) {
  const profile = Array.isArray(RECIPE.widthProfile) ? RECIPE.widthProfile : null;
  if (!profile || !Array.isArray(controlPoints) || profile.length !== controlPoints.length || controlPoints.length < 2) {
    return null;
  }
  const widths = profile.map(value => {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? Math.max(0.8, number * widthScale) : NaN;
  });
  if (widths.some(value => !Number.isFinite(value))) return null;
  return widths;
}

// 把控制点上的逐点宽度投射到渲染采样点：取采样点到控制折线最近线段的投影，线性插值宽度。
function projectRoadSampleWidths(samples, controlPoints, pointWidths) {
  if (!Array.isArray(samples) || !Array.isArray(controlPoints) || controlPoints.length < 2 || !pointWidths) return null;
  return samples.map(sample => {
    if (!sample || !Number.isFinite(sample.x) || !Number.isFinite(sample.z)) return pointWidths[0];
    let bestDistance = Infinity;
    let bestWidth = pointWidths[0];
    for (let index = 1; index < controlPoints.length; index += 1) {
      const a = controlPoints[index - 1];
      const b = controlPoints[index];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSquared = dx * dx + dz * dz;
      let t = lengthSquared > 1e-12
        ? ((sample.x - a.x) * dx + (sample.z - a.z) * dz) / lengthSquared
        : 0;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      const distance = Math.hypot(sample.x - px, sample.z - pz);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestWidth = pointWidths[index - 1] + (pointWidths[index] - pointWidths[index - 1]) * t;
      }
    }
    return bestWidth;
  });
}

export function buildReferenceSceneFeatureColliders(recipe = {}, params = {}) {
  if (recipe.kind !== 'tree') return [];
  const crownRadius = clamp(Number(params.crownRadius) || Number(recipe.crownRadiusM) || 3, 0.5, 20);
  const height = clamp(Number(params.height) || Number(recipe.heightM) || 8, 1, 40);
  const trunkWidth = Math.max(0.22, Math.min(0.6, crownRadius * 0.11));
  const collisionRadius = Math.max(0.26, trunkWidth * 0.75);
  const size = collisionRadius * 2;
  return [{
    id: 'collider-tree-trunk',
    targetPartId: 'tree-trunk',
    shape: 'box',
    center: { x: 0, y: height / 2, z: 0 },
    size: { x: size, y: height, z: size },
    blocksMovement: true,
    enabled: true,
  }];
}

export function buildReferenceSceneFeaturePolygonColliders(recipe = {}) {
  if (recipe.kind !== 'area' || recipe.areaType !== 'water') return [];
  const polygon = Array.isArray(recipe.polygon) ? recipe.polygon : [];
  if (polygon.length < 3) return [];
  return [{
    id: 'collider-water-surface',
    shape: 'polygon',
    polygon: polygon.map(point => ({ x: Number(point.x), z: Number(point.z) })),
    holes: (Array.isArray(recipe.holes) ? recipe.holes : [])
      .filter(hole => Array.isArray(hole) && hole.length >= 3)
      .map(hole => hole.map(point => ({ x: Number(point.x), z: Number(point.z) }))),
    blocksMovement: true,
    enabled: true,
  }];
}

function createRoadModel(THREE, RECIPE, params) {
  const p = params || {};
  const widthScale = clamp(Number(p.widthScale) || 1, 0.4, 3);
  const thicknessScale = clamp(Number(p.thicknessScale) || 1, 0.4, 3);
  const width = Math.max(0.8, Number(RECIPE.widthM) * widthScale);
  const heightFactor = clamp(width / 1.1, 0.35, 1) * thicknessScale;
  const curbHeight = 0.16 * heightFactor;
  const surfaceHeight = 0.12 * heightFactor;
  const curbBottom = 0.025;
  const curbTop = curbBottom + curbHeight;
  const surfaceTop = curbTop + surfaceHeight;

  const root = new THREE.Group();
  root.name = RECIPE.name;
  root.userData = { assetName: RECIPE.name, referenceSceneFeatureKind: 'road' };

  const curbPart = createPart(THREE, root, 'road-curb', '路缘', 'none');
  const surfacePart = createPart(THREE, root, 'road-surface', '路面', 'none');
  const samples = Array.isArray(RECIPE.samples) && RECIPE.samples.length >= 2
    ? RECIPE.samples
    : [{ x: 0, z: 0 }, { x: 1, z: 0 }];
  const controlPoints = Array.isArray(RECIPE.controlPoints) && RECIPE.controlPoints.length >= 2
    ? RECIPE.controlPoints
    : samples;
  // 逐控制点宽度分布（widthProfile）：缺省/非法时回退到旧 recipe 的统一 widthM；渲染采样点宽度由控制折线投影插值。
  const pointWidths = resolveRoadWidthProfile(RECIPE, controlPoints, widthScale);
  const sampleWidths = pointWidths ? projectRoadSampleWidths(samples, controlPoints, pointWidths) : null;
  const surfaceHalfWidths = sampleWidths ? sampleWidths.map(value => value / 2) : width / 2;
  const curbHalfWidths = sampleWidths ? sampleWidths.map(value => (value * 1.22) / 2) : (width * 1.22) / 2;
  const edgeMaterial = makeMaterial(THREE, p.curbColor || RECIPE.curbColor, { roughness: 0.9, side: THREE.DoubleSide });
  const surfaceMaterial = makeMaterial(THREE, p.surfaceColor || RECIPE.surfaceColor, { roughness: 0.92, side: THREE.DoubleSide });
  const curbMesh = new THREE.Mesh(
    buildRibbonGeometry(THREE, samples, curbHalfWidths, curbTop, curbBottom),
    edgeMaterial,
  );
  curbMesh.name = '道路路缘';
  curbMesh.userData.lodTier = 'detail';
  curbMesh.receiveShadow = true;
  curbPart.add(curbMesh);
  const surfaceMesh = new THREE.Mesh(
    buildRibbonGeometry(THREE, samples, surfaceHalfWidths, surfaceTop, curbTop),
    surfaceMaterial,
  );
  surfaceMesh.name = '道路路面';
  surfaceMesh.castShadow = true;
  surfaceMesh.receiveShadow = true;
  // The reference road's visible deck is also its authoritative character support surface.
  surfaceMesh.userData = {
    ...(surfaceMesh.userData || {}),
    supportsStanding: true,
    walkable: true,
    supportSurfaceId: 'reference-road:surface',
  };
  surfacePart.add(surfaceMesh);
  // 校园 Demo：arterial 主干道中央绿化带（贴在路面顶面上方，与外层底景的 pixel-road-median 层一致）。
  const medianWidthM = Number(RECIPE.medianWidthM);
  const hasMedian = Boolean(RECIPE.medianColor) && Number.isFinite(medianWidthM) && medianWidthM > 0;
  const medianWidth = hasMedian ? Math.min(width, medianWidthM * widthScale) : 0;
  if (hasMedian) {
    // 有逐点宽度时，中央绿化带随路面宽度等比例加宽（保持基础宽度的比例）。
    const medianRatio = width > 0 ? medianWidth / width : 0;
    const medianHalfWidths = sampleWidths
      ? sampleWidths.map(value => (value * medianRatio) / 2)
      : medianWidth / 2;
    const medianMesh = new THREE.Mesh(
      buildRibbonGeometry(THREE, samples, medianHalfWidths, surfaceTop + 0.05, surfaceTop + 0.01),
      makeMaterial(THREE, RECIPE.medianColor, { roughness: 0.93 }),
    );
    medianMesh.name = '道路中央绿化带';
    medianMesh.receiveShadow = true;
    surfacePart.add(medianMesh);
  }

  const controlHalfWidths = pointWidths ? pointWidths.map(value => value / 2) : width / 2;
  const edgePoints = computeRoadEdgeStations(controlPoints, controlHalfWidths);
  const metaWidth = pointWidths ? Math.max(...pointWidths) : width;
  root.userData.proceduralRoad = {
    version: 4,
    objectType: RECIPE.objectType,
    width: metaWidth,
    points: edgePoints,
    ...(hasMedian ? { medianColor: RECIPE.medianColor, medianWidth } : {}),
  };
  root.userData.builtinAssetRef = { category: 'road', objectType: RECIPE.objectType };
  root.userData.roadIsBridge = RECIPE.isBridge === true;
  return { root, colliders: [], polygonColliders: [] };
}

// 参数化几何（如 ShapeGeometry）的 toJSON 只保存 shapes/参数，ObjectLoader 会用参数重建，
// 导致 geometry.rotateX/translate 等已烘焙到顶点的变换丢失（例如压平的运动场/绿地/水面在
// Worker 往返后会立起来）。烘焙成普通 BufferGeometry 后顶点随 attributes 直接序列化，朝向不变。
function bakeGeometryForSerialization(THREE, source) {
  if (!source || source.type === 'BufferGeometry') return source;
  const baked = new THREE.BufferGeometry();
  Object.keys(source.attributes || {}).forEach(name => {
    const attribute = source.getAttribute ? source.getAttribute(name) : null;
    if (attribute) baked.setAttribute(name, attribute.clone());
  });
  const index = source.getIndex ? source.getIndex() : null;
  if (index) baked.setIndex(index.clone());
  ;(source.groups || []).forEach(group => baked.addGroup(group.start, group.count, group.materialIndex || 0));
  baked.userData = { ...(source.userData || {}) };
  baked.computeBoundingBox();
  baked.computeBoundingSphere();
  return baked;
}

function addFlatPolygon(THREE, parent, points, holes, material, y, name) {
  const shape = new THREE.Shape(points.map(point => new THREE.Vector2(point.x, -point.z)));
  (Array.isArray(holes) ? holes : []).forEach(hole => {
    if (!Array.isArray(hole) || hole.length < 3) return;
    shape.holes.push(new THREE.Path(hole.map(point => new THREE.Vector2(point.x, -point.z))));
  });
  const shapeGeometry = new THREE.ShapeGeometry(shape);
  shapeGeometry.rotateX(-Math.PI / 2);
  shapeGeometry.computeVertexNormals();
  const geometry = bakeGeometryForSerialization(THREE, shapeGeometry);
  shapeGeometry.dispose();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.y = y;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function createAreaModel(THREE, RECIPE, params) {
  const p = params || {};
  const root = new THREE.Group();
  root.name = RECIPE.name;
  root.userData = { assetName: RECIPE.name };
  const polygon = Array.isArray(RECIPE.polygon) ? RECIPE.polygon : [];
  const holes = Array.isArray(RECIPE.holes) ? RECIPE.holes : [];
  if (polygon.length < 3) throw new Error('参考区域缺少有效轮廓：' + RECIPE.featureId);

  if (RECIPE.areaType === 'water') {
    const bedPart = createPart(THREE, root, 'water-bed', '湖床与岸线', 'none');
    const surfacePart = createPart(THREE, root, 'water-surface', '水体表面', 'none');
    const ripplePart = createPart(THREE, root, 'water-ripples', '水纹', 'none');
    const bedMesh = addFlatPolygon(
      THREE,
      bedPart,
      polygon,
      holes,
      makeMaterial(THREE, p.bedColor || RECIPE.bedColor, { roughness: 0.9 }),
      0.065,
      '水体湖床与岸线',
    );
    bedMesh.userData.lodTier = 'detail';
    const opacity = p.opacity === undefined ? 1 : Number(p.opacity);
    addFlatPolygon(
      THREE,
      surfacePart,
      polygon,
      holes,
      // 与参考底景 / 校园 Demo 水体材质一致：roughness 0.14 / metalness 0.08。
      makeMaterial(THREE, p.waterColor || RECIPE.waterColor, { roughness: 0.14, metalness: 0.08, opacity }),
      0.13,
      '水体表面',
    );
    const rippleMaterial = makeMaterial(THREE, p.rippleColor || RECIPE.rippleColor, { roughness: 0.38 });
    ;(Array.isArray(RECIPE.ripples) ? RECIPE.ripples : []).forEach((ripple, index) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(ripple.width, 0.06, ripple.depth),
        rippleMaterial,
      );
      mesh.name = '水纹-' + index;
      mesh.position.set(ripple.x, 0.17, ripple.z);
      mesh.userData.lodTier = 'detail';
      mesh.receiveShadow = true;
      ripplePart.add(mesh);
    });
    root.userData.waterBody = true;
    root.userData.walkable = false;
  } else if (RECIPE.areaType === 'sports' && RECIPE.rect
    && Number(RECIPE.rect.width) > 2 && Number(RECIPE.rect.depth) > 2) {
    // 运动场：与原底景 createCampusScene 一致，在场地轮廓上叠加边线/草坪内场/白色标线。
    const part = createPart(THREE, root, 'sports-surface', '运动场地面', 'none');
    const opacity = p.opacity === undefined ? 1 : Number(p.opacity);
    const roughness = p.roughness === undefined ? 1 : Number(p.roughness);
    addFlatPolygon(
      THREE,
      part,
      polygon,
      holes,
      makeMaterial(THREE, p.surfaceColor || RECIPE.surfaceColor, { roughness, opacity }),
      0.035,
      '运动场底垫',
    );
    const width = Number(RECIPE.rect.width);
    const depth = Number(RECIPE.rect.depth);
    const inset = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.5, width - 0.9), 0.035, Math.max(0.5, depth - 0.9)),
      makeMaterial(THREE, RECIPE.borderColor || '#5f8d69', { roughness }),
    );
    inset.name = '运动场边线底座';
    inset.position.y = 0.09;
    inset.receiveShadow = true;
    part.add(inset);
    const field = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(0.5, width - 1.15), 0.04, Math.max(0.5, depth - 1.15)),
      makeMaterial(THREE, RECIPE.fieldColor || '#5f8d69', { roughness }),
    );
    field.name = '运动场内场草坪';
    field.position.y = 0.12;
    field.receiveShadow = true;
    part.add(field);
    const lineInset = Math.min(3, width * 0.2, depth * 0.2);
    const halfW = width / 2;
    const halfD = depth / 2;
    const lineY = 0.19;
    const lineSegments = [];
    const pushLine = (a, b) => lineSegments.push(a[0], lineY, a[1], b[0], lineY, b[1]);
    const c0 = [-halfW + lineInset, -halfD + lineInset];
    const c1 = [halfW - lineInset, -halfD + lineInset];
    const c2 = [halfW - lineInset, halfD - lineInset];
    const c3 = [-halfW + lineInset, halfD - lineInset];
    pushLine(c0, c1); pushLine(c1, c2); pushLine(c2, c3); pushLine(c3, c0);
    pushLine([0, -halfD + lineInset], [0, halfD - lineInset]);
    const radius = Math.min(width, depth) * 0.16;
    for (let index = 0; index < 24; index += 1) {
      const a0 = index / 24 * Math.PI * 2;
      const a1 = (index + 1) / 24 * Math.PI * 2;
      pushLine([Math.cos(a0) * radius, Math.sin(a0) * radius], [Math.cos(a1) * radius, Math.sin(a1) * radius]);
    }
    const boxDepth = depth * 0.12;
    const boxWidth = width * 0.18;
    for (const side of [-1, 1]) {
      const xOuter = side * (halfW - lineInset);
      const xInner = xOuter - side * boxWidth;
      pushLine([xOuter, -boxDepth], [xInner, -boxDepth]);
      pushLine([xInner, -boxDepth], [xInner, boxDepth]);
      pushLine([xInner, boxDepth], [xOuter, boxDepth]);
    }
    const markingGeometry = new THREE.BufferGeometry();
    markingGeometry.setAttribute('position', new THREE.Float32BufferAttribute(lineSegments, 3));
    const markings = new THREE.LineSegments(
      markingGeometry,
      new THREE.LineBasicMaterial({ color: RECIPE.markColor || '#e4e9d9', transparent: true, opacity: 0.65 }),
    );
    markings.name = '运动场标线';
    part.add(markings);
  } else {
    const partId = RECIPE.areaType === 'sports' ? 'sports-surface'
      : RECIPE.areaType === 'plaza' ? 'plaza-surface' : 'green-surface';
    const partName = RECIPE.areaType === 'sports' ? '运动场地面'
      : RECIPE.areaType === 'plaza' ? '广场铺装' : '绿地表面';
    const part = createPart(THREE, root, partId, partName, 'none');
    const opacity = p.opacity === undefined ? 1 : Number(p.opacity);
    addFlatPolygon(
      THREE,
      part,
      polygon,
      holes,
      makeMaterial(THREE, p.surfaceColor || RECIPE.surfaceColor, {
        roughness: p.roughness === undefined ? 1 : Number(p.roughness),
        opacity,
      }),
      0.025,
      partName,
    );
  }
  return {
    root,
    colliders: [],
    polygonColliders: buildReferenceSceneFeaturePolygonColliders(RECIPE),
  };
}

function createTreeModel(THREE, RECIPE, params) {
  const p = params || {};
  const crownRadius = clamp(Number(p.crownRadius) || Number(RECIPE.crownRadiusM) || 3, 0.5, 20);
  const height = clamp(Number(p.height) || Number(RECIPE.heightM) || 8, 1, 40);
  const variant = Number(RECIPE.variant) % 2;
  const root = new THREE.Group();
  root.name = RECIPE.name;
  root.userData = { assetName: RECIPE.name };

  const trunkPart = createPart(THREE, root, 'tree-trunk', '树干', 'required');
  const crownPart = createPart(THREE, root, 'tree-crown', '树冠', 'none');
  const trunkMaterial = makeMaterial(THREE, p.trunkColor || RECIPE.trunkColor || '#6e5641');
  const trunk = new THREE.Mesh(
    new THREE.BoxGeometry(0.11 * crownRadius, 0.46 * height, 0.11 * crownRadius),
    trunkMaterial,
  );
  trunk.name = '树干';
  trunk.position.y = 0.23 * height;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  trunkPart.add(trunk);

  const layers = variant
    ? [
        [0.75, 0.46, 0.50, p.crownDarkColor || RECIPE.crownDarkColor || '#5d8f5a'],
        [0.86, 0.40, 0.68, p.crownColor || RECIPE.crownColor || '#5d8f5a'],
        [0.58, 0.34, 0.86, p.crownLightColor || RECIPE.crownLightColor || '#5d8f5a'],
      ]
    : [
        [0.83, 0.37, 0.50, p.crownDarkColor || RECIPE.crownDarkColor || '#5d8f5a'],
        [1.0, 0.32, 0.68, p.crownColor || RECIPE.crownColor || '#5d8f5a'],
        [0.72, 0.27, 0.86, p.crownLightColor || RECIPE.crownLightColor || '#5d8f5a'],
      ];
  layers.forEach(([widthRatio, heightRatio, centerRatio, color], index) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(2 * widthRatio * crownRadius, heightRatio * height, 2 * widthRatio * crownRadius),
      makeMaterial(THREE, color),
    );
    mesh.name = '树冠-' + (index + 1);
    mesh.position.y = centerRatio * height;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    crownPart.add(mesh);
  });

  root.userData.treeVegetation = {
    variant,
    crownRadiusM: crownRadius,
    heightM: height,
    treeType: RECIPE.treeType || null,
    treeTypeName: RECIPE.treeTypeName || '树木',
  };
  return {
    root,
    colliders: buildReferenceSceneFeatureColliders(RECIPE, { ...p, crownRadius, height }),
    polygonColliders: [],
  };
}

export function createReferenceSceneFeatureModelCore(THREE, RECIPE, params = {}) {
  if (!RECIPE || typeof RECIPE !== 'object') throw new TypeError('参考场景要素配方无效');
  if (RECIPE.kind === 'road') return createRoadModel(THREE, RECIPE, params);
  if (RECIPE.kind === 'tree') return createTreeModel(THREE, RECIPE, params);
  if (RECIPE.kind === 'area') return createAreaModel(THREE, RECIPE, params);
  throw new Error('不支持的参考场景要素类型：' + String(RECIPE.kind));
}
