import * as THREE from './three.module.js';
import { CubeView, stickerAddress, turnGeometry, colors } from './cube-view.js';

const normals = { F:[0,0,1], B:[0,0,-1], R:[1,0,0], L:[-1,0,0], U:[0,1,0], D:[0,-1,0] };

// One renderer and two batches for every size: exposed cubie shells and stickers.
// The inherited CSS view is constructed only when WebGL2 is unavailable.
export class ExplorerView extends CubeView {
  get usesSVG() { return !this.renderer && super.usesSVG; }

  initializeGL() {
    if (this.glAttempted) return;
    this.glAttempted = true;
    try {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('webgl2', {antialias:true, alpha:true});
      if (!context) throw new Error('WebGL2 unavailable');
      this.renderer = new THREE.WebGLRenderer({canvas, context, antialias:true, alpha:true});
      this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      canvas.className = 'explorer-canvas';
      this.stage.prepend(canvas);
      this.scene = new THREE.Scene();
      this.glCamera = new THREE.PerspectiveCamera(36, 1, .1, 100);
      this.glCamera.position.z = 8;
      this.model = new THREE.Group();
      this.scene.add(this.model);
      this.ray = new THREE.Raycaster();
      new ResizeObserver(()=>this.drawGL()).observe(this.stage);
    } catch {
      this.renderer?.dispose();
      this.renderer?.domElement.remove();
      this.renderer = null;
    }
  }

  build(size) {
    if (!this.renderer) return super.build(size);
    for (const mesh of [this.shells, this.stickerMesh]) if (mesh) {
      this.model.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); mesh.dispose();
    }
    this.size = size;
    this.unit = 186 / size;
    this.root.dataset.size = size;
    this.root.replaceChildren();
    this.net.replaceChildren();
    this.net.style.setProperty('--size', size);
    this.stickers = new Map(); this.tiles = new Map(); this.netFaces = new Map();
    this.glStickers = []; this.shellHomes = []; this.preview = null;
    const h = (size-1)/2;
    // Interior cubies are invisible. Omitting them bounds 20x20 at 30,816 triangles.
    for (let x=-h;x<=h;x++) for(let y=-h;y<=h;y++) for(let z=-h;z<=h;z++) {
      if ([x,y,z].some(v=>Math.abs(v)===h)) this.shellHomes.push([x,y,z]);
    }
    this.shells = new THREE.InstancedMesh(new THREE.BoxGeometry(.97,.97,.97),
      new THREE.MeshBasicMaterial({color:0x16231e}), this.shellHomes.length);
    this.stickerMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(.83,.83),
      new THREE.MeshBasicMaterial(), 6*size*size);
    this.model.add(this.shells, this.stickerMesh);
    // Every preview rotates about the origin, preserving this radial bound.
    for (const mesh of [this.shells,this.stickerMesh]) mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(),size*Math.sqrt(3)/2);
    this.model.scale.setScalar(3/size);
    const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3(1,1,1);
    this.shellMatrices = this.shellHomes.map(p=>new THREE.Matrix4().makeTranslation(...p));
    for (const face of 'URFDLB') {
      const netFace = document.createElement('div');
      netFace.className = `net-face ${face}`; netFace.dataset.face = face;
      netFace.setAttribute('role','group');
      for (let index=0;index<size*size;index++) {
        const home = stickerAddress(face,Math.floor(index/size),index%size,size);
        const position = new THREE.Vector3(...home).addScaledVector(new THREE.Vector3(...normals[face]),.491);
        quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1), new THREE.Vector3(...normals[face]));
        matrix.compose(position,quaternion,scale);
        this.glStickers.push({face,index,home,matrix:matrix.clone()});
        // Address markers support the shared layer rail; they draw no geometry.
        const marker = document.createElement('span'); marker.className = 'sticker'; marker.hidden = true;
        marker.dataset.face = face; marker.dataset.index = index; this.root.append(marker);
        const tile = document.createElement('span'); tile.setAttribute('role','img'); netFace.append(tile);
        this.stickers.set(`${face}:${index}`,marker); this.tiles.set(`${face}:${index}`,tile);
      }
      this.net.append(netFace); this.netFaces.set(face,netFace);
    }
    this.renderer.domElement.setAttribute('aria-label',`Three dimensional ${size} by ${size} cube; use the labeled net for sticker colors`);
    this.camera.style.visibility = 'hidden';
    this.restoreMatrices();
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
    if (this.renderer) return points.map(point => {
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

  restoreMatrices() {
    this.shellMatrices.forEach((m,i)=>this.shells.setMatrixAt(i,m));
    this.glStickers.forEach((tile,i)=>this.stickerMesh.setMatrixAt(i,tile.matrix));
    this.shells.instanceMatrix.needsUpdate = this.stickerMesh.instanceMatrix.needsUpdate = true;
  }

  hitSticker(event) {
    if (!this.renderer || !this.stage.contains(event.target)) return null;
    const box=this.renderer.domElement.getBoundingClientRect();
    this.scene.updateMatrixWorld(true);
    this.ray.setFromCamera(new THREE.Vector2((event.clientX-box.left)/box.width*2-1,1-(event.clientY-box.top)/box.height*2),this.glCamera);
    const hit=this.ray.intersectObject(this.stickerMesh)[0];
    const tile=hit && this.glStickers[hit.instanceId];
    return tile ? {dataset:{face:tile.face,index:String(tile.index)}} : null;
  }

  drawGL() {
    if (!this.renderer || !this.stickerMesh || this.stage.hidden) return;
    const {width,height}=this.stage.getBoundingClientRect();
    if (!width || !height) return;
    // Avoid resetting the drawing buffer on every orbit/animation frame.
    if (this.glWidth!==width || this.glHeight!==height) {
      this.renderer.setSize(width,height,false); this.glWidth=width; this.glHeight=height;
      this.glCamera.aspect=width/height; this.glCamera.updateProjectionMatrix();
    }
    this.model.rotation.set(-this.pitch*Math.PI/180,this.yaw*Math.PI/180,0,'XYZ');
    this.renderer.render(this.scene,this.glCamera);
    this.drawFollowGuide();
  }
  orient() { if (this.renderer) this.drawGL(); else { super.orient(); this.drawFollowGuide(); } }
  render(state) {
    this.initializeGL();
    document.getElementById('renderer-note').hidden = !!this.renderer;
    if (!this.renderer) return super.render(state);
    if (this.size!==state.size) this.build(state.size);
    this.preview = null; this.restoreMatrices();
    for (const [id,tile] of this.glStickers.entries()) {
      const color=state.faces[tile.face][tile.index], key=`${tile.face}:${tile.index}`;
      this.stickerMesh.setColorAt(id,new THREE.Color(colors[color]));
      this.stickers.get(key).dataset.color=color;
      const net=this.tiles.get(key); net.style.background=colors[color];
      net.setAttribute('aria-label',`${tile.face} row ${Math.floor(tile.index/this.size)+1} column ${tile.index%this.size+1}: ${color}`);
    }
    this.stickerMesh.instanceColor.needsUpdate=true;
    for (const [face,values] of Object.entries(state.faces)) this.netFaces.get(face).setAttribute('aria-label',`${face} face: ${values.join(' ')}`);
    this.root.dataset.solved=String(state.solved);
    for (const marker of this.stickers.values()) delete marker.dataset.turning;
    this.drawGL();
  }

  committedFaces() {
    if (!this.renderer) return Object.fromEntries([...'URFDLB'].map(face=>[face,[...this.stickers.values()].filter(t=>t.dataset.face===face).map(t=>t.dataset.color)]));
    // Flat ID pass: encode the material's actual per-instance colors, then read
    // every rasterized center from six outside views. No face arrays are read.
    const edge=this.size*10,target=new THREE.WebGLRenderTarget(edge,edge);
    target.texture.colorSpace=THREE.NoColorSpace;
    const half=this.size/2, camera=new THREE.OrthographicCamera(-half,half,half,-half,.1,this.size*4);
    const rotation=this.model.rotation.clone(),scale=this.model.scale.clone(),pixels=new Uint8Array(edge*edge*4),result={};
    const palette=Object.entries(colors).map(([name,value])=>[name,new THREE.Color(value)]);
    const savedColors=this.stickerMesh.instanceColor.array.slice();
    const previous=this.renderer.getRenderTarget();
    try {
      this.model.rotation.set(0,0,0); this.model.scale.setScalar(1);
      const actual=new THREE.Color();
      this.glStickers.forEach((_,i)=>{
        this.stickerMesh.getColorAt(i,actual);
        const id=palette.findIndex(([,v])=>v.equals(actual) || Math.max(Math.abs(v.r-actual.r),Math.abs(v.g-actual.g),Math.abs(v.b-actual.b))<1e-6)+1;
        this.stickerMesh.setColorAt(i,new THREE.Color().setRGB(id/255,0,0));
      });
      this.stickerMesh.instanceColor.needsUpdate=true;
      this.renderer.setRenderTarget(target);
      for (const [face,normal] of Object.entries(normals)) {
        camera.position.fromArray(normal).multiplyScalar(this.size*2);
        camera.up.set(0,1,0); if(face==='U')camera.up.set(0,0,-1); if(face==='D')camera.up.set(0,0,1);
        camera.lookAt(0,0,0); camera.updateMatrixWorld(); this.renderer.render(this.scene,camera);
        this.renderer.readRenderTargetPixels(target,0,0,edge,edge,pixels);
        result[face]=[];
        for(let row=0;row<this.size;row++) for(let col=0;col<this.size;col++) {
          const offset=(((this.size-1-row)*10+5)*edge+col*10+5)*4;
          result[face].push(palette[pixels[offset]-1]?.[0] || `pixel:${[...pixels.slice(offset,offset+4)]}`);
        }
      }
      return result;
    } finally {
      this.stickerMesh.instanceColor.array.set(savedColors); this.stickerMesh.instanceColor.needsUpdate=true;
      this.model.rotation.copy(rotation);this.model.scale.copy(scale);this.renderer.setRenderTarget(previous);target.dispose();this.drawGL();
    }
  }

  dragCandidates(sticker) {
    if (!this.renderer) return super.dragCandidates(sticker);
    const face=sticker.dataset.face,index=Number(sticker.dataset.index),normal=normals[face];
    const p=new THREE.Vector3(...stickerAddress(face,Math.floor(index/this.size),index%this.size,this.size));
    p.addScaledVector(new THREE.Vector3(...normal),.491);
    this.scene.updateMatrixWorld(true);
    const box=this.stage.getBoundingClientRect();
    const project=v=>{const q=this.model.localToWorld(v.clone()).project(this.glCamera);return [q.x*box.width/2,-q.y*box.height/2];};
    const start=project(p);
    return [0,1,2].filter(axis=>!normal[axis] && (sticker.id!=='focus-grid' || axis===0)).map(axis=>{
      const sign=sticker.id==='focus-grid'?1:p.getComponent(axis)<0?-1:1;
      const faceToken=[['L','R'],['D','U'],['B','F']][axis][sign<0?0:1];
      const token=this.selectMove(faceToken),geometry=turnGeometry(token,this.size);
      const end=project(p.clone().applyAxisAngle(new THREE.Vector3().setComponent(axis,1),Math.sign(geometry.angle)*(axis===1?1:-1)*Math.PI/180));
      const delta=end.map((v,i)=>v-start[i]),length=Math.hypot(...delta);
      return {token,geometry,direction:delta.map(v=>v/length),pixelsPerDegree:Math.max(.65,Math.min(1.25,length))};
    });
  }

  makeLayer(selected,axis) {
    if (!this.renderer) return super.makeLayer(selected,axis);
    const matrices=[];
    this.shellHomes.forEach((home,i)=>{if(selected(home))matrices.push([this.shells,i,this.shellMatrices[i]]);});
    this.glStickers.forEach((tile,i)=>{
      const turning=selected(tile.home),marker=this.stickers.get(`${tile.face}:${tile.index}`);
      marker.toggleAttribute('data-turning',turning); if(turning)marker.dataset.turning='true';
      if(turning)matrices.push([this.stickerMesh,i,tile.matrix]);
    });
    this.preview={axis,matrices,angle:0};
    const view=this;
    return {style:{set transform(value){view.setLayerAngle(Number(/\((-?[\d.]+)deg\)/.exec(value)?.[1]||0));},get transform(){return ''; }},
      animate:(frames,options)=>({finished:view.animateGL(Number(/\((-?[\d.]+)deg\)/.exec(frames.at(-1).transform)?.[1]||0),options.duration)})};
  }

  setLayerAngle(degrees) {
    if (!this.preview) return;
    const {axis,matrices}=this.preview;
    this.preview.angle=degrees;
    const rotation=new THREE.Matrix4().makeRotationAxis(new THREE.Vector3().setComponent(axis,1),degrees*Math.PI/180*(axis===1?1:-1));
    const matrix=new THREE.Matrix4();
    for (const [mesh,i,home] of matrices) mesh.setMatrixAt(i,matrix.multiplyMatrices(rotation,home));
    this.shells.instanceMatrix.needsUpdate=this.stickerMesh.instanceMatrix.needsUpdate=true;
    this.drawGL();
  }

  animateGL(target,duration) {
    const start=this.preview.angle,began=performance.now();
    return new Promise(resolve=>{
      const tick=now=>{const t=duration?Math.min(1,(now-began)/duration):1;this.setLayerAngle(start+(target-start)*t*t*(3-2*t));if(t<1)requestAnimationFrame(tick);else resolve();};requestAnimationFrame(tick);
    });
  }

  async animate(token,duration) {
    if (!this.renderer) return super.animate(token,duration);
    if (this.reducedMotion || this.stage.hidden) return;
    const {axis,angle,selected}=turnGeometry(token,this.size);
    this.makeLayer(selected,axis); await this.animateGL(angle,duration);
  }
}
