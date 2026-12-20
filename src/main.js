import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import './style.css';
import { pointInPolygon } from './poi/geo.js';
import { campusData } from './poi/registeredCampus.js';
import { isAmapConfigured, fetchCampusPois } from './poi/amap.js';
import { POI_CATEGORIES, CATEGORY_BY_ID, preparePois, formatPoiType } from './poi/catalog.js';

const app = document.querySelector('#app');
app.innerHTML = `
  <div class="scene-shell">
    <div id="scene"></div>
    <header class="topbar">
      <a class="brand" href="#" aria-label="WorldWeave">
        <span class="brand-mark"><i></i><i></i><i></i></span>
        <span><b>WORLDWEAVE</b><small>WORLD BUILDING STUDIO</small></span>
      </a>
      <div class="top-meta"><span class="live-dot"></span> INTERACTIVE CAMPUS DEMO <span class="meta-divider"></span> 南昌工学院 · 南昌校区</div>
      <button class="top-action" id="overviewBtn">回到全景 <span>↗</span></button>
    </header>

    <aside class="left-panel">
      <div class="eyebrow">CAMPUS EXPLORER <span>01 / 01</span></div>
      <h1>南昌工学院</h1>
      <p class="subheading">NANCHANG INSTITUTE OF SCIENCE & TECHNOLOGY</p>
      <div class="rule"></div>
      <div class="panel-tabs" role="tablist" aria-label="校园导览">
        <button class="panel-tab active" id="tabLandmarks" data-tab="landmarks" role="tab" aria-selected="true">校园地标 <em id="landmarkTabCount">10</em></button>
        <button class="panel-tab" id="tabPois" data-tab="pois" role="tab" aria-selected="false">高德 POI <em id="poiTabCount">—</em></button>
      </div>
      <nav class="landmark-list" id="landmarkList" aria-label="校园地标"></nav>
      <section class="poi-panel" id="poiPanel" hidden aria-label="高德 POI">
        <div class="poi-disclaimer"><span class="note-mark">i</span><p>高德数据仅作参考，无轮廓/高度；POI 与建筑均经配准链直接投影到同一 campus-local 米制坐标（不再吸附），名称匹配仅用于信息卡关联。</p></div>
        <div class="poi-status" id="poiStatus"></div>
        <input class="poi-search" id="poiSearch" type="search" placeholder="搜索名称或地址…" autocomplete="off" />
        <div class="poi-filters" id="poiFilters" role="group" aria-label="POI 类别筛选"></div>
        <div class="poi-list" id="poiList"></div>
        <div class="poi-fitnote" id="poiFitNote"></div>
      </section>
      <div class="panel-foot">
        <span class="foot-icon">⌖</span>
        <span>江西省南昌市红谷滩区<br/>狮子山大道 998 号</span>
      </div>
    </aside>

    <aside class="right-panel">
      <div class="panel-heading"><span>场景控制</span><small>SCENE CONTROL</small></div>
      <div class="control-group">
        <label>环境光照</label>
        <div class="segmented"><button class="active" data-time="day">白昼</button><button data-time="sunset">黄昏</button><button data-time="night">夜景</button></div>
      </div>
      <div class="control-group">
        <label>观察视角</label>
        <div class="view-buttons">
          <button data-view="aerial"><span>◈</span> 鸟瞰</button>
          <button data-view="eye"><span>◎</span> 漫游</button>
        </div>
      </div>
      <div class="control-group">
        <label>显示图层</label>
        <label class="toggle-row"><span>地标标注</span><input id="labelsToggle" type="checkbox" checked><i></i></label>
        <label class="toggle-row"><span>校园道路</span><input id="roadsToggle" type="checkbox" checked><i></i></label>
        <label class="toggle-row"><span>绿化景观</span><input id="treesToggle" type="checkbox" checked><i></i></label>
        <label class="toggle-row poi-master"><span><em class="poi-legend-dot"></em>高德 POI <em class="poi-badge">AMAP</em></span><input id="poiToggle" type="checkbox" checked><i></i></label>
        <label class="toggle-row poi-sub"><span>周边商户</span><input id="nearbyToggle" type="checkbox"><i></i></label>
        <label class="toggle-row poi-sub"><span>POI 名称</span><input id="poiLabelsToggle" type="checkbox" checked><i></i></label>
      </div>
      <div class="right-note"><span class="note-mark">i</span><p>建筑 footprint 为 v2 对账版：在 2026 手绘图配准基础上，按公开卫星影像、Overture/OSM 与高德 POI 逐栋校正（拆/并/移/补）；仍非测绘级数字孪生，带 ⚠/待确认的条目待校方核实。</p></div>
    </aside>

    <div class="bottom-hud">
      <div class="hud-left"><span class="compass">N</span><span>校园空间探索</span><span class="hud-sep"></span><small>DRAG TO ORBIT · SCROLL TO ZOOM</small></div>
      <div class="hud-right"><span class="scale-line"></span><span>3D WORLD / 01</span></div>
    </div>

    <div class="detail-card" id="detailCard">
      <button class="detail-close" id="detailClose">×</button>
      <div class="detail-kicker" id="detailKicker">CAMPUS LANDMARK</div>
      <h2 id="detailTitle">图书馆</h2>
      <p id="detailDesc">校园文化与学习空间</p>
      <div class="detail-coord" id="detailMeta">LANDMARK · NANCHANG CAMPUS</div>
    </div>

    <div class="poi-labels" id="poiLabels" aria-hidden="true"></div>
    <div class="poi-tooltip" id="poiTooltip" role="tooltip"></div>

    <div class="loading" id="loading"><div class="loader-ring"></div><span>正在构建校园空间</span><small>WORLDWEAVE · THREE DIMENSIONAL WORLD</small></div>
    <div class="toast" id="toast"></div>
  </div>
`;

const host = document.querySelector('#scene');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#b9d1d9');
scene.fog = new THREE.Fog('#b9d1d9', 170, 420);
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 700);
const OVERVIEW_CAMERA = () => ({ x: 0, y: 185, z: 95 });
{
  const ov = OVERVIEW_CAMERA();
  camera.position.set(ov.x, ov.y, ov.z);
}
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.8));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
host.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = .06;
controls.maxPolarAngle = Math.PI * .47;
controls.minDistance = 18;
controls.maxDistance = 340;
controls.target.set(0, 0, 0);

const hemi = new THREE.HemisphereLight('#e7f5ff', '#71836c', 2.0);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff0d7', 3.2);
sun.position.set(-42, 78, 36);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -100; sun.shadow.camera.right = 100;
sun.shadow.camera.top = 100; sun.shadow.camera.bottom = -100;
scene.add(sun);

const world = new THREE.Group(); scene.add(world);
const roadLayer = new THREE.Group(); world.add(roadLayer);
const treeLayer = new THREE.Group(); world.add(treeLayer);
const labelLayer = new THREE.Group(); world.add(labelLayer);
const pickables = [];
const landmarks = [];

const mat = (color, roughness=.86, metalness=0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const grassMat=mat('#72936f'), lawnMat=mat('#9caf82'), roadMat=mat('#e2d3ae'), pathMat=mat('#eadfbe');
const waterMat=new THREE.MeshStandardMaterial({color:'#4c9cae',roughness:.28,metalness:.04});
const facadePalette=['#e7e0d1','#d6dedb','#d8d1c2','#e8e5dc','#c8d3d1'];
const glassMat=mat('#6f9ca5',.28,.12), trimMat=mat('#f0ece1');

// ===========================================================================
// 已配准校园场景：唯一坐标链
//   建筑/道路/水体/绿地：2026 手绘图像素 → registration-2026-handdrawn 仿射 → campus-local 米制
//                         → scene-base-map-transform → Three.js 场景
//   高德 POI：GCJ-02 → WGS84 → UTM50 → campus-local 米制 → 同一场景变换
// 不再使用手写 px,py 摆放具名建筑，也不再做「POI 吸附锚点」。
// ===========================================================================
const REG_2026 = campusData.stats.registration2026;
const SCENE_UNITS_PER_METER = campusData.stats.sceneTransform.unitsPerMeter;
const VERTICAL_EXAGGERATION = campusData.stats.sceneTransform.verticalExaggeration;
const pixelToScene = (px, py) => campusData.pixel2026ToScene(px, py);
const landmarkById = new Map();

function polygonCentroid(points) {
  let x = 0, z = 0;
  for (const p of points) { x += p[0]; z += p[1]; }
  const n = Math.max(1, points.length);
  return [x / n, z / n];
}
function scalePolygon(points, factor) {
  const [cx, cz] = polygonCentroid(points);
  return points.map(([x, z]) => [cx + (x - cx) * factor, cz + (z - cz) * factor]);
}
function sceneShapeFrom(worldPoints) {
  const shape = new THREE.Shape();
  worldPoints.forEach(([x, z], i) => { if (i) shape.lineTo(x, -z); else shape.moveTo(x, -z); });
  shape.closePath();
  return shape;
}
function scenePolygon(worldPoints, material, y = 0.02, parent = world) {
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(sceneShapeFrom(worldPoints)), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function pixelPolygon(pixelPoints, material, y = 0.02, parent = world) {
  return scenePolygon(pixelPoints.map(([px, py]) => pixelToScene(px, py)), material, y, parent);
}
function addScenePath(pixelPoints, width = 1.2, material = roadMat, parent = roadLayer, y = 0.08) {
  const pts = pixelPoints.map(([px, py]) => { const [x, z] = pixelToScene(px, py); return new THREE.Vector3(x, y, z); });
  const curve = new THREE.CatmullRomCurve3(pts);
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(24, pts.length * 12), width / 2, 8, false), material);
  mesh.position.y = 0.015;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function addTreeAt(x, z, scale = 1) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.scale.setScalar(scale);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(.11, .17, 1.25, 7), mat('#765b42'));
  trunk.position.y = .62; trunk.castShadow = true; g.add(trunk);
  const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(.82, 1), mat('#638b62'));
  crown.position.y = 1.65; crown.scale.set(1, 1.1, .92); crown.castShadow = true; crown.receiveShadow = true; g.add(crown);
  treeLayer.add(g);
}
function addLabelAt(title, x, z, y = 8) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 128;
  const c = canvas.getContext('2d');
  c.fillStyle = 'rgba(16,35,39,.88)';
  c.beginPath(); c.roundRect(4, 4, 504, 120, 20); c.fill();
  c.fillStyle = '#f3f0df';
  let fontSize = 38;
  c.font = `600 ${fontSize}px "Microsoft YaHei",sans-serif`;
  const maxWidth = 456;
  while (c.measureText(title).width > maxWidth && fontSize > 20) {
    fontSize -= 2;
    c.font = `600 ${fontSize}px "Microsoft YaHei",sans-serif`;
  }
  c.fillText(title, 26, 78);
  c.fillStyle = '#d2b77f'; c.fillRect(27, 96, 45, 4);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.position.set(x, y, z);
  sprite.scale.set(8.8, 2.2, 1);
  labelLayer.add(sprite);
  return sprite;
}

// --- 地面 / 水体 / 绿地 / 道路 / 桥梁（2026 手绘图粗描，经同一仿射进入场景） ---
const sea = new THREE.Mesh(new THREE.PlaneGeometry(260, 180), mat('#c6d5d1'));
sea.rotation.x = -Math.PI / 2; sea.position.y = -0.55; world.add(sea);

const groundPoints = campusData.contextScene.ground[0]?.scenePoints || [];
if (groundPoints.length) {
  scenePolygon(groundPoints, grassMat, -0.18);
  scenePolygon(scalePolygon(groundPoints, 0.985), lawnMat, -0.1);
}
for (const g of campusData.contextScene.greens) scenePolygon(g.scenePoints, grassMat, 0.02);
for (const w of campusData.contextScene.water) scenePolygon(w.scenePoints, waterMat, 0.04);
const pathStrokeMat = mat('#e4d8bd', .9);
for (const r of campusData.contextScene.roads) {
  addScenePath(r.pixelPoints, r.width || 1.2, r.kind === 'path' ? pathMat : roadMat, roadLayer, 0.08);
}
const bridgeMat = mat('#b9aa8d', .78);
for (const b of campusData.contextScene.bridges) {
  addScenePath(b.pixelPoints, b.width || 1.0, bridgeMat, roadLayer, 0.16);
  for (const [px, py] of b.pixelPoints) {
    const [x, z] = pixelToScene(px, py);
    const post = new THREE.Mesh(new THREE.BoxGeometry(.16, .9, .16), mat('#8d8069', .82));
    post.position.set(x, .5, z); post.castShadow = true; world.add(post);
  }
}

// --- 具名建筑 / 场地：全部由 footprint GeoJSON 生成（ExtrudeGeometry 或平面多边形） ---
const facadeList = facadePalette;
function hashString(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }

const KIND_WALL_COLORS = {
  academic: ['#e7dcc6', '#dcd5c4', '#e3d6c0', '#d6dcd3', '#e2d0b8'],
  dorm: ['#d3dfe1', '#cfd9de', '#dbe2de', '#d7d5c9'],
  dining: ['#e7c9a6', '#e3d2b8', '#e9d4b6'],
  service: ['#d6d1c5', '#cdd8d2', '#dcd3c3'],
  sports: ['#d8d2c1', '#cfd8d6'],
  default: ['#ddd7c8', '#d3dcd7', '#e3ddcf'],
};
function wallColorFor(entry) {
  if (entry.kind === 'library') return null;
  const list = KIND_WALL_COLORS[entry.kind] || KIND_WALL_COLORS.default;
  return list[hashString(entry.id) % list.length];
}

function buildExtrudedFootprint(entry) {
  const pts = entry.sceneRing.slice(0, -1);
  const shape = sceneShapeFrom(pts);
  const h = Math.max(0.45, entry.heightScene);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  let wallColor = wallColorFor(entry) || entry.props.color || facadeList[hashString(entry.id) % facadeList.length];
  let wallMat, roofMat;
  if (entry.kind === 'library') { wallMat = mat('#5f8792', .32, .12); roofMat = mat('#c9d3d2', .62, .05); }
  else if (entry.kind === 'culture') { wallMat = mat('#d8c9b6', .8); roofMat = mat('#5d5248', .84); }
  else if (entry.kind === 'gate') { wallMat = mat('#d8c7a7', .82); roofMat = mat('#8b6d57', .82); }
  else { wallMat = mat(wallColor, .82); roofMat = mat('#e3ded1', .84); }
  const mesh = new THREE.Mesh(geo, [roofMat, wallMat]);
  mesh.position.y = 0.03;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.landmarkId = entry.id;
  world.add(mesh);
  pickables.push(mesh);
  if (entry.kind !== 'gate') {
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 40),
      new THREE.LineBasicMaterial({ color: '#65736f', transparent: true, opacity: 0.26 })
    );
    mesh.add(edges);
  }

  // 图书馆：屋面加一圈浅色压顶，强化高层塔楼轮廓（体量仍来自 footprint）
  if (entry.kind === 'library' && h > 10) {
    const crown = new THREE.Mesh(new THREE.ShapeGeometry(sceneShapeFrom(scalePolygon(pts, 0.84))), mat('#e9e4d6', .7));
    crown.rotation.x = -Math.PI / 2;
    crown.position.set(0, 0.03 + h + 0.06, 0);
    crown.castShadow = true;
    world.add(crown);
  }
  return mesh;
}

function buildFlatFootprint(entry) {
  if (entry.props.surface === 'track') {
    const outer = scenePolygon(entry.sceneRing, mat('#b56d58', .9), 0.045);
    outer.userData.landmarkId = entry.id;
    pickables.push(outer);
    scenePolygon(scalePolygon(entry.sceneRing, 0.64), mat('#5f8d69', .9), 0.06);
    // 跑道中线示意
    const ring = [...entry.sceneRing, entry.sceneRing[0]];
    const linePts = ring.map(([x, z]) => new THREE.Vector3(x, 0.075, z));
    const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
    world.add(new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: '#e4e9d9', transparent: true, opacity: .65 })));
    return outer;
  }
  const mesh = scenePolygon(entry.sceneRing, mat(entry.props.color || '#d9cfb8', .9), 0.045);
  mesh.userData.landmarkId = entry.id;
  pickables.push(mesh);
  return mesh;
}

function registerLandmark(entry) {
  const [x, z] = entry.centroidScene;
  const label = entry.props.label_visible_in_3d
    ? addLabelAt(entry.name, x, z, (entry.isFlat ? 3.6 : entry.heightScene + 2.4))
    : null;
  const item = {
    id: entry.id,
    name: entry.name,
    x, z,
    h: entry.heightScene,
    heightMeters: entry.heightMeters,
    desc: entry.props.description || '',
    kind: entry.kind,
    label,
    entry,
  };
  landmarks.push(item);
  landmarkById.set(entry.id, item);
  return item;
}

for (const entry of campusData.footprints) {
  if (entry.isFlat) buildFlatFootprint(entry);
  else buildExtrudedFootprint(entry);
  registerLandmark(entry);
}

// 湖区 / 桥梁文字地标（来自同一 2026 仿射的 context landmarkOverlays）
for (const ov of campusData.contextScene.landmarkOverlays) {
  const [x, z] = ov.scenePoint;
  if (ov.kind === 'water') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.9, .08, 8, 32), mat('#d9b77c'));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, .22, z); world.add(ring);
  }
  const label = addLabelAt(ov.name, x, z, ov.kind === 'water' ? 4.4 : 4.0);
  const item = { id: ov.id, name: ov.name, x, z, h: 0, heightMeters: 0, desc: ov.description || '', kind: ov.kind, label, entry: null };
  landmarks.push(item);
  landmarkById.set(ov.id, item);
}

// --- 树木：确定性分布在已配准的绿地多边形内，且避开建筑 footprint ---
function seededRandom(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
(function scatterTrees() {
  const rnd = seededRandom(20261219);
  const solidRings = campusData.footprints.filter((f) => !f.isFlat && f.heightMeters >= 8).map((f) => f.sceneRing);
  const waterRings = campusData.contextScene.water.map((w) => w.scenePoints);
  let planted = 0;
  const MAX_TREES = 110;
  for (const green of campusData.contextScene.greens) {
    const pts = green.scenePoints;
    const xs = pts.map((p) => p[0]); const zs = pts.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const step = 3.4;
    for (let gx = minX + 1; gx < maxX - 1; gx += step) {
      for (let gz = minZ + 1; gz < maxZ - 1; gz += step) {
        if (planted >= MAX_TREES) return;
        const x = gx + (rnd() - .5) * step * .7;
        const z = gz + (rnd() - .5) * step * .7;
        if (!pointInPolygon(x, z, pts)) continue;
        if (waterRings.some((w) => pointInPolygon(x, z, w))) continue;
        if (solidRings.some((r) => pointInPolygon(x, z, r))) continue;
        addTreeAt(x, z, .52 + rnd() * .42);
        planted += 1;
      }
    }
  }
})();




const list=document.querySelector('#landmarkList');
// 地标列表：全部具名建筑/场地（排除只以楼号命名的普通宿舍楼，避免列表过长），保持配准数据顺序。
const NUMBERED_DORM_RE=/^(西?\d+栋)$/;
const unique=[...new Map(landmarks.map(x=>[x.name,x])).values()].filter(item=>!NUMBERED_DORM_RE.test(item.name));
unique.forEach((item,index)=>{
  const button=document.createElement('button');button.className='landmark-item'+(index===0?' selected':'');
  button.innerHTML=`<span class="landmark-index">${String(index+1).padStart(2,'0')}</span><span class="landmark-name">${item.name}</span><span class="landmark-arrow">↗</span>`;
  button.addEventListener('click',()=>focusLandmark(item,button));list.appendChild(button);
});
document.querySelector('#landmarkTabCount').textContent=String(unique.length);
// 聚焦时的相机取景：从校园外侧斜向看向目标建筑，避免相机落到邻近建筑/标签上；
// 高楼按高度拉远并抬高目标点，保证屋顶上的 POI 标记可见。
function frameSceneTarget(x,z,height=0){
  const extra=Math.max(0,height-10);
  const dist=34+extra*0.95+Math.min(height,10)*0.5;
  // 相机始终放在目标南侧（+Z）偏东一点回望，保持“屏幕上为北”的地图方向，避免俯视时方向感丢失。
  // 注视点略低于建筑中心，让体块与屋顶 POI 标记落在信息卡上方可见区域。
  const ux=0.55,uz=0.83;
  controls.target.set(x,1.5+height*.35,z);
  camera.position.set(x+ux*dist,18+height*.75+extra*.7,z+uz*dist);
}
function focusLandmark(item,button){
  document.querySelectorAll('.landmark-item').forEach(x=>x.classList.remove('selected'));button?.classList.add('selected');
  frameSceneTarget(item.x,item.z,item.h||0);
  const props=item.entry?.props;
  const meta=[];
  if(props){
    meta.push(`V2 FOOTPRINT · ${String(props.confidence||'medium').toUpperCase()} CONF.`);
    if(props.pending_confirmation) meta.push('待确认 · PENDING');
    meta.push(props.height_m?`H≈${props.height_m} m (EST.)`:'FLAT');
  }else{
    meta.push('MAP CONTEXT · 2026 HANDDRAWN');
  }
  document.querySelector('#detailKicker').textContent='CAMPUS LANDMARK · V2 RECONCILED FOOTPRINT';
  document.querySelector('#detailTitle').textContent=item.name;
  document.querySelector('#detailDesc').textContent=item.desc||'校园具名地标';
  document.querySelector('#detailMeta').textContent=meta.join(' · ');
  document.querySelector('#detailCard').classList.add('visible');
  clearPoiSelection();
}
document.querySelector('#detailClose').onclick=()=>document.querySelector('#detailCard').classList.remove('visible');
document.querySelector('#overviewBtn').onclick=()=>{const ov=OVERVIEW_CAMERA();camera.position.set(ov.x,ov.y,ov.z);controls.target.set(0,0,0);controls.maxPolarAngle=Math.PI*.47;document.querySelector('#detailCard').classList.remove('visible');document.querySelectorAll('.landmark-item').forEach(x=>x.classList.remove('selected'));clearPoiSelection();};

const presets={
 day:{bg:'#b9d1d9',fog:'#b9d1d9',hemi:2,sun:3.2,exposure:1.18},
 sunset:{bg:'#d5a88d',fog:'#d5a88d',hemi:1.25,sun:2.2,exposure:1.05},
 night:{bg:'#101c2d',fog:'#101c2d',hemi:.38,sun:.48,exposure:.82}
};
document.querySelectorAll('[data-time]').forEach(btn=>btn.addEventListener('click',()=>{
 document.querySelectorAll('[data-time]').forEach(b=>b.classList.remove('active'));btn.classList.add('active');
 const p=presets[btn.dataset.time];scene.background.set(p.bg);scene.fog.color.set(p.fog);hemi.intensity=p.hemi;sun.intensity=p.sun;renderer.toneMappingExposure=p.exposure;
 world.traverse(o=>{if(o.isMesh&&o.material?.emissive){o.material.emissive.set(btn.dataset.time==='night'?'#14243a':'#000000');}});
}));
document.querySelectorAll('[data-view]').forEach(btn=>btn.addEventListener('click',()=>{
 if(btn.dataset.view==='aerial'){const ov=OVERVIEW_CAMERA();camera.position.set(ov.x,ov.y,ov.z);controls.target.set(0,0,0);controls.maxPolarAngle=Math.PI*.47;}
 else{camera.position.set(-42,12,58);controls.target.set(-6,2,0);controls.maxPolarAngle=Math.PI*.49;}
}));
document.querySelector('#labelsToggle').onchange=e=>labelLayer.visible=e.target.checked;
document.querySelector('#roadsToggle').onchange=e=>roadLayer.visible=e.target.checked;
document.querySelector('#treesToggle').onchange=e=>treeLayer.visible=e.target.checked;

const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2();

// ===========================================================================
// 高德 POI 图层：运行时通过 AMap JS API 拉取，坐标经 GCJ-02 → WGS84 → 米制局部坐标
// → 等比北向近似映射到场景。数据仅作参考，无轮廓/高度，位置为近似配准。
// ===========================================================================
const poiToggle = document.querySelector('#poiToggle');
const nearbyToggle = document.querySelector('#nearbyToggle');
const poiLabelsToggle = document.querySelector('#poiLabelsToggle');
const tabLandmarks = document.querySelector('#tabLandmarks');
const tabPois = document.querySelector('#tabPois');
const landmarkListEl = document.querySelector('#landmarkList');
const poiPanelEl = document.querySelector('#poiPanel');
const poiStatusEl = document.querySelector('#poiStatus');
const poiFiltersEl = document.querySelector('#poiFilters');
const poiListEl = document.querySelector('#poiList');
const poiFitNoteEl = document.querySelector('#poiFitNote');
const poiSearchEl = document.querySelector('#poiSearch');
const poiTabCountEl = document.querySelector('#poiTabCount');
const poiLabelsEl = document.querySelector('#poiLabels');
const poiTooltipEl = document.querySelector('#poiTooltip');
const detailCardEl = document.querySelector('#detailCard');
const detailKickerEl = document.querySelector('#detailKicker');
const detailTitleEl = document.querySelector('#detailTitle');
const detailDescEl = document.querySelector('#detailDesc');
const detailMetaEl = document.querySelector('#detailMeta');
const canvasEl = renderer.domElement;
const registrationReport = campusData.stats;

const poiState = {
  tab: 'landmarks',
  items: [],
  counts: { all: 0 },
  excludedCount: 0,
  activeCategory: 'all',
  query: '',
  selectedId: null,
  masterOn: true,
  nearbyOn: false,
  labelsOn: true,
  loading: false,
  error: null,
  statusText: '正在加载高德 POI…',
};

// --- Three.js 标记层（每类一个 InstancedMesh 组：地面圆环 + 细柱 + 发光点） ---
const poiLayer = new THREE.Group();
poiLayer.name = 'amap-poi-layer';
world.add(poiLayer);
const POI_HEAD_Y = 3.0;
const POI_STEM_Y = 1.45;
const poiHeadGeo = new THREE.SphereGeometry(0.5, 10, 8);
const poiStemGeo = new THREE.CylinderGeometry(0.075, 0.075, 2.5, 5);
const poiDiscGeo = new THREE.RingGeometry(0.52, 0.86, 20);
poiDiscGeo.rotateX(-Math.PI / 2);
const poiMaterials = {};
for (const cat of POI_CATEGORIES) {
  const color = new THREE.Color(cat.color);
  poiMaterials[cat.id] = {
    head: new THREE.MeshBasicMaterial({ color, toneMapped: false }),
    stem: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.68, depthWrite: false, toneMapped: false }),
    disc: new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
  };
}
const selectionRing = new THREE.Mesh(
  new THREE.RingGeometry(0.95, 1.22, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: '#fff1c9', transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
);
selectionRing.position.y = 0.26;
selectionRing.visible = false;
poiLayer.add(selectionRing);

let poiCategoryGroups = new Map();
const poiDummy = new THREE.Object3D();

function disposePoiMarkers() {
  for (const { group, head, stem, disc } of poiCategoryGroups.values()) {
    poiLayer.remove(group);
    head.dispose();
    stem.dispose();
    disc.dispose();
  }
  poiCategoryGroups = new Map();
}

function rebuildPoiMarkers() {
  disposePoiMarkers();
  const byCategory = new Map(POI_CATEGORIES.map((c) => [c.id, []]));
  for (const item of poiState.items) byCategory.get(item.category)?.push(item);
  for (const cat of POI_CATEGORIES) {
    const items = byCategory.get(cat.id);
    if (!items.length) continue;
    const group = new THREE.Group();
    const n = items.length;
    const head = new THREE.InstancedMesh(poiHeadGeo, poiMaterials[cat.id].head, n);
    const stem = new THREE.InstancedMesh(poiStemGeo, poiMaterials[cat.id].stem, n);
    const disc = new THREE.InstancedMesh(poiDiscGeo, poiMaterials[cat.id].disc, n);
    for (let i = 0; i < n; i++) {
      const item = items[i];
      // 名称匹配到手绘地图建筑的 POI：标记放在该建筑屋顶上方（item.y = 屋顶高度）；
      // 其余 POI 的 item.y 为 0，仍落在地面。
      const baseY = item.y || 0;
      poiDummy.position.set(item.x, baseY + POI_HEAD_Y, item.z);
      poiDummy.updateMatrix();
      head.setMatrixAt(i, poiDummy.matrix);
      poiDummy.position.set(item.x, baseY + POI_STEM_Y, item.z);
      poiDummy.updateMatrix();
      stem.setMatrixAt(i, poiDummy.matrix);
      poiDummy.position.set(item.x, baseY + 0.07, item.z);
      poiDummy.updateMatrix();
      disc.setMatrixAt(i, poiDummy.matrix);
    }
    head.instanceMatrix.needsUpdate = true;
    stem.instanceMatrix.needsUpdate = true;
    disc.instanceMatrix.needsUpdate = true;
    head.computeBoundingSphere();
    stem.computeBoundingSphere();
    disc.computeBoundingSphere();
    head.userData.pois = items;
    stem.userData.pois = items;
    group.add(disc, stem, head);
    poiLayer.add(group);
    poiCategoryGroups.set(cat.id, { group, head, stem, disc, items });
  }
  updatePoiVisibility();
}

function getSelectedPoi() {
  if (!poiState.selectedId) return null;
  return poiState.items.find((i) => i.id === poiState.selectedId) || null;
}

function updatePoiVisibility() {
  for (const [id, { group }] of poiCategoryGroups) {
    group.visible = poiState.masterOn && (id !== 'nearby' || poiState.nearbyOn);
  }
  const sel = getSelectedPoi();
  selectionRing.visible = Boolean(sel && poiState.masterOn && (sel.category !== 'nearby' || poiState.nearbyOn));
  poiLabelsEl.style.display = poiState.masterOn && poiState.labelsOn ? '' : 'none';
  if (!poiState.masterOn) hidePoiTooltip();
}

// --- 场景内 DOM 名称标签（仅校园设施类；带简单的重叠避让） ---
const PROMINENT_POI_RE = /图书馆|天工体育场|综合实训中心|创新楼|少数民族活动中心|天工剧院|校医院|博雅广场|第一食堂|第二食堂|第三食堂|第五食堂|赣江体育场|东北体育场|天工蓝学习中心|博物馆|29号楼|学生公寓|教师公寓|信息与人工智能学院|教育学院/;
const POI_LABEL_PRIORITY = { academic: 0, dining: 1, sports: 2, culture: 3, service: 4, nearby: 5 };
let poiLabelEntries = [];

function buildPoiLabels() {
  poiLabelsEl.textContent = '';
  poiLabelEntries = [];
  const campusItems = poiState.items.filter((item) => CATEGORY_BY_ID[item.category].campus);
  campusItems.sort((a, b) => {
    const pa = PROMINENT_POI_RE.test(a.name) ? 0 : 1;
    const pb = PROMINENT_POI_RE.test(b.name) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const ca = POI_LABEL_PRIORITY[a.category];
    const cb = POI_LABEL_PRIORITY[b.category];
    if (ca !== cb) return ca - cb;
    return a.shortName.length - b.shortName.length;
  });
  for (const item of campusItems) {
    const cat = CATEGORY_BY_ID[item.category];
    const el = document.createElement('div');
    el.className = 'poi-map-label';
    el.style.setProperty('--c', cat.color);
    el.dataset.id = item.id;
    const dot = document.createElement('i');
    const text = document.createElement('span');
    text.textContent = item.shortName;
    el.append(dot, text);
    poiLabelsEl.appendChild(el);
    const width = [...item.shortName].reduce((w, ch) => w + (ch.charCodeAt(0) > 255 ? 11 : 6.2), 0) + 26;
    poiLabelEntries.push({ item, el, width });
  }
}

const poiProjectVec = new THREE.Vector3();
const poiPlacedBoxes = [];
const poiBlockEls = [document.querySelector('.topbar'), document.querySelector('.left-panel'), document.querySelector('.right-panel')];
function getPoiBlockRects() {
  const rects = [];
  for (const el of poiBlockEls) {
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width && r.height) rects.push({ x0: r.left - 6, x1: r.right + 6, y0: r.top - 6, y1: r.bottom + 6 });
  }
  if (detailCardEl.classList.contains('visible')) {
    const r = detailCardEl.getBoundingClientRect();
    if (r.width && r.height) rects.push({ x0: r.left - 6, x1: r.right + 6, y0: r.top - 6, y1: r.bottom + 6 });
  }
  return rects;
}
function updatePoiLabels() {
  if (!poiState.masterOn || !poiState.labelsOn || !poiLabelEntries.length) return;
  const W = innerWidth;
  const H = innerHeight;
  poiPlacedBoxes.length = 0;
  const blockRects = getPoiBlockRects();
  const selectedEntry = poiState.selectedId ? poiLabelEntries.find((e) => e.item.id === poiState.selectedId) : null;
  const place = (entry) => {
    const { item, el, width } = entry;
    poiProjectVec.set(item.x, (item.y || 0) + 4.1, item.z).project(camera);
    if (poiProjectVec.z > 1 || poiProjectVec.z < -1) {
      el.style.display = 'none';
      return;
    }
    const px = (poiProjectVec.x * 0.5 + 0.5) * W;
    const py = (-poiProjectVec.y * 0.5 + 0.5) * H;
    if (px < -30 || px > W + 30 || py < 20 || py > H + 10) {
      el.style.display = 'none';
      return;
    }
    const x0 = px - width / 2;
    const x1 = px + width / 2;
    const y0 = py - 26;
    const y1 = py - 2;
    for (const b of blockRects) {
      if (x0 < b.x1 && x1 > b.x0 && y0 < b.y1 && y1 > b.y0) {
        el.style.display = 'none';
        return;
      }
    }
    for (const b of poiPlacedBoxes) {
      if (x0 < b.x1 + 5 && x1 > b.x0 - 5 && y0 < b.y1 + 3 && y1 > b.y0 - 3) {
        el.style.display = 'none';
        return;
      }
    }
    poiPlacedBoxes.push({ x0, x1, y0, y1 });
    el.style.display = 'inline-flex';
    el.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`;
    el.classList.toggle('selected', item.id === poiState.selectedId);
  };
  if (selectedEntry) place(selectedEntry);
  for (const entry of poiLabelEntries) {
    if (entry !== selectedEntry) place(entry);
  }
}

// --- 悬浮提示与拾取 ---
function matchConfidenceLabel(building) {
  if (!building) return '';
  if (building.matchType === 'speculative-alias' || building.confidence === 'low') return '推测别名 · 低置信';
  if (building.matchType === 'exact' || building.matchType === 'name') return '名称匹配';
  return '名称别名匹配';
}
let poiTooltipVisible = false;
function showPoiTooltip(item, clientX, clientY) {
  const cat = CATEGORY_BY_ID[item.category];
  poiTooltipEl.textContent = '';
  const strong = document.createElement('b');
  strong.textContent = item.name;
  const small = document.createElement('span');
  small.textContent = item.building
    ? `${cat.label} · 对应「${item.building.name}」（${matchConfidenceLabel(item.building)}）· 点击查看`
    : `${cat.label} · 坐标直接投影 · 点击查看信息`;
  poiTooltipEl.append(strong, small);
  if (!poiTooltipVisible) {
    poiTooltipEl.classList.add('visible');
    poiTooltipVisible = true;
  }
  const tw = 250;
  const th = 56;
  let tx = clientX + 16;
  let ty = clientY + 16;
  if (tx + tw > innerWidth - 8) tx = clientX - tw - 8;
  if (ty + th > innerHeight - 8) ty = clientY - th - 8;
  poiTooltipEl.style.transform = `translate3d(${Math.max(8, tx).toFixed(0)}px, ${Math.max(8, ty).toFixed(0)}px, 0)`;
}
function hidePoiTooltip() {
  if (!poiTooltipVisible) return;
  poiTooltipEl.classList.remove('visible');
  poiTooltipVisible = false;
  if (canvasEl.style.cursor === 'pointer') canvasEl.style.cursor = '';
}
function getPoiPick(clientX, clientY) {
  if (!poiState.masterOn || !poiCategoryGroups.size) return null;
  const r = canvasEl.getBoundingClientRect();
  pointer.set(((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1));
  raycaster.setFromCamera(pointer, camera);
  let best = null;
  for (const { group, head, stem } of poiCategoryGroups.values()) {
    if (!group.visible) continue;
    const hits = raycaster.intersectObjects([head, stem], false);
    for (const hit of hits) {
      if (hit.instanceId == null) continue;
      const items = hit.object.userData.pois;
      const item = items && items[hit.instanceId];
      if (!item) continue;
      if (!best || hit.distance < best.distance) best = { item, distance: hit.distance };
    }
  }
  return best;
}

// --- 信息卡、选中与列表联动 ---
function clearPoiSelection() {
  poiState.selectedId = null;
  selectionRing.visible = false;
  poiListEl.querySelectorAll('.poi-item.selected').forEach((b) => b.classList.remove('selected'));
  hidePoiTooltip();
}
function showPoiDetail(item) {
  const cat = CATEGORY_BY_ID[item.category];
  const b = item.building;
  detailKickerEl.textContent = `AMAP POI · 高德数据 · ${cat.label}`;
  detailTitleEl.textContent = item.name;
  const lines = [
    `地址：${item.address || '高德未返回地址'}`,
    `类型：${formatPoiType(item.type)}`,
  ];
  if (b) {
    lines.push(`名称关联：${b.name}（${matchConfidenceLabel(b)}）`);
    if (b.note) lines.push(`说明：${b.note}`);
  } else {
    lines.push('名称关联：未匹配到具名建筑（仅按坐标落位）');
  }
  detailDescEl.textContent = lines.join('\n');
  if (b) {
    const relation = b.insideFootprint
      ? '坐标落在该建筑 footprint 内'
      : `坐标距该建筑轮廓约 ${Math.round(b.distanceMeters)} m`;
    detailMetaEl.textContent = `投影：GCJ-02→WGS84→UTM50→campus-local · ${relation}`;
  } else {
    const nearest = campusData.findNearestSolidFootprint(item.local.x, item.local.y);
    const nearText = nearest && nearest.distanceMeters < 140
      ? ` · 最近具名建筑「${nearest.entry.name}」约 ${Math.round(nearest.distanceMeters)} m`
      : '';
    detailMetaEl.textContent = `投影：GCJ-02→WGS84→UTM50→campus-local${nearText} · 高德数据仅作参考`;
  }
  detailCardEl.classList.add('visible');
}
function selectPoi(item, { focus = false, fromList = false } = {}) {
  if (!item) return;
  poiState.selectedId = item.id;
  if (!poiState.masterOn) {
    poiToggle.checked = true;
    poiState.masterOn = true;
  }
  if (item.category === 'nearby' && !poiState.nearbyOn) {
    nearbyToggle.checked = true;
    poiState.nearbyOn = true;
  }
  selectionRing.position.set(item.x, (item.y || 0) + 0.26, item.z);
  selectionRing.scale.setScalar(1);
  updatePoiVisibility();
  document.querySelectorAll('.landmark-item').forEach((x) => x.classList.remove('selected'));
  if (!fromList) {
    const q = poiState.query.trim().toLowerCase();
    const matches = (candidate) =>
      !q ||
      candidate.name.toLowerCase().includes(q) ||
      candidate.address.toLowerCase().includes(q) ||
      candidate.type.toLowerCase().includes(q);
    let listDirty = false;
    if (poiState.activeCategory !== 'all' && poiState.activeCategory !== item.category) {
      poiState.activeCategory = item.category;
      renderPoiFilters();
      listDirty = true;
    }
    if (!matches(item)) {
      poiState.query = '';
      poiSearchEl.value = '';
      listDirty = true;
    }
    if (listDirty) renderPoiList();
    if (poiState.tab !== 'pois') activateTab('pois');
  }
  let selectedBtn = null;
  poiListEl.querySelectorAll('.poi-item').forEach((b) => {
    const on = b.dataset.id === item.id;
    b.classList.toggle('selected', on);
    if (on) selectedBtn = b;
  });
  if (selectedBtn) selectedBtn.scrollIntoView({ block: 'nearest' });
  showPoiDetail(item);
  hidePoiTooltip();
  if (focus) {
    const entry = item.building ? campusData.footprintById.get(item.building.id) : null;
    const containing = !entry && item.footprintId ? campusData.footprintById.get(item.footprintId) : null;
    if (entry || containing) {
      const target = entry || containing;
      frameSceneTarget(target.centroidScene[0], target.centroidScene[1], target.heightScene);
    } else {
      frameSceneTarget(item.x, item.z, item.y || 0);
    }
  }
}

function activateTab(tab) {
  poiState.tab = tab;
  const isPois = tab === 'pois';
  tabLandmarks.classList.toggle('active', !isPois);
  tabPois.classList.toggle('active', isPois);
  tabLandmarks.setAttribute('aria-selected', String(!isPois));
  tabPois.setAttribute('aria-selected', String(isPois));
  landmarkListEl.hidden = isPois;
  poiPanelEl.hidden = !isPois;
}
tabLandmarks.addEventListener('click', () => activateTab('landmarks'));
tabPois.addEventListener('click', () => activateTab('pois'));

// --- 面板渲染 ---
function renderPoiStatus() {
  poiStatusEl.textContent = '';
  poiStatusEl.classList.toggle('error', Boolean(poiState.error));
  if (poiState.loading) {
    const spinner = document.createElement('span');
    spinner.className = 'poi-spinner';
    poiStatusEl.appendChild(spinner);
  }
  const text = document.createElement('span');
  text.className = 'poi-status-text';
  text.textContent = poiState.statusText;
  poiStatusEl.appendChild(text);
  if (poiState.error && !poiState.loading && poiState.error !== 'NO_KEY') {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'poi-retry';
    retry.textContent = '重试';
    retry.addEventListener('click', () => startPoiLoading());
    poiStatusEl.appendChild(retry);
  }
}

function renderPoiFilters() {
  poiFiltersEl.textContent = '';
  const chips = [
    { id: 'all', label: '全部', color: '#d2b77f', count: poiState.counts.all || 0 },
    ...POI_CATEGORIES.map((c) => ({ id: c.id, label: c.label, color: c.color, count: poiState.counts[c.id] || 0 })),
  ];
  for (const chip of chips) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'poi-chip' + (poiState.activeCategory === chip.id ? ' active' : '');
    btn.dataset.cat = chip.id;
    const dot = document.createElement('i');
    dot.style.background = chip.color;
    const label = document.createElement('span');
    label.textContent = chip.label;
    const count = document.createElement('em');
    count.textContent = String(chip.count);
    btn.append(dot, label, count);
    btn.addEventListener('click', () => {
      poiState.activeCategory = chip.id;
      if (chip.id === 'nearby' && !poiState.nearbyOn) {
        nearbyToggle.checked = true;
        poiState.nearbyOn = true;
        updatePoiVisibility();
      }
      renderPoiFilters();
      renderPoiList();
    });
    poiFiltersEl.appendChild(btn);
  }
}

function getVisiblePoiItems() {
  const q = poiState.query.trim().toLowerCase();
  return poiState.items.filter((item) => {
    if (poiState.activeCategory !== 'all' && item.category !== poiState.activeCategory) return false;
    if (!q) return true;
    return (
      item.name.toLowerCase().includes(q) ||
      item.address.toLowerCase().includes(q) ||
      item.type.toLowerCase().includes(q)
    );
  });
}

function renderPoiList() {
  const items = getVisiblePoiItems();
  poiListEl.textContent = '';
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'poi-empty';
    empty.textContent = poiState.items.length ? '没有匹配的 POI' : poiState.error ? '暂无高德 POI 数据' : '正在等待高德数据…';
    poiListEl.appendChild(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const item of items) {
    const cat = CATEGORY_BY_ID[item.category];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'poi-item' + (item.id === poiState.selectedId ? ' selected' : '');
    btn.dataset.id = item.id;
    btn.style.setProperty('--c', cat.color);
    const dot = document.createElement('i');
    dot.className = 'poi-dot';
    const main = document.createElement('span');
    main.className = 'poi-item-main';
    const nameEl = document.createElement('b');
    nameEl.textContent = item.name;
    const subEl = document.createElement('small');
    const matchText = item.building
      ? `对应 ${item.building.name}${item.building.confidenceLow ? '（低置信）' : ''}`
      : '';
    subEl.textContent = `${cat.label}${matchText ? ' · ' + matchText : ''}${item.address ? ' · ' + item.address : ''}`;
    main.append(nameEl, subEl);
    const approx = document.createElement('span');
    const weak = Boolean(item.building && item.building.confidenceLow);
    approx.className = 'poi-item-approx' + (item.building && !weak ? ' aligned' : '');
    approx.textContent = item.building ? (weak ? '◌' : '◎') : '·';
    approx.title = item.building
      ? `名称关联：${item.building.name}（${matchConfidenceLabel(item.building)}）${item.building.insideFootprint ? '；坐标落在轮廓内' : `；距轮廓约 ${Math.round(item.building.distanceMeters)} m`}`
      : '坐标直接投影（未匹配到具名建筑）';
    btn.append(dot, main, approx);
    btn.addEventListener('click', () => selectPoi(item, { focus: true, fromList: true }));
    frag.appendChild(btn);
  }
  poiListEl.appendChild(frag);
}

function renderPoiFitNote() {
  const reg = registrationReport.registration2026;
  const diag = reg.diagnostics;
  const chk = reg.checkpoints || [];
  const cross = registrationReport.crossCheck.summary;
  const matched = poiState.items.filter((i) => i.building).length;
  const onFootprint = poiState.items.filter((i) => i.building && i.building.insideFootprint).length;
  const total = poiState.items.length;
  const chkText = chk.map((c) => `${c.name} ${c.residual_m.euclidean.toFixed(0)} m`).join(' / ');
  const matchPart = total
    ? `名称匹配 ${matched} 个，其中 ${onFootprint} 个 POI 坐标落在对应 footprint 内；其余仅按坐标直接投影。`
    : '高德 POI 与建筑共用同一配准坐标系，名称匹配只用于信息卡关联。';
  poiFitNoteEl.textContent = `配准：2026 手绘底图 ${diag.controlPointCount} 控制点仿射 RMSE ${diag.rmseMeters.toFixed(1)} m；独立检查点 ${chkText}；与 2024 图同名点 RMS 差 ${cross.rmsDifferenceMeters.toFixed(1)} m。${matchPart}`;
}

function setPoiControlsEnabled(enabled) {
  poiToggle.disabled = !enabled;
  nearbyToggle.disabled = !enabled;
  poiLabelsToggle.disabled = !enabled;
  poiToggle.closest('.poi-master')?.classList.toggle('disabled', !enabled);
  if (!enabled) {
    poiState.masterOn = false;
    poiToggle.checked = false;
    updatePoiVisibility();
  }
}

function applyRawPois(raw) {
  const { items, counts, excludedCount } = preparePois(raw, campusData);
  poiState.items = items;
  poiState.counts = counts;
  poiState.excludedCount = excludedCount;
  poiTabCountEl.textContent = String(counts.all || 0);
  if (poiState.selectedId && !items.some((i) => i.id === poiState.selectedId)) clearPoiSelection();
  rebuildPoiMarkers();
  buildPoiLabels();
  renderPoiFilters();
  renderPoiList();
  renderPoiFitNote();
  renderPoiStatus();
}

function describeAmapError(err) {
  switch (err && err.code) {
    case 'NO_AMAP_KEY':
      return '未配置高德 key：请在仓库根目录 .env.local 写入 VITE_AMAP_KEY 与 VITE_AMAP_SECURITY_CODE 后重启 dev server。';
    case 'SCRIPT_ERROR':
      return '高德 JS API 脚本加载失败（请检查网络或 key 的域名白名单）。';
    case 'TIMEOUT':
      return '高德 JS API 加载超时（请检查网络）。';
    case 'NO_PLUGIN':
      return '高德 JS API 已加载，但 PlaceSearch 插件不可用。';
    default:
      return `高德 JS API 加载失败：${(err && err.message) || err}`;
  }
}

async function startPoiLoading() {
  if (poiState.loading) return;
  poiState.error = null;
  poiState.loading = true;
  poiState.statusText = '正在加载高德 POI…';
  poiToggle.checked = true;
  poiState.masterOn = true;
  setPoiControlsEnabled(true);
  renderPoiStatus();
  renderPoiList();
  if (!isAmapConfigured()) {
    poiState.loading = false;
    poiState.error = 'NO_KEY';
    poiState.statusText = describeAmapError({ code: 'NO_AMAP_KEY' });
    setPoiControlsEnabled(false);
    renderPoiStatus();
    return;
  }
  try {
    const result = await fetchCampusPois({
      onProgress: ({ phase, fetched }) => {
        poiState.statusText = `${phase === 'facilities' ? '正在拉取校园设施 POI' : '正在拉取周边商户 POI'}… 已获取 ${fetched} 条`;
        renderPoiStatus();
      },
      onUpdate: (raw, meta) => {
        applyRawPois(raw);
        poiState.statusText = `正在拉取高德 POI… 已获取 ${raw.length} 条（${meta.phase === 'facilities' ? '校园设施' : '周边商户'}）`;
        renderPoiStatus();
      },
    });
    poiState.loading = false;
    applyRawPois(result.pois);
    const failed = result.failures.length;
    const total = poiState.items.length;
    if (!total) {
      poiState.error = failed ? 'FETCH_FAILED' : 'EMPTY';
      poiState.statusText = failed
        ? `高德 POI 拉取失败：${result.failures[0].status}${result.failures[0].info ? `（${result.failures[0].info}）` : ''}`
        : '高德未返回可用 POI';
      setPoiControlsEnabled(false);
    } else {
      poiState.statusText = `已加载 ${total} 个 POI · 已过滤 ${poiState.excludedCount} 条南昌医学院相关${failed ? ` · ${failed} 个请求失败` : ''}`;
    }
    renderPoiStatus();
  } catch (err) {
    poiState.loading = false;
    poiState.error = (err && err.code) || 'LOAD_FAILED';
    poiState.statusText = describeAmapError(err);
    setPoiControlsEnabled(false);
    renderPoiStatus();
    renderPoiList();
  }
}

poiToggle.addEventListener('change', (e) => {
  poiState.masterOn = e.target.checked;
  updatePoiVisibility();
});
nearbyToggle.addEventListener('change', (e) => {
  poiState.nearbyOn = e.target.checked;
  updatePoiVisibility();
});
poiLabelsToggle.addEventListener('change', (e) => {
  poiState.labelsOn = e.target.checked;
  updatePoiVisibility();
});
poiSearchEl.addEventListener('input', () => {
  poiState.query = poiSearchEl.value;
  renderPoiList();
});

let pointerMoveDirty = false;
let pointerMoveX = 0;
let pointerMoveY = 0;

canvasEl.addEventListener('pointerdown', (e) => {
  if (e.button != null && e.button !== 0) return;
  const poiHit = getPoiPick(e.clientX, e.clientY);
  const r = canvasEl.getBoundingClientRect();
  pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
  raycaster.setFromCamera(pointer, camera);
  const landmarkHit = raycaster.intersectObjects(pickables, false)[0];
  if (poiHit && (!landmarkHit || poiHit.distance <= landmarkHit.distance)) {
    selectPoi(poiHit.item, { focus: false });
    return;
  }
  const hitId = landmarkHit?.object.userData.landmarkId;
  if (hitId) {
    const item = landmarkById.get(hitId);
    if (item) {
      const b = [...list.children].find((x) => x.querySelector('.landmark-name')?.textContent === item.name);
      focusLandmark(item, b);
    }
  }
});
canvasEl.addEventListener('pointermove', (e) => {
  if (e.buttons) {
    pointerMoveDirty = false;
    hidePoiTooltip();
    return;
  }
  pointerMoveX = e.clientX;
  pointerMoveY = e.clientY;
  pointerMoveDirty = true;
});
canvasEl.addEventListener('pointerleave', () => {
  pointerMoveDirty = false;
  hidePoiTooltip();
});
canvasEl.addEventListener('wheel', hidePoiTooltip, { passive: true });
controls.addEventListener('start', () => {
  pointerMoveDirty = false;
  hidePoiTooltip();
});

let resizeTimer;
addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
function animate(){
  requestAnimationFrame(animate);
  controls.update();
  if (selectionRing.visible) {
    const s = 1 + 0.14 * Math.sin(performance.now() / 320);
    selectionRing.scale.setScalar(s);
  }
  if (pointerMoveDirty) {
    pointerMoveDirty = false;
    const hit = getPoiPick(pointerMoveX, pointerMoveY);
    if (hit) {
      showPoiTooltip(hit.item, pointerMoveX, pointerMoveY);
      canvasEl.style.cursor = 'pointer';
    } else {
      hidePoiTooltip();
    }
  }
  updatePoiLabels();
  renderer.render(scene,camera);
}
renderPoiFitNote();
renderPoiStatus();
renderPoiFilters();
renderPoiList();
startPoiLoading();
animate();
setTimeout(()=>document.querySelector('#loading').classList.add('hidden'),850);
