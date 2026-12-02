import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.PHYSICA_BASE_URL ?? 'http://127.0.0.1:3000';
const out = '/tmp/physica-relative-motion';
await mkdir(out, { recursive: true });
const scene = { schema_version: '1', id: 'relative-audit', revision: 1, gravity: 10,
  surfaces: [{ kind: 'ground', id: 'ground', y: 0 }],
  particles: [
    { id: 'P', position: { x: 0, y: 50 }, velocity: { x: 2, y: 0 }, launch_set: true },
    { id: 'Q', position: { x: 6, y: 45 }, velocity: { x: -2, y: -10 }, launch_set: true, launch_time: 1 },
  ], annotations: [], measurements: [] };
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 950 } });
    try {
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(`${base}/playground`);
      const canvas = page.locator('canvas[data-framed=true]');
      await canvas.waitFor();
      const panel = page.getByRole('region', { name: 'Relative motion', exact: true });
      assert.equal(await panel.count(), 0);
      const load = async value => {
        const reply = page.waitForResponse(r => r.url().endsWith(value.particles.length > 1 ? '/v1/simulations/scene' : '/v1/simulations'));
        await page.getByLabel('Scene file', { exact: true }).setInputFiles({ name: 'relative.json',
          mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
        assert.equal((await reply).status(), 200);
      };
      await load(scene);
      await panel.waitFor();
      const value = async key => Number(await page.getByTestId(`relative-${key}`).innerText());
      assert.equal(await value('dx'), -6); assert.equal(await value('dy'), 5);
      assert.equal(await value('vx'), 2); assert.equal(await value('vy'), 0);
      assert.ok(Math.abs(await value('closing')-12/Math.sqrt(61)) < .0005);
      const camera = await canvas.getAttribute('data-camera');
      const overlay = async () => JSON.parse(await canvas.getAttribute('data-relative-separation'));
      assert.equal(await overlay(), null);
      const arrowInk = async () => canvas.evaluate(c => {
        const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height;
        const ctx = copy.getContext('2d'); ctx.drawImage(c, 0, 0);
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        let count = 0;
        for (let i = 0; i < data.length; i += 4)
          if (data[i] > 100 && data[i] > data[i+1]*1.4 && data[i+1] > data[i+2]*2 && data[i+2] < 80) count++;
        return count;
      });
      await canvas.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
      const beforeInk = await arrowInk();
      await page.getByLabel('Separation arrow', { exact: true }).check();
      await page.locator('[data-label-id="relative-separation"]').waitFor();
      await canvas.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
      assert.ok(await arrowInk() > beforeInk + 10, 'Separation arrow did not render in WebGL');
      assert.deepEqual((await overlay()).from, { x: 6, y: 45 });
      assert.deepEqual((await overlay()).to, { x: 0, y: 50 });
      assert.equal((await overlay()).arrow, true);
      assert.match(await page.locator('[data-label-id="relative-separation"]').innerText(), /Q → P/);
      assert.equal(await canvas.getAttribute('data-camera'), camera);
      await canvas.screenshot({ path: `${out}/separation-${width}.png` });
      await page.getByLabel('Observed particle', { exact: true }).selectOption('Q');
      assert.equal(await page.getByLabel('Reference particle', { exact: true }).inputValue(), 'P');
      assert.equal(await value('dx'), 6); assert.equal(await value('vx'), -2);
      assert.ok(Math.abs(await value('closing')-12/Math.sqrt(61)) < .0005);
      assert.deepEqual((await overlay()).from, { x: 0, y: 50 });
      assert.deepEqual((await overlay()).to, { x: 6, y: 45 });
      assert.equal(await canvas.getAttribute('data-camera'), camera);
      assert.equal(Number(await canvas.getAttribute('data-scene-time')), 0);
      await page.getByLabel('Reference particle', { exact: true }).selectOption('Q');
      assert.equal(await page.getByLabel('Observed particle', { exact: true }).inputValue(), 'P');
      await page.getByRole('button', { name: 'Jump to P and Q meeting', exact: true }).click();
      await page.waitForFunction(() => Number(document.querySelector('canvas').dataset.sceneTime) === 2);
      assert.equal(await value('separation'), 0); assert.equal(await value('dx'), 0);
      assert.equal(await value('vx'), 4); assert.equal(await value('vy'), 0);
      assert.equal(await value('speed'), 4);
      await page.getByTestId('closing-undefined').waitFor();
      assert.equal(await page.getByTestId('relative-closing').count(), 0);
      assert.equal((await overlay()).arrow, false);
      assert.deepEqual((await overlay()).from, (await overlay()).to);
      await canvas.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
      const layout = await canvas.evaluate(c => {
        const box = c.getBoundingClientRect();
        const labels = [...document.querySelectorAll('[data-audit-scene-label]')].map(e => e.getBoundingClientRect());
        return {
          clipped: labels.some(r => r.left < box.left-1 || r.right > box.right+1 || r.top < box.top-1 || r.bottom > box.bottom+1),
          overlap: labels.some((a, i) => labels.slice(i+1).some(b => Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)),
        };
      });
      assert.deepEqual(layout, { clipped: false, overlap: false });
      await canvas.screenshot({ path: `${out}/zero-separation-${width}.png` });
      await panel.scrollIntoViewIfNeeded();
      await panel.screenshot({ path: `${out}/meeting-${width}.png` });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.getByRole('button', { name: 'Play', exact: true }).click();
      await page.waitForFunction(() => Number(document.querySelector('canvas').dataset.sceneTime) > 2.05);
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      const moving = JSON.parse(await canvas.getAttribute('data-particles'));
      assert.ok(Math.abs(await value('closing')+4) < .001);
      assert.deepEqual((await overlay()).from, moving.find(p => p.id === 'Q').position);
      assert.deepEqual((await overlay()).to, moving.find(p => p.id === 'P').position);
      const slider = page.getByLabel('Simulation time', { exact: true });
      await slider.focus(); await slider.press('End');
      await page.getByTestId('relative-unavailable').waitFor();
      assert.match(await page.getByTestId('relative-unavailable').innerText(), /Post-impact/);
      assert.equal(await page.getByTestId('relative-speed').count(), 0);
      assert.equal(await page.getByTestId('relative-closing').count(), 0);
      assert.equal(await page.getByTestId('closing-undefined').count(), 0);
      await canvas.scrollIntoViewIfNeeded();
      await page.waitForFunction(() => document.querySelector('canvas').dataset.relativeSeparation === 'null');
      assert.equal(await overlay(), null);
      assert.equal(await page.locator('[data-label-id="relative-separation"]').count(), 0);
      await page.getByRole('button', { name: 'Reset', exact: true }).click();
      await page.getByTestId('relative-speed').waitFor();
      assert.equal(await value('vx'), 2);
      await page.getByLabel('Separation arrow', { exact: true }).uncheck();
      await page.waitForFunction(() => document.querySelector('canvas').dataset.relativeSeparation === 'null');
      assert.equal(await overlay(), null);
      await page.getByLabel('Separation arrow', { exact: true }).check();
      // Pair selection must recover when the imported scene has different IDs.
      const replacement = structuredClone(scene);
      replacement.particles[0].id = 'A'; replacement.particles[1].id = 'B';
      await load(replacement);
      await page.getByLabel('Observed particle', { exact: true }).selectOption('B');
      assert.equal(await page.getByLabel('Reference particle', { exact: true }).inputValue(), 'A');
      assert.equal(await value('dx'), 6);
      await page.waitForFunction(() => JSON.parse(document.querySelector('canvas').dataset.relativeSeparation ?? 'null')?.observed === 'B');
      assert.equal((await overlay()).observed, 'B');
      assert.equal((await overlay()).reference, 'A');
      await load({ ...scene, particles: [scene.particles[0]] });
      await panel.waitFor({ state: 'detached' });
      await page.waitForFunction(() => document.querySelector('canvas').dataset.relativeSeparation === 'null');
      assert.equal(await overlay(), null);
      assert.deepEqual(errors, []);
      results.push({ width, status: 'passed' });
    } finally { await page.close(); }
  }
} finally {
  await browser.close();
  await writeFile(`${out}/report.json`, JSON.stringify(results, null, 2));
}
console.log(`PASS relative-motion UI: waiting, meeting, reversal, post-impact suppression and scene replacement: ${out}`);
