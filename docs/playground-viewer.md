# Separate playground viewer

Open `/playground`. This experimental page uses the separate playground API,
not the student solver. Set `PLAYGROUND_API_URL=http://127.0.0.1:8001` before
starting Next.js. Production requires an explicitly configured API URL.

The API must include `/v1/scenes/validate`.
The viewer builds scenes through validated commands, requests mesh geometry
and trajectory samples, then interpolates those samples for playback. It does
not solve a separate trajectory in the browser.

Available: ground, signed-angle wedges, mirrored stairs and finite vertical walls, a selected particle, launch controls,
play/pause, timeline, pan/zoom, fit view, labelled velocity components and gravity,
JSON scene import/export. Import validation preserves the previous scene on error.

The Physics question form now calls `POST /v1/generate` through the playground
proxy. Enable `PLAYGROUND_AI_ENABLED=1` and configure `GROQ_API_KEY` and
`PLAYGROUND_MODEL` on the local backend (never as `NEXT_PUBLIC_` variables).
Generated review candidates load directly with the returned geometry and trajectory;
there is no import step or new 30-second simulation. Vector toggles preserve the
loaded trajectory's time horizon. Assumptions and the saved report ID remain visible.
Clarification, unsupported and failed requests preserve the previous scene.
The left form builds a new manual scene; its defaults are not the generated inputs.

Camera inspection: left drag or one-finger drag orbits, right drag pans, and
wheel/pinch zooms. Two fingers pan and zoom. Fit view restores the default frame.
The Scene/Motion selector chooses the fitting region. Scene retains the existing
geometry-context framing; Motion fits all particle trajectories and measurement
anchor points, so a short flight is not dwarfed by a large wedge. Geometry is
not resized or removed: distant surface edges may lie outside Motion's window.
Fit view resets the selected mode. Mode changes preserve the timeline and physics.
The fitted camera remains fixed throughout playback; it does not follow a body.
Annotation toggles preserve the inspection angle. These controls are local to
the playground; the student's teaching camera is unchanged. Physics remains XY
even when the extruded geometry is inspected from another angle.

This is an API inspection surface, not a replacement student workflow. Independent
particles share an absolute timeline, with scheduled launches and free-flight
meeting markers. Meetings do not change motion. Sliding constraints, collision
response, bounces, and production access control remain outside this increment.

Finite walls: the Add wall form appends a barrier to the loaded scene and
recalculates the existing particles with the preserved horizon. Coordinates are
absolute: x, bottom y and top y. Depth affects the visible z extrusion only.
The API supplies the wall mesh and exact contact; either side is visible when
orbiting. Height measurements are added without removing existing dimensions.
Invalid extents preserve the previous scene. Import/export and generated review
candidates use the same wall shape. No bounce or post-contact motion is implied.

Verification:

```
npx tsc --noEmit --incremental false
npm run build
node scripts/audit-playground.mjs
node scripts/audit-playground-generation.mjs
node scripts/audit-playground-walls.mjs
# Optional real Groq request; the backend must have AI enabled:
PHYSICA_LIVE_AI=1 node scripts/audit-playground-generation.mjs
```

The browser audit requires both services running and writes screenshots and its
report to `/tmp/physica-playground`. It checks desktop/mobile rendering, canvas
pixels, playback/pause/scrubbing, vector labels, reversed slopes/stairs, agreement
between API contact and the rendered particle, and invalid import.

Staircase example: step height/width 1 m, 30 steps, speed 10 m/s, gravity 9.8 m/s²
and horizontal launch. First contact is tread 21 at approximately 2.070 s.
Changing Descent also sets launch angle to 0° or 180°; custom angles can then
be entered explicitly.

Generation verification (2026-10-25): mocked desktop/mobile success, clarification,
unsupported, failure and 429 flows passed, including unchanged previous scenes,
preserved horizons, nonblank canvas pixels and motion. A live explicitly continuing
staircase reached tread 21 at 2.070 s. This does not establish general LLM accuracy:
a prior unspecified-count staircase was interpreted as finite and missed contact.
Screenshots are in `/tmp/physica-generation-audit`. Type checking and production
build pass. ESLint cannot run because this repository has no flat ESLint config;
that pre-existing tooling gap is not counted as a successful lint check.

## Saved-scene renderer checkpoint: 2026-11-28

The particle impact label now uses the same contact-state predicate as the
simulation readout, including the exact contact instant. Multi-particle vectors
stop at that instant rather than one frame later. No physics was changed.

`scripts/audit-playground-saved-scenes.mjs` accepts saved API `report.json` files:

```sh
node scripts/audit-playground-saved-scenes.mjs /absolute/path/to/report.json
```

This intercepts only the generation response with the saved provider output;
geometry comes from the current real backend and playback uses the real Three.js
renderer. It makes no new model request. Both local services must be running.
`PHYSICA_BASE_URL` and `PHYSICA_AUDIT_OUTPUT` optionally override the default URL
and `/tmp/physica-saved-scenes` output directory.

The six successful scene reports from the backend's November 16 live gate
(ground, cliff, incline, finite stairs, delayed launch and two particles) passed
at widths 1440 and 390: 12 runs, 44 sampled timeline snapshots. Checks cover
nonblank canvas pixels, particles in frame, label overlap/clipping, waiting
velocities, exact contact positions/labels and working playback. These sampled
checks do not guarantee all labels remain clear at every time or camera angle.
The existing generation and delayed-launch browser audits and TypeScript checks
also passed. Production build and a new live-provider sweep were not run here.

Visual review still found the large wedge dominates its short flight arc. The
whole-scene fit is not polished for this scale disparity; motion-focused
inspection needs a separate framing pass. This checkpoint is not a claim of
student walkthrough quality or complete kinematics coverage. No deployment.

## Motion framing checkpoint: 2026-11-29

Added explicit Scene/Motion framing without changing the default Scene view.
Motion bounds use the full returned trajectories of every particle and all
measurement anchors, not a question family, the selected body alone or the
current animation frame. A measurement spanning distant geometry deliberately
keeps that extent in frame. Users can still orbit, pan and zoom manually.

`node scripts/audit-playground-framing.mjs` builds fixtures through the real API
and exercises the real renderer without calling a model. Eight desktop/mobile
runs cover ascending and descending 1000 m wedges with a short normal launch,
left-descending stairs and two independent particles. It verifies a larger
motion view for the wedge cases, nonblank canvas pixels, visible particles and
dimensions, non-overlapping labels at three sampled times, a fixed playback
camera, restoration of Scene framing, preserved physical state/time and no
horizontal page overflow. Screenshots and results are in `/tmp/physica-framing`.
Desktop and mobile screenshots were also visually inspected.

The existing playground browser audit passed, including orbit/pan/zoom, vectors,
mirrored surfaces, contact and invalid import. TypeScript checks and the local
production build passed. No deployment was performed. This is
camera inspection functionality, not a new solver family or a live-model audit.

## Relative-motion inspection: 2026-12-01

Scenes with two or more particle tracks now show a Relative motion panel.
Choose an observed particle and a reference particle. Signed components use
observed minus reference; separation and relative speed are the magnitudes of
those vectors. Relative speed is not the signed rate of change of separation.
Selecting the same particle in the other selector swaps the pair. Selection
does not change the selected rendering track, camera, timeline or scene.

The panel subtracts the existing interpolated playback samples; it does not
solve a second trajectory, alter API output, predict a meeting or supply exact
symbolic answers. A waiting particle has zero actual velocity. At or after
either particle's first contact, and beyond either returned track's time
interval, numerical comparison is suppressed with an explicit reason. Frozen
impact markers are not treated as physically simulated stationary bodies.
The panel disappears for single-particle scenes and handles replacement IDs.

Verification commands:

```sh
node scripts/test-playground-relative-motion.mjs
node scripts/audit-playground-relative-motion.mjs
node scripts/audit-playground-encounters.mjs
```

Calculation checks cover subtraction, pair reversal, translation invariance,
waiting and delayed launch, meeting, contact and horizon boundaries, invalid
inputs and selection from three tracks. Browser checks at widths 1440 and 390
cover the real API's delayed-launch meeting, pair switching, unchanged camera
and time, post-contact suppression, reset and scene replacement. Existing
meeting navigation checks also passed. Screenshots were inspected at both
sizes; artifacts are in `/tmp/physica-relative-motion`. TypeScript and the local
production build passed. No new live-model evaluation or deployment was run.

This checkpoint was numerical inspection only. Relative-velocity overlays, closest approach,
inverse interception solving and prescribed non-ballistic motion remain separate
work; collision response remains unsupported.

## Relative separation overlay: 2026-12-02

The Relative motion panel now has an optional Separation arrow (off by default).
It points from the reference body to the observed body, matching the subtraction
used by the panel. Its label identifies the pair and shows the separation in
metres. Both endpoints use the same playback samples as the rendered particles.
Pair selection is shared by the panel and renderer; swapping it reverses the
arrow without changing the physical scene, selected track, camera or time.

At a meeting, the zero-distance label remains but no degenerate arrow is drawn.
At first contact or beyond either track's simulated interval, both the label and
arrow disappear under the existing relative-motion validity rule. Reset restores
them when valid. Scene replacement resolves the pair against the new IDs;
single-particle scenes do not retain a stale overlay. The overlay never changes
camera bounds or auto-follows the pair.

The relative-motion calculation tests and desktop/mobile browser audit passed,
along with existing meeting-navigation tests, TypeScript and production build.
The browser audit checks additional WebGL arrow pixels, endpoints during motion,
pair reversal, no arrow at zero separation, no clipped/overlapping labels at the
sampled meeting view, toggling, post-contact removal and replacement IDs.
Desktop and mobile screenshots were inspected; output remains under
`/tmp/physica-relative-motion`. No live-model calls, physics changes or deployment.

## Closing-speed readout: 2026-12-02

Relative motion now distinguishes the magnitude of relative velocity from signed
closing speed. Closing speed is `-(delta_r dot delta_v) / |delta_r|`: positive
when the distance decreases, negative when it increases. Swapping the pair flips
both vectors, leaving closing speed unchanged. Motion perpendicular to the
separation vector can have nonzero relative speed and zero closing speed.

At zero separation there is no defined separation direction; the closing-speed
projection is shown as undefined, not zero or infinity. Relative speed remains
available there. All comparison readings still stop at first contact or beyond
the returned track interval. Values are computed from the current interpolated
playback state, not from a new trajectory solver or a closest-approach prediction.

Calculation tests verify signs, pair invariance, perpendicular motion, zero
separation, the relative-speed bound, and agreement with a central finite
difference of distance for constant relative velocity. Desktop/mobile browser
tests verify approaching, meeting, separating and post-contact states alongside
the separation overlay. TypeScript and production build passed. This expands
inspection only; no new AI evaluation, solver family or deployment.

## Closest-approach navigation: 2026-12-02

Multi-particle scenes now display backend-computed minimum separations and their
times under Closest approaches. Each result explicitly lists the overlapping
free-flight interval. Go to minimum pauses playback, selects that comparison
pair, enables the separation arrow and jumps to exact event samples while
preserving the camera. Constant-separation intervals have Start/End controls.
The live comparison is still suppressed at first contact, even when the saved
minimum occurs at that endpoint; the event card retains the valid boundary result.

The API computes these minima analytically under common constant gravity, not
from the nearest rendered frame. Waiting and post-contact intervals are excluded.
Changing the scene/schedule replaces the results. Older API responses show an
unavailable message rather than treating missing data as an empty result set.
Both manual/imported and generated ensembles preserve the new event field.

The desktop/mobile encounter audit now verifies near-miss and meeting minima,
constant intervals, schedule invalidation, comparison synchronization and camera
preservation. The generation audit checks that returned minimum events reach the
UI using mocked provider responses and real backend trajectories. TypeScript and
production build passed. This is not a new live-model evaluation or a collision
response implementation; deployment remains disabled.
