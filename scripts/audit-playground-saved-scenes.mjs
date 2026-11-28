// Replays saved provider outputs through the real UI; makes no model requests.
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const files = process.argv.slice(2);
assert.ok(files.length, 'Pass one or more saved playground report.json paths.');
const base = process.env.PHYSICA_BASE_URL ?? 'http://127.0.0.1:3000';
const out = process.env.PHYSICA_AUDIT_OUTPUT ?? '/tmp/physica-saved-scenes';
await mkdir(out, { recursive: true });
const results = [];
const browser = await chromium.launch({ headless: true });
try {
  for (const [index, file] of files.entries()) {
    const report = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(report.status, 'review', `Not a review candidate: ${file}`);
    const geometry = await fetch(`${base}/api/playground/v1/geometry`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report.scene),
    });
    assert.equal(geometry.status, 200);
    const reply = { ...report, meshes: (await geometry.json()).meshes, report_id: `saved-${index}` };
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 950 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const row = { file, width, snapshots: [] };
      results.push(row);
      try {
        await page.route('**/api/playground/v1/generate', route => route.fulfill({
          contentType: 'application/json', body: JSON.stringify(reply),
        }));
        await page.goto(`${base}/playground`);
        await page.locator('canvas[data-framed=true]').waitFor();
        await page.getByLabel('Physics question', { exact: true }).fill(report.question);
        await page.getByRole('button', { name: 'Generate scene', exact: true }).click();
        await page.waitForFunction(id => document.querySelector('[data-testid="generation-result"]')?.textContent.includes(id), reply.report_id);
        const canvas = page.locator('canvas');
        const slider = page.getByLabel('Simulation time', { exact: true });
        const horizon = Number(await slider.getAttribute('max'));
        assert.ok(horizon > 0);
        const tracks = report.ensemble?.tracks ?? [report.simulation];
        const expectedIds = report.scene.particles.map(p => p.id).sort();
        await page.getByRole('button', { name: 'Fit view', exact: true }).click();
        const times = [...new Set([0, horizon / 2, horizon, ...tracks.flatMap(t => [
          ...(t.launch_time > 0 && t.launch_time < horizon ? [t.launch_time / 2, t.launch_time] : []),
          ...(t.contact && t.contact.time <= horizon ? [t.contact.time] : []),
        ])])].sort((a, b) => a - b);
        for (const [frame, t] of times.entries()) {
          // Dispatch through React's input handler, not renderer debug state.
          await slider.evaluate((input, value) => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }, t);
          await page.waitForFunction(value => Math.abs(Number(document.querySelector('canvas').dataset.sceneTime) - value) < 1e-8, t);
          await canvas.scrollIntoViewIfNeeded();
          await page.waitForTimeout(250);
          const snapshot = await canvas.evaluate(c => {
            const box = c.getBoundingClientRect();
            const labels = [...document.querySelectorAll('[data-audit-scene-label]')].map(e => {
              const r = e.getBoundingClientRect();
              return { id: e.dataset.labelId, text: e.textContent, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
            });
            const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height;
            const ctx = copy.getContext('2d'); ctx.drawImage(c, 0, 0);
            const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
            let ink = 0;
            for (let i = 0; i < rgba.length; i += 4)
              if (Math.abs(rgba[i] - rgba[0]) + Math.abs(rgba[i+1] - rgba[1]) + Math.abs(rgba[i+2] - rgba[2]) > 24) ink++;
            return { time: Number(c.dataset.sceneTime), particles: JSON.parse(c.dataset.particles), labels, ink,
              clipped: labels.filter(r => r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1).map(r => r.id),
              overlaps: labels.flatMap((a, i) => labels.slice(i+1).filter(b => Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1).map(b => [a.id,b.id])),
              inFrame: JSON.parse(c.dataset.particles).every(p => p.screen[0]>=0 && p.screen[0]<=box.width && p.screen[1]>=0 && p.screen[1]<=box.height) };
          });
          row.snapshots.push(snapshot);
          await page.screenshot({ path: `${out}/scene-${index}-${width}-${frame}.png`, fullPage: true });
          assert.deepEqual(snapshot.particles.map(p => p.id).sort(), expectedIds);
          assert.ok(snapshot.ink > 100 && snapshot.inFrame, 'Blank or badly framed scene');
          assert.deepEqual(snapshot.clipped, [], 'Clipped labels');
          assert.deepEqual(snapshot.overlaps, [], 'Overlapping labels');
          for (const p of snapshot.particles) {
            const track = tracks.find(track => track.particle_id === p.id);
            if (snapshot.time < (track.launch_time ?? 0)) {
              assert.equal(p.status, 'Waiting');
              assert.deepEqual(p.velocity, { x: 0, y: 0 });
              if (tracks.length > 1) assert.match(snapshot.labels.find(l => l.id === `particle-${p.id}`)?.text ?? '', /waiting/);
            }
            if (track.contact && snapshot.time >= track.contact.time) {
              assert.equal(p.status, 'Contact');
              assert.ok(Math.hypot(p.position.x-track.contact.position.x, p.position.y-track.contact.position.y) < 1e-6);
              if (tracks.length > 1) assert.match(snapshot.labels.find(l => l.id === `particle-${p.id}`)?.text ?? '', /impact/);
            }
          }
        }
        await slider.focus(); await slider.press('Home');
        await page.getByRole('button', { name: 'Play', exact: true }).click();
        await page.waitForFunction(() => Number(document.querySelector('canvas').dataset.sceneTime) > 0);
        await page.getByRole('button', { name: 'Pause', exact: true }).click();
        assert.deepEqual(errors, []);
        row.status = 'passed';
      } catch (error) {
        row.status = 'failed'; row.error = error.message;
        throw error;
      } finally { await page.close(); }
    }
  }
} finally {
  await browser.close();
  await writeFile(`${out}/report.json`, JSON.stringify(results, null, 2));
}
console.log(`PASS saved-output replay, labels, framing, contact and playback: ${out}`);
