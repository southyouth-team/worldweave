/**
 * 参考校园底景建筑的纯几何构建核心（无外部依赖，可被直接导入，也会原样内嵌到
 * buildReferenceBuildingProceduralSource 生成的自包含源码中，保证两条路径同一份算法）：
 * - 直接构建：沙盒初始化时批量预转换 89 栋建筑/校门，避免逐个 Worker / 模块加载；
 * - 自包含源码：模型编辑器继续 AI 修改、参数/部件编辑、存入资产库与快照持久化。
 * 所有函数只依赖传入的 THREE、RECIPE 与 params，不读取任何模块级状态。
 */

export const REFERENCE_BUILDING_PART_DEFINITIONS = Object.freeze([
  { id: 'building-foundation', name: '建筑基座', collisionPolicy: 'none' },
  { id: 'building-walls', name: '墙体', collisionPolicy: 'required' },
  { id: 'building-roof', name: '屋顶', collisionPolicy: 'none' },
  { id: 'building-windows', name: '门窗玻璃', collisionPolicy: 'none' },
  { id: 'building-entrance', name: '入口门与雨棚', collisionPolicy: 'none' },
  { id: 'building-details', name: '檐口与层间线', collisionPolicy: 'none' },
]);
export const REFERENCE_BUILDING_PART_IDS = Object.freeze(REFERENCE_BUILDING_PART_DEFINITIONS.map(item => item.id));
const PART_DEFS = REFERENCE_BUILDING_PART_DEFINITIONS;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function makeMaterial(THREE, color, extra) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 1,
    metalness: 0,
    flatShading: true,
    ...(extra || {}),
  });
}

function makeBoxGeometry(THREE, size, position, rotationY) {
  const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(position.x, position.y, position.z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotationY || 0, 0)),
    new THREE.Vector3(1, 1, 1),
  );
  geometry.applyMatrix4(matrix);
  return geometry;
}

function mergeBoxGeometries(THREE, geometries) {
  const nonIndexed = geometries.map(geometry => geometry.index ? geometry.toNonIndexed() : geometry);
  let vertexCount = 0;
  for (const geometry of nonIndexed) {
    const position = geometry.getAttribute('position');
    vertexCount += position ? position.count : 0;
  }
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  let offset = 0;
  for (const geometry of nonIndexed) {
    const position = geometry.getAttribute('position');
    if (!position) continue;
    const normal = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    positions.set(position.array, offset * 3);
    if (normal) normals.set(normal.array, offset * 3);
    if (uv) uvs.set(uv.array, offset * 2);
    offset += position.count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

// 参数化几何（如 ShapeGeometry）toJSON 只保存 shapes，ObjectLoader 重建会丢掉已烘焙到顶点的
// rotateX/translate 变换；烘焙成普通 BufferGeometry 后顶点随 attributes 直接序列化。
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

function selectBuildingEntranceEdge(edges, requestedIndex) {
  if (!Array.isArray(edges) || !edges.length) return null;
  const hasRequestedIndex = requestedIndex !== null && requestedIndex !== undefined && requestedIndex !== '';
  const index = Number(requestedIndex);
  if (hasRequestedIndex && Number.isInteger(index) && index >= 0 && index < edges.length) return edges[index];
  return edges.reduce((longest, edge) => edge.length > longest.length ? edge : longest, edges[0]);
}

function getGableRoofLayout(points) {
  if (!Array.isArray(points) || points.length !== 4) return null;
  const cross = (a, b, c) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  const turns = points.map((point, index) => cross(point, points[(index + 1) % 4], points[(index + 2) % 4]));
  if (turns.some(value => Math.abs(value) < 1e-5) || !(turns.every(value => value > 0) || turns.every(value => value < 0))) return null;
  let contour = points.slice();
  const lengths = contour.map((point, index) => {
    const next = contour[(index + 1) % 4];
    return Math.hypot(next.x - point.x, next.y - point.y);
  });
  if (lengths[1] + lengths[3] > lengths[0] + lengths[2]) contour = [contour[1], contour[2], contour[3], contour[0]];
  const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  return {
    contour,
    ridgeStart: midpoint(contour[3], contour[0]),
    ridgeEnd: midpoint(contour[1], contour[2]),
  };
}

function createGableRoofVertices(points, baseHeight, rise) {
  if (!Number.isFinite(baseHeight) || !Number.isFinite(rise) || rise <= 0) return null;
  const layout = getGableRoofLayout(points);
  if (!layout) return null;
  const { contour, ridgeStart, ridgeEnd } = layout;
  const world = (point, elevated) => [point.x, elevated ? baseHeight + rise : baseHeight, -point.y];
  const triangles = [
    [world(contour[0], false), world(contour[1], false), world(ridgeEnd, true)],
    [world(contour[0], false), world(ridgeEnd, true), world(ridgeStart, true)],
    [world(contour[2], false), world(contour[3], false), world(ridgeStart, true)],
    [world(contour[2], false), world(ridgeStart, true), world(ridgeEnd, true)],
  ];
  const positions = [];
  triangles.forEach(triangle => {
    const [a, b, c] = triangle;
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normalY = ab[2] * ac[0] - ab[0] * ac[2];
    if (normalY >= 0) positions.push(...a, ...b, ...c);
    else positions.push(...a, ...c, ...b);
  });
  return positions;
}

function getBuildingFloorLayout(totalHeight, requestedFloors, windowHeight) {
  const height = Number(totalHeight);
  const floors = Math.max(1, Math.min(30, Math.floor(Number(requestedFloors) || 1)));
  if (!Number.isFinite(height) || height <= 0) throw new TypeError('Building height must be > 0');
  const floorHeight = height / floors;
  return {
    floors,
    floorHeight,
    windowHeight: Math.min(Math.max(0.2, Number(windowHeight) || 0.6), floorHeight * 0.42),
    windowCenters: Array.from({ length: floors }, (_, index) => index * floorHeight + floorHeight * 0.56),
    bandHeights: Array.from({ length: Math.max(0, floors - 1) }, (_, index) => (index + 1) * floorHeight),
  };
}

function getFacadeWindowPositions(edgeLength, windowWidth, density, reservedCenter, reservedHalfWidth, requestedCount, maxCount) {
  const length = Number(edgeLength);
  const width = Number(windowWidth);
  const factor = Number(density);
  if (!Number.isFinite(length) || !Number.isFinite(width) || length <= 0 || width <= 0) return [];
  const margin = width / 2 + 0.12;
  const usableLength = length - margin * 2;
  if (usableLength < width + 0.12) return [];
  const physicalCapacity = Math.max(0, Math.floor((usableLength + 0.12) / (width + 0.32)));
  if (!physicalCapacity) return [];
  const safeDensity = Number.isFinite(factor) ? Math.max(0.1, Math.min(3, factor)) : 1;
  const requested = Number(requestedCount);
  const safeMaxCount = Number.isFinite(maxCount) && maxCount > 0 ? Math.floor(maxCount) : 12;
  const count = Math.min(safeMaxCount, physicalCapacity, Number.isFinite(requested) && requested > 0 ? Math.max(1, Math.round(requested)) : Math.max(1, Math.round(physicalCapacity * safeDensity)));
  const positions = Array.from({ length: count }, (_, index) => margin + usableLength * (index + 0.5) / count);
  if (reservedCenter === null || reservedCenter === undefined || reservedCenter === '' || !Number.isFinite(Number(reservedCenter))) return positions;
  const keepAway = Math.max(0, Number(reservedHalfWidth) || 0) + width / 2 + 0.06;
  return positions.filter(position => Math.abs(position - Number(reservedCenter)) >= keepAway);
}

function cleanShapeOutline(points) {
  if (!Array.isArray(points)) return [];
  const filtered = points.filter((point, index, list) => index === 0 || point.distanceTo(list[index - 1]) > 0.001);
  if (filtered.length > 2 && filtered[0].distanceTo(filtered[filtered.length - 1]) < 0.001) filtered.pop();
  return filtered;
}

function createPart(THREE, parent, definition, positionY) {
  const group = new THREE.Group();
  group.name = definition.name;
  group.userData = {
    componentId: definition.id,
    collisionPolicy: definition.collisionPolicy,
  };
  if (positionY) group.position.y = positionY;
  parent.add(group);
  return group;
}

function addMergedMesh(THREE, part, geometries, material, name, castShadow, lodTier) {
  if (!geometries.length) return null;
  const mesh = new THREE.Mesh(mergeBoxGeometries(THREE, geometries), material);
  mesh.name = name;
  mesh.castShadow = castShadow === true;
  mesh.receiveShadow = true;
  if (lodTier) mesh.userData.lodTier = lodTier;
  part.add(mesh);
  return mesh;
}

// 窗户等重复盒体批量合并：先取一份非索引 BoxGeometry 模板，再按变换写入顶点数组。
// 结果与「逐个 BoxGeometry.applyMatrix4 → toNonIndexed → mergeBoxGeometries」一致，
// 但避免为上千扇窗框/玻璃创建临时几何对象（89 栋建筑恢复时的主要耗时）。
function createBoxTemplate(THREE, size) {
  const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]).toNonIndexed();
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const template = {
    vertexCount: position.count,
    positions: new Float32Array(position.array),
    normals: normal ? new Float32Array(normal.array) : null,
    uvs: uv ? new Float32Array(uv.array) : null,
  };
  geometry.dispose();
  return template;
}

function mergeTransformedBoxes(THREE, template, placements) {
  const count = placements.length;
  if (!count) return null;
  const vertexCount = template.vertexCount;
  const positions = new Float32Array(count * vertexCount * 3);
  const normals = template.normals ? new Float32Array(count * vertexCount * 3) : null;
  const uvs = template.uvs ? new Float32Array(count * vertexCount * 2) : null;
  const templatePositions = template.positions;
  const templateNormals = template.normals;
  const templateUvs = template.uvs;
  for (let index = 0; index < count; index += 1) {
    const placement = placements[index];
    const rotationY = placement.rotationY || 0;
    const cos = Math.cos(rotationY);
    const sin = Math.sin(rotationY);
    const tx = placement.x || 0;
    const ty = placement.y || 0;
    const tz = placement.z || 0;
    const vertexBase = index * vertexCount;
    const positionBase = vertexBase * 3;
    const uvBase = vertexBase * 2;
    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      const offset = vertex * 3;
      const x = templatePositions[offset];
      const y = templatePositions[offset + 1];
      const z = templatePositions[offset + 2];
      positions[positionBase + offset] = cos * x + sin * z + tx;
      positions[positionBase + offset + 1] = y + ty;
      positions[positionBase + offset + 2] = -sin * x + cos * z + tz;
      if (normals) {
        const nx = templateNormals[offset];
        const ny = templateNormals[offset + 1];
        const nz = templateNormals[offset + 2];
        normals[positionBase + offset] = cos * nx + sin * nz;
        normals[positionBase + offset + 1] = ny;
        normals[positionBase + offset + 2] = -sin * nx + cos * nz;
      }
      if (uvs) {
        const uvOffset = vertex * 2;
        uvs[uvBase + uvOffset] = templateUvs[uvOffset];
        uvs[uvBase + uvOffset + 1] = templateUvs[uvOffset + 1];
      }
    }
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (normals) merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function addMergedBoxMesh(THREE, part, template, placements, material, name, castShadow, lodTier) {
  if (!placements.length) return null;
  const mesh = new THREE.Mesh(mergeTransformedBoxes(THREE, template, placements), material);
  mesh.name = name;
  mesh.castShadow = castShadow === true;
  mesh.receiveShadow = true;
  if (lodTier) mesh.userData.lodTier = lodTier;
  part.add(mesh);
  return mesh;
}

function buildFootprintShape(THREE, recipe) {
  return new THREE.Shape(recipe.footprint.map(point => new THREE.Vector2(point.x, point.y)));
}

function buildColliders(THREE, collisionSegments, buildingHeight, recipe) {
  const colliders = collisionSegments.map((segment, index) => {
    const dx = segment.end.x - segment.start.x;
    const dy = segment.end.y - segment.start.y;
    const length = Math.hypot(dx, dy) || 1;
    const half = Math.max(0.12, Number(segment.thickness) || 0.28) / 2;
    const nx = -dy / length * half;
    const ny = dx / length * half;
    const corners = [
      [segment.start.x + nx, -(segment.start.y + ny)],
      [segment.end.x + nx, -(segment.end.y + ny)],
      [segment.end.x - nx, -(segment.end.y - ny)],
      [segment.start.x - nx, -(segment.start.y - ny)],
    ];
    const xs = corners.map(point => point[0]);
    const zs = corners.map(point => point[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minZ = Math.min(...zs);
    const maxZ = Math.max(...zs);
    return {
      id: 'collider-wall-' + index,
      targetPartId: 'building-walls',
      shape: 'box',
      center: { x: (minX + maxX) / 2, y: buildingHeight / 2, z: (minZ + maxZ) / 2 },
      size: { x: Math.max(0.08, maxX - minX), y: Math.max(0.1, buildingHeight), z: Math.max(0.08, maxZ - minZ) },
      blocksMovement: true,
      enabled: true,
    };
  });
  if (colliders.length) return colliders;
  const xs = recipe.footprint.map(point => point.x);
  const ys = recipe.footprint.map(point => point.y);
  if (!xs.length) return colliders;
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = -Math.max(...ys);
  const maxZ = -Math.min(...ys);
  colliders.push({
    id: 'collider-wall-footprint',
    targetPartId: 'building-walls',
    shape: 'box',
    center: { x: (minX + maxX) / 2, y: buildingHeight / 2, z: (minZ + maxZ) / 2 },
    size: { x: Math.max(0.1, maxX - minX), y: Math.max(0.1, buildingHeight), z: Math.max(0.1, maxZ - minZ) },
    blocksMovement: true,
    enabled: true,
  });
  return colliders;
}

export function createReferenceBuildingModelCore(THREE, RECIPE, params = {}) {
  const p = { ...(params || {}) };
  const heightScale = clamp(Number(p.heightScale) || 1, 0.6, 1.5);
  const buildingHeight = RECIPE.height * heightScale;
  const floors = clamp(Math.floor(Number(p.floors) || RECIPE.floors), 1, 30);
  const roofRise = RECIPE.roofRise * heightScale;
  const windowDensity = clamp(Number(p.windowDensity) || RECIPE.windowDensity, 0.1, 3);
  const colors = RECIPE.colors;

  // 墙/屋顶粗糙度与金属度由配方传入（与参考底景建筑材质参数一致），缺失时回退 Demo 默认值；
  // 门窗玻璃 roughness 0.28 / metalness 0.12。
  const wallRoughness = Number.isFinite(Number(RECIPE.wallRoughness)) ? clamp(Number(RECIPE.wallRoughness), 0, 1) : 0.82;
  const wallMetalness = Number.isFinite(Number(RECIPE.wallMetalness)) ? clamp(Number(RECIPE.wallMetalness), 0, 1) : 0;
  const roofRoughness = Number.isFinite(Number(RECIPE.roofRoughness)) ? clamp(Number(RECIPE.roofRoughness), 0, 1) : (RECIPE.roofGlass ? 0.62 : 0.84);
  const roofMetalness = Number.isFinite(Number(RECIPE.roofMetalness)) ? clamp(Number(RECIPE.roofMetalness), 0, 1) : (RECIPE.roofGlass ? 0.05 : 0);
  const matWall = makeMaterial(THREE, p.wallColor, { roughness: wallRoughness, metalness: wallMetalness });
  const matRoof = makeMaterial(THREE, p.roofColor, { roughness: roofRoughness, metalness: roofMetalness });
  const matWindow = makeMaterial(THREE, p.windowColor, { roughness: 0.28, metalness: 0.12 });
  // 每个部件使用独立的同色材质实例：颜色与原色板一致，同时避免沙盒静态合批把跨部件网格合并，
  // 保证在模型编辑器里仍可按部件选中/高亮与继续编辑。
  const matWindowTrim = makeMaterial(THREE, colors.trim, null);
  const matDetailTrim = makeMaterial(THREE, colors.trim, null);
  const matDoorFrame = makeMaterial(THREE, colors.trim, null);
  const matDoor = makeMaterial(THREE, colors.door, null);
  const matCanopy = makeMaterial(THREE, colors.roofDark, null);
  const matRidge = makeMaterial(THREE, colors.roofDark, null);
  const matStone = makeMaterial(THREE, colors.stone, null);

  const root = new THREE.Group();
  root.name = RECIPE.name;
  root.userData = { assetName: RECIPE.name };

  const foundationPart = createPart(THREE, root, PART_DEFS[0], 0);
  const structure = new THREE.Group();
  structure.name = '楼体结构';
  structure.position.y = RECIPE.buildingBaseY;
  root.add(structure);
  const wallsPart = createPart(THREE, structure, PART_DEFS[1], 0);
  const roofPart = createPart(THREE, structure, PART_DEFS[2], 0);
  const windowsPart = createPart(THREE, structure, PART_DEFS[3], 0);
  const entrancePart = createPart(THREE, structure, PART_DEFS[4], 0);
  const detailsPart = createPart(THREE, structure, PART_DEFS[5], 0);

  const shape = buildFootprintShape(THREE, RECIPE);
  if (RECIPE.hasFootprintShape) {
    const foundationShapeGeometry = new THREE.ShapeGeometry(shape);
    foundationShapeGeometry.rotateX(-Math.PI / 2);
    // ShapeGeometry.toJSON 只存 shapes，经 ObjectLoader 重建会丢掉上面的 rotateX（基座会竖起来）；
    // 烘焙成普通 BufferGeometry 再交给网格，顶点随 attributes 序列化。
    const foundationGeometry = bakeGeometryForSerialization(THREE, foundationShapeGeometry);
    foundationShapeGeometry.dispose();
    const foundation = new THREE.Mesh(foundationGeometry, matStone);
    foundation.name = '建筑基座';
    foundation.position.y = RECIPE.foundationY;
    foundation.receiveShadow = true;
    foundationPart.add(foundation);
  } else {
    const foundation = new THREE.Mesh(new THREE.BoxGeometry(RECIPE.width + 0.55, 0.16, RECIPE.depth + 0.55), matStone);
    foundation.name = '建筑基座';
    foundation.position.y = RECIPE.foundationY;
    foundation.receiveShadow = true;
    foundationPart.add(foundation);
  }

  const wallPoints = cleanShapeOutline(shape.extractPoints(1).shape);
  const wallEdges = wallPoints.map((point, index) => {
    const next = wallPoints[(index + 1) % wallPoints.length];
    return { point, next, dx: next.x - point.x, dy: next.y - point.y, length: point.distanceTo(next), index };
  });
  const wallEntrance = selectBuildingEntranceEdge(wallEdges, RECIPE.entranceEdgeIndex);
  const wallArea = wallPoints.reduce((sum, point, index) => {
    const next = wallPoints[(index + 1) % wallPoints.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0) / 2;
  const wallDoorWidth = Math.min(Math.max(Number(RECIPE.doorWidth || 0.9), 1.35), Math.max(0.5, (wallEntrance ? wallEntrance.length : 0) * 0.42));
  const wallDoorHeight = Math.min(2.05, buildingHeight * 0.58);
  const wallThickness = 0.28;
  const wallGeos = [];
  const collisionSegments = [];
  const addWallSegment = (edge, from, to, segmentHeight, centerY) => {
    const segmentLength = Math.hypot(to.x - from.x, to.y - from.y);
    if (segmentLength < 0.08 || segmentHeight < 0.08) return;
    const rotationY = Math.atan2(edge.dy, edge.dx);
    const position = { x: (from.x + to.x) / 2, y: centerY, z: -(from.y + to.y) / 2 };
    wallGeos.push(makeBoxGeometry(THREE, [segmentLength, segmentHeight, wallThickness], position, rotationY));
  };
  const appendCollisionSegment = (edge, from, to) => {
    if (Math.hypot(to.x - from.x, to.y - from.y) < 0.08) return;
    collisionSegments.push({
      start: { x: from.x, y: from.y },
      end: { x: to.x, y: to.y },
      thickness: wallThickness,
    });
  };
  wallEdges.forEach(edge => {
    if (edge.index !== (wallEntrance ? wallEntrance.index : -1) || edge.length < wallDoorWidth * 1.6) {
      appendCollisionSegment(edge, edge.point, edge.next);
      addWallSegment(edge, edge.point, edge.next, buildingHeight, buildingHeight / 2);
      return;
    }
    const gapWidth = wallDoorWidth + 0.18;
    const halfGap = gapWidth / 2;
    const midpoint = { x: (edge.point.x + edge.next.x) / 2, y: (edge.point.y + edge.next.y) / 2 };
    const before = { x: midpoint.x - edge.dx / edge.length * halfGap, y: midpoint.y - edge.dy / edge.length * halfGap };
    const after = { x: midpoint.x + edge.dx / edge.length * halfGap, y: midpoint.y + edge.dy / edge.length * halfGap };
    appendCollisionSegment(edge, edge.point, before);
    appendCollisionSegment(edge, after, edge.next);
    addWallSegment(edge, edge.point, before, buildingHeight, buildingHeight / 2);
    addWallSegment(edge, after, edge.next, buildingHeight, buildingHeight / 2);
    addWallSegment(edge, before, after, buildingHeight - wallDoorHeight, (buildingHeight + wallDoorHeight) / 2);
  });
  addMergedMesh(THREE, wallsPart, wallGeos, matWall, '建筑墙体', true, null);

  const roofShapePoints = shape.extractPoints(1);
  const contour = cleanShapeOutline(roofShapePoints.shape);
  const roofHoles = roofShapePoints.holes || [];
  const roofContours = [contour, ...roofHoles];
  const triangulationPoints = roofContours.flat();
  const roofStyle = RECIPE.roofStyle;
  const gableStyle = roofStyle === 'gable' || roofStyle === 'gable-span' || roofStyle === 'pitched' || roofStyle === 'span';
  const gableRoofPositions = gableStyle ? createGableRoofVertices(contour, buildingHeight, roofRise) : null;
  const roofPositions = [];
  const addRoofTriangle = (a, b, c) => {
    let second = b;
    let third = c;
    const ab = new THREE.Vector3(second.x - a.x, second.y - a.y, second.z - a.z);
    const ac = new THREE.Vector3(third.x - a.x, third.y - a.y, third.z - a.z);
    const normal = new THREE.Vector3().crossVectors(ab, ac);
    if (normal.y < 0) {
      second = c;
      third = b;
    }
    roofPositions.push(a.x, a.y, a.z, second.x, second.y, second.z, third.x, third.y, third.z);
  };
  if (Array.isArray(gableRoofPositions) && gableRoofPositions.length) {
    roofPositions.push(...gableRoofPositions);
  } else {
    const triangles = THREE.ShapeUtils.triangulateShape(contour, roofHoles);
    triangles.forEach(triangle => {
      const points = [triangulationPoints[triangle[0]], triangulationPoints[triangle[1]], triangulationPoints[triangle[2]]];
      addRoofTriangle(...points.map(point => new THREE.Vector3(point.x, buildingHeight + 0.06, -point.y)));
    });
  }
  const roofGeometry = new THREE.BufferGeometry();
  roofGeometry.setAttribute('position', new THREE.Float32BufferAttribute(roofPositions, 3));
  roofGeometry.computeVertexNormals();
  const roofMesh = new THREE.Mesh(roofGeometry, matRoof);
  roofMesh.name = '建筑屋顶';
  roofMesh.castShadow = true;
  roofMesh.receiveShadow = true;
  roofPart.add(roofMesh);

  const trimDetailGeos = [];
  const roofDarkGeos = [];
  if (roofStyle === 'glass') {
    const triangles = THREE.ShapeUtils.triangulateShape(contour, roofHoles);
    const edgeKeys = new Set();
    triangles.forEach(triangle => {
      [[triangle[0], triangle[1]], [triangle[1], triangle[2]], [triangle[2], triangle[0]]].forEach(pair => {
        const key = Math.min(pair[0], pair[1]) + ':' + Math.max(pair[0], pair[1]);
        if (edgeKeys.has(key)) return;
        edgeKeys.add(key);
        const a = triangulationPoints[pair[0]];
        const b = triangulationPoints[pair[1]];
        if (!a || !b) return;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy);
        if (length < 0.15) return;
        trimDetailGeos.push(makeBoxGeometry(
          THREE,
          [length, 0.075, 0.075],
          { x: (a.x + b.x) / 2, y: buildingHeight + 0.12, z: -(a.y + b.y) / 2 },
          Math.atan2(dy, dx),
        ));
      });
    });
  }

  const outline = cleanShapeOutline(shape.getPoints(1));
  const area = outline.reduce((sum, point, index) => {
    const next = outline[(index + 1) % outline.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0) / 2;
  const edges = outline.map((point, index) => {
    const next = outline[(index + 1) % outline.length];
    const dx = next.x - point.x;
    const dy = next.y - point.y;
    return { point, next, dx, dy, length: Math.hypot(dx, dy), index };
  });
  const entranceEdge = selectBuildingEntranceEdge(edges, RECIPE.entranceEdgeIndex) || { length: 0 };
  const doorWidth = Math.min(Math.max(Number(RECIPE.doorWidth || 0.9), 1.35), Math.max(0.5, entranceEdge.length * 0.42));
  const doorHeight = Math.min(2.05, buildingHeight * 0.58);
  if (entranceEdge.length >= doorWidth * 1.6) {
    const normalX = area >= 0 ? entranceEdge.dy / entranceEdge.length : -entranceEdge.dy / entranceEdge.length;
    const normalZ = area >= 0 ? entranceEdge.dx / entranceEdge.length : -entranceEdge.dx / entranceEdge.length;
    const doorNormalOffset = wallThickness / 2 + 0.035;
    const centerX = (entranceEdge.point.x + entranceEdge.next.x) / 2 + normalX * doorNormalOffset;
    const centerZ = -(entranceEdge.point.y + entranceEdge.next.y) / 2 + normalZ * doorNormalOffset;
    const angle = Math.atan2(entranceEdge.dy, entranceEdge.dx);
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(doorWidth + 0.18, doorHeight + 0.16, 0.12), matDoorFrame);
    doorFrame.name = '入口门框';
    doorFrame.position.set(centerX, doorHeight / 2, centerZ);
    doorFrame.rotation.y = angle;
    doorFrame.receiveShadow = true;
    doorFrame.userData.lodTier = 'detail';
    const door = new THREE.Mesh(new THREE.BoxGeometry(doorWidth, doorHeight, 0.14), matDoor);
    door.name = '入口门扇';
    door.position.copy(doorFrame.position);
    door.rotation.y = angle;
    door.receiveShadow = true;
    door.userData.lodTier = 'detail';
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(doorWidth + 0.72, 0.14, 0.92), matCanopy);
    canopy.name = '入口雨棚';
    canopy.position.set(centerX + normalX * 0.48, doorHeight + 0.24, centerZ + normalZ * 0.48);
    canopy.rotation.y = angle;
    canopy.receiveShadow = true;
    canopy.userData.lodTier = 'detail';
    entrancePart.add(doorFrame, door, canopy);
  }

  const floorHeight = buildingHeight / floors;
  const floorLayout = getBuildingFloorLayout(buildingHeight, floors, RECIPE.metricWindowHeightRatio * floorHeight);
  const windowHeight = floorLayout.windowHeight;
  const windowWidth = Math.max(0.5, Math.min(4, windowHeight * RECIPE.windowWidthRatio));
  const windowPlacements = [];
  outline.forEach((point, index) => {
    const next = outline[(index + 1) % outline.length];
    const dx = next.x - point.x;
    const dy = next.y - point.y;
    const edgeLength = Math.hypot(dx, dy);
    if (!(edgeLength > 0)) return;
    const reservedHalfWidth = index === entranceEdge.index ? doorWidth / 2 : 0;
    const windowPositions = getFacadeWindowPositions(
      edgeLength,
      windowWidth + 0.12,
      windowDensity,
      index === entranceEdge.index ? edgeLength / 2 : null,
      reservedHalfWidth,
      null,
      24,
    );
    if (!windowPositions.length) return;
    const normalX = area >= 0 ? dy / edgeLength : -dy / edgeLength;
    const normalZ = area >= 0 ? dx / edgeLength : -dx / edgeLength;
    const angle = Math.atan2(dy, dx);
    const windowNormalOffset = wallThickness / 2 + 0.045;
    windowPositions.forEach(distanceAlongEdge => {
      const t = distanceAlongEdge / edgeLength;
      const centerX = point.x + dx * t + normalX * windowNormalOffset;
      const centerZ = -(point.y + dy * t) + normalZ * windowNormalOffset;
      floorLayout.windowCenters.forEach(centerY => {
        windowPlacements.push({ x: centerX, y: centerY, z: centerZ, rotationY: angle });
      });
    });
  });
  addMergedBoxMesh(
    THREE,
    windowsPart,
    createBoxTemplate(THREE, [windowWidth + 0.12, windowHeight + 0.12, 0.075]),
    windowPlacements,
    matWindowTrim,
    '建筑窗框',
    false,
    'detail',
  );
  addMergedBoxMesh(
    THREE,
    windowsPart,
    createBoxTemplate(THREE, [windowWidth, windowHeight, 0.085]),
    windowPlacements,
    matWindow,
    '建筑窗玻璃',
    false,
    'window',
  );

  edges.forEach(edge => {
    if (edge.length < 0.2) return;
    trimDetailGeos.push(makeBoxGeometry(
      THREE,
      [edge.length + 0.08, 0.16, 0.16],
      { x: (edge.point.x + edge.next.x) / 2, y: buildingHeight - 0.035, z: -(edge.point.y + edge.next.y) / 2 },
      Math.atan2(edge.dy, edge.dx),
    ));
  });

  if (gableStyle) {
    const ridgeLayout = getGableRoofLayout(outline);
    if (ridgeLayout) {
      const ridgeStart = ridgeLayout.ridgeStart;
      const ridgeEnd = ridgeLayout.ridgeEnd;
      const ridgeLength = Math.hypot(ridgeEnd.x - ridgeStart.x, ridgeEnd.y - ridgeStart.y);
      if (ridgeLength > 0.2) {
        roofDarkGeos.push(makeBoxGeometry(
          THREE,
          [ridgeLength, 0.13, 0.18],
          { x: (ridgeStart.x + ridgeEnd.x) / 2, y: buildingHeight + roofRise + 0.035, z: -(ridgeStart.y + ridgeEnd.y) / 2 },
          Math.atan2(ridgeEnd.y - ridgeStart.y, ridgeEnd.x - ridgeStart.x),
        ));
      }
    }
  }

  floorLayout.bandHeights.forEach(bandY => {
    edges.forEach(edge => {
      if (edge.length < 0.2) return;
      trimDetailGeos.push(makeBoxGeometry(
        THREE,
        [edge.length, 0.055, 0.09],
        { x: (edge.point.x + edge.next.x) / 2, y: bandY, z: -(edge.point.y + edge.next.y) / 2 },
        Math.atan2(edge.dy, edge.dx),
      ));
    });
  });
  addMergedMesh(THREE, detailsPart, trimDetailGeos, matDetailTrim, '建筑檐口与层间线', false, 'detail');
  addMergedMesh(THREE, detailsPart, roofDarkGeos, matRidge, '建筑屋脊', false, 'detail');

  const colliders = buildColliders(THREE, collisionSegments, buildingHeight, RECIPE);
  root.userData.assetName = RECIPE.name;
  return { root, colliders };
}
