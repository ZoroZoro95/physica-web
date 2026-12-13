import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = '/tmp/physica-walls';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];
const base = { schema_version: '1', gravity: 10, annotations: [],
  surfaces: [{ kind: 'ground', id: 'ground', y: 0 }],
  particles: [{ id: 'P', position: { x: 0, y: 20 }, velocity: { x: 10, y: 0 }, launch_set: true }] };
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 950 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('http://localhost:3000/playground');
    const canvas = page.locator('canvas[data-framed=true]');
    await canvas.waitFor();
    const load = async value => {
      const pending = page.waitForResponse(r => r.url().endsWith('/v1/simulations'));
      await page.getByLabel('Scene file', { exact: true }).setInputFiles({ name: 'wall.json',
        mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
      const response = await pending;
      assert.equal(response.status(), 200);
      const result = await response.json();
      await page.getByRole('button', { name: 'Build scene', exact: true }).waitFor();
      await page.waitForTimeout(300);
      return result;
    };
    const frame = async name => {
      await canvas.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      const result = await canvas.evaluate(c => {
        const copy = document.createElement('canvas'); copy.width=c.width; copy.height=c.height;
        const ctx = copy.getContext('2d'); ctx.drawImage(c,0,0);
        const d=ctx.getImageData(0,0,c.width,c.height).data;
        let ink=0;
        for(let i=0;i<d.length;i+=4) if(Math.abs(d[i]-d[0])+Math.abs(d[i+1]-d[1])+Math.abs(d[i+2]-d[2])>24) ink++;
        const labels=[...document.querySelectorAll('[data-audit-scene-label]')].map(e=>e.getBoundingClientRect());
        return { ink, overflow: document.documentElement.scrollWidth>innerWidth,
          overlap: labels.some((a,i)=>labels.slice(i+1).some(b=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)) };
      });
      assert.ok(result.ink>100); assert.equal(result.overflow,false); assert.equal(result.overlap,false);
      await page.getByTestId('playground-viewport').screenshot({ path: `${out}/${name}-${width}.png` });
      results.push({ name, width, ...result });
    };
    await load(base);
    for (const [label, value] of [['Wall x (m)', '10'], ['Wall bottom (m)', '0'], ['Wall top (m)', '20']])
      await page.getByLabel(label, { exact: true }).fill(value);
    const pending = page.waitForResponse(r => r.url().endsWith('/v1/simulations'));
    await page.getByRole('button', { name: 'Add wall', exact: true }).click();
    const hit = await (await pending).json();
    assert.equal(hit.contact.time, 1);
    assert.deepEqual(hit.contact.position, { x: 10, y: 15 });
    await page.waitForTimeout(350);
    await page.getByText('Wall height = 20 m', { exact: true }).waitFor();
    await frame('wall-start');
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForTimeout(450);
    assert.ok(Number(await canvas.getAttribute('data-scene-time')) > 0);
    await page.waitForFunction(() => Number(document.querySelector('canvas')?.getAttribute('data-scene-time')) === 1,
      undefined, { timeout: 15000 });
    assert.equal(Number(await canvas.getAttribute('data-scene-time')), 1);
    const particles = JSON.parse(await canvas.getAttribute('data-particles'));
    assert.deepEqual(particles[0].position, hit.contact.position);
    await frame('wall-contact');
    const camera = await canvas.getAttribute('data-camera');
    await page.getByLabel('Wall top (m)', { exact: true }).fill('-1');
    await page.getByRole('button', { name: 'Add wall', exact: true }).click();
    await page.getByTestId('playground-error').waitFor();
    assert.equal(await canvas.getAttribute('data-camera'), camera);
    assert.equal(Number(await canvas.getAttribute('data-scene-time')), 1);
    for (const sign of [-1, 1]) {
      const scene=structuredClone(base);
      scene.particles[0].velocity.x=sign*10;
      scene.surfaces.push({kind:'wall',id:'barrier',x:sign*10,y_min:0,y_max:14,depth:3});
      const clear=await load(scene);
      assert.equal(clear.contact.surface_id,'ground');
      assert.ok(Math.abs(clear.contact.time-2)<1e-9);
      await frame(`clear-${sign}`);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
  await writeFile(`${out}/results.json`, JSON.stringify(results,null,2));
  console.log(`PASS wall browser audit: ${results.length} desktop/mobile snapshots; contact, clearance, motion and failed-edit preservation`);
} finally { await browser.close(); }
