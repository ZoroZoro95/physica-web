"use client";

import { relativeMotion, type Simulation } from '@/utils/playground';
import styles from '@/app/playground/playground.module.css';

export default function RelativeMotionPanel({ tracks, time, pair, setPair, showSeparation, setShowSeparation }: {
  tracks: Simulation[]; time: number; pair: [string, string]; setPair: (pair: [string, string]) => void;
  showSeparation: boolean; setShowSeparation: (show: boolean) => void;
}) {
  const ids = tracks.map(t => t.particle_id);
  const [observed, reference] = pair;
  const result = relativeMotion(tracks, observed, reference, time);
  const format = (value: number) => (Math.abs(value) < .0005 ? 0 : value).toFixed(3);
  return <section className={styles.relative} aria-label="Relative motion">
    <h2>Relative motion</h2>
    <div className={styles.relativeSelectors}>
      <label>Observed particle<select aria-label="Observed particle" value={observed}
        onChange={e => setPair([e.target.value, e.target.value === reference ? observed : reference])}>
        {ids.map(id => <option key={id} value={id}>{id}</option>)}
      </select></label>
      <label>Reference particle<select aria-label="Reference particle" value={reference}
        onChange={e => setPair([e.target.value === observed ? reference : observed, e.target.value])}>
        {ids.map(id => <option key={id} value={id}>{id}</option>)}
      </select></label>
    </div>
    <label className={styles.relativeToggle}><input type="checkbox" checked={showSeparation}
      onChange={e => setShowSeparation(e.target.checked)} />Separation arrow</label>
    <p>{observed} relative to {reference}: Δr = r<sub>{observed}</sub> − r<sub>{reference}</sub>, Δv = v<sub>{observed}</sub> − v<sub>{reference}</sub></p>
    {result.status === 'unavailable' ? <p data-testid="relative-unavailable">{result.reason}</p> :
      <><dl className={`${styles.readouts} ${styles.relativeReadouts}`}>
        {[
          ['dx', 'Δx', result.displacement.x, 'm'], ['dy', 'Δy', result.displacement.y, 'm'],
          ['separation', 'Separation |Δr|', result.separation, 'm'],
          ['vx', 'Δvₓ', result.velocity.x, 'm/s'], ['vy', 'Δvᵧ', result.velocity.y, 'm/s'],
          ['speed', 'Relative speed |Δv|', result.speed, 'm/s'],
        ].map(([key, label, value, unit]) => <div key={key}>
          <dt>{label}</dt><dd><span data-testid={`relative-${key}`}>{format(Number(value))}</span> <small>{unit}</small></dd>
        </div>)}
      </dl>
      <div className={styles.closingSpeed}>
        <strong>Closing speed</strong>
        {result.closingSpeed === null ? <span data-testid="closing-undefined">Undefined at zero separation</span> :
          <span><span data-testid="relative-closing">{format(result.closingSpeed)}</span> m/s</span>}
        <small>−(Δr · Δv) / |Δr| · Positive: approaching; negative: separating.</small>
      </div></>}
  </section>;
}
