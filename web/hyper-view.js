import * as THREE from './three.module.js';
export const axes = 'XYZW';
export const viewPlanes = ['XY','XZ','XW','YZ','YW','ZW'];
export const cellNames = ['X− · left','X+ · right','Y− · below','Y+ · above','Z− · back','Z+ · front','W− · inner','W+ · outer'];
const palette = ['#e68542','#ed5261','#ead45a','#e9ece5','#578ee0','#56bb83','#a67ce3','#4bc7cf'];
const faces = [0,2,3,0,3,1,4,5,7,4,7,6,0,1,5,0,5,4,2,6,7,2,7,3,0,4,6,0,6,2,1,3,7,1,7,5];
export function rotate4(point, angles) {
 const p=[...point];
 viewPlanes.forEach((plane,i)=>{const a=axes.indexOf(plane[0]),b=axes.indexOf(plane[1]),c=Math.cos(angles[i]),s=Math.sin(angles[i]);[p[a],p[b]]=[c*p[a]-s*p[b],s*p[a]+c*p[b]];});
 return p;
}
export class HyperView {
 constructor(root,onChange,onTwist) {
  this.root=root;this.onChange=onChange;this.onTwist=onTwist;this.pendingChoice=null;
  this.settings={angles:[.18,-.28,.27,.1,.15,-.2],cell:1,piece:null,faceShrink:.66,stickerShrink:.82,clip:3};
  root.innerHTML=`<div class="hyper-heading"><span class="eyebrow">FOUR DIMENSIONS</span><output id="hyper-selection">Choose a piece</output></div>
   <div id="hyper-stage" tabindex="0" aria-label="4D puzzle; select a sticker, then choose its tangent plane"></div>
   <div class="hyper-controls"><section><h2>Which cell?</h2><nav id="cell-atlas" aria-label="All eight cells"></nav></section>
   <section id="plane-chooser" aria-label="Tangent plane chooser"><h2>Twist this cell</h2><p id="plane-prompt" class="muted">Choose a plane. The whole slice turns.</p><div id="hyper-twists"></div></section>
   <details><summary>Rotate the view · 6 planes</summary><div id="hyper-rotations"></div></details>
   <details><summary>Spacing & clipping</summary><label>Cell spacing <input id="face-shrink" type="range" min=".35" max=".88" step=".01"></label><label>Sticker size <input id="sticker-shrink" type="range" min=".45" max=".96" step=".01"></label><label>W clipping <input id="hyper-clip" type="range" min="-2" max="3" step=".1"></label></details></div>`;
  this.stage=root.querySelector('#hyper-stage');
  // Escape also works from the choice that receives focus after a drag.
  root.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&(this.drag||this.pendingChoice)){e.preventDefault();this.clearChoice(true);}
   // One held Enter must not follow focus into another turn activation.
   if(e.key==='Enter'&&e.repeat&&(e.target===this.stage||e.target.closest('[data-hyper-move]'))){e.preventDefault();return;}
   // Moving focus must not activate the newly focused turn button.
   if(e.key==='Enter'&&e.target===this.stage){e.preventDefault();root.querySelector('#hyper-twists button').focus();}
  });
  for(let cell=0;cell<8;cell++) {
   const button=document.createElement('button');button.dataset.cell=cell;button.setAttribute('aria-label',`Focus ${cellNames[cell]}`);
   button.innerHTML=`<span>${cellNames[cell]}</span><span class="atlas-colors" aria-hidden="true"></span>`;
   button.onclick=()=>this.focusCell(cell);root.querySelector('#cell-atlas').append(button);
  }
  viewPlanes.forEach((plane,i)=>{
   const label=document.createElement('label');label.textContent=plane;
   const input=document.createElement('input');input.type='range';input.min=-3.14;input.max=3.14;input.step=.01;input.dataset.viewPlane=plane;input.setAttribute('aria-label',`Rotate view ${plane}`);
   input.oninput=()=>{this.settings.angles[i]=Number(input.value);this.refresh();};label.append(input);root.querySelector('#hyper-rotations').append(label);
  });
  for(const [id,key] of [['face-shrink','faceShrink'],['sticker-shrink','stickerShrink'],['hyper-clip','clip']])root.querySelector('#'+id).oninput=e=>{this.settings[key]=Number(e.target.value);this.refresh();};
  try {
   this.renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});this.renderer.setPixelRatio(Math.min(devicePixelRatio,2));this.stage.append(this.renderer.domElement);
   this.renderer.domElement.setAttribute('aria-label','Perspective 4D puzzle');
   this.scene=new THREE.Scene();this.pickScene=new THREE.Scene();
   this.camera=new THREE.PerspectiveCamera(40,1,.1,80);this.camera.position.set(5,3.8,8);this.camera.lookAt(0,0,0);
   this.target=new THREE.WebGLRenderTarget(1,1);this.target.texture.colorSpace=THREE.NoColorSpace;
   this.stage.addEventListener('pointerdown',e=>{if(!e.isPrimary)return;this.clearChoice();this.drag={x:e.clientX,y:e.clientY,id:e.pointerId};this.stage.setPointerCapture(e.pointerId);});
   this.stage.addEventListener('pointerup',e=>{
    if(!this.drag||e.pointerId!==this.drag.id)return;
    const distance=Math.hypot(e.clientX-this.drag.x,e.clientY-this.drag.y);const id=this.pick(this.drag.x,this.drag.y);this.drag=null;
    if(id!==null){this.select(id);if(distance>8){this.pendingChoice={slot:id,cell:this.settings.cell};root.querySelector('#plane-prompt').textContent='Choose the intended plane and direction.';root.querySelector('#plane-chooser').classList.add('needs-choice');root.querySelector('#hyper-twists button').focus({preventScroll:true});}}
   });
   this.stage.addEventListener('pointercancel',e=>{if(this.drag&&e.pointerId===this.drag.id)this.clearChoice(true);});
   this.stage.addEventListener('lostpointercapture',e=>{if(this.drag&&e.pointerId===this.drag.id)this.clearChoice();});
   window.addEventListener('blur',()=>{if(this.drag)this.clearChoice();});
   document.addEventListener('visibilitychange',()=>{if(document.hidden&&this.drag)this.clearChoice();});
   new ResizeObserver(()=>this.draw()).observe(this.stage);
  }catch{this.stage.textContent='3D view unavailable. Choose a cell and plane below.';this.renderer=null;}
 }
 export(){return structuredClone(this.settings);}
 clearChoice(focus=false){
  const drag=this.drag;this.drag=null;
  if(drag&&this.stage.hasPointerCapture(drag.id))this.stage.releasePointerCapture(drag.id);
  this.pendingChoice=null;
  this.root.querySelector('#plane-chooser').classList.remove('needs-choice');
  this.root.querySelector('#plane-prompt').textContent='Choose a plane. The whole slice turns.';
  if(focus)this.stage.focus({preventScroll:true});
 }
 restore(settings){this.clearChoice();this.settings=structuredClone(settings);this.refresh(false);}
 focusCell(cell){
  this.clearChoice();this.settings.cell=cell;
  // A proper plane rotation brings either W facet into the spatial view.
  const axis=Math.floor(cell/2),sign=cell%2?1:-1;
  this.settings.angles=[0,0,0,0,0,0];
  if(axis===0)this.settings.angles[1]=sign*Math.PI/2;
  if(axis===1)this.settings.angles[3]=sign*Math.PI/2;
  if(axis===2&&sign<0)this.settings.angles[1]=Math.PI;
  if(axis===3)this.settings.angles[5]=-sign*Math.PI/2;
  this.refresh();
 }
 select(slot){this.clearChoice();const id=this.state.ids[slot];this.settings.piece=id;this.settings.cell=this.state.slots[slot].cell;this.refresh();}
 render(state){if(this.state?.size!==state.size)this.settings.piece=null;this.state=state;this.refresh(false);}
 refresh(notify=true){
  if(!this.state)return;
  const s=this.settings,n=this.state.size;
  for(const button of this.root.querySelectorAll('[data-cell]')){
   const cell=Number(button.dataset.cell);button.setAttribute('aria-pressed',String(cell===s.cell));
   button.querySelector('.atlas-colors').replaceChildren(...this.state.slots.flatMap((slot,i)=>slot.cell===cell?[Object.assign(document.createElement('i'),{style:`background:${palette[this.state.slots[this.state.ids[i]].cell]}`})]:[]));
  }
  this.root.querySelector('#hyper-selection').textContent=s.piece===null?`${this.state.pieces} pieces · ${this.state.ids.length} stickers`:`Piece ${this.state.slots[s.piece].position.join(', ')} selected`;
  const tangent=[...axes].filter((_,i)=>i!==Math.floor(s.cell/2));
  const planes=[tangent[0]+tangent[1],tangent[0]+tangent[2],tangent[1]+tangent[2]];
  const twistRoot=this.root.querySelector('#hyper-twists'),focusedToken=twistRoot.contains(document.activeElement)?document.activeElement.dataset.hyperMove:null;twistRoot.replaceChildren();
  for(const plane of planes){
   const row=document.createElement('div');row.className='plane-row';const name=document.createElement('strong');name.textContent=plane;row.append(name);
   for(const [suffix,label] of [['','+90°'],["'",'−90°'],['2','180°']]){
    const token=axes[Math.floor(s.cell/2)]+(s.cell%2?'+':'-')+':'+plane+suffix;
    const button=document.createElement('button');button.textContent=label;button.dataset.hyperMove=token;button.setAttribute('aria-label',`Twist ${token}`);button.onclick=()=>{this.stage.focus({preventScroll:true});this.onTwist(token);};row.append(button);
   }twistRoot.append(row);
  }
  if(focusedToken)[...twistRoot.querySelectorAll('button')].find(button=>button.dataset.hyperMove===focusedToken)?.focus({preventScroll:true});
  this.root.querySelectorAll('[data-view-plane]').forEach((input,i)=>input.value=s.angles[i]);
  for(const [id,key]of [['face-shrink','faceShrink'],['sticker-shrink','stickerShrink'],['hyper-clip','clip']])this.root.querySelector('#'+id).value=s[key];
  if(this.renderer){this.geometry();this.draw();}
  if(notify)this.onChange();
 }
 geometry(){
  const positions=[],colors=[],picks=[];this.centers=[];this.visibleSlots=[];
  const s=this.settings,n=this.state.size;
  const selected=s.piece===null?null:this.state.slots[s.piece].position;
  const project=p=>{const q=rotate4(p,s.angles);const factor=4/(4-q[3]);return q.slice(0,3).map(v=>v*factor);};
  for(let i=0;i<this.state.slots.length;i++){
   const slot=this.state.slots[i],normalAxis=Math.floor(slot.cell/2),tangent=[0,1,2,3].filter(a=>a!==normalAxis),id=this.state.ids[i];
   const center=slot.position.map((v,a)=>a===normalAxis?(slot.cell%2?1:-1)*1.55:v/n*s.faceShrink*1.5);
   if(rotate4(center,s.angles)[3]>s.clip){this.centers.push(null);continue;}
   this.centers.push(project(center));this.visibleSlots.push(i);const corners=[];
   for(let corner=0;corner<8;corner++){const p=[...center];tangent.forEach((a,j)=>p[a]+=((corner>>j&1)?1:-1)*s.faceShrink*s.stickerShrink*.73/n);corners.push(project(p));}
   const samePiece=selected&&this.state.slots[id].position.every((v,a)=>v===selected[a]);
   const color=new THREE.Color(samePiece?'#fff4b6':palette[this.state.slots[id].cell]);
   for(const corner of faces){positions.push(...corners[corner]);colors.push(color.r,color.g,color.b);picks.push(((i+1)&255)/255,((i+1)>>8)/255,0);}
  }
  this.mesh?.geometry.dispose();this.mesh?.material.dispose();this.pickMesh?.material.dispose();if(this.mesh)this.scene.remove(this.mesh);if(this.pickMesh)this.pickScene.remove(this.pickMesh);
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  this.mesh=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide}));this.scene.add(this.mesh);
  const pickGeometry=geometry.clone();pickGeometry.setAttribute('color',new THREE.Float32BufferAttribute(picks,3));this.pickMesh?.geometry.dispose();
  this.pickMesh=new THREE.Mesh(pickGeometry,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,toneMapped:false}));this.pickScene.add(this.pickMesh);
 }
 draw(){
  if(!this.renderer||this.root.hidden)return;
  const {width,height}=this.stage.getBoundingClientRect();if(!width||!height)return;
  this.renderer.setSize(width,height,false);this.camera.aspect=width/height;this.camera.updateProjectionMatrix();
  this.renderer.setRenderTarget(null);this.renderer.render(this.scene,this.camera);
 }
 pick(x,y){
  if(!this.renderer)return null;
  const box=this.renderer.domElement.getBoundingClientRect();if(x<box.left||y<box.top||x>=box.right||y>=box.bottom)return null;
  const width=this.renderer.domElement.width,height=this.renderer.domElement.height;
  this.target.setSize(width,height);const pixel=new Uint8Array(4);
  this.renderer.setRenderTarget(this.target);this.renderer.render(this.pickScene,this.camera);
  this.renderer.readRenderTargetPixels(this.target,Math.floor((x-box.left)/box.width*width),height-1-Math.floor((y-box.top)/box.height*height),1,1,pixel);
  this.renderer.setRenderTarget(null);
  const id=pixel[0]+256*pixel[1]-1;return id>=0&&id<this.state.ids.length?id:null;
 }
 visiblePixelMatches(x,y,id){
  const box=this.renderer.domElement.getBoundingClientRect(),width=this.renderer.domElement.width,height=this.renderer.domElement.height,pixel=new Uint8Array(4);
  this.target.setSize(width,height);this.renderer.setRenderTarget(this.target);this.renderer.render(this.scene,this.camera);
  this.renderer.readRenderTargetPixels(this.target,Math.floor((x-box.left)/box.width*width),height-1-Math.floor((y-box.top)/box.height*height),1,1,pixel);this.renderer.setRenderTarget(null);
  if(id===null)return pixel[3]===0;
  const source=this.state.ids[id],selected=this.settings.piece;
  const same=selected!==null&&this.state.slots[source].position.every((v,a)=>v===this.state.slots[selected].position[a]);
  const color=new THREE.Color(same?'#fff4b6':palette[this.state.slots[source].cell]);
  return [color.r,color.g,color.b].every((v,i)=>Math.abs(pixel[i]-Math.round(v*255))<=1)&&pixel[3]===255;
 }
 referencePick(x,y){
  const box=this.renderer.domElement.getBoundingClientRect(),ray=new THREE.Raycaster();
  const width=this.renderer.domElement.width,height=this.renderer.domElement.height;
  x=box.left+(Math.floor((x-box.left)/box.width*width)+.5)/width*box.width;
  y=box.top+(Math.floor((y-box.top)/box.height*height)+.5)/height*box.height;
  ray.setFromCamera(new THREE.Vector2((x-box.left)/box.width*2-1,1-(y-box.top)/box.height*2),this.camera);
  this.mesh.updateMatrixWorld(true);const hit=ray.intersectObject(this.mesh)[0];return hit?this.visibleSlots[Math.floor(hit.faceIndex/12)]:null;
 }
 screenPoint(slot){if(!this.centers[slot])return null;const box=this.stage.getBoundingClientRect(),p=new THREE.Vector3(...this.centers[slot]).project(this.camera);return [box.left+(p.x+1)*box.width/2,box.top+(1-p.y)*box.height/2];}
}
