import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createWriteStream} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {solved,apply,cycleCase} from '../masked-cube.js';
const recording=process.argv.includes('--record'),exported=process.argv.includes('--export'),root=fileURLToPath(new URL(exported?'../../dist/web/':'../',import.meta.url)),evidence=fileURLToPath(new URL('../../../evidence/',import.meta.url));
await mkdir(evidence,{recursive:true});
const version=exported?JSON.parse(await readFile(path.join(root,'version.json'),'utf8')).version:null,casePath=exported?`/case.${version}.html`:'/case.html';
const home=await readFile(path.join(root,'index.html'),'utf8');
assert.match(home,/class="explore" href="\.\/explorer(?:\.[a-f0-9]{16})?\.html"/);
assert.match(home,/class="case-link" href="\.\/case(?:\.[a-f0-9]{16})?\.html"/);
const server=createServer(async(req,res)=>{
 try{const name=decodeURIComponent(new URL(req.url,'http://local').pathname),file=path.resolve(root,'.'+name);if(!file.startsWith(root))throw Error('Invalid path');const data=await readFile(file);res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream');res.end(data);}catch{res.statusCode=404;res.end('Not found');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,headless:true,args:['--no-sandbox']}),errors=[],results=[];
async function waitRoutes(page){await page.waitForFunction(()=>/^\d[\d,]* routes?$|Invalid case/.test(document.querySelector('#route-count').textContent));}
async function setCase(page,s){
 for(const type of ['c','e'])for(let i=0;i<s[type+'p'].length;i++){
  await page.locator('#position').selectOption(type+i);
  await page.locator('#piece').selectOption(s[type+'p'][i]===null?'':String(s[type+'p'][i]));
  if(s[type+'p'][i]!==null)await page.locator('#orientation').selectOption(String(s[type+'o'][i]));
 }await waitRoutes(page);
}
try{
 for(const width of recording?[1440,390]:[390]){
  const context=await browser.newContext({viewport:{width,height:width===390?844:900}});
  await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',async dialog=>{errors.push('Unexpected dialog');await dialog.dismiss();});
  let finishRecording;
  if(recording&&width===1440){
   // The shared cache has a VP9-only encoder. Record real Chromium screencast
   // frames directly, avoiding Playwright's older VP8 encoder requirement.
   const cdp=await context.newCDPSession(page),encoder=spawn('/work/cache/ms-playwright/ffmpeg-1013/ffmpeg-linux',['-loglevel','error','-f','image2pipe','-vcodec','mjpeg','-framerate','10','-i','pipe:0','-an','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-b:v','600k','-threads','1','-y',path.join(evidence,'case-1440.webm')]);
   encoder.stderr.pipe(createWriteStream(path.join(evidence,'video-encoder.log')));
   const encoded=new Promise((resolve,reject)=>{encoder.on('error',reject);encoder.on('exit',code=>code===0?resolve():reject(Error(`Video encoder exited ${code}`)));});
   let latest,frames=0;
   cdp.on('Page.screencastFrame',event=>{latest=Buffer.from(event.data,'base64');cdp.send('Page.screencastFrameAck',{sessionId:event.sessionId}).catch(()=>{});});
   await cdp.send('Page.startScreencast',{format:'jpeg',quality:65,maxWidth:1440,maxHeight:900});
   const timer=setInterval(()=>{if(latest){encoder.stdin.write(latest);frames++;}},100);
   finishRecording=async()=>{clearInterval(timer);await cdp.send('Page.stopScreencast');encoder.stdin.end();await encoded;assert(frames>20);console.log(`Recorded ${frames} real screencast frames at 1440×900, VP9, 10fps`);};
  }
  await page.goto(origin+casePath);await waitRoutes(page);
  await page.getByText('Ways home',{exact:true}).waitFor();assert.equal(await page.locator('#route-count').textContent(),'4 routes');
  assert((await page.locator('#route-list').textContent()).includes('Ab Permutation'));
  assert((await page.locator('#route-list').textContent()).includes('9 HTM · 9 STM'));
  const shot=async name=>{if(recording)await page.screenshot({path:path.join(evidence,`${name}-${width}.png`),fullPage:true});};
  await shot('cycle');
  // Tap a facelet: every sticker of that piece greys together, the verdict and
  // count update without a submit step, then place and orient via native picks.
  await page.locator('[data-piece="c0"]').first().click();assert.equal(await page.locator('#piece').inputValue(),'');assert.equal(await page.locator('[data-piece="c0"].grey').count(),3);
  await page.locator('#piece').selectOption('1');await page.locator('#orientation').selectOption('1');assert.match(await page.locator('#validity').textContent(),/twisted corner.*alone/);
  assert(await page.locator('#live-start').isDisabled());await shot('invalid');
  await page.locator('#cycle').click();await waitRoutes(page);
  await page.locator('#route-list button').first().click();await page.waitForFunction(()=>document.querySelector('#playback-progress').textContent.includes('Cared-about pieces home'),null,{timeout:15000});
  const playback=await page.locator('#playback-net span').evaluateAll(nodes=>nodes.map(x=>x.style.backgroundColor));assert.equal(new Set(playback.slice(0,9)).size,1);
  await shot('playback');
  await page.locator('summary').filter({hasText:'Look for a shorter route'}).click();
  await page.locator('#live-start').click();await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('complete at this depth'),null,{timeout:20000});
  assert.match(await page.locator('#live-status').textContent(),/^2 shortest routes · 9 moves/);assert.equal(await page.locator('#live-results .route-row').count(),2);
  await shot('live');
  await setCase(page,apply(solved(),'R L'));await page.locator('#live-depth').fill('2');await page.locator('#live-start').click();
  await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('complete at this depth'),null,{timeout:15000});
  assert.match(await page.locator('#live-status').textContent(),/^2 shortest routes · 2 moves/);
  assert.equal(await page.locator('#live-results .route-row').count(),2);
  const commutingRoutes=await page.locator('#live-results').textContent();
  assert(commutingRoutes.includes("R' L'"));assert(commutingRoutes.includes("L' R'"));await shot('opposite');
  for(const faces of ['RU','RUF','RUD']){
   await setCase(page,apply(solved(),'R U'));await page.locator('#move-set').selectOption(faces);await page.locator('#live-depth').fill('2');await page.locator('#live-start').click();
   await page.waitForFunction(()=>document.querySelector('#live-status').textContent.includes('complete at this depth'),null,{timeout:15000});assert.match(await page.locator('#live-status').textContent(),/2 moves/);
  }
  await page.locator('#cycle').click();await page.locator('#live-depth').fill('12');await page.locator('#move-set').selectOption('URFDLB');await page.locator('#live-start').click();await page.locator('#live-cancel').click();assert(await page.locator('#live-start').isEnabled());assert.match(await page.locator('#live-status').textContent(),/Stopped/);
  await page.locator('#live-start').click();await page.locator('#grey-rest').click();assert.equal(await page.locator('#live-results .route-row').count(),0);assert(await page.locator('#live-cancel').isHidden());await waitRoutes(page);
  assert((await page.locator('#route-list .route-row').count())===8);assert(await page.locator('#more-routes').isVisible());await shot('limit');
  const before=await page.locator('#route-list .route-row').count();await page.locator('#more-routes').click();assert.equal(await page.locator('#route-list .route-row').count(),before+8);
  // Exactly one real library route, then zero real library routes.
  await setCase(page,apply(solved(),"U R U' R' U"));assert.equal(await page.locator('#route-count').textContent(),'1 route');await shot('single');
  await setCase(page,apply(solved(),'R U F L D B'));assert.equal(await page.locator('#route-count').textContent(),'0 routes');await shot('empty');
  await page.locator('#clear').click();await waitRoutes(page);assert.equal(await page.locator('#route-count').textContent(),'36,096 routes');assert.equal(await page.locator('#route-list .route-row').count(),8);await shot('all-grey');
  await page.locator('#route-filter').fill('Corner & Edge');assert.equal(await page.locator('#route-list .route-row').count(),8);assert.match(await page.locator('#route-list').textContent(),/Corner & Edge in Top/);await shot('long-names');await page.locator('#route-filter').fill('');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'No horizontal overflow');
  results.push({width,editor:'tap, pick, orientation, immediate validity',library:'4 cycle, 1 route, 0 routes, 36,096 unmasked completions; limit 8 and +N more',playback:'one tap solves full representative',live:'2 shortest nine-move routes; both R/L commuting orders at depth 2; four move choices; cancel; edit cancels stale results',dialogs:0});
  if(finishRecording)await finishRecording();await context.close();
 }
 assert.deepEqual(errors,[]);await writeFile(path.join(evidence,recording?'browser-recording.json':'browser-editor.json'),JSON.stringify({browser:browser.version(),exported,version,results,errors},null,2)+'\n');console.log('PASS browser:',JSON.stringify(results));
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
