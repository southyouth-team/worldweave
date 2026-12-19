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
controls.target.set(0, 0, 0);\ncontrols.maxDistance = 220;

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

// Coordinate system traced from the official campus guide map (PDF page 5).
// The guide image spans approximately x=140..1295, y=183..850.
const mp=(px,py)=>[(px-718)/6.35,-(py-516)/6.3];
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
  const [x,z]=mp(px,py),w=wpx/6.35,d=dpx/6.3;
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);
  mesh.position.set(x,h/2,z);mesh.rotation.y=rotation;mesh.castShadow=true;mesh.receiveShadow=true;parent.add(mesh);return mesh;
}
function addTree(px,py,scale=1){
  const [x,z]=mp(px,py),g=new THREE.Group();g.position.set(x,0,z);g.scale.setScalar(scale);
  const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.11,.17,1.25,7),mat('#765b42'));trunk.position.y=.62;trunk.castShadow=true;g.add(trunk);
  const crown=new THREE.Mesh(new THREE.IcosahedronGeometry(.82,1),mat(['#547d5d','#638b62','#77986b'][Math.floor((px*7+py*11)%3)]));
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
function addBuilding({name,px,py,w,d,h=12,color,desc='校园建筑',floors=4,kind='academic',label=true}){
  const [x,z]=mp(px,py),ww=w/6.35,dd=d/6.3,g=new THREE.Group();g.position.set(x,0,z);world.add(g);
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
    const wing=new THREE.Mesh(new THREE.BoxGeometry(ww*.32,h*.68,dd+.15),mat('#c8d3d0'));wing.position.set(ww*.34,h*.34,0);g.add(wing);
    const tower=new THREE.Mesh(new THREE.BoxGeometry(ww*.22,4,dd*.4),mat('#d8e0dc'));tower.position.set(-ww*.28,h+2,0);g.add(tower);
  }
  if(kind==='traditional'){
    const roofShape=new THREE.Mesh(new THREE.ConeGeometry(ww*.68,2.8,4),mat('#65564a'));roofShape.position.y=h+1.5;roofShape.rotation.y=Math.PI/4;g.add(roofShape);
    for(let i=0;i<4;i++){const pillar=new THREE.Mesh(new THREE.CylinderGeometry(.13,.15,h,8),mat('#754c37'));pillar.position.set(-ww*.4+i*ww*.27,h/2,dd*.53);g.add(pillar);}
  }
  if(kind==='admin'){
    const wings=[-.32,.32];wings.forEach((v)=>{const wing=new THREE.Mesh(new THREE.BoxGeometry(ww*.28,h*.82,dd*.95),mat('#b8c8c2'));wing.position.set(ww*v,h*.42,0);g.add(wing);});
    const accent=new THREE.Mesh(new THREE.BoxGeometry(ww*.13,h+.8,.25),mat('#a94f3e'));accent.position.set(ww*.43,h/2,dd*.51);g.add(accent);
  }
  const item={name,x,z,desc,group:g,label:label?addLabel(name,px,py):null,base,kind};if(label)landmarks.push(item);return item;
}
function addCampusRow(xs,py,w=55,d=22,h=9,count=4){
  xs.forEach((px,i)=>addBuilding({name:'教学楼群',px,py:py+i*(d+7),w,d,h,color:facadePalette[i%facadePalette.length],floors:3,label:false}));
}

// Surrounding water and the irregular campus island perimeter.
const sea=new THREE.Mesh(new THREE.PlaneGeometry(235,150),waterMat);sea.rotation.x=-Math.PI/2;sea.position.y=-.5;world.add(sea);
mapPolygon([[177,184],[1237,184],[1287,211],[1294,777],[1260,825],[1194,847],[475,847],[440,820],[440,652],[179,652],[145,622],[145,231]],grassMat,-.16);
mapPolygon([[179,191],[1234,191],[1278,218],[1281,774],[1249,814],[1190,832],[482,832],[454,808],[454,637],[188,637],[158,612],[158,238]],lawnMat,-.1);

// Main water bodies traced from the guide: north-west pond and central winding lake.
mapPolygon([[224,262],[262,246],[312,256],[350,285],[363,325],[344,359],[304,374],[267,358],[244,333],[221,306]],waterMat,.04);
mapPolygon([[653,332],[688,309],[734,302],[778,312],[824,337],[856,365],[882,394],[900,427],[889,458],[865,477],[839,489],[817,519],[800,554],[786,586],[760,614],[731,603],[715,576],[711,543],[717,510],[700,479],[675,453],[652,423],[641,389]],waterMat,.05);
mapPolygon([[704,432],[734,412],[771,410],[802,426],[827,450],[820,472],[797,487],[773,506],[757,531],[750,558],[735,572],[724,551],[729,519],[715,493],[695,470]],grassMat,.08);

// Major planted zones visible on the campus plan.
[
 [[178,208],[322,207],[360,252],[335,289],[212,281],[175,251]],
 [[180,390],[429,391],[429,560],[374,603],[196,596],[174,535]],
 [[472,304],[555,302],[557,410],[482,410]],
 [[480,432],[554,433],[554,570],[477,571]],
 [[836,492],[1006,486],[1071,546],[1035,628],[913,624],[851,577]],
 [[1000,652],[1245,650],[1262,783],[1187,807],[1010,789]],
 [[1140,214],[1253,208],[1273,316],[1232,343],[1154,312]],
 [[904,540],[982,542],[1007,604],[951,633],[895,601]]
].forEach(p=>mapPolygon(p,grassMat,.025));

// Road network traced to the actual guide's perimeter, north grid, central loop and southern access.
mapPath([[171,218],[181,196],[330,195],[432,195],[580,195],[760,195],[940,195],[1130,195],[1250,207],[1275,240],[1276,770],[1240,814],[1180,830],[900,830],[650,830],[480,830],[451,808],[450,665],[192,665],[160,635],[160,250],[171,218]],3.2);
mapPath([[433,198],[433,300],[455,315],[455,580],[455,650]],2.1);
mapPath([[557,200],[557,300],[570,335],[570,630]],2.0);
mapPath([[700,200],[700,286],[670,313],[624,342],[600,380],[600,635]],2.0);
mapPath([[850,200],[850,285],[890,315],[920,360],[930,430],[950,485],[1030,520],[1110,560],[1190,620],[1245,650]],2.2);
mapPath([[1040,200],[1040,300],[1070,345],[1100,390],[1120,445],[1135,500],[1170,560],[1210,620]],2.0);
mapPath([[190,380],[330,380],[430,380],[490,380],[560,380]],1.8);
mapPath([[190,610],[340,610],[450,610],[560,610],[630,640],[710,660],[800,690],[900,700],[1020,700],[1190,700]],2.1);
mapPath([[455,300],[520,300],[570,300],[620,300],[670,300],[720,300],[780,300],[840,300],[900,300],[970,300],[1040,300],[1110,300],[1200,300]],1.45,pathMat);
mapPath([[570,350],[630,350],[670,350],[710,350],[760,350],[810,350],[860,350]],1.35,pathMat);
mapPath([[570,420],[620,420],[650,420]],1.35,pathMat);
mapPath([[570,500],[620,500],[665,500]],1.35,pathMat);
mapPath([[570,575],[630,575],[690,575]],1.35,pathMat);
mapPath([[780,650],[850,650],[920,650],[1000,650],[1080,650],[1160,650]],1.5,pathMat);
mapPath([[480,790],[620,790],[760,790],[900,790],[1040,790],[1190,790]],1.5,pathMat);

// Building footprints: the dense north teaching blocks, west residential blocks,
// library/admin landmarks, east-side facilities and southern dormitory rows.
for(let row=0;row<4;row++){
  const y=224+row*38;
  for(let col=0;col<7;col++){
    const x=590+col*82+(row%2)*8;
    if(x>1190)continue;
    addBuilding({name:'教学楼群',px:x,py:y,w:58,d:17,h:8+(col%3),color:facadePalette[(row+col)%facadePalette.length],floors:3,label:false});
  }
}
for(let row=0;row<4;row++){
  addBuilding({name:'宿舍楼群',px:350,py:315+row*68,w:44,d:49,h:14,color:'#d9d7cb',floors:5,label:false});
}
for(let row=0;row<3;row++){
  for(let col=0;col<4;col++){
    addBuilding({name:'宿舍楼群',px:510+col*42,py:625+row*48,w:30,d:34,h:13,color:facadePalette[(row+col)%5],floors:5,label:false});
  }
}
for(let row=0;row<2;row++)for(let col=0;col<4;col++){
  addBuilding({name:'教学楼群',px:900+col*58,py:560+row*44,w:43,d:26,h:9,floors:3,label:false});
}
addBuilding({name:'图书馆',px:620,py:384,w:92,d:58,h:23,color:'#d8dfdc',floors:6,kind:'library',desc:'学校公开资料显示，新馆为 24 层、总面积约 4.5 万平方米。'});
addBuilding({name:'行政大楼',px:1112,py:398,w:68,d:75,h:20,color:'#c9d2ca',floors:6,kind:'admin',desc:'校园行政办公地标，位于校园东部偏北。'});
addBuilding({name:'天工书院',px:820,py:350,w:48,d:35,h:8,color:'#c6b18c',floors:2,kind:'traditional',desc:'传统中式建筑风格的校园文化空间。'});
addBuilding({name:'民族活动中心',px:485,py:250,w:68,d:45,h:10,color:'#d9d4c8',floors:3,desc:'校园文化活动空间。'});
addBuilding({name:'电子信息楼',px:1160,py:535,w:62,d:42,h:13,color:'#d6dfdf',floors:4,desc:'电子信息相关教学与实验空间。'});
addBuilding({name:'致远楼',px:1030,py:245,w:65,d:23,h:11,color:'#e3e0d5',floors:4,desc:'学校公开教学设施中的教学楼。'});
addBuilding({name:'笃行楼',px:1090,py:270,w:65,d:22,h:11,color:'#d5dcd8',floors:4,desc:'学校公开校园导览资料中的教学建筑。'});
addBuilding({name:'食堂',px:490,py:690,w:58,d:38,h:9,color:'#e3d9c7',floors:2,desc:'校园餐饮服务空间。'});
addBuilding({name:'东大门',px:500,py:806,w:90,d:18,h:5,color:'#d8c7a7',floors:1,kind:'traditional',desc:'校园东大门意向节点。'});
addBuilding({name:'校园主入口',px:300,py:640,w:78,d:28,h:7,color:'#d9d2c2',floors:2,desc:'校园南侧入口及门前道路空间。'});
// Large west-side academic blocks and east-side landmark complexes visible in the guide.
[[215,320],[215,397],[215,474],[215,551]].forEach(([px,py],i)=>addBuilding({name:'校园功能建筑',px,py,w:68,d:52,h:12+i%2*2,color:'#b45f4d',floors:3,label:false}));
addBuilding({name:'校园功能建筑',px:1210,py:465,w:54,d:94,h:16,color:'#a94f42',floors:5,label:false});
addBuilding({name:'校园功能建筑',px:740,py:742,w:78,d:52,h:11,color:'#a95a4b',floors:3,label:false});
addBuilding({name:'校园功能建筑',px:950,py:750,w:72,d:34,h:9,color:'#d2d8ca',floors:3,label:false});
addBuilding({name:'校园功能建筑',px:500,py:230,w:58,d:35,h:9,color:'#b65b4a',floors:3,label:false});

addBuilding({name:'体育场',px:1080,py:760,w:150,d:55,h:1,color:'#668d70',floors:1,desc:'校园运动场地。',label:false});

// Bridge, lawn courts and campus green network.
mapPath([[685,440],[708,428],[731,430],[752,447],[766,465]],2.6,mat('#c6b18c'));
for(let i=0;i<70;i++){
  const x=180+(i*137)%1060,y=210+(i*83)%580;
  const inBuilding=landmarks.some(b=>Math.abs(b.x-mp(x,y)[0])<4&&Math.abs(b.z-mp(x,y)[1])<4);
  if(!inBuilding&&((x<420&&y>390&&y<590)||(x>850&&y>490)||(x<350&&y<290)||(x>1120&&y<320)))addTree(x,y,.55+((i%5)*.1));
}
const field=mapBox(world,1035,750,145,62,.18,mat('#5f8b6d'));field.position.y=.09;
for(let i=0;i<5;i++)mapPath([[970+i*28,720],[970+i*28,780]],.18,mat('#e4e9d9'),world);
const court=mapBox(world,480,520,82,48,.16,mat('#a96e5c'));court.position.y=.08;

function addPOI(name,px,py,desc){
 const [x,z]=mp(px,py),marker=new THREE.Mesh(new THREE.SphereGeometry(.85,18,14),new THREE.MeshStandardMaterial({color:'#dfbd7e',emissive:'#76542a',emissiveIntensity:.4}));
 marker.position.set(x,1.2,z);marker.castShadow=true;marker.userData.landmark=name;world.add(marker);pickables.push(marker);
 const ring=new THREE.Mesh(new THREE.TorusGeometry(1.2,.09,8,32),mat('#d9b77c'));ring.rotation.x=-Math.PI/2;ring.position.set(x,.28,z);world.add(ring);
 const label=addLabel(name,px,py);landmarks.push({name,x,z,desc,label,group:new THREE.Group(),kind:'landscape'});
}
addPOI('望月湖',772,468,'校园中央水系景观，位置与轮廓依据学校公开校园导览图描绘。');
addPOI('景明桥',716,437,'校园湖区的桥梁景观节点。');
addPOI('大草坪',520,490,'校园西侧的集中绿地与活动空间。');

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
