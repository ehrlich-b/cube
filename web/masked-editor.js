import {cornerNames,edgeNames,cornerFacelets,edgeFacelets,solved,blank,cycleCase,validity,stickers,colors,applyStickers,tokens,counts} from './masked-cube.js';
const $=id=>document.getElementById(id);
let mask=cycleCase(),selected={type:'c',pos:0},revision=0,routes=[],shown=8,live=[],liveShown=8,searchWorker,playbackTimer;
const libraryWorker=new Worker(new URL('./masked-worker.js',import.meta.url),{type:'module'});
function option(value,text){const el=document.createElement('option');el.value=value;el.textContent=text;return el;}
for(const [type,names] of [['c',cornerNames],['e',edgeNames]])names.forEach((name,pos)=>$('position').append(option(type+pos,name)));
function pickControls(){
 const {type,pos}=selected,names=type==='c'?cornerNames:edgeNames;
 $('position').value=type+pos;
 $('piece').replaceChildren(option('','Grey · don’t care'),...names.map((name,i)=>option(i,name)));
 $('piece').value=mask[type+'p'][pos]??'';
 $('orientation').replaceChildren(...Array.from({length:type==='c'?3:2},(_,i)=>option(i,type==='c'?['U/D sticker first','Twist clockwise','Twist counterclockwise'][i]:['Unflipped','Flipped'][i])));
 $('orientation').value=mask[type+'o'][pos];$('orientation').disabled=mask[type+'p'][pos]===null;
}
function net(target,out,interactive=false){
 const faces=[];
 for(let f=0;f<6;f++){
  const face=document.createElement('div');face.className='case-face';face.dataset.face=f;
  for(let j=0;j<9;j++){
   const index=f*9+j;let type='c',pos=cornerFacelets.findIndex(fs=>fs.includes(index));
   if(pos<0){type='e';pos=edgeFacelets.findIndex(fs=>fs.includes(index));}
   const node=document.createElement(interactive&&pos>=0?'button':'span');
   node.style.background=out[index]===null?'#c4c9c5':colors[out[index]];
   if(j===4)node.textContent='URFDLB'[f];
   if(interactive&&pos>=0){
    const names=type==='c'?cornerNames:edgeNames,cared=mask[type+'p'][pos]!==null;
    node.classList.toggle('grey',!cared);node.classList.toggle('selected',type===selected.type&&pos===selected.pos);
    node.dataset.piece=type+pos;node.setAttribute('aria-label',`${names[pos]} · ${cared?'keep; tap to grey':'grey; tap to keep'}`);node.setAttribute('aria-pressed',String(cared));
    node.onclick=()=>{selected={type,pos};mask[type+'p'][pos]=cared?null:pos;mask[type+'o'][pos]=0;edit();};
   }
   face.append(node);
  }faces.push(face);
 }$(target).replaceChildren(...faces);
}
function stopSearch(message='Stopped. Routes found so far are kept.'){
 searchWorker?.terminate();searchWorker=null;$('live-cancel').hidden=true;$('live-start').disabled=!validity(mask).valid;
 if(message)$('live-status').textContent=message;
}
function stopPlayback(){clearTimeout(playbackTimer);playbackTimer=null;}
function edit(){
 revision++;stopSearch('Search runs only when you ask.');stopPlayback();$('case-playback').hidden=true;
 const verdict=validity(mask);$('validity').textContent=verdict.reason;$('validity').classList.toggle('invalid',!verdict.valid);
 $('care-count').textContent=`${[...mask.cp,...mask.ep].filter(x=>x!==null).length} / 20 kept`;
 pickControls();net('case-net',stickers(mask),true);routes=[];shown=8;live=[];liveShown=8;renderRoutes();renderLive();
 $('route-count').textContent=verdict.valid?'Checking…':'Invalid case';$('live-start').disabled=!verdict.valid;
 if(verdict.valid)libraryWorker.postMessage({type:'library',id:revision,mask:structuredClone(mask)});
}
function play(route,liveRoute=false){
 stopPlayback();$('case-playback').hidden=false;
 $('playback-name').textContent=route.name;
 const notation=liveRoute?route.notation:route.solution;
 // Complete the grey pieces using a reachable library representative, or show
 // only the tracked pieces for live search, where unknowns remain unknown.
 let out=liveRoute?stickers(mask):stickers(route.state),moves=tokens(notation),index=0;
 $('playback-moves').textContent=notation||'Already home';
 const frame=()=>{net('playback-net',out);$('playback-progress').textContent=`${index} / ${moves.length}${index===moves.length?' · Cared-about pieces home':''}`;if(index<moves.length)playbackTimer=setTimeout(()=>{out=applyStickers(out,moves[index++]);frame();},250);};frame();
 $('case-playback').scrollIntoView({behavior:'smooth',block:'nearest'});
}
function row(route,isLive=false){
 const el=document.createElement('article');el.className='route-row';
 const body=document.createElement('div'),title=document.createElement('h3'),code=document.createElement('code'),meta=document.createElement('small'),button=document.createElement('button');
 title.textContent=route.name;code.textContent=(isLive?route.notation:route.solution)||'Already home';
 const count=isLive?counts(route.notation):route;meta.textContent=`${count.htm} HTM · ${count.stm} STM${isLive?'':` · ${route.caseID}`}`;
 body.append(title,code,meta);
 if(!isLive){const details=document.createElement('details'),summary=document.createElement('summary'),setup=document.createElement('code');summary.textContent=`From solved · grip ${route.rotation||'home'} · U before ${route.pre||'none'} · U after ${route.post||'none'}`;setup.textContent=route.setup;details.append(summary,setup);body.append(details);}
 button.textContent='Play →';button.setAttribute('aria-label',`Play ${route.name}`);button.onclick=()=>play(route,isLive);el.append(body,button);return el;
}
function renderRoutes(){
 const query=$('route-filter').value.trim().toLowerCase(),filtered=routes.filter(r=>(r.name+' '+r.caseID).toLowerCase().includes(query));
 $('route-list').replaceChildren(...filtered.slice(0,shown).map(r=>row(r)));
 if(validity(mask).valid)$('route-count').textContent=`${filtered.length.toLocaleString()} ${filtered.length===1?'route':'routes'}`;
 if(!filtered.length){const p=document.createElement('p');p.className='hint';p.textContent=validity(mask).valid?'No matching library route. Try live search or keep fewer pieces.':'Fix the case to see routes.';$('route-list').append(p);}
 $('more-routes').hidden=filtered.length<=shown;$('more-routes').textContent=`+${filtered.length-shown} more · show next 8`;
}
function renderLive(){$('live-results').replaceChildren(...live.slice(0,liveShown).map(r=>row(r,true)));$('more-live').hidden=live.length<=liveShown;$('more-live').textContent=`+${live.length-liveShown} more · show next 8`;}
libraryWorker.onmessage=({data})=>{if(data.id!==revision)return;if(data.type==='error'){$('route-count').textContent=data.message;return;}routes=data.routes;$('route-count').textContent=`${routes.length.toLocaleString()} routes`;renderRoutes();};
libraryWorker.onerror=()=>{$('route-count').textContent='Library unavailable. Reload to retry.';};
$('position').onchange=()=>{selected={type:$('position').value[0],pos:Number($('position').value.slice(1))};pickControls();net('case-net',stickers(mask),true);};
$('piece').onchange=()=>{const {type,pos}=selected,value=$('piece').value;mask[type+'p'][pos]=value===''?null:Number(value);edit();};
$('orientation').onchange=()=>{mask[selected.type+'o'][selected.pos]=Number($('orientation').value);edit();};
$('cycle').onclick=()=>{mask=cycleCase();edit();};$('grey-rest').onclick=()=>{mask=cycleCase();mask.cp=mask.cp.map((v,i)=>i<3?v:null);mask.ep.fill(null);edit();};$('clear').onclick=()=>{mask=blank();edit();};$('solved').onclick=()=>{mask=solved();edit();};
$('route-filter').oninput=()=>{shown=8;renderRoutes();};
$('more-routes').onclick=()=>{shown+=8;renderRoutes();};$('more-live').onclick=()=>{liveShown+=8;renderLive();};
$('live-start').onclick=()=>{
 stopSearch(null);live=[];liveShown=8;renderLive();
 const options={faces:$('move-set').value,maxDepth:Number($('live-depth').value),timeMs:Number($('live-time').value)*1000};
 searchWorker=new Worker(new URL('./masked-worker.js',import.meta.url),{type:'module'});
 $('live-start').disabled=true;$('live-cancel').hidden=false;$('live-status').textContent='Looking for shortest routes…';
 searchWorker.onmessage=({data})=>{
  if(data.id!==revision)return;
  if(data.type==='solution'){live.push({name:`Live route ${live.length+1}`,notation:data.notation});renderLive();}
  if(data.type==='depth')$('live-status').textContent=`Searching ${data.depth} moves · ${live.length} routes found`;
  if(data.type==='done'){stopSearch(null);$('live-status').textContent=`${data.solutions} shortest routes${data.depth===null?'':` · ${data.depth} moves`}${data.timedOut?' · time limit; more may exist':data.depth===null?` · none within ${options.maxDepth} moves`:' · complete at this depth'}`;}
  if(data.type==='error')stopSearch(data.message);
 };
 searchWorker.onerror=()=>stopSearch('Search unavailable. Reload to retry.');
 searchWorker.postMessage({type:'search',id:revision,mask:structuredClone(mask),options});
};
$('live-cancel').onclick=()=>stopSearch();$('stop-playback').onclick=()=>{stopPlayback();$('playback-progress').textContent+=' · Paused';};
window.addEventListener('pagehide',()=>{stopSearch(null);libraryWorker.terminate();stopPlayback();});
edit();
