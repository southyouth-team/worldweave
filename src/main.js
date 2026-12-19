import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import './style.css';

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
      <div class="section-label">校园地标 <span>LANDMARKS</span></div>
      <nav class="landmark-list" id="landmarkList"></nav>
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
      </div>
      <div class="right-note"><span class="note-mark">i</span><p>校园空间为基于公开导览资料构建的演示级场景，非测绘级数字孪生。</p></div>
    </aside>

    <div class="bottom-hud">
      <div class="hud-left"><span class="compass">N</span><span>校园空间探索</span><span class="hud-sep"></span><small>DRAG TO ORBIT · SCROLL TO ZOOM</small></div>
      <div class="hud-right"><span class="scale-line"></span><span>3D WORLD / 01</span></div>
    </div>

    <div class="detail-card" id="detailCard">
      <button class="detail-close" id="detailClose">×</button>
      <div class="detail-kicker">CAMPUS LANDMARK</div>
      <h2 id="detailTitle">图书馆</h2>
      <p id="detailDesc">校园文化与学习空间</p>
      <div class="detail-coord" id="detailMeta">LANDMARK · NANCHANG CAMPUS</div>
    </div>

    <div class="loading" id="loading"><div class="loader-ring"></div><span>正在构建校园空间</span><small>WORLDWEAVE · THREE DIMENSIONAL WORLD</small></div>
    <div class="toast" id="toast"></div>
  </div>
`;

const host = document.querySelector('#scene');
const scene = new THREE.Scene();
scene.background = new THREE.Color('#b9d1d9');
scene.fog = new THREE.Fog('#b9d1d9', 95, 220);
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.1, 600);
camera.position.set(0, 150, 12);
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
controls.minDistance = 22;
controls.maxDistance = 145;
controls.target.set(0, 0, 0);
controls.maxDistance = 220;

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

// Coordinate system traced from the 2026 campus plan published with the university's
// freshman guide. Source image bounds are approximately x=145..850, y=28..480.
// This is a visual-plan trace, not a georeferenced survey.
const mp=(px,py)=>[(px-500)/4.2,-(py-255)/4.2];
const shapeFrom=(points)=>{const s=new THREE.Shape();points.forEach((p,i)=>{const [x,z]=mp(p[0],p[1]);i?s.lineTo(x,-z):s.moveTo(x,-z);});s.closePath();return s;};
function mapPolygon(points,material,y=.02){
  const mesh=new THREE.Mesh(new THREE.ShapeGeometry(shapeFrom(points)),material);
  mesh.rotation.x=-Math.PI/2;mesh.position.y=y;mesh.receiveShadow=true;world.add(mesh);return mesh;
}
function mapPath(points,width=2.2,material=roadMat,parent=roadLayer){
  const curve=new THREE.CatmullRomCurve3(points.map(([px,py])=>{const [x,z]=mp(px,py);return new THREE.Vector3(x,.08,z);}));
  const mesh=new THREE.Mesh(new THREE.TubeGeometry(curve,Math.max(30,points.length*12),width/2,8,false),material);
  mesh.position.y=.01;parent.add(mesh);return mesh;
}
function mapBox(parent,px,py,wpx,dpx,h,material,rotation=0){
  const [x,z]=mp(px,py),w=wpx/4.2,d=dpx/4.2;
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);
  mesh.position.set(x,h/2,z);mesh.rotation.y=rotation;mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;
}
function addTree(px,py,scale=1){
  const [x,z]=mp(px,py),g=new THREE.Group();g.position.set(x,0,z);g.scale.setScalar(scale);
  const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.11,.17,1.25,7),mat('#765b42'));trunk.position.y=.62;trunk.castShadow=true;g.add(trunk);
  const crown=new THREE.Mesh(new THREE.IcosahedronGeometry(.82,1),mat('#638b62'));
  crown.position.y=1.65;crown.scale.set(1,1.1,.92);crown.castShadow=true;crown.receiveShadow=true;g.add(crown);treeLayer.add(g);
}
function addLabel(title,px,py){
  const [x,z]=mp(px,py),canvas=document.createElement('canvas');canvas.width=512;canvas.height=128;
  const c=canvas.getContext('2d');c.fillStyle='rgba(16,35,39,.88)';c.beginPath();c.roundRect(4,4,504,120,20);c.fill();
  c.fillStyle='#f3f0df';c.font='600 38px "Microsoft YaHei",sans-serif';c.fillText(title,26,78);c.fillStyle='#d2b77f';c.fillRect(27,96,45,4);
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthTest:false}));
  sprite.position.set(x,13,z);sprite.scale.set(12,3,1);labelLayer.add(sprite);return sprite;
}
function addBuilding({name,px,py,w,d,h=12,color,desc='校园建筑',floors=4,kind='academic',label=true,rotation=0}){
  const [x,z]=mp(px,py),ww=w/4.2,dd=d/4.2,g=new THREE.Group();g.position.set(x,0,z);g.rotation.y=rotation;world.add(g);
  const base=new THREE.Mesh(new THREE.BoxGeometry(ww,h,dd),mat(color||facadePalette[Math.floor((px+py)%facadePalette.length)],.76));
  base.position.y=h/2;base.castShadow=true;base.receiveShadow=true;base.userData.landmark=label?name:null;g.add(base);if(label)pickables.push(base);
  const floorHeight=h/Math.max(2,floors);
  for(let f=1;f<floors;f++){const band=new THREE.Mesh(new THREE.BoxGeometry(ww+.08,.12,dd+.08),trimMat);band.position.y=f*floorHeight;g.add(band);}
  const cols=Math.max(2,Math.floor(ww/1.6));
  for(let i=0;i<cols;i++)for(let f=0;f<floors;f++){
    const win=new THREE.Mesh(new THREE.BoxGeometry(.58,Math.min(1.25,floorHeight*.48),.055),glassMat);
    win.position.set(-ww/2+(i+.5)*ww/cols,f*floorHeight+floorHeight*.54,dd/2+.035);g.add(win);
  }
  const roof=new THREE.Mesh(new THREE.BoxGeometry(ww+.22,.32,dd+.22),trimMat);roof.position.y=h+.16;roof.castShadow=true;g.add(roof);
  if(kind==='library'){
    // Reference-led silhouette: a tall glazed reading tower above a broad entrance podium.
    // The official library photo shows a curtain-wall facade with dense vertical bronze fins.
    const towerH=h*.78,towerW=ww*.78,towerD=dd*.78;
    const tower=new THREE.Mesh(new THREE.BoxGeometry(towerW,towerH,towerD),mat('#45636b',.32,.18));
    tower.position.set(0,h*.61,-dd*.035);tower.castShadow=true;g.add(tower);
    const podium=new THREE.Mesh(new THREE.BoxGeometry(ww*1.02,h*.24,dd*1.02),mat('#c9c8bd',.72));
    podium.position.set(0,h*.12,0);podium.castShadow=true;g.add(podium);
    const glazing=new THREE.Mesh(new THREE.BoxGeometry(towerW*.94,towerH*.94,.09),mat('#31515d',.24,.2));
    glazing.position.set(0,h*.61,towerD*.5+.025);g.add(glazing);
    const finMat=mat('#9b7958',.48,.32);
    const finCount=15;
    for(let i=0;i<finCount;i++){
      const fin=new THREE.Mesh(new THREE.BoxGeometry(.095,towerH*.98,.16),finMat);
      fin.position.set(-towerW*.47+(i/(finCount-1))*towerW*.94,h*.61,towerD*.5+.12);
      fin.castShadow=true;g.add(fin);
    }
    const entranceFrame=new THREE.Mesh(new THREE.BoxGeometry(ww*.34,h*.19,.32),mat('#263f49',.3,.18));
    entranceFrame.position.set(0,h*.095,dd*.52);g.add(entranceFrame);
    const canopy=new THREE.Mesh(new THREE.BoxGeometry(ww*.5,.34,dd*.2),mat('#b8a58a',.55,.15));
    canopy.position.set(0,h*.25,dd*.52);canopy.castShadow=true;g.add(canopy);
    const crown=new THREE.Mesh(new THREE.BoxGeometry(towerW*.86,.55,towerD*.82),trimMat);
    crown.position.set(0,h*.61+towerH*.5,0);g.add(crown);
  }
  if(kind==='traditional'){
    const roofShape=new THREE.Mesh(new THREE.ConeGeometry(ww*.68,2.8,4),mat('#65564a'));roofShape.position.y=h+1.5;roofShape.rotation.y=Math.PI/4;g.add(roofShape);
  }
  if(kind==='admin'){
    const accent=new THREE.Mesh(new THREE.BoxGeometry(ww*.13,h+.8,.25),mat('#a94f3e'));accent.position.set(ww*.43,h/2,dd*.51);g.add(accent);
  }
  const item={name,x,z,desc,group:g,label:label?addLabel(name,px,py):null,base,kind};if(label)landmarks.push(item);return item;
}
function addBridge(name,px,py,desc){
  const [x,z]=mp(px,py),g=new THREE.Group();g.position.set(x,0,z);world.add(g);
  const deckMat=mat('#b9aa8d',.78),railMat=mat('#e4ddca',.68),postMat=mat('#8d8069',.82);
  // Segmented deck gives the footbridge a shallow crown rather than a flat marker.
  const segments=9,length=10.5,width=1.65;
  for(let i=0;i<segments;i++){
    const t=i/(segments-1),y=.58+Math.sin(t*Math.PI)*.48;
    const deck=new THREE.Mesh(new THREE.BoxGeometry(length/segments+.08,.24,width),deckMat);
    deck.position.set(-length/2+t*length,y,0);deck.castShadow=true;deck.receiveShadow=true;g.add(deck);
  }
  for(const side of [-1,1]){
    const rail=new THREE.Mesh(new THREE.BoxGeometry(length,.16,.13),railMat);
    rail.position.set(0,1.65,side*width*.48);g.add(rail);
    for(let i=0;i<9;i++){
      const t=i/8,post=new THREE.Mesh(new THREE.BoxGeometry(.13,.92,.13),postMat);
      post.position.set(-length/2+t*length,1.13+Math.sin(t*Math.PI)*.48,side*width*.48);
      post.castShadow=true;g.add(post);
    }
  }
  const item={name,x,z,desc,label:addLabel(name,px,py),group:g,kind:'bridge'};
  landmarks.push(item);return item;
}
function addPOI(name,px,py,desc){
 const [x,z]=mp(px,py),marker=new THREE.Mesh(new THREE.SphereGeometry(.85,18,14),new THREE.MeshStandardMaterial({color:'#dfbd7e',emissive:'#76542a',emissiveIntensity:.4}));
 marker.position.set(x,1.2,z);marker.castShadow=true;marker.userData.landmark=name;world.add(marker);pickables.push(marker);
 const ring=new THREE.Mesh(new THREE.TorusGeometry(1.2,.09,8,32),mat('#d9b77c'));ring.rotation.x=-Math.PI/2;ring.position.set(x,.28,z);world.add(ring);
 const label=addLabel(name,px,py);landmarks.push({name,x,z,desc,label,group:new THREE.Group(),kind:'landscape'});
}

// Campus footprint: rectangular urban campus bounded by surrounding streets.
// The 2026 plan does not support the former "island surrounded by water" treatment.
const sea=new THREE.Mesh(new THREE.PlaneGeometry(250,160),mat('#c6d5d1'));sea.rotation.x=-Math.PI/2;sea.position.y=-.55;world.add(sea);
mapPolygon([[151,31],[842,31],[842,468],[151,468]],grassMat,-.18);
mapPolygon([[158,38],[834,38],[834,461],[158,461]],lawnMat,-.1);

// Perimeter roads and principal internal circulation.
mapPath([[150,24],[850,24],[850,477],[150,477],[150,24]],4.2,roadMat);
// North circulation is routed around the west pond and central lake instead of
// drawing straight road strokes through the water polygons.
mapPath([[270,82],[330,82],[390,82],[435,82],[510,82],[565,82],[615,82],[640,82],[755,82],[840,82]],2.25,roadMat);
mapPath([[270,126],[330,126],[390,126],[435,126]],2.1,roadMat);
mapPath([[615,126],[640,126],[755,126],[840,126]],2.1,roadMat);
mapPath([[435,82],[435,126]],1.8,pathMat);
mapPath([[615,82],[615,126]],1.8,pathMat);
mapPath([[153,330],[260,330],[350,330],[420,330],[470,330],[520,330]],2.2,roadMat);
mapPath([[270,38],[270,130],[270,220],[270,310],[270,455]],2.1,roadMat);
mapPath([[390,38],[390,120],[390,205],[390,300],[390,455]],1.8,pathMat);
// The central north-south road is split around the lake's south bank.
mapPath([[510,38],[510,82]],2.1,roadMat);
mapPath([[510,290],[510,330],[510,390],[510,470]],2.1,roadMat);
mapPath([[640,38],[640,110],[640,180],[640,250],[640,330],[640,450]],1.8,pathMat);
mapPath([[755,38],[755,125],[755,205],[755,280],[755,360],[755,455]],2.0,roadMat);
mapPath([[275,210],[350,210],[425,210],[445,210]],1.7,pathMat);
mapPath([[300,300],[380,300],[455,300],[510,300],[585,300],[670,300],[750,300],[830,300]],2.0,roadMat);
mapPath([[520,385],[600,385],[680,385],[760,385],[830,385]],1.8,pathMat);
// Gate approach roads connect the perimeter circulation to the east and south entrances.
mapPath([[755,205],[805,205],[838,248]],2.1,roadMat);
mapPath([[510,430],[510,466],[500,466]],2.1,roadMat);

// West pond and the large central lake are distinct landscape features.
mapPolygon([[166,55],[205,48],[244,57],[266,82],[267,122],[251,153],[224,173],[190,161],[170,137],[160,100]],waterMat,.03);
// Central lake: use the older hand-drawn campus map for the organic shoreline / island
// character, while retaining the newer freshman-guide plan for the campus boundary and gates.
// The outline is manually traced in normalized plan coordinates, not survey geometry.
mapPolygon([
  [465,116],[482,101],[505,94],[527,96],[548,105],[567,119],[582,137],
  [594,157],[600,178],[597,198],[588,218],[575,237],[559,254],[542,270],
  [521,281],[501,279],[484,266],[470,247],[459,225],[451,203],[450,181],
  [453,159]
],waterMat,.04);
mapPolygon([
  [484,145],[499,132],[516,128],[533,132],[548,142],[559,157],[566,175],
  [564,193],[555,210],[541,226],[525,238],[509,240],[495,231],[485,216],
  [478,197],[478,177]
],grassMat,.08);
// A narrow landscaped neck / causeway links the western bank to the lake-side green.
mapPolygon([[456,174],[469,170],[481,178],[486,190],[481,201],[469,207],[457,201]],pathMat,.09);

// Main green spaces and recreation areas traced from the 2026 plan.
[
 [[164,178],[250,178],[260,300],[164,300]],
 [[292,145],[365,145],[378,285],[292,285]],
 [[405,36],[470,36],[470,90],[405,90]],
 [[630,155],[735,155],[742,240],[630,240]],
 [[650,320],[830,320],[830,445],[650,445]],
 [[300,350],[470,350],[470,445],[300,445]]
].forEach(p=>mapPolygon(p,grassMat,.025));

// Building clusters follow the visible plan blocks; anonymous footprints remain unlabelled
// where individual building names cannot be read reliably from the source image.
for(let r=0;r<2;r++)for(let c=0;c<5;c++){
  addBuilding({name:'北部教学楼组团',px:330+c*42,py:55+r*24,w:30,d:13,h:8+(c%2),floors:3,label:false,color:facadePalette[(r+c)%5]});
}
for(let r=0;r<2;r++)for(let c=0;c<4;c++){
  addBuilding({name:'北部教学楼组团',px:535+c*47,py:55+r*23,w:34,d:13,h:8,floors:3,label:false,color:facadePalette[(r+c+1)%5]});
}
for(let r=0;r<4;r++){
  addBuilding({name:'西侧宿舍组团',px:194,py:190+r*28,w:47,d:18,h:13,floors:5,label:false,color:'#d9d7cb'});
}
for(let r=0;r<4;r++)for(let c=0;c<3;c++){
  addBuilding({name:'中西部教学组团',px:400+c*18,py:225+r*28,w:16,d:22,h:10,floors:4,label:false,color:facadePalette[(r+c)%5]});
}
for(let r=0;r<3;r++)for(let c=0;c<4;c++){
  addBuilding({name:'南部生活组团',px:675+c*34,py:355+r*26,w:25,d:16,h:12,floors:5,label:false,color:'#d8d6ca'});
}
for(let r=0;r<2;r++)for(let c=0;c<3;c++){
  addBuilding({name:'东侧教学组团',px:770+c*22,py:215+r*30,w:16,d:24,h:10,floors:4,label:false,color:facadePalette[(r+c+2)%5]});
}

// Distinctive landmarks are placed only where the plan and public campus references
// provide a defensible area-level location; footprints remain approximate.
addBuilding({name:'图书馆',px:350,py:180,w:58,d:42,h:46,color:'#d8dfdc',floors:24,kind:'library',desc:'学校公开资料显示，新馆为 24 层、总面积约 4.5 万平方米；模型依据官方外观照片重建主要立面特征，尺寸仍为示意。'});
mapPolygon([[760,54],[822,54],[836,69],[836,104],[822,118],[760,118],[746,104],[746,69]],mat('#668d70'),.04);
mapPath([[760,60],[820,60],[830,72],[830,100],[820,112],[760,112],[752,100],[752,72],[760,60]],.45,mat('#e4e9d9'));
addBuilding({name:'天工体育馆',px:480,py:370,w:52,d:36,h:12,color:'#d7d2c4',floors:3,desc:'2026 级新生报到指南将天工体育馆列为报到地点。'});
addBuilding({name:'民族活动中心',px:310,py:320,w:42,d:30,h:9,color:'#d9d4c8',floors:3,desc:'学校公开校园景观目录收录的校园文化设施。'});
addBuilding({name:'致远楼',px:700,py:190,w:42,d:22,h:11,color:'#e3e0d5',floors:4,desc:'学校公开校园景观目录收录的教学建筑；具体楼栋落位仍待校方总平面图校准。'});
addBuilding({name:'笃行楼',px:735,py:225,w:42,d:22,h:11,color:'#d5dcd8',floors:4,desc:'学校公开校园景观目录收录的教学建筑；具体楼栋落位仍待校方总平面图校准。'});
addBuilding({name:'东大门',px:838,py:248,w:14,d:42,h:5,color:'#d8c7a7',floors:1,kind:'traditional',desc:'位于狮子山大道一侧的东门；按新生报到指南确认入口方向。'});
addBuilding({name:'南门',px:500,py:466,w:50,d:12,h:5,color:'#d9d2c2',floors:1,desc:'自驾车辆进入校园的南门，位置按新生报到指南示意。'});
addBuilding({name:'食堂',px:610,py:350,w:38,d:24,h:9,color:'#e3d9c7',floors:2,desc:'校园餐饮设施；当前为组团级示意位置。'});
addBuilding({name:'电子信息楼',px:780,py:340,w:42,d:26,h:13,color:'#d6dfdf',floors:4,desc:'学校公开校园景观目录收录的教学设施；具体落位待校方资料核准。'});
addPOI('望月湖',535,185,'校园中央湖区；轮廓依据 2026 新生指南平面图描绘。');
addBridge('景明桥',475,205,'参考校园手绘导览图建立的步行桥示意；桥体形态为程序化重建，精确桥位与尺寸待实景资料校准。');
addPOI('大草坪',700,285,'校园绿地节点，按平面图绿化区作示意。');

// Tree placement is deterministic and constrained to mapped green belts.
[
 [178,75],[184,150],[235,275],[250,285],[305,160],[315,175],[335,265],
 [370,280],[380,390],[410,400],[630,165],[650,175],[735,165],[755,180],
 [680,405],[715,420],[755,430],[795,415],[820,390],[320,420],[350,430]
].forEach(([x,y],i)=>addTree(x,y,.55+(i%4)*.12));



const list=document.querySelector('#landmarkList');
const unique=[...new Map(landmarks.map(x=>[x.name,x])).values()];
unique.forEach((item,index)=>{
  const button=document.createElement('button');button.className='landmark-item'+(index===0?' selected':'');
  button.innerHTML=`<span class="landmark-index">0${index+1}</span><span class="landmark-name">${item.name}</span><span class="landmark-arrow">↗</span>`;
  button.addEventListener('click',()=>focusLandmark(item,button));list.appendChild(button);
});
function focusLandmark(item,button){
  document.querySelectorAll('.landmark-item').forEach(x=>x.classList.remove('selected'));button?.classList.add('selected');
  controls.target.set(item.x,2,item.z);camera.position.set(item.x+22,18,item.z+24);
  document.querySelector('#detailTitle').textContent=item.name;
  document.querySelector('#detailDesc').textContent=item.desc;
  document.querySelector('#detailMeta').textContent='LANDMARK · CAMPUS SPACE';
  document.querySelector('#detailCard').classList.add('visible');
}
document.querySelector('#detailClose').onclick=()=>document.querySelector('#detailCard').classList.remove('visible');
document.querySelector('#overviewBtn').onclick=()=>{camera.position.set(0,150,12);controls.target.set(0,0,0);document.querySelector('#detailCard').classList.remove('visible');document.querySelectorAll('.landmark-item').forEach(x=>x.classList.remove('selected'));};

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
 if(btn.dataset.view==='aerial'){camera.position.set(0,150,12);controls.target.set(0,0,0);controls.maxPolarAngle=Math.PI*.47;}
 else{camera.position.set(-28,10,42);controls.target.set(-2,2,0);controls.maxPolarAngle=Math.PI*.49;}
}));
document.querySelector('#labelsToggle').onchange=e=>labelLayer.visible=e.target.checked;
document.querySelector('#roadsToggle').onchange=e=>roadLayer.visible=e.target.checked;
document.querySelector('#treesToggle').onchange=e=>treeLayer.visible=e.target.checked;

const raycaster=new THREE.Raycaster(),pointer=new THREE.Vector2();
renderer.domElement.addEventListener('pointerdown',e=>{
 const r=renderer.domElement.getBoundingClientRect();pointer.set((e.clientX-r.left)/r.width*2-1,-((e.clientY-r.top)/r.height*2-1));
 raycaster.setFromCamera(pointer,camera);const hit=raycaster.intersectObjects(pickables,false)[0];
 if(hit?.object.userData.landmark){const item=landmarks.find(x=>x.name===hit.object.userData.landmark);if(item){const b=[...list.children].find(x=>x.querySelector('.landmark-name')?.textContent===item.name);focusLandmark(item,b);}}
});
let resizeTimer;
addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
function animate(){requestAnimationFrame(animate);controls.update();renderer.render(scene,camera);}
animate();
setTimeout(()=>document.querySelector('#loading').classList.add('hidden'),850);
