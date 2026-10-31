import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const [port, evidence] = process.argv.slice(2);
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined,headless:true, args:['--no-sandbox','--disable-webgl']});
try {
  for (const width of [390,1440]) for (const size of [3,7]) {
    const context = await browser.newContext({viewport:{width,height:width===390?844:900}, permissions:['clipboard-read','clipboard-write']});
    const page = await context.newPage(), errors=[];
    page.on('pageerror', e=>errors.push(String(e)));
    page.on('request', r=>{if(new URL(r.url()).host !== `127.0.0.1:${port}`) errors.push(`external: ${r.url()}`)});
    await page.goto(`http://127.0.0.1:${port}/`, {waitUntil:'load'});
    const idle=()=>page.waitForFunction(()=>!document.querySelector('#reset').disabled,{},{timeout:120000});
    await idle(); await page.locator('#size').selectOption(String(size)); await idle();
    await page.locator('#scramble').click(); await idle();
    assert.equal(await page.locator('#cube').getAttribute('data-solved'),'false');
    await page.locator('#solve').click(); await idle();
    const count=Number(await page.locator('#scrubber').getAttribute('max')); assert.ok(count>0);
    await page.locator('#speed').selectOption('70');
    await page.locator('#play').click();
    await page.waitForFunction(()=>document.querySelector('#cube').dataset.solved==='true'&&!document.querySelector('#reset').disabled, null,{timeout:300000});
    assert.equal(await page.locator('#scrubber').inputValue(),String(count));
    const state=await page.locator('#cfen').inputValue();
    await page.locator('#export').click();
    const copied=await page.evaluate(()=>navigator.clipboard.readText()); assert.equal(copied,state);
    await page.locator('#scramble').click(); await idle();
    assert.notEqual(await page.locator('#cfen').inputValue(),state);
    assert.equal(await page.locator('#cube').getAttribute('data-solved'),'false');
    await page.locator('#cfen').fill(copied); await page.locator('#import').click(); await idle();
    assert.equal(await page.locator('#cfen').inputValue(),state); assert.equal(await page.locator('#cube').getAttribute('data-solved'),'true');
    await page.locator('#stage').evaluate(e=>e.scrollIntoView({block:'center'}));
    await page.screenshot({path:`${evidence}/smoke-${size}x${size}-${width}.png`});
    assert.deepEqual(errors,[]); console.log(`PASS ${size}x${size} ${width}px, ${count} moves, CFEN round trip`);
    await context.close();
  }
} finally { await browser.close(); }
