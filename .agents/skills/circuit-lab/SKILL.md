---
name: circuit-lab
description: Convert a picture or description of a textbook circuit into a verified, interactive simulation inside Ethanex8/circuit-lab, cross-checked against ngspice, previewed for confirmation, and published to GitHub Pages.
---

# Circuit Lab — Textbook Photo to Interactive Simulation

Use this skill whenever the user shares a textbook circuit photo, schematic screenshot, or circuit description and wants it turned into a live interactive simulation inside **`Ethanex8/circuit-lab`**.

## Repository & Live URL

- Repo: `Ethanex8/circuit-lab` (cloned at `/home/antigravity/Ethanex8/circuit-lab`)
- Live Library: `https://ethanex8.github.io/circuit-lab/`
- Schema: `src/schema/circuit.ts`
- Verification CLI: `npm run verify -- <slug>`
- Circuit directory: `circuits/<slug>.circuit.json`

## Strict Copyright & Accuracy Rules

1. **Never commit raw textbook photos** into the public `Ethanex8/circuit-lab` repo. Store clean transcribed grid schematics, component parameters, and textbook citations (`source.book`, `source.chapter`, `source.figure`) only.
2. **Never guess ambiguous markings silently.** If a value prefix (`µF` vs `nF`, `10k` vs `100k`), diode polarity, transformer dot, op-amp supply rails, or initial condition is blurry or omitted, flag it explicitly to the user before publishing.

## Canonical Pin Geometry (Grid Coordinates, +Y Down)

Every component has integer `grid: { x, y, rotation: 0 | 90 | 180 | 270, flip?: boolean }`. Optional `flip` mirrors local `y` first, then `rotation` rotates clockwise: `(dx, dy) -> (-dy, dx)` per 90°.

- **2-pin** (`resistor`, `capacitor`, `inductor`, `voltage_source`, `current_source`, `switch`, `diode`, `led`, `zener`):
  - `rotation: 0`: pin 0 (`p`/`anode`) at `(x-1, y)`, pin 1 (`n`/`cathode`) at `(x+1, y)`
  - `rotation: 90`: pin 0 at `(x, y-1)`, pin 1 at `(x, y+1)`
  - `rotation: 270`: pin 0 at `(x, y+1)`, pin 1 at `(x, y-1)`
- **`ground`**: single pin at `(x, y)`.
- **`opamp`** (`rotation: 0`): `in_n=(x-2, y-1)`, `in_p=(x-2, y+1)`, `out=(x+2, y)`.
- **`bjt`** (`rotation: 0`): `base=(x-1, y)`, `collector=(x+1, y-1)`, `emitter=(x+1, y+1)`.
- **`mosfet`** (`rotation: 0`): `gate=(x-1, y)`, `drain=(x+1, y-1)`, `source=(x+1, y+1)`.
  - High-side horizontal NMOS (`drain` left, `source` right, `gate` down): `rotation: 270, flip: false`.

Wire crossing rules: perpendicular wire segments crossing in their interiors do **not** connect. Connections occur only at shared endpoints, pins, netLabels, or T-junctions where an endpoint lands on the interior of an orthogonal wire.

## Repeatable 6-Step Workflow

1. **Transcribe & Flag Ambiguities**:
   - Inspect the textbook diagram carefully.
   - List every component ID, type, value, polarity, source waveform, and node topology.
   - Call out any assumptions (e.g., default op-amp rails `±12 V`, default diode/BJT/MOSFET model parameters, DC bias vs zero initial conditions).
2. **Author `circuits/<slug>.circuit.json`**:
   - Mirror the textbook's spatial layout cleanly with generous spacing so labels and voltage pills do not overlap.
   - Choose `simulation.duration` and `dt` to show 2–5 clear cycles or `5τ` transient settling (`outputPoints` ~450–600).
   - Include:
     - 2–3 intuitive `probes` (node voltages + 1 key current).
     - 2–3 live `controls` (log scale for wide-range R/L/C, linear for duty cycle/amplitude).
     - 2–3 guided `presets` showing distinct regimes (e.g., underdamped/critical/overdamped, active vs clipping).
     - 2–4 clickable `events` pinpointing key physical moments.
     - Concise `summary` and 3 crisp `takeaways`.
3. **Run Verification (`ngspice` Golden Truth)**:
   ```bash
   npm run verify -- <slug>
   ```
   Confirm zero schema/topology errors and normalized RMSE well within threshold (`<= 1.5%` linear, `<= 3.5%` nonlinear/switching). Also run `npm run build` if modifying engine/UI code.
4. **Preview Visually**:
   - Start a local preview (`npm run preview -- --port 4173 --host 127.0.0.1`, `IsDaemon: true`) and inspect `http://localhost:4173/?c=<slug>` with the browser subagent (check zero console errors, schematic readability, label collisions, and waveform sanity).
5. **Present to User for Confirmation**:
   - Show the transcribed component/value table, assumptions/ambiguities, `ngspice` verification numbers, and preview highlights.
   - Wait for the user's confirmation (adjust any value or layout they flag and re-verify).
6. **Commit & Push to `main`**:
   - Once confirmed, commit `circuits/<slug>.circuit.json` and push to `origin main`.
   - GitHub Actions automatically runs CI (`npm run verify`) and deploys the updated library to `https://ethanex8.github.io/circuit-lab/`.
