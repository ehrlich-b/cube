import * as THREE from './three.module.js';
import { CubeView, stickerAddress, turnGeometry, colors } from './cube-view.js';

// The existing view remains responsible for 2–7 playback and the labeled net.
// Only the 3×3 surface uses WebGL; committed colors always come from the adapter.
export class ExplorerView extends CubeView {
  constructor(...args) {
    super(...args);
  }
  initializeGL() {
    if (this.glAttempted) return;
    this.glAttempted = true;
    try {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('webgl2', {antialias:true, alpha:true});
      if (!context) throw new Error('WebGL2 unavailable');
      this.renderer = new THREE.WebGLRenderer({ canvas, context, antialias: true, alpha: true });
      this.buildGL();
    } catch {
      this.renderer?.dispose();
      this.renderer?.domElement.remove();
      this.renderer = null;
    }
  }
  buildGL() {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.domElement.className = 'explorer-canvas';
    this.renderer.domElement.setAttribute('aria-label', 'Three dimensional 3 by 3 cube; use the labeled net for sticker colors');
    this.stage.prepend(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.glCamera = new THREE.PerspectiveCamera(36, 1, .1, 100);
    this.glCamera.position.z = 8;
    this.model = new THREE.Group();
    this.scene.add(this.model);
    this.slab = new THREE.Group();
    this.model.add(this.slab);
    this.cubies = [];
    this.glStickers = [];
    const normal = { F:[0,0,1], B:[0,0,-1], R:[1,0,0], L:[-1,0,0], U:[0,1,0], D:[0,-1,0] };
    for (let x=-1;x<=1;x++) for(let y=-1;y<=1;y++) for(let z=-1;z<=1;z++) {
      const cubie = new THREE.Mesh(new THREE.BoxGeometry(.97,.97,.97), new THREE.MeshBasicMaterial({color:0x16231e}));
      cubie.userData.home = [x,y,z];
      cubie.position.set(x,y,z);
      this.model.add(cubie); this.cubies.push(cubie);
    }
    for(const face of 'URFDLB') for(let index=0;index<9;index++) {
      const position = stickerAddress(face,Math.floor(index/3),index%3);
      const cubie = this.cubies.find(c => c.userData.home.every((v,i)=>v===position[i]));
      const tile = new THREE.Mesh(new THREE.PlaneGeometry(.83,.83),new THREE.MeshBasicMaterial());
      tile.position.fromArray(normal[face]).multiplyScalar(.491);
      tile.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),new THREE.Vector3(...normal[face]));
      tile.userData = {face,index}; cubie.add(tile); this.glStickers.push(tile);
    }
    this.ray = new THREE.Raycaster();
    new ResizeObserver(()=>this.drawGL()).observe(this.stage);
  }
  setFollowGuide(guide) {
    this.followGuide = guide;
    if (!this.followOverlay) {
      this.followOverlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      this.followOverlay.classList.add('follow-overlay');
      this.followOverlay.setAttribute('aria-label', 'Turn arrow with top and front orientation labels');
      this.followOverlay.innerHTML = '<defs><marker id="follow-tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><polygon points="0,0 10,5 0,10" fill="#143d31"/></marker></defs><path marker-end="url(#follow-tip)"/><text data-label="top">Top</text><text data-label="front">Front</text>';
      this.stage.append(this.followOverlay);
      new ResizeObserver(() => this.drawFollowGuide()).observe(this.stage);
    }
    this.followOverlay.hidden = !guide;
    this.followOverlay.style.display = guide ? '' : 'none';
    this.drawFollowGuide();
  }
  projectFollow(points) {
    const {width,height} = this.stage.getBoundingClientRect();
    if (this.size === 3 && this.renderer) return points.map(point => {
      const p = this.model.localToWorld(new THREE.Vector3(...point)).project(this.glCamera);
      return [width*(p.x+1)/2, height*(1-p.y)/2];
    });
    return this.project(points.map(p => p.map(v => v*this.unit)), this.cameraMatrix()).map(p => [p.x+width/2,p.y+height/2]);
  }
  drawFollowGuide() {
    if (!this.followGuide || !this.followOverlay || this.stage.hidden) return;
    const {width,height} = this.stage.getBoundingClientRect();
    this.followOverlay.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const points = this.projectFollow(this.followGuide.points);
    const path = this.followOverlay.querySelector('path');
    path.setAttribute('d', points.map((p,i) => `${i?'L':'M'}${p.join(',')}`).join(' '));
    path.dataset.world = JSON.stringify(this.followGuide.points);
    path.dataset.move = this.followGuide.move;
    const h = (this.size-1)/2;
    const labels = this.projectFollow([[0,h+1,0],[0,0,h+1]]);
    for (const [i,node] of [...this.followOverlay.querySelectorAll('text')].entries()) {
      node.setAttribute('x', Math.max(18,Math.min(width-65,labels[i][0])));
      node.setAttribute('y', Math.max(20,Math.min(height-10,labels[i][1])));
    }
  }
  hitSticker(event) {
    if(this.size!==3 || !this.renderer) return null;
    const box=this.renderer.domElement.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2((event.clientX-box.left)/box.width*2-1,1-(event.clientY-box.top)/box.height*2),this.glCamera);
    const hit=this.ray.intersectObjects(this.glStickers)[0]?.object;
    return hit ? {dataset:{face:hit.userData.face,index:String(hit.userData.index)}} : null;
  }
  drawGL() {
    if(!this.renderer || this.size!==3 || this.stage.hidden) return;
    const {width,height}=this.stage.getBoundingClientRect();
    if(!width||!height) return;
    this.renderer.setSize(width,height,false);
    this.glCamera.aspect=width/height; this.glCamera.updateProjectionMatrix();
    this.model.rotation.set(-this.pitch*Math.PI/180,this.yaw*Math.PI/180,0,'XYZ');
    this.scene.updateMatrixWorld(true);
    this.renderer.render(this.scene,this.glCamera);
    this.drawFollowGuide();
  }
  orient() { super.orient(); this.drawGL(); this.drawFollowGuide(); }
  render(state) {
    if(state.size===3) this.initializeGL();
    super.render(state);
    document.getElementById('renderer-note').hidden = state.size!==3 || !!this.renderer;
    if(!this.renderer) return;
    this.renderer.domElement.hidden=state.size!==3;
    this.camera.style.visibility=state.size===3?'hidden':'';
    if(state.size!==3) return;
    this.slab.rotation.set(0,0,0);
    for(const cubie of this.cubies) {
      this.model.add(cubie); cubie.position.fromArray(cubie.userData.home); cubie.rotation.set(0,0,0);
    }
    for(const tile of this.glStickers) {
      tile.userData.color=state.faces[tile.userData.face][tile.userData.index];
      tile.material.color.set(colors[tile.userData.color]);
    }
    this.drawGL();
  }
  committedFaces() {
    if(!this.renderer) return Object.fromEntries([...'URFDLB'].map(face=>[face,[...this.root.querySelectorAll(`.sticker[data-face="${face}"]`)].sort((a,b)=>Number(a.dataset.index)-Number(b.dataset.index)).map(tile=>tile.dataset.color)]));
    // Read actual rasterized sticker centers from six canonical viewpoints.
    // No sticker metadata or source face arrays participate in the readback.
    const target = new THREE.WebGLRenderTarget(300,300);
    target.texture.colorSpace=THREE.SRGBColorSpace;
    const camera = new THREE.OrthographicCamera(-1.5,1.5,1.5,-1.5,.1,20);
    const rotation=this.model.rotation.clone(),pixel=new Uint8Array(4),result={};
    const viewpoints={F:[0,0,8],B:[0,0,-8],R:[8,0,0],L:[-8,0,0],U:[0,8,0],D:[0,-8,0]};
    const palette=Object.entries(colors).map(([name,value])=>[name,new THREE.Color(value)]);
    const previous=this.renderer.getRenderTarget();
    try {
      this.model.rotation.set(0,0,0);
      this.renderer.setRenderTarget(target);
      for(const [face,position] of Object.entries(viewpoints)) {
        camera.position.fromArray(position);
        camera.up.set(0,1,0);
        if(face==='U') camera.up.set(0,0,-1);
        if(face==='D') camera.up.set(0,0,1);
        camera.lookAt(0,0,0);camera.updateMatrixWorld();
        this.renderer.render(this.scene,camera);
        result[face]=[];
        for(let row=0;row<3;row++) for(let col=0;col<3;col++) {
          this.renderer.readRenderTargetPixels(target,col*100+50,(2-row)*100+50,1,1,pixel);
          const color=new THREE.Color().setRGB(pixel[0]/255,pixel[1]/255,pixel[2]/255,THREE.SRGBColorSpace);
          const match=palette.find(([,value])=>Math.max(Math.abs(value.r-color.r),Math.abs(value.g-color.g),Math.abs(value.b-color.b))<.015);
          result[face].push(match?.[0] || `pixel:${[...pixel]}`);
        }
      }
      return result;
    } finally {
      this.model.rotation.copy(rotation);this.renderer.setRenderTarget(previous);target.dispose();this.drawGL();
    }
  }
  dragCandidates(sticker) {
    if(this.size!==3 || !this.renderer) return super.dragCandidates(sticker);
    const face=sticker.dataset.face,index=Number(sticker.dataset.index);
    const p=new THREE.Vector3(...stickerAddress(face,Math.floor(index/3),index%3));
    const normal={R:[1,0,0],L:[-1,0,0],U:[0,1,0],D:[0,-1,0],F:[0,0,1],B:[0,0,-1]}[face];
    p.addScaledVector(new THREE.Vector3(...normal),.49);
    const box=this.stage.getBoundingClientRect();
    const project=v=> {const q=this.model.localToWorld(v.clone()).project(this.glCamera);return [q.x*box.width/2,-q.y*box.height/2];};
    const start=project(p);
    return [0,1,2].filter(axis=>!normal[axis]).map(axis=>{
      const faceToken=[['L','R'],['D','U'],['B','F']][axis][p.getComponent(axis)<0?0:1];
      const token=this.selectMove(faceToken),geometry=turnGeometry(token);
      const end=project(p.clone().applyAxisAngle(new THREE.Vector3().setComponent(axis,1),Math.sign(geometry.angle)*(axis===1?1:-1)*Math.PI/180));
      const delta=end.map((v,i)=>v-start[i]),length=Math.hypot(...delta);
      return {token,geometry,direction:delta.map(v=>v/length),pixelsPerDegree:Math.max(.65,Math.min(1.25,length))};
    });
  }
  makeLayer(selected,axis) {
    if(this.size!==3 || !this.renderer) return super.makeLayer(selected,axis);
    for(const cubie of this.cubies) if(selected(cubie.userData.home)) this.slab.add(cubie);
    const view=this;
    return {style:{set transform(value) {
      const degrees=Number(/\((-?[\d.]+)deg\)/.exec(value)?.[1]||0);
      view.slab.rotation.set(0,0,0); view.slab.rotation[['x','y','z'][axis]]=degrees*Math.PI/180*(axis===1?1:-1); view.drawGL();
    },get transform(){return ''; }},animate:(_frames,options)=>{
      const target=Number(/\((-?[\d.]+)deg\)/.exec(_frames.at(-1).transform)?.[1]||0);
      return {finished:view.animateGL(axis,target,options.duration)};
    }};
  }
  animateGL(axis,target,duration) {
    const start=this.slab.rotation.toArray()[axis],end=target*Math.PI/180*(axis===1?1:-1),began=performance.now();
    return new Promise(resolve=>{
      const tick=now=>{ const t=duration?Math.min(1,(now-began)/duration):1;this.slab.rotation[['x','y','z'][axis]]=start+(end-start)*t*t*(3-2*t);this.drawGL();if(t<1)requestAnimationFrame(tick);else resolve();};requestAnimationFrame(tick);
    });
  }
}
