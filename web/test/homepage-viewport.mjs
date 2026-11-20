import assert from 'node:assert/strict';

export const homeViewports = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

export async function assertHomepageViewport(page) {
  const { width, height } = page.viewportSize();
  const viewport = `${width}x${height}`;
  assert.equal(await page.evaluate(() => scrollY), 0, `${viewport}: page starts at the top`);
  assert.equal(await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth)), 0,
    `${viewport}: horizontal overflow in pixels`);
  for (const selector of ['#size', '#scramble', '#solve', '.explore', 'a[href$="?size=20"]', 'a[href$="?size=h2"]']) {
    const box = await page.locator(selector).boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height,
      `${viewport}: ${selector} in first viewport (${JSON.stringify(box)})`);
  }
  console.log(`PASS ${viewport}: solver controls and explorer links in first viewport, 0px horizontal overflow`);
}
