// Read what the browser painted. Text and canvases can be present in the page
// but transparent, covered, clipped or removed, so compare against a screenshot.

/** Decode a screenshot into the page. Later reads use positions on that screenshot. */
export async function shoot(page, { fullPage = true, path } = {}) {
  const png = await page.screenshot({ fullPage, path, scale: 'css' });
  await page.evaluate(async ({ png, fullPage }) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const [x, y] = fullPage ? [scrollX, scrollY] : [0, 0];
    globalThis.shot = { ctx, x, y, width: image.width, height: image.height, fullPage };
  }, { png: png.toString('base64'), fullPage });
}

/** After shoot(): fail unless every shown line of text has visible ink, and each
 *  required selector matches at least `count` elements with text or a picture. */
export async function painted(page, required = {}) {
  const lines = await page.evaluate(required => {
    const { ctx, x, y, width, height, fullPage } = globalThis.shot;
    const fail = (what, node) => { throw Error(`${location.hash || '#'}: ${what} ${JSON.stringify(node.textContent?.trim().slice(0, 60))} (${node.id || node.parentElement?.id || node.nodeName})`); };
    const inked = ({ left, top, right, bottom }) => {
      const [x0, y0, x1, y1] = [Math.floor(left + x), Math.floor(top + y), Math.ceil(right + x), Math.ceil(bottom + y)];
      if (x0 < 0 || y0 < 0 || x1 > width || y1 > height) return fullPage ? false : undefined;
      const { data } = ctx.getImageData(x0, y0, x1 - x0, y1 - y0);
      const low = [255, 255, 255], high = [0, 0, 0];
      for (let i = 0; i < data.length; i++) if (i % 4 < 3) {
        low[i % 4] = Math.min(low[i % 4], data[i]);
        high[i % 4] = Math.max(high[i % 4], data[i]);
      }
      return Math.max(...high.map((v, i) => v - low[i])) >= 64;
    };
    let lines = 0;
    const text = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node; node = text.nextNode();) {
      if (!node.data.trim() || node.parentElement.closest('script, style, option, svg')) continue;
      if (node.parentElement.closest('details:not([open])') && !node.parentElement.closest('summary')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width < 2 || rect.height < 2) continue;
        const ink = inked(rect);
        if (ink === undefined) continue; // Outside a viewport-only screenshot.
        if (!ink) fail('text is not painted', node);
        lines++;
      }
    }
    // Removing an element also hides it, so name what each view must show.
    for (const [selector, count] of Object.entries(required)) {
      const shown = [...document.querySelectorAll(selector)].filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.width > 5 && rect.height > 5 && inked(rect);
      });
      if (shown.length < count) throw Error(`${location.hash || '#'}: ${selector} shows ${shown.length} of ${count}`);
    }
    return lines;
  }, required);
  if (!lines) throw Error('no text on the page');
  return lines;
}

/** After shoot(): the share of an element's box painted near each color. Shading
 *  scales a sticker's color, so compare hue and saturation, not brightness. */
export function colorShares(page, selector, colors) {
  return page.locator(selector).evaluate((el, colors) => {
    const { ctx, x, y } = globalThis.shot, { left, top, width, height } = el.getBoundingClientRect();
    const { data } = ctx.getImageData(Math.round(left + x), Math.round(top + y), Math.round(width), Math.round(height));
    const unit = rgb => { const size = Math.hypot(...rgb); return rgb.map(v => v / size); };
    const targets = colors.map(c => unit([1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)))), counts = colors.map(() => 0);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) {
      const rgb = [data[i], data[i + 1], data[i + 2]];
      if (Math.max(...rgb) < 48) { dark++; continue; }
      const u = unit(rgb), at = targets.findIndex(t => Math.hypot(...t.map((v, j) => v - u[j])) < 0.12);
      if (at >= 0) counts[at]++;
    }
    return { dark: dark * 4 / data.length, shares: counts.map(n => n * 4 / data.length) };
  }, colors);
}
