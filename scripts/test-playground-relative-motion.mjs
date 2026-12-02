import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync(new URL('../utils/playground.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { relativeMotion, resolveRelativePair } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const track = (id, x, vx) => ({ particle_id: id, status: 'time_limit', contact: null,
  samples: [0, 1, 2].map(t => ({ t, position: { x: x+vx*t, y: 20-5*t*t }, velocity: { x: vx, y: -10*t } })) });
const p = track('P', 0, 2), q = track('Q', 8, -2);
const tracks = [p, q];
assert.equal(resolveRelativePair([], ['', '']), null);
assert.equal(resolveRelativePair([p], ['P', 'Q']), null);
assert.deepEqual(resolveRelativePair(tracks, ['', '']), ['P', 'Q']);
assert.deepEqual(resolveRelativePair(tracks, ['Q', 'P']), ['Q', 'P']);
assert.deepEqual(resolveRelativePair(tracks, ['Q', 'Q']), ['Q', 'P']);
assert.deepEqual(resolveRelativePair(tracks, ['old', 'gone']), ['P', 'Q']);
const initial = relativeMotion(tracks, 'P', 'Q', 0);
assert.equal(initial.status, 'ready');
assert.deepEqual(initial.displacement, { x: -8, y: 0 });
assert.deepEqual(initial.velocity, { x: 4, y: 0 });
assert.equal(initial.separation, 8); assert.equal(initial.speed, 4);
assert.equal(initial.closingSpeed, 4);
const reverse = relativeMotion(tracks, 'Q', 'P', 0);
assert.equal(reverse.displacement.x, 8); assert.equal(reverse.velocity.x, -4);
assert.equal(reverse.closingSpeed, initial.closingSpeed);
assert.equal(relativeMotion(tracks, 'P', 'Q', 2).separation, 0);
assert.equal(relativeMotion(tracks, 'P', 'Q', 2).closingSpeed, null);
assert.equal(relativeMotion(tracks, 'P', 'Q', .5).displacement.x, -6);
const shifted = tracks.map(t => ({ ...t, samples: t.samples.map(s => ({ ...s,
  position: { x: s.position.x+100, y: s.position.y-50 } })) }));
assert.deepEqual(relativeMotion(shifted, 'P', 'Q', .5), relativeMotion(tracks, 'P', 'Q', .5));

const delayed = { ...q, launch_time: 1, samples: q.samples.map(s => ({ ...s, t: s.t+1 })) };
const waiting = relativeMotion([p, delayed], 'P', 'Q', 0);
assert.equal(waiting.velocity.x, 2); assert.ok(waiting.velocity.y === 0);
assert.equal(relativeMotion([p, delayed], 'P', 'Q', 1).velocity.x, 4);
const alwaysWaiting = { ...q, status: 'waiting', launch_time: 300 };
assert.deepEqual(relativeMotion([p, alwaysWaiting], 'P', 'Q', 1).velocity, { x: 2, y: -10 });
const impact = { ...p, contact: { time: 1 } };
assert.equal(relativeMotion([impact, q], 'P', 'Q', .99).status, 'ready');
for (const t of [1, 1.1]) assert.match(relativeMotion([impact, q], 'P', 'Q', t).reason, /Post-impact/);
assert.match(relativeMotion([p, { ...q, contact: { time: 1 } }], 'P', 'Q', 1).reason, /Q has reached/);
assert.match(relativeMotion(tracks, 'P', 'Q', 2.1).reason, /interval/);
for (const t of [-1, NaN, Infinity]) assert.equal(relativeMotion(tracks, 'P', 'Q', t).status, 'unavailable');
assert.equal(relativeMotion(tracks, 'P', 'P', 0).status, 'unavailable');
assert.equal(relativeMotion(tracks, 'P', 'missing', 0).status, 'unavailable');
assert.equal(relativeMotion([{ ...p, samples: [] }, q], 'P', 'Q', 0).status, 'unavailable');
assert.equal(relativeMotion([...tracks, track('R', 20, 5)], 'R', 'Q', 1).velocity.x, 7);
const atStart = (r, v) => relativeMotion([
  { ...p, samples: [{ t: 0, position: r, velocity: v }] },
  { ...q, samples: [{ t: 0, position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 } }] },
], 'P', 'Q', 0);
const perpendicular = atStart({ x: 3, y: 4 }, { x: 4, y: -3 });
assert.equal(perpendicular.speed, 5);
assert.ok(Math.abs(perpendicular.closingSpeed) < 1e-12);
for (const [r, v] of [
  [{ x: 3, y: 4 }, { x: -1, y: 2 }],
  [{ x: -8, y: 2 }, { x: 3, y: -4 }],
  [{ x: 2, y: 7 }, { x: 0, y: 0 }],
]) {
  const h = 1e-5;
  const derivative = (Math.hypot(r.x+h*v.x, r.y+h*v.y)-Math.hypot(r.x-h*v.x, r.y-h*v.y))/(2*h);
  const result = atStart(r, v);
  assert.ok(Math.abs(result.closingSpeed+derivative) < 1e-8);
  assert.ok(Math.abs(result.closingSpeed) <= result.speed+1e-12);
}
assert.ok(atStart({ x: 3, y: 4 }, { x: 1, y: 2 }).closingSpeed < 0);
assert.equal(atStart({ x: 0, y: 0 }, { x: 0, y: 0 }).closingSpeed, null);
console.log('PASS relative displacement/velocity, pair reversal, translation, waiting, meeting and unsupported intervals');
