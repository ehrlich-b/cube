// Live 3D GPU input and raster readback; expected colors come from the unchanged Python oracle.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,readdir,mkdir,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
const root=path.resolve(new URL('../../',import.meta.url).pathname),out=path.resolve(process.env.GPU_EVIDENCE||'../e/g');
assert.ok(!out.startsWith(root+'/'));await mkdir(out,{recursive:true});
const tmp=process.env.TMPDIR ?? path.resolve(root,'../tmp');await mkdir(tmp,{recursive:true});process.env.TMPDIR=process.env.TMP=process.env.TEMP=tmp;
const source=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),results=[],errors=[];
const server=createServer(async(req,res)=>{
 const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
 if(name.includes('/')||name.includes('..'))return res.writeHead(404).end();
 try{const b=await readFile(path.join(root,'dist/web',name));res.setHeader('Content-Type',({js:'text/javascript',css:'text/css',html:'text/html',wasm:'application/wasm',svg:'image/svg+xml',json:'application/json'})[name.split('.').at(-1)]||'application/octet-stream');res.end(b);}catch{res.writeHead(404).end();}
});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
const idle=p=>p.waitForFunction(()=>!document.getElementById('reset').disabled);
const snapshot=p=>p.evaluate(()=>cubeExplorer.snapshot());
const oracle=moves=>JSON.parse(execFileSync('python3',['-c',"import sys,json;sys.path.insert(0,'test');from nxn_oracle import Geometry;g=Geometry(3);s=g.replay(g.home,sys.argv[1]);print(json.dumps({f:s[i*9:(i+1)*9] for i,f in enumerate('FBLRUD')}))",moves],{cwd:root,encoding:'utf8'}));
async function expect(page,moves){await idle(page);const s=await snapshot(page),want=oracle(moves);assert.deepEqual(s.state.faces,want);assert.deepEqual(s.rendered,want);results.push({width:page.viewportSize().width,moves,historyIndex:s.historyIndex,revision:s.revision});}
async function point(page){await page.locator('#stage').scrollIntoViewIfNeeded();const b=await page.locator('#stage').boundingBox();return{x:b.x+b.width/2,y:b.y+b.height/2};}
try{
 for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:width===390?844:900},hasTouch:true,reducedMotion:'reduce'}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/${(await readdir(path.join(root,'dist/web'))).find(name=>/^explorer\.[a-f0-9]{16}\.html$/.test(name))}`);await idle(page);assert.ok(await page.locator('.explorer-canvas').isVisible());await expect(page,'');
  await page.locator('[data-move="R"]').click();await page.locator('#stage').focus();await page.keyboard.press('u');await expect(page,'R U');
  await page.locator('#undo').click();await expect(page,'R');await page.locator('#redo').click();await expect(page,'R U');
  for(const touch of [false,true]){
   await page.locator('#reset').click();await page.locator('#home-view').click();const p=await point(page),before=await snapshot(page);
   if(touch){const session=await context.newCDPSession(page);await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:1,...p}]});assert.equal(await page.locator('#stage').getAttribute('data-dragging'),'turn');await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{id:1,x:p.x+95,y:p.y+12}]});assert.equal((await snapshot(page)).historyIndex,before.historyIndex);await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await session.detach();}
   else{await page.mouse.move(p.x,p.y);await page.mouse.down();assert.equal(await page.locator('#stage').getAttribute('data-dragging'),'turn');await page.mouse.move(p.x+95,p.y+12,{steps:8});assert.equal((await snapshot(page)).historyIndex,before.historyIndex);await page.mouse.up();}
   await idle(page);const move=/Turned (.+)\./.exec(await page.locator('#notice').textContent())?.[1];assert.ok(move,'GPU raycast drag commits an explicit move');await expect(page,move);assert.equal((await snapshot(page)).historyLength,2);
  }
  await page.locator('#reset').click();const p=await point(page),before=await snapshot(page);await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x+45,p.y+5,{steps:4});await page.keyboard.press('Escape');await page.mouse.up();await expect(page,'');assert.equal((await snapshot(page)).historyLength,before.historyLength);
  const intact=await snapshot(page),h4=await page.evaluate(()=>JSON.parse(cubeAPI(JSON.stringify({op:'state',dimension:4,size:3}))).data.state.cfen);
  const badSession={version:1,size:3,history:[{cfen:h4,move:null,position:-1}],cursor:0,draft:'',scramble:'',base:'',sequence:null};
  await page.locator('#session-file').setInputFiles({name:'invalid-legacy-hypercube.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(badSession))});
  await page.waitForFunction(()=>document.getElementById('notice').classList.contains('error'));
  assert.deepEqual((await snapshot(page)).state,intact.state);assert.equal((await snapshot(page)).historyLength,intact.historyLength);
  await page.evaluate(cfen=>{location.hash=new URLSearchParams({size:'3',state:cfen});},h4);
  await page.waitForFunction(()=>document.getElementById('notice').textContent==='Open a hypercube session link instead.');
  assert.deepEqual((await snapshot(page)).state,intact.state);
  await page.locator('#cfen').fill(h4);await page.locator('#import').click();
  assert.equal(await page.locator('#notice').textContent(),'Open a hypercube session file or link instead.');assert.deepEqual((await snapshot(page)).state,intact.state);assert.equal((await snapshot(page)).historyLength,intact.historyLength);
  results.push({width,legacyCrossDimensionRejections:3,statePreserved:true});
  await context.close();console.log(`PASS live 3D GPU ${width}: raster colors, key/button input, mouse/touch raycast, preview, cancellation and history`);
 }
 assert.deepEqual(errors,[]);await writeFile(path.join(out,'receipt.json'),JSON.stringify({source,browser:browser.version(),results,errors,qualification:'Headless GPU regression, not a physical-device performance result.'},null,2)+'\n');
}finally{await browser.close();await new Promise(r=>server.close(r));}
