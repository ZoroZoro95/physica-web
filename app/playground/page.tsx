"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { contactDescription, loadScene, playground, playbackSample, particleColor, trackStatus, resolveRelativePair, type Bundle, type Generation, type Quantity, type Scene } from "@/utils/playground";
import styles from "./playground.module.css";
import RelativeMotionPanel from "@/components/playground/RelativeMotionPanel";

const Viewport = dynamic(() => import("@/components/playground/Viewport"), { ssr: false });
const initial = { surface: "wedge", slope: -30, width: 50, speed: 10, gravity: 10, direction: "surface_normal", angle: 45,
  rise: 1, run: 1, count: 30, descent: "right" };

async function buildScene(config: typeof initial) {
  const scene = await playground<Scene>("scenes", { gravity: config.gravity });
  const surface = config.surface === "wedge"
    ? { op: "add_wedge", id: "surface", width: config.width, angle_deg: config.slope, depth: 3 }
    : config.surface === "staircase"
      ? { op: "add_surface", surface: { kind: "staircase", id: "surface", rise: config.rise,
          run: config.run, count: config.count, direction: config.descent, depth: 2 } }
      : { op: "add_surface", surface: { kind: "ground", id: "surface", x_min: 0, x_max: config.width } };
  const anchor = (feature: string) => ({ kind: 'object', target: 'surface', feature });
  const measurements = config.surface === 'wedge' ? [
    { op: 'set_measurement', measurement: { kind: 'distance', id: 'height', label: 'Height', axis: 'vertical',
      start: anchor(config.slope > 0 ? 'base_end' : 'base_start'), end: anchor(config.slope > 0 ? 'top_end' : 'top_start'),
      side: config.slope > 0 ? 1 : -1 } },
    { op: 'set_measurement', measurement: { kind: 'angle', id: 'slope', label: 'Slope',
      start: anchor(config.slope > 0 ? 'base_end' : 'base_start'),
      vertex: anchor(config.slope > 0 ? 'top_start' : 'top_end'), end: anchor(config.slope > 0 ? 'top_end' : 'top_start') } },
  ] : config.surface === 'ground' ? [
    { op: 'set_measurement', measurement: { kind: 'distance', id: 'range', label: 'Range', axis: 'horizontal', side: -1,
      start: { kind: 'object', target: 'P', feature: 'launch' }, end: { kind: 'object', target: 'P', feature: 'contact' } } },
  ] : [];
  const changed = await playground<Scene>("scenes/apply", { scene, commands: [
    surface,
    { op: "add_particle", id: "P", ...(config.surface === "staircase"
      ? { position: { x: 0, y: 0 } } : { on_surface: { surface_id: "surface", fraction: 0.3 } }) },
    { op: "set_launch", particle_id: "P", speed: config.speed, direction: config.direction,
      ...(config.direction === "angle" ? { angle_deg: config.angle } : { surface_id: "surface" }) },
    ...measurements,
  ] });
  return loadScene(changed);
}

export default function Playground() {
  const [config, setConfig] = useState(initial);
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [fit, setFit] = useState(0);
  const [framing, setFraming] = useState<'scene' | 'motion'>('scene');
  const [relativeSelection, setRelativeSelection] = useState<[string, string]>(['', '']);
  const [showSeparation, setShowSeparation] = useState(false);
  const [showMeasurements, setShowMeasurements] = useState(true);
  const [question, setQuestion] = useState("");
  const [generating, setGenerating] = useState(false);
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [extra, setExtra] = useState({ x: 0, y: 40, speed: 10, angle: 30, launch_time: 0 });
  const [wall, setWall] = useState({ x: 25, bottom: 0, top: 20, depth: 2 });
  const request = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const duration = bundle?.duration ?? bundle?.simulation.samples.at(-1)?.t ?? 0;
  const current = bundle ? playbackSample(bundle.simulation, time) : null;
  const selectedParticle = bundle?.scene.particles.find(p => p.id === bundle.simulation.particle_id);
  const relativePair = resolveRelativePair(bundle?.tracks ?? [], relativeSelection);

  async function replace(task: () => Promise<Bundle>, reset = true) {
    const token = ++request.current;
    setBusy(true); setError(""); setPlaying(false);
    try {
      const result = await task();
      if (token !== request.current) return;
      setBundle(result);
      if (reset) setGeneration(null);
      if (reset) { setTime(0); setFit(n => n+1); }
    } catch (e) {
      if (token === request.current) setError(e instanceof Error ? e.message : "Unable to load scene");
    } finally { if (token === request.current) setBusy(false); }
  }
  async function generateScene() {
    if (busy || !question.trim()) return;
    const token = ++request.current;
    setBusy(true); setGenerating(true); setError(""); setPlaying(false);
    setGeneration(null);
    try {
      const result = await playground<Generation>("generate", { question: question.trim() }, 90000);
      if (token !== request.current) return;
      setGeneration(result);
      if (result.status === "review") {
        const { scene, simulation, meshes } = result;
        if (!scene || !simulation || !simulation.samples.length || simulation.scene_id !== scene.id || simulation.revision !== scene.revision) {
          throw new Error("The generated scene and simulation do not match. The previous scene is unchanged.");
        }
        const ensemble = result.ensemble;
        if (scene.particles.length > 1 && (!ensemble || ensemble.scene_id !== scene.id || ensemble.revision !== scene.revision ||
            ensemble.tracks.length !== scene.particles.length || scene.particles.some(p =>
              ensemble.tracks.filter(t => t.particle_id === p.id && t.scene_id === scene.id &&
                t.revision === scene.revision && t.samples.length > 0).length !== 1))) {
          throw new Error('Generated particle tracks do not match the scene. The previous scene is unchanged.');
        }
        setBundle({ scene, simulation, meshes, maxTime: result.max_time ?? undefined,
          ...(ensemble ? { tracks: ensemble.tracks, duration: ensemble.duration, encounters: ensemble.encounters, closestApproaches: ensemble.closest_approaches } : {}) });
        setTime(0); setFit(n => n+1);
      }
    } catch (e) {
      if (token === request.current) { setGeneration(null); setError(e instanceof Error ? e.message : "Generation failed. The previous scene is unchanged."); }
    } finally {
      if (token === request.current) { setBusy(false); setGenerating(false); }
    }
  }
  useEffect(() => {
    void replace(() => buildScene(initial));
    return () => { request.current += 1; };
  }, []);
  useEffect(() => {
    if (!playing) return;
    let frame: number, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now-last)/1000, 0.1)*rate;
      last = now;
      setTime(t => Math.min(duration, t+dt));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration, rate]);
  useEffect(() => { if (time >= duration) setPlaying(false); }, [time, duration]);

  function annotate(quantity: Quantity, visible: boolean) {
    if (!bundle) return;
    void replace(async () => {
      const scene = await playground<Scene>("scenes/apply", { scene: bundle.scene, commands: [
        { op: "set_annotation", annotation: { target: bundle.simulation.particle_id, quantity }, visible },
      ] });
      return loadScene(scene, bundle.simulation.particle_id, bundle.maxTime ?? (duration || 30));
    }, false);
  }
  function addParticle() {
    if (!bundle || busy) return;
    void replace(async () => {
      const ids = new Set([...bundle.scene.particles, ...bundle.meshes].map(p => p.id));
      let n = 2;
      while (ids.has(`P${n}`)) n++;
      const id = `P${n}`;
      let scene = await playground<Scene>('scenes/apply', { scene: bundle.scene, commands: [
        { op: 'add_particle', id, position: { x: extra.x, y: extra.y } },
        { op: 'set_launch', particle_id: id, speed: extra.speed, direction: 'angle', angle_deg: extra.angle },
      ] });
      if (extra.launch_time !== 0) scene = await playground<Scene>('scenes/schedule', {
        scene, particle_id: id, launch_time: extra.launch_time,
      });
      return loadScene(scene, id, bundle.maxTime ?? (duration || 30));
    });
  }
  function addWall() {
    if (!bundle || busy) return;
    void replace(async () => {
      const ids = new Set([...bundle.scene.particles, ...bundle.meshes,
        ...(bundle.simulation.measurements ?? [])].map(item => item.id));
      let n = 1;
      while (ids.has(`wall${n}`) || ids.has(`wall${n}_height`)) n++;
      const id = `wall${n}`;
      const scene = await playground<Scene>('scenes/apply', { scene: bundle.scene, commands: [
        { op: 'add_surface', surface: { kind: 'wall', id, x: wall.x, y_min: wall.bottom, y_max: wall.top, depth: wall.depth } },
        ...(bundle.scene.measurements == null ? [] : [{ op: 'set_measurement', measurement: {
          kind: 'distance', id: `${id}_height`, label: 'Wall height', axis: 'vertical',
          start: { kind: 'object', target: id, feature: 'bottom' },
          end: { kind: 'object', target: id, feature: 'top' },
        } }]),
      ] });
      return loadScene(scene, bundle.simulation.particle_id, bundle.maxTime ?? (duration || 30));
    });
  }
  function scheduleLaunch(launchTime: number) {
    if (!bundle || busy) return;
    void replace(async () => {
      const scene = await playground<Scene>('scenes/schedule', { scene: bundle.scene,
        particle_id: bundle.simulation.particle_id, launch_time: launchTime });
      return loadScene(scene, bundle.simulation.particle_id, bundle.maxTime ?? (duration || 30));
    });
  }
  function download() {
    if (!bundle) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(bundle.scene, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "playground-scene.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const number = (key: "slope" | "width" | "speed" | "gravity" | "angle" | "rise" | "run" | "count", title: string, min: number, max: number) =>
    <label>{title}<input aria-label={title} type="number" min={min} max={max} step={key === "count" ? 1 : "any"} required value={config[key]}
      onChange={e => setConfig({ ...config, [key]: e.target.value === "" ? "" as unknown as number : Number(e.target.value) })} /></label>;

  return <main className={styles.app}>
    <header className={styles.header}><div><strong>Physica / Playground</strong><span>Local prototype</span></div>
      <div className={styles.actions}>
        <input ref={file} type="file" accept=".json,application/json" hidden aria-label="Scene file" onChange={e => {
          const selected = e.target.files?.[0]; e.target.value = "";
          if (!selected) return;
          void replace(async () => {
            if (selected.size > 1_000_000) throw new Error("Scene file exceeds 1 MB.");
            return loadScene(JSON.parse(await selected.text()));
          });
        }} />
        <button disabled={busy} onClick={() => file.current?.click()}>Import scene</button>
        <button disabled={!bundle || busy} onClick={download}>Export scene</button>
      </div>
    </header>
    <div className={styles.workspace}>
      <aside className={styles.sidebar}>
        <form onSubmit={e => { e.preventDefault(); if (!busy) void replace(() => buildScene(config)); }}>
          <h1>New manual scene</h1>
          <label>Surface<select aria-label="Surface" value={config.surface} onChange={e => setConfig({ ...config, surface: e.target.value,
            ...(e.target.value === "staircase" ? { direction: "angle", angle: config.descent === "right" ? 0 : 180 } : {}) })}>
            <option value="wedge">Wedge</option><option value="ground">Ground</option><option value="staircase">Staircase</option></select></label>
          {config.surface === "wedge" && number("slope", "Slope (°)", -89, 89)}
          {config.surface === "staircase" ? <>
            {number("rise", "Step height (m)", 0.01, 100)}
            {number("run", "Step width (m)", 0.01, 100)}
            {number("count", "Steps", 1, 128)}
            <label>Descent<select aria-label="Descent" value={config.descent} onChange={e => setConfig({ ...config,
              descent: e.target.value, angle: e.target.value === "right" ? 0 : 180 })}>
              <option value="right">To the right</option><option value="left">To the left</option>
            </select></label>
          </> : number("width", "Width (m)", 0.01, 1000)}
          {number("gravity", "Gravity (m/s²)", 0.01, 100)}
          <h2>Launch</h2>
          {number("speed", "Speed (m/s)", 0, 1000)}
          <label>Direction<select value={config.direction} onChange={e => setConfig({ ...config, direction: e.target.value })}>
            {config.surface !== "staircase" && <><option value="surface_normal">Normal to surface</option><option value="surface_tangent">Along surface</option></>}<option value="angle">Angle from horizontal</option>
          </select></label>
          {config.direction === "angle" && number("angle", "Launch angle (°)", -180, 180)}
          <button className={styles.primary} disabled={busy} type="submit">{busy && !generating ? "Calculating…" : "Build scene"}</button>
        </form>
        {bundle && <section className={styles.annotations}>
          <h2>Objects</h2>
          <label>Particle<select aria-label="Particle" value={bundle.simulation.particle_id} disabled={busy}
            onChange={e => {
              const selected = bundle.tracks?.find(t => t.particle_id === e.target.value);
              if (selected) setBundle({ ...bundle, simulation: selected });
            }}>
            {bundle.scene.particles.map(p => <option key={p.id}>{p.id}</option>)}
          </select></label>
          <form className={styles.schedule} key={`${selectedParticle?.id}-${selectedParticle?.launch_time ?? 0}`}
            onSubmit={e => { e.preventDefault(); scheduleLaunch(Number(new FormData(e.currentTarget).get('launch_time'))); }}>
            <label>Launch time (s)<input aria-label="Selected launch time (s)" name="launch_time" type="number"
              min={0} max={300} step="any" required defaultValue={selectedParticle?.launch_time ?? 0} disabled={busy} /></label>
            <button type="submit" disabled={busy}>Set launch time</button>
          </form>
          <h2>Vectors</h2>
          {([["velocity", "Velocity v"], ["velocity_x", "Horizontal vₓ"], ["velocity_y", "Vertical vᵧ"], ["gravity", "Gravity g"]] as [Quantity,string][]).map(([q, title]) =>
            <label className={styles.check} key={q}><input type="checkbox" disabled={busy}
              checked={bundle.scene.annotations.some(a => a.target === bundle.simulation.particle_id && a.quantity === q)}
              onChange={e => annotate(q, e.target.checked)} />{title}</label>)}
          <h2>Measurements</h2>
          <label className={styles.check}><input type="checkbox" checked={showMeasurements}
            onChange={e => setShowMeasurements(e.target.checked)} />Dimensions and angles</label>
          {(bundle.simulation.measurements ?? []).filter(m => m.status === 'unavailable').map(m =>
            <p key={m.id}>{m.label}: {m.reason}</p>)}
        </section>}
        {bundle && <form onSubmit={e => { e.preventDefault(); addWall(); }}>
          <h2>Add wall</h2>
          {([['x', 'Wall x (m)'], ['bottom', 'Wall bottom (m)'], ['top', 'Wall top (m)'], ['depth', 'Wall depth (m)']] as const).map(([key, title]) =>
            <label key={key}>{title}<input type="number" aria-label={title} step="any" required disabled={busy}
              min={key === 'depth' ? 0.000001 : -100000} max={key === 'depth' ? 10000 : 100000}
              value={wall[key]} onChange={e => setWall({ ...wall, [key]: e.target.value === '' ? '' as unknown as number : Number(e.target.value) })} /></label>)}
          <button type="submit" disabled={busy || bundle.scene.surfaces.length >= 32}>Add wall</button>
        </form>}
        {bundle && <form onSubmit={e => { e.preventDefault(); addParticle(); }}>
          <h2>Add particle</h2>
          {([['x', 'Initial x (m)'], ['y', 'Initial y (m)'], ['speed', 'New speed (m/s)'], ['angle', 'New angle (°)'], ['launch_time', 'New launch time (s)']] as const).map(([key, title]) =>
            <label key={key}>{title}<input type="number" aria-label={title} step="any" required
              min={key === 'speed' || key === 'launch_time' ? 0 : key === 'angle' ? -360 : -100000}
              max={key === 'launch_time' ? 300 : key === 'speed' ? 10000 : key === 'angle' ? 360 : 100000}
              value={extra[key]} onChange={e => setExtra({ ...extra, [key]: e.target.value === '' ? '' as unknown as number : Number(e.target.value) })} /></label>)}
          <button className={styles.primary} disabled={busy || bundle.scene.particles.length >= 16} type="submit">
            Add particle
          </button>
        </form>}
      </aside>
      <section className={styles.stage}>
        <form className={styles.questionForm} onSubmit={e => { e.preventDefault(); void generateScene(); }}>
          <label htmlFor="playground-question">Physics question</label>
          <textarea id="playground-question" rows={3} maxLength={12000} required disabled={generating}
            value={question} onChange={e => setQuestion(e.target.value)} />
          <button className={styles.generate} type="submit" disabled={busy || !question.trim()}>
            {generating ? "Generating scene…" : "Generate scene"}
          </button>
        </form>
        {generating && <p role="status" className={styles.notice}>Generating a candidate. The previous scene remains visible.</p>}
        {generation && <section role="status" className={styles.notice} data-testid="generation-result">
          <strong>{generation.status === "review" ? "Review generated scene" : generation.status === "needs_clarification" ? "More information needed" : generation.status === "unsupported" ? "Unsupported physics" : "Generation failed"}</strong>
          <p>{generation.reason}</p>
          {generation.status !== "review" && <p>The previous scene is unchanged.</p>}
          {generation.assumptions.length > 0 && <details><summary>Assumptions ({generation.assumptions.length})</summary>
            <ul>{generation.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul></details>}
          <small>Report: {generation.report_id}</small>
        </section>}
        {error && <div role="alert" data-testid="playground-error" className={styles.error}>{error}</div>}
        <div className={styles.sceneHeader}><strong>{bundle ? `Particle ${bundle.simulation.particle_id}` : "Scene"}</strong>
          <div className={styles.viewControls}>
            <fieldset className={styles.framing} aria-label="Camera framing" disabled={!bundle}>
              {(['scene', 'motion'] as const).map(mode => <label key={mode}>
                <input type="radio" name="framing" value={mode} checked={framing === mode} onChange={() => setFraming(mode)} />
                <span>{mode === 'scene' ? 'Scene' : 'Motion'}</span>
              </label>)}
            </fieldset>
            <button disabled={!bundle} onClick={() => setFit(n => n+1)}>Fit view</button>
          </div></div>
        <div className={styles.viewport} data-testid="playground-viewport">
          {bundle ? <Viewport bundle={bundle} time={time} fit={fit} framing={framing} showMeasurements={showMeasurements}
            relativePair={showSeparation ? relativePair : null} /> : <div className={styles.empty}>{busy ? "Loading scene…" : "No scene loaded"}</div>}
        </div>
        {bundle?.tracks && <div className={styles.legend} aria-label="Particle states">
          <span>Independent flights · {bundle.scene.particles.some(p => (p.launch_time ?? 0) > 0) ? 'scheduled launches' : 'simultaneous launch'} · no body collisions</span>
          {bundle.tracks.map((track, index) => <span key={track.particle_id} data-testid={`state-${track.particle_id}`}>
            <i style={{ background: particleColor(index) }} />{track.particle_id}: {trackStatus(track, time)}
          </span>)}
        </div>}
        <div className={styles.transport}>
          <button disabled={!bundle || busy || duration === 0} onClick={() => {
            if (time >= duration) setTime(0); setPlaying(p => !p);
          }}>{playing ? "Pause" : "Play"}</button>
          <button disabled={!bundle} onClick={() => { setTime(0); setPlaying(false); }}>Reset</button>
          <input aria-label="Simulation time" type="range" min={0} max={duration || 1} step="any" value={time}
            disabled={!bundle || duration === 0} onChange={e => { setPlaying(false); setTime(Number(e.target.value)); }} />
          <output data-testid="time">{time.toFixed(2)} s</output>
          <select aria-label="Playback speed" value={rate} onChange={e => setRate(Number(e.target.value))}>
            <option value={0.25}>0.25×</option><option value={0.5}>0.5×</option><option value={1}>1×</option><option value={2}>2×</option>
          </select>
        </div>
        {bundle?.tracks && <section className={styles.encounters} aria-label="Free-flight meetings">
          <h2>Free-flight meetings</h2>
          {bundle.encounters === undefined ? <p>Meeting data unavailable from this API version.</p>
            : bundle.encounters.length === 0 ? <p>No meetings during overlapping flights.</p>
            : <ul>{bundle.encounters.map((event, index) => {
              const active = event.kind === 'coincident' ? time >= event.time && time <= event.end_time
                : Math.abs(time-event.time) < 1e-10;
              const jump = (t: number) => { setPlaying(false); setTime(t); };
              return <li key={`${event.particle_ids.join('-')}-${event.time}`} data-testid={`encounter-${index}`} data-active={active}>
                <div><strong>{event.particle_ids.join(' + ')} · {event.kind === 'coincident' ? 'Moving together' : 'Meeting'}</strong>
                  <span>{event.time.toFixed(6)}{event.kind === 'coincident' ? ` – ${event.end_time.toFixed(6)}` : ''} s</span>
                  <small>{event.kind === 'coincident' ? 'Start: ' : ''}x = {event.position.x.toFixed(3)} m · y = {event.position.y.toFixed(3)} m</small></div>
                <div className={styles.actions}>
                  <button disabled={busy} onClick={() => jump(event.time)}
                    aria-label={`Jump to ${event.particle_ids.join(' and ')} ${event.kind === 'coincident' ? 'interval start' : 'meeting'}`}>{event.kind === 'coincident' ? 'Start' : 'Go to meeting'}</button>
                  {event.kind === 'coincident' && <button disabled={busy} onClick={() => jump(event.end_time)}
                    aria-label={`Jump to ${event.particle_ids.join(' and ')} interval end`}>End</button>}
                </div>
              </li>;
            })}</ul>}
        </section>}
        {bundle?.tracks && <section className={styles.encounters} aria-label="Closest approaches">
          <h2>Closest approaches</h2>
          {bundle.closestApproaches === undefined ? <p>Closest-approach data unavailable from this API version.</p>
            : bundle.closestApproaches.length === 0 ? <p>No overlapping free-flight intervals.</p>
            : <ul>{bundle.closestApproaches.map(event => {
              const active = event.kind === 'constant' ? time >= event.time && time <= event.end_time : Math.abs(time-event.time) < 1e-10;
              const jump = (t: number) => {
                setRelativeSelection(event.particle_ids); setShowSeparation(true); setPlaying(false); setTime(t);
              };
              return <li key={event.particle_ids.join('-')} data-active={active}>
                <div><strong>{event.particle_ids.join(' + ')} · {event.separation.toFixed(3)} m</strong>
                  <span>{event.kind === 'constant' ? `Constant separation from ${event.time.toFixed(6)} to ${event.end_time.toFixed(6)} s`
                    : `Minimum at ${event.time.toFixed(6)} s`}</span>
                  <small>Overlapping flight: {event.window_start.toFixed(3)}–{event.window_end.toFixed(3)} s</small></div>
                <div className={styles.actions}>
                  <button disabled={busy} onClick={() => jump(event.time)} aria-label={`Jump to ${event.particle_ids.join(' and ')} closest approach`}>
                    {event.kind === 'constant' ? 'Start' : 'Go to minimum'}</button>
                  {event.kind === 'constant' && <button disabled={busy} onClick={() => jump(event.end_time)}
                    aria-label={`Jump to ${event.particle_ids.join(' and ')} constant separation end`}>End</button>}
                </div>
              </li>;
            })}</ul>}
        </section>}
        {bundle?.tracks && relativePair && <RelativeMotionPanel tracks={bundle.tracks} time={time}
          pair={relativePair} setPair={setRelativeSelection} showSeparation={showSeparation} setShowSeparation={setShowSeparation} />}
        <dl className={styles.readouts}>
          {current && [["x", current.position.x, "m"], ["y", current.position.y, "m"], ["vₓ", current.velocity.x, "m/s"], ["vᵧ", current.velocity.y, "m/s"]].map(([name,value,unit]) =>
            <div key={name}><dt>{name}</dt><dd>{Number(value).toFixed(2)} <small>{unit}</small></dd></div>)}
        </dl>
        {bundle && trackStatus(bundle.simulation, time) === 'Waiting' &&
          <p className={styles.result}>Waiting at launch point until t = {(bundle.simulation.launch_time ?? 0).toFixed(2)} s.</p>}
        {bundle && (bundle.simulation.launch_time ?? 0) > 0 && trackStatus(bundle.simulation, time) !== 'Waiting' &&
          <p className={styles.result}>Launched at t = {bundle.simulation.launch_time!.toFixed(2)} s · Flight elapsed: {(Math.min(time, bundle.simulation.samples.at(-1)!.t)-bundle.simulation.launch_time!).toFixed(2)} s</p>}
        {bundle?.tracks && bundle.simulation.contact && time >= bundle.simulation.contact.time &&
          <p className={styles.result}>Impact marker. Velocity readouts are at first contact; post-impact motion is not simulated.</p>}
        {bundle && <footer className={styles.result} data-testid="result">
          {bundle.simulation.contact ? `${contactDescription(bundle.simulation.contact)} · ${bundle.simulation.contact.time.toFixed(3)} s`
            : `No surface contact within ${duration.toFixed(1)} s`}
        </footer>}
      </section>
    </div>
  </main>;
}
