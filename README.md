# Circuit Lab

An interactive visual circuit simulator and growing textbook circuit library. Paste a picture of a textbook circuit in chat, verify the transcribed schematic and `ngspice` physics cross-check, and explore voltage and current over time in your browser.

## Live Library

- Hosted via GitHub Pages: `https://ethanex8.github.io/circuit-lab/`

## Highlights

- **Fast in-browser MNA + Newton-Raphson solver**: Pre-solves full transient timelines in milliseconds for instant backward/forward scrubbing and live R/L/C/V parameter sliders.
- **Intuitive visual language**:
  - Voltage-colored wires & junction dots (`-V` coral → `0 V` slate → `+V` emerald/cyan)
  - Animated current dots with 1-click **Conventional** vs. **Electron Flow** toggle
  - In-component physics animations (capacitor plate charge, inductor magnetic field halo, diode/LED glow, resistor dissipation, BJT/MOSFET live region pills)
  - Synchronized multi-channel oscilloscope with direct click-and-drag scrubbing
  - Clickable timeline event markers explaining key moments
- **Golden-truth `ngspice` verification**: Every circuit in `circuits/*.circuit.json` is linted for schematic/topology correctness and cross-verified against real `ngspice`.
- **Clean copyright posture**: Stores structured circuit JSON and textbook citations only—never raw textbook scans.

## Local Development

```bash
npm install
npm run dev        # Start local workbench
npm run typecheck  # TypeScript check
npm test           # Unit, analytical, and KCL tests
npm run verify     # Lint + ngspice cross-check across all circuits/*.circuit.json
npm run build      # Production static bundle in dist/
```

Requires `ngspice` on `PATH` for `npm run verify` (e.g., `sudo apt-get install ngspice` or `brew install ngspice`).

## Adding a Circuit

Each circuit lives in `circuits/<slug>.circuit.json` and is auto-discovered by both the web app and `npm run verify`. See `.agents/skills/circuit-lab/SKILL.md` for the repeatable textbook-photo transcription workflow.
