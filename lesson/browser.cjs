// Run with the project's web dependencies or Playwright on NODE_PATH.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require(require.resolve('playwright',{paths:[__dirname,path.join(__dirname,'../web')]}));

async function test() {
  const browser = await chromium.launch({headless:true, executablePath:process.env.CHROMIUM_PATH, timeout:90000});
  const problems = [];
  try {
    for (const width of [390,1280]) {
      const page = await browser.newPage({viewport:{width,height:width===390 ? 844 : 800},reducedMotion:'reduce'});
      page.setDefaultTimeout(60000);
      page.on('pageerror',e => problems.push(e.message));
      await page.route('**/*',route => {
        const url = route.request().url();
        if (url.startsWith('file:')) return route.continue();
        problems.push(url);
        return route.abort();
      });
      const shot = async name => {
        assert(await page.evaluate(() => document.documentElement.scrollWidth<=innerWidth));
        if (process.env.SHOTS) await page.screenshot({path:path.join(process.env.SHOTS,name+width+'.png')});
      };
      const click = id => page.locator('#'+id).click();
      const wait = text => page.waitForFunction(t => document.getElementById('status').textContent === t,text);
      const text = id => page.locator('#'+id).innerText();
      await page.goto(pathToFileURL(path.join(__dirname,'../web/last-pair.html')).href);
      await wait('Last pair');
      assert.equal(await page.locator('#cases button').count(),41);
      assert.equal(await page.locator('.option.match').getAttribute('id'),'yes');
      assert(await page.evaluate(() => document.getElementById('no').getBoundingClientRect().bottom<=innerHeight));
      await shot('start');
      const picture = () => page.locator('canvas').evaluate(c => c.toDataURL());
      const start = await picture();
      await click('locate');
      await wait('Blue–red pair');
      assert((await picture()) !== start,'locating the pair should isolate its colors');
      await shot('focus');
      await click('locate');
      assert((await picture()) === start,'leave pair view without changing stickers');
      await click('moves');
      await wait('Last pair');
      assert((await picture()) === start,'setup must reproduce the initial picture');
      await page.emulateMedia({reducedMotion:'no-preference'});
      await click('yes');
      await wait('Line · 2 yellow edges');
      assert.match(await text('feedback'),/R U R' U'/);
      await shot('line');
      await click('no');
      await wait('Dot · 0 yellow edges');
      assert.match(await text('feedback'),/F R' F' R/);
      await shot('dot');
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.keyboard.press('ArrowLeft');
      await wait('Insert · 3 / 4');
      await page.keyboard.press('ArrowRight');
      await wait('Dot · 0 yellow edges');
      await click('reset');
      assert((await picture()) === start,'reset must return to the choice');
      await click('next');
      assert.equal(await page.locator('.option.match').getAttribute('id'),'no');
      await shot('swap');
      await click('next');
      for (let i=0;i<4;i++) await click('step');
      await wait('Cube solved');
      await click('next');
      await click('next');
      assert.match(await text('feedback'), /Both/);
      await click('browse');
      await shot('cases');
      await page.locator('#cases button').last().click();
      await shot('last');
      await click('nextPair');
      assert.equal(await text('browse'),'Pair 1 of 41');
      await click('prevPair');
      assert.equal(await text('browse'),'Pair 41 of 41');
      await click('nextPair');
      // Every case has both a dot trap and a reversed cue, plus four ties.
      const errors = await page.evaluate(() => {
        const $ = id => document.getElementById(id);
        const errors = [];
        for (let i=0;i<41;i++) {
          for (let j=0;j<8;j++) {
            const a = document.querySelector('.match'), b = document.querySelector('.option:not(.match)');
            const count = el => el.querySelectorAll('.lit').length - 1;
            if (count(a)<2 || count(a)<count(b) || (j<2 && count(b)!==0) || (j>=4 && count(a)!==count(b)))
              errors.push([i,j,'edges']);
            if (document.documentElement.scrollWidth>innerWidth) errors.push([i,j,'width']);
            $('next').click();
          }
          $('nextPair').click();
        }
        return errors;
      });
      assert.deepEqual(errors,[]);
      await page.close();
      console.log('Passed',width,'px');
    }
    assert.deepEqual(problems,[]);
  } finally { await browser.close(); }
}
// A browser that dies between the widths leaves nothing to wait for, so only a finished run may pass.
process.exitCode = 1;
test().then(() => {process.exitCode=0;},console.error);
