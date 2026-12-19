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
camera.position.set(62, 58, 76);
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
const grassMat = mat('#8da98a'), grassDark = mat('#6f9278'), roadMat = mat('#d6d1c4'), pathMat = mat('#e7e1d4');
const waterMat = new THREE.MeshStandardMaterial({ color:'#69aab3', roughness:.23, metalness:.08, transparent:true, opacity:.9 });
const ground = new THREE.Mesh(new THREE.PlaneGeometry(190, 160), mat('#d9dfcb'));
ground.rotation.x = -Math.PI/2; ground.position.y=-.25; ground.receiveShadow=true; world.add(ground);

function box(parent, x,y,z,w,h,d, material, cast=true) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d), material);
  mesh.position.set(x,y+h/2,z); mesh.castShadow=cast; mesh.receiveShadow=true; parent.add(mesh); return mesh;
}
function road(points, width=3.2, material=roadMat, parent=roadLayer) {
  const curve = new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(p[0],.02,p[1])));
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(24,points.length*10), width/2, 8, false), material);
  mesh.scale.y=.12; mesh.position.y=.04; parent.add(mesh); return mesh;
}
function tree(x,z,s=1) {
  const g=new THREE.Group(); g.position.set(x,0,z); g.scale.setScalar(s);
  const trunk=new THREE.Mesh(new THREE.CylinderGeometry(.12,.2,1.6,7),mat('#78614c')); trunk.position.y=.8; trunk.castShadow=true; g.add(trunk);
  const crown=new THREE.Mesh(new THREE.IcosahedronGeometry(.95,1),[mat('#63866c'),mat('#789a77'),mat('#86a681')][Math.floor(Math.random()*3)]);
  crown.position.y=2.0; crown.scale.set(1,1.12,.95); crown.castShadow=true; crown.receiveShadow=true; g.add(crown);
  treeLayer.add(g);
}
function addLabel(title, x,z) {
  const canvas=document.createElement('canvas'); canvas.width=512; canvas.height=128;
  const c=canvas.getContext('2d');
  c.fillStyle='rgba(12,29,42,.84)'; c.beginPath(); c.roundRect(4,4,504,120,22); c.fill();
  c.fillStyle='#eaf2ed'; c.font='600 38px "Microsoft YaHei", sans-serif'; c.fillText(title,28,79);
  c.fillStyle='#8fb7ae'; c.fillRect(28,96,42,4);
  const texture=new THREE.CanvasTexture(canvas); texture.colorSpace=THREE.SRGBColorSpace;
  const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthTest:false}));
  sprite.position.set(x,11,z); sprite.scale.set(12,3,1); labelLayer.add(sprite); return sprite;
}
function addBuilding({name,x,z,w=10,d=8,h=12,color='#e7e5dc',floors=4,desc='校园公共建筑',kind='academic'}) {
  const g=new THREE.Group(); g.position.set(x,0,z); world.add(g);
  const bodyMat=mat(color,.72), glass=mat('#739ba5',.28,.12), trim=mat('#f3f0e7');
  const base=box(g,0,0,0,w,h,d,bodyMat); pickables.push(base); base.userData.landmark=name;
  // floor bands and facade rhythm
  for(let f=1;f<floors;f++){
    const y=f*h/floors;
    const band=new THREE.Mesh(new THREE.BoxGeometry(w+.12,.18,d+.12),trim); band.position.y=y; g.add(band);
  }
  const cols=Math.max(3,Math.floor(w/2.1));
  for(let i=0;i<cols;i++){
    const px=-w/2+(i+.5)*w/cols;
    for(let f=0;f<floors;f++){
      const win=new THREE.Mesh(new THREE.BoxGeometry(.82,Math.max(.7,h/floors*.48),.08),glass);
      win.position.set(px,f*h/floors+h/floors*.53,d/2+.045); g.add(win);
    }
  }
  const roof=box(g,0,h,0,w+.45,.45,d+.45,trim,false);
  if(kind==='library'){
    const wing=box(g,w*.34,h*.35,0,w*.28,h*.72,d+.25,mat('#d5d9d4'));
    const crown=box(g,w*.34,h*1.07,0,w*.3,.35,d+.45,mat('#294a5a'));
    const tower=box(g,-w*.26,h,0,w*.28,5,d*.35,mat('#d9e1df'));
    tower.position.y=h+2.5;
  }
  if(kind==='gate'){
    const sign=box(g,0,h*.86,d/2+.22,w*.72,1.1,.24,mat('#b58b4f'));
  }
  if(kind==='hall'){
    const roofShape=new THREE.Mesh(new THREE.ConeGeometry(w*.72,3,4),mat('#8c5144'));
    roofShape.position.y=h+1.8; roofShape.rotation.y=Math.PI/4; g.add(roofShape);
  }
  g.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
  const label=addLabel(name,x,z);
  const item={name,x,z,desc,group:g,label,base,kind}; landmarks.push(item);
  return item;
}

// Water perimeter and central lake, following the public campus guide's island-and-lake composition.
const water=new THREE.Mesh(new THREE.PlaneGeometry(210,180),waterMat);
water.rotation.x=-Math.PI/2; water.position.y=-.52; world.add(water);
const island=new THREE.Mesh(new THREE.ShapeGeometry((()=>{const s=new THREE.Shape();s.moveTo(-82,-58);s.quadraticCurveTo(-91,-58,-91,-47);s.lineTo(-91,48);s.quadraticCurveTo(-91,61,-77,61);s.lineTo(77,61);s.quadraticCurveTo(91,61,91,46);s.lineTo(91,-46);s.quadraticCurveTo(91,-60,77,-60);s.lineTo(-82,-58);return s;})()),grassMat);
island.rotation.x=-Math.PI/2; island.position.y=-.18; world.add(island);
// Main winding lake, shaped from the campus guide instead of a generic circular pond.
const lakeShape=(()=>{const s=new THREE.Shape();s.moveTo(-13,-37);s.bezierCurveTo(-5,-31,-5,-23,3,-17);s.bezierCurveTo(10,-11,19,-8,17,1);s.bezierCurveTo(15,9,5,12,-2,17);s.bezierCurveTo(-11,24,-8,33,0,39);s.lineTo(17,39);s.bezierCurveTo(12,29,18,21,26,14);s.bezierCurveTo(37,4,28,-9,19,-17);s.bezierCurveTo(11,-25,14,-31,21,-37);s.lineTo(-13,-37);return s;})();
const lake=new THREE.Mesh(new THREE.ShapeGeometry(lakeShape),waterMat);lake.rotation.x=-Math.PI/2;lake.position.y=.04;world.add(lake);
const northPond=new THREE.Mesh(new THREE.CircleGeometry(8,48),waterMat);northPond.rotation.x=-Math.PI/2;northPond.position.set(-61,.03,-35);northPond.scale.set(1.55,.78,1);world.add(northPond);
const shore=new THREE.Mesh(new THREE.RingGeometry(8.2,9.1,48),mat('#b9c8a4'));shore.rotation.x=-Math.PI/2;shore.position.set(-61,.08,-35);shore.scale.set(1.55,.78,1);world.add(shore);

// Main circulation loop and pedestrian paths.
road([[-70,-43],[-48,-48],[-20,-45],[18,-48],[54,-40],[70,-18],[67,20],[45,43],[8,48],[-34,44],[-67,22],[-70,-43]],4.4);
road([[-58,0],[-36,-8],[-16,-12],[4,-10],[28,-2],[55,5]],2.6,pathMat);
road([[-20,-48],[-18,-26],[-12,-10],[-4,10],[2,30],[8,47]],2.5,pathMat);
road([[35,-38],[28,-18],[25,4],[35,22],[48,40]],2.4,pathMat);
road([[-65,20],[-42,23],[-22,19],[-6,16],[12,20],[32,28],[60,25]],2.2,pathMat);

// Academic and residential clusters.
addBuilding({name:'图书馆',x:-30,z:-13,w:15,d:12,h:19,color:'#d8dedb',floors:6,desc:'校园文化与学习中心，公开资料显示新馆为 24 层建筑。',kind:'library'});
addBuilding({name:'致远楼',x:14,z:-34,w:13,d:10,h:15,color:'#e6e3d9',floors:5,desc:'教学与学术活动空间。'});
addBuilding({name:'笃行楼',x:37,z:-18,w:12,d:10,h:13,color:'#d9dfdc',floors:4,desc:'教学功能建筑。'});
addBuilding({name:'电子信息楼',x:43,z:13,w:14,d:10,h:16,color:'#d8e0e2',floors:5,desc:'电子信息相关教学与实验空间。'});
addBuilding({name:'行政大楼',x:55,z:37,w:13,d:11,h:17,color:'#d9d4c9',floors:5,desc:'校园行政办公地标。',kind:'hall'});
addBuilding({name:'民族活动中心',x:-55,z:24,w:12,d:10,h:11,color:'#e3d8c8',floors:3,desc:'校园文化活动空间。',kind:'hall'});
addBuilding({name:'宿舍楼群',x:-48,z:-34,w:9,d:8,h:17,color:'#d9dfdf',floors:6,desc:'学生生活区。'});
addBuilding({name:'宿舍楼群',x:-35,z:-42,w:9,d:8,h:17,color:'#e2e0d8',floors:6,desc:'学生生活区。'});
addBuilding({name:'宿舍楼群',x:5,z:38,w:9,d:8,h:16,color:'#d8dedb',floors:6,desc:'学生生活区。'});
addBuilding({name:'食堂',x:22,z:40,w:13,d:9,h:9,color:'#e5dfd1',floors:2,desc:'校园餐饮与生活服务空间。'});
addBuilding({name:'天工书院',x:-4,z:3,w:11,d:9,h:8,color:'#d8c7a6',floors:2,desc:'传统建筑风格的校园文化空间。',kind:'hall'});
addBuilding({name:'天工体育馆',x:57,z:-2,w:17,d:13,h:12,color:'#d4dcdd',floors:3,desc:'体育活动与大型校园活动场地。'});

// Sports field and smaller courts.
const field=box(world,-5,.02,55,30,.16,17,mat('#628b70'),false); field.position.y=.02;
for(let i=0;i<4;i++){const line=new THREE.Mesh(new THREE.BoxGeometry(.12,.02,16),mat('#d9e8d6'));line.position.set(-16+i*7,.13,55);world.add(line);}
const court=box(world,35,.02,55,18,.15,12,mat('#a96d59'),false); court.position.y=.02;

// Tree belts, small planted islands.
for(let i=0;i<90;i++){
  const x=(Math.random()-.5)*145, z=(Math.random()-.5)*112;
  if(Math.hypot(x+4,(z+1)*1.3)<19) continue;
  if(landmarks.some(b=>Math.abs(x-b.x)<b.group.children[0].geometry.parameters?.width/2+3 && Math.abs(z-b.z)<9)) continue;
  tree(x,z,.65+Math.random()*.55);
}
for(let i=0;i<28;i++){const a=i/28*Math.PI*2;tree(-4+Math.cos(a)*21,-1+Math.sin(a)*12,.75);}

// Curved pedestrian bridge over the lake.
const bridge=new THREE.Mesh(new THREE.BoxGeometry(13,.42,2.2),mat('#d5c8ad'));bridge.position.set(-4,.65,14);bridge.rotation.y=.16;world.add(bridge);
for(let i=0;i<16;i++){const post=box(world,-10.2+i*.82,.75,13.2,.12,.85,.12,mat('#eee5d5'),false);}

// Named landscape POIs are first-class landmarks in the explorer.
function addPOI(name,x,z,desc){
  const marker=new THREE.Mesh(new THREE.SphereGeometry(.9,16,12),new THREE.MeshStandardMaterial({color:'#d7b779',emissive:'#7b5c2c',emissiveIntensity:.35}));
  marker.position.set(x,1.25,z);marker.castShadow=true;marker.userData.landmark=name;world.add(marker);pickables.push(marker);
  const ring=new THREE.Mesh(new THREE.TorusGeometry(1.35,.1,8,32),mat('#e1c18a'));
  ring.rotation.x=-Math.PI/2;ring.position.set(x,.35,z);world.add(ring);
  const label=addLabel(name,x,z);
  landmarks.push({name,x,z,desc,label,group:new THREE.Group(),kind:'landscape'});
}
addPOI('望月湖',-4,-1,'校园中心湖景，是校园导览图中标示的核心水域。');
addPOI('景明桥',-4,14,'连接湖岸景观空间的校园桥梁地标。');

// Campus entry marker.
const entry=addBuilding({name:'校园主入口',x:0,z:-62,w:18,d:3,h:2.2,color:'#eee9dd',floors:1,desc:'校园主要入口意向节点。',kind:'gate'});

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
document.querySelector('#overviewBtn').onclick=()=>{camera.position.set(62,58,76);controls.target.set(0,0,0);document.querySelector('#detailCard').classList.remove('visible');document.querySelectorAll('.landmark-item').forEach(x=>x.classList.remove('selected'));};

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
 if(btn.dataset.view==='aerial'){camera.position.set(62,58,76);controls.target.set(0,0,0);controls.maxPolarAngle=Math.PI*.47;}
 else{camera.position.set(0,7,42);controls.target.set(0,3,0);controls.maxPolarAngle=Math.PI*.49;}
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
