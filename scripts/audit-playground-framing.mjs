import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.PHYSICA_BASE_URL ?? 'http://127.0.0.1:3000';
const out = '/tmp/physica-framing';
await mkdir(out, { recursive: true });
async function api(path, body) {
  const response = await fetch(`${base}/api/playground/v1/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(response.status, 200, await response.clone().text());
  return response.json();
}
const results = [];
const browser = await chromium.launch({ headless: true });
try {
  for (const kind of ['descending', 'ascending', 'stairs', 'two-particles']) {
    const wedge = ['descending', 'ascending'].includes(kind);
    let scene = await api('scenes', { gravity: 10 });
    scene = await api('scenes/apply', { scene, commands: [
      { op: 'add_surface', surface: wedge
        ? { kind: 'wedge', id: 'surface', width: 1000, height: 500, rising: kind === 'ascending' }
        : kind === 'stairs'
          ? { kind: 'staircase', id: 'surface', origin: { x: 0, y: 0 }, rise: 1, run: 1, count: 80, direction: 'left' }
          : { kind: 'ground', id: 'surface', y: 0 } },
      { op: 'add_particle', id: 'P', ...(wedge ? { on_surface: { surface_id: 'surface', fraction: .5 } }
        : { position: { x: 0, y: kind === 'stairs' ? 0 : 20 } }) },
      { op: 'set_launch', particle_id: 'P', speed: wedge ? 5 : 10,
        ...(wedge ? { direction: 'surface_normal', surface_id: 'surface' }
          : { direction: 'angle', angle_deg: kind === 'stairs' ? 180 : 0 }) },
      ...(kind === 'two-particles' ? [
        { op: 'add_particle', id: 'Q', position: { x: 40, y: 30 } },
        { op: 'set_launch', particle_id: 'Q', speed: 5, direction: 'angle', angle_deg: 180 },
      ] : []),
      ...['velocity', 'gravity'].map(quantity => ({ op: 'set_annotation', annotation: { target: 'P', quantity }, visible: true })),
      { op: 'set_measurement', measurement: { kind: 'distance', id: 'travel', label: 'Launch to contact',
        start: { kind: 'object', target: 'P', feature: 'launch' },
        end: { kind: 'object', target: 'P', feature: 'contact' }, axis: 'direct', side: 1 } },
    ] });
    const ensemble = await api('simulations/scene', { scene, max_time: 5 });
    const { meshes } = await api('geometry', scene);
    const reply = { status: 'review', reason: 'Framing fixture', assumptions: [], report_id: kind,
      scene, simulation: ensemble.tracks[0], ...(kind === 'two-particles' ? { ensemble } : {}), max_time: 5, meshes };
    for (const width of [1440, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 950 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        await page.route('**/api/playground/v1/generate', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(reply) }));
        await page.goto(`${base}/playground`);
        const canvas = page.locator('canvas[data-framed=true]');
        await canvas.waitFor();
        await page.getByLabel('Physics question', { exact: true }).fill(kind);
        await page.getByRole('button', { name: 'Generate scene', exact: true }).click();
        await page.getByText('Framing fixture', { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Fit view', exact: true }).click();
        await canvas.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
        const sceneCamera = JSON.parse(await canvas.getAttribute('data-camera'));
        const originalState = JSON.parse(await canvas.getAttribute('data-particles')).map(({ screen, ...p }) => p);
        await page.getByRole('radio', { name: 'Motion', exact: true }).check();
        await page.waitForFunction(() => document.querySelector('canvas').dataset.framing === 'motion');
        await canvas.scrollIntoViewIfNeeded();
        await page.waitForTimeout(200);
        const motionCamera = await canvas.getAttribute('data-camera');
        if (wedge) assert.ok(JSON.parse(motionCamera).zoom > sceneCamera.zoom * 4, 'Small flight remains overwhelmed by wedge');
        assert.deepEqual(JSON.parse(await canvas.getAttribute('data-particles')).map(({ screen, ...p }) => p), originalState);
        const slider = page.getByLabel('Simulation time', { exact: true });
        const horizon = Number(await slider.getAttribute('max'));
        const positions = [];
        for (const [frame, t] of [0, horizon / 2, horizon].entries()) {
          await slider.evaluate((input, value) => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
            input.dispatchEvent(new Event('input', { bubbles: true }));
          }, t);
          await page.waitForFunction(value => Math.abs(Number(document.querySelector('canvas').dataset.sceneTime) - value) < 1e-8, t);
          await canvas.scrollIntoViewIfNeeded();
          await page.waitForTimeout(200);
          assert.equal(await canvas.getAttribute('data-camera'), motionCamera, 'Camera moved with timeline');
          const box = await canvas.boundingBox();
          const particles = JSON.parse(await canvas.getAttribute('data-particles'));
          for (const p of particles) assert.ok(p.screen[0] >= 0 && p.screen[0] <= box.width && p.screen[1] >= 0 && p.screen[1] <= box.height, 'Particle left frame');
          const labels = await page.locator('[data-audit-scene-label]').evaluateAll(elements => elements.map(e => {
            const r = e.getBoundingClientRect();
            return { id: e.dataset.labelId, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
          }));
          assert.ok(labels.some(l => l.id === 'measurement-travel'), 'Contact dimension missing');
          for (const [i, a] of labels.entries()) {
            assert.ok(a.left >= box.x-1 && a.right <= box.x+box.width+1 && a.top >= box.y-1 && a.bottom <= box.y+box.height+1, `Clipped label ${a.id}`);
            for (const b of labels.slice(i+1)) assert.ok(Math.min(a.right,b.right)-Math.max(a.left,b.left)<=1 || Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)<=1, `Overlapping labels ${a.id}, ${b.id}`);
          }
          positions.push(particles[0].screen);
          const colors = await canvas.evaluate(c => {
            const copy = document.createElement('canvas'); copy.width = c.width; copy.height = c.height;
            const ctx = copy.getContext('2d'); ctx.drawImage(c, 0, 0);
            const rgba = ctx.getImageData(0, 0, c.width, c.height).data, colors = new Set();
            for (let i = 0; i < rgba.length; i += 16) colors.add(`${rgba[i]},${rgba[i+1]},${rgba[i+2]}`);
            return colors.size;
          });
          assert.ok(colors > 20, 'Blank canvas');
          await canvas.screenshot({ path: `${out}/${kind}-${width}-${frame}.png` });
        }
        assert.ok(Math.hypot(positions[0][0]-positions[2][0], positions[0][1]-positions[2][1]) > 50, 'Trajectory is too small to inspect');
        await page.getByRole('radio', { name: 'Scene', exact: true }).check();
        await page.waitForFunction(() => document.querySelector('canvas').dataset.framing === 'scene');
        await page.waitForTimeout(200);
        const restored = JSON.parse(await canvas.getAttribute('data-camera'));
        for (const key of ['position', 'rotation', 'target'])
          assert.ok(restored[key].every((v, i) => Math.abs(v-sceneCamera[key][i]) < 1e-8), `Scene view did not restore ${key}`);
        assert.ok(Math.abs(restored.zoom-sceneCamera.zoom) < 1e-8);
        assert.ok(Math.abs(Number(await canvas.getAttribute('data-scene-time'))-horizon) < 1e-8);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert.deepEqual(errors, []);
        results.push({ kind, width, status: 'passed', sceneZoom: sceneCamera.zoom, motionZoom: JSON.parse(motionCamera).zoom });
      } finally { await page.close(); }
    }
  }
} finally {
  await browser.close();
  await writeFile(`${out}/report.json`, JSON.stringify(results, null, 2));
}
console.log(`PASS scene/motion framing, stable camera, unchanged physics, desktop/mobile rendering: ${out}`);
