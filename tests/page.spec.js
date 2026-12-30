import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { serve } from '../scripts/serve.mjs';
import { urdfZip, makeGlb, makeStl, box, round } from './helpers.js';

let server, home;
test.beforeAll(async () => { server = await serve(); home = `http://localhost:${server.address().port}/`; });
test.afterAll(() => server.close());

const file = (name, bytes) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
const drawn = (page) => expect(page.locator('#save-svg')).toBeEnabled({ timeout: 20000 });
const saved = async (page, button) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(button)]); return { name: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) }; };
const svg = async (page) => (await saved(page, '#save-svg')).bytes.toString();

test.beforeEach(async ({ page }) => {
  page.problems = [];
  page.on('pageerror', (e) => page.problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') page.problems.push(m.text()); });
  page.on('request', (r) => { if (!r.url().startsWith(home) && !r.url().startsWith('blob:')) page.problems.push(`request to ${r.url()}`); });
  await page.goto(home);
});
test.afterEach(({ page }) => expect(page.problems).toEqual([]));

for (const [name, bytes, parts] of [
  ['Bracket.glb', makeGlb([{ name: 'a', solid: box(2, 1, 0.2) }, { name: 'b', solid: round(0.3, 1), at: [0, 0, 0.2] }]), 2],
  ['Knob.stl', makeStl(round(10, 20, 4)), 1],
  ['Robot.zip', urdfZip(), 2],
]) {
  test(`opens ${name} and saves both kinds of picture`, async ({ page }) => {
    await page.setInputFiles('#file', file(name, bytes));
    await drawn(page);
    await expect(page.locator('#hidden-count')).toHaveText(parts === 1 ? 'Showing the only part' : `Showing all ${parts} parts`);
    const base = name.replace(/\.\w+$/, ''), one = await saved(page, '#save-svg');
    expect(one.name).toBe(`${base}.svg`);
    expect(one.bytes.toString()).toContain(`<title>Line drawing of ${base}</title>`);
    for (const size of ['1200', '4800']) {
      await page.selectOption('#png-size', size);
      const png = await saved(page, '#save-png');
      expect(png.name).toBe(`${base}.png`);
      expect(Math.max(png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20))).toBe(Number(size));
      // Clear in the corner and in the middle of a face, solid on the lines
      const alpha = await page.evaluate(async (b64) => {
        const image = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))])), c = new OffscreenCanvas(image.width, image.height), g = c.getContext('2d');
        g.drawImage(image, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let clear = 0, solid = 0;
        for (let i = 3; i < d.length; i += 4) { if (d[i] === 0) clear++; if (d[i] === 255) solid++; }
        return { corner: d[3], clear: clear / (c.width * c.height), solid };
      }, png.bytes.toString('base64'));
      expect(alpha.corner).toBe(0);
      expect(alpha.clear).toBeGreaterThan(0.8);
      expect(alpha.solid).toBeGreaterThan(100);
    }
  });
}

test('turning it by mouse, keyboard and buttons changes the drawing', async ({ page }) => {
  await page.click('#sample');
  await drawn(page);
  const first = await svg(page), paper = page.locator('#paper');
  await paper.scrollIntoViewIfNeeded();
  const b = await paper.boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 20, { steps: 5 });
  await expect(page.locator('#turning')).toBeVisible();
  await expect(page.locator('#drawing')).toBeHidden();
  await page.mouse.up();
  await expect(page.locator('#turning')).toBeHidden();
  await expect(page.locator('#drawing')).toBeVisible();
  const second = await svg(page);
  expect(second).not.toBe(first);
  await paper.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#turning')).toBeVisible();
  await expect(page.locator('#turning')).toBeHidden();
  expect(await svg(page)).not.toBe(second);
  await page.click('#views button:first-child');
  await expect(page.locator('#turning')).toBeHidden();
  expect(await svg(page)).toBe(first);
});

test('a finger turns it too', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 844 } }), page = await context.newPage();
  await page.goto(home);
  await page.tap('#sample');
  await drawn(page);
  const first = await page.locator('#drawing').getAttribute('src');
  await page.locator('#paper').scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const p = document.getElementById('paper'), b = p.getBoundingClientRect(), at = (type, dx) => p.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'touch', isPrimary: true, bubbles: true, clientX: b.x + 100 + dx, clientY: b.y + 100 }));
    p.setPointerCapture = () => {};
    at('pointerdown', 0); at('pointermove', 30); at('pointermove', 60); at('pointerup', 60);
  });
  await expect.poll(() => page.locator('#drawing').getAttribute('src')).not.toBe(first);
  await context.close();
});

test('style, color, thickness and small parts all change the drawing', async ({ page }) => {
  await page.click('#sample');
  await drawn(page);
  await page.click('[data-style="seethrough"]');
  await expect.poll(() => svg(page)).toContain('id="hidden"');
  await page.click('[data-style="clean"]');
  await expect.poll(() => svg(page)).toContain('id="outline" stroke="#111111" stroke-width="1.2"');
  await page.fill('#color', '#ffffff');
  await page.fill('#thickness', '2');
  await expect.poll(() => svg(page)).toContain('id="outline" stroke="#ffffff" stroke-width="2.4"');
  await expect(page.locator('#paper')).toHaveClass(/dark/); // or white lines couldn't be seen
  await page.fill('#smallest', '40');
  await expect(page.locator('#hidden-count')).toHaveText(/^Hiding \d+ of 45 parts$/);
});

// Waits for the picture to change. (Saving again and again to find out fails: Chrome drops downloads that come too fast.)
const changes = async (page, act) => {
  const before = await page.locator('#drawing').getAttribute('src');
  await act();
  await expect.poll(() => page.locator('#drawing').getAttribute('src')).not.toBe(before);
  await expect(page.locator('#drawing')).toHaveJSProperty('complete', true);
};

test('every line style can be picked, brings its own color, and saves', async ({ page }) => {
  await page.click('#sample');
  await drawn(page);
  const seen = new Set([await svg(page)]);
  for (const [pen, ink] of [['pencil', '#3f3f3f'], ['ink', '#111111'], ['marker', '#111111'], ['drafting', '#3a3a3a'], ['shaded', '#111111']]) {
    await changes(page, () => page.click(`[data-pen="${pen}"]`));
    await expect(page.locator('#color')).toHaveValue(ink);
    expect(await page.locator('#drawing').evaluate((i) => i.naturalWidth)).toBeGreaterThan(500);
    const now = await svg(page);
    expect(now).toContain(`"${ink}"`);
    seen.add(now);
  }
  expect(seen.size).toBe(6);
  // Each button has a small picture of its own style
  const pictures = await page.locator('#pens img').evaluateAll((all) => all.map((i) => [i.getAttribute('src'), i.naturalWidth > 0]));
  expect(pictures).toEqual(['geometric', 'pencil', 'ink', 'marker', 'drafting', 'shaded'].map((n) => [`pens/${n}.svg`, true]));
  const png = await saved(page, '#save-png');
  expect(png.bytes.subarray(1, 4).toString()).toBe('PNG');
});

test('a color the student picked stays when the line style changes', async ({ page }) => {
  await page.click('#sample');
  await drawn(page);
  const first = await svg(page);
  await changes(page, () => page.fill('#color', '#0050c8'));
  await changes(page, () => page.click('[data-pen="pencil"]'));
  await changes(page, () => page.click('[data-style="seethrough"]'));
  expect(await svg(page)).toMatch(/id="hidden" fill="#0050c8"/);
  await changes(page, () => page.click('[data-style="bold"]'));
  await changes(page, () => page.fill('#color', '#111111'));
  await changes(page, () => page.click('[data-pen="geometric"]'));
  expect(await svg(page)).toBe(first);
});

test('a bad file gets a message, and the next file still works', async ({ page }) => {
  await page.setInputFiles('#file', file('part.step', new Uint8Array(10)));
  await expect(page.locator('#file-error')).toContainText('.step files yet');
  await expect(page.locator('#save-svg')).toBeDisabled();
  await page.setInputFiles('#file', file('ok.stl', makeStl(box(1, 1, 1))));
  await drawn(page);
  await expect(page.locator('#file-error')).toBeHidden();
});

test('a file can be dropped anywhere on the page', async ({ page }) => {
  await page.evaluate((bytes) => {
    const d = new DataTransfer();
    d.items.add(new File([new Uint8Array(bytes)], 'dropped.stl'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }));
  }, [...makeStl(box(1, 1, 1))]);
  await drawn(page);
  await expect(page.locator('#drop-text')).toHaveText('dropped.stl');
});

test('opening a second file right away shows only the second', async ({ page }) => {
  await page.setInputFiles('#file', file('first.stl', makeStl(round(10, 20, 4, 60000))));
  await page.setInputFiles('#file', file('second.stl', makeStl(box(1, 1, 1))));
  await drawn(page);
  expect((await saved(page, '#save-svg')).name).toBe('second.svg');
});

test('the page keeps moving while a big model is drawn', async ({ page }, info) => {
  const big = info.outputPath('big.stl'); // from disk: handing over the bytes would stall the page by itself
  fs.writeFileSync(big, makeStl(round(10, 20, 4, 60000))); // 480,000 triangles
  await page.evaluate(() => { window.longest = 0; let last = performance.now(); const tick = () => { const t = performance.now(); window.longest = Math.max(window.longest, t - last); last = t; requestAnimationFrame(tick); }; tick(); });
  await page.setInputFiles('#file', big);
  await drawn(page);
  expect(await page.evaluate(() => window.longest)).toBeLessThan(200);
});

test('neither the page nor its worker can send anything', async ({ page }) => {
  await page.click('#sample');
  await drawn(page);
  const attempt = async (url) => { try { await fetch(url); return 'sent'; } catch { return 'blocked'; } };
  expect(await page.evaluate(attempt, home)).toBe('blocked');
  const [worker] = page.workers();
  if (worker) expect(await worker.evaluate(attempt, home)).toBe('blocked');
  page.problems = page.problems.filter((p) => !/Content Security Policy|violates/i.test(p));
});

for (const width of [1280, 390]) {
  test(`nothing sticks out at ${width} pixels wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.click('#sample');
    await drawn(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}
