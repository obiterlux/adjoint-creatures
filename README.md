# Adjoint Creatures

Soft-body creatures that learn to walk by differentiating a physics simulation backward in time.

**[Live Demo](https://obiterlux.github.io/adjoint-creatures/)** *(desktop browser recommended, 1400×850+)* · [日本語 README](README.ja.md) · [∂L Language Reference (ja)](docs/LANGUAGE.md)

![Adjoint Creatures screenshot](assets/ogp.png)

## What this is

Instead of evolving gaits with genetic algorithms or black-box reinforcement learning, Adjoint Creatures differentiates the entire physics rollout analytically.

Every iteration, the creature simulates 0.8 seconds into the future (200 steps), runs a reverse-mode automatic differentiation pass back to the present, and updates its neural weights with Adam — directly in the browser, with zero external dependencies and no build step.

The physics engine, contact model, neural controller, and objective function are all written in **∂L**, a small differentiable array language shown in the editor on the right. Edit any line in the browser and the compiler parses, type- and bounds-checks, generates the reverse-mode adjoint IR, and JIT-compiles it to JavaScript in ~20 ms.

## Things to try

Open `index.html` locally (or the [live demo](https://obiterlux.github.io/adjoint-creatures/)) and try the built-in **Lab notebook (10 experiments)** at the bottom-left of the stage, or jump straight to these:

- **Invert the goal with one character:** In the world program on the right, find `loss = -gone + ...` at the bottom and remove the `-`. Within seconds the compiler rebuilds the adjoint and the creature learns to run backward.
- **Turn the terrain into an adversary:** Switch **Learn terrain** to **Adversary**. A second adjoint program computes `∂loss/∂ground`, deforming the terrain in real time to trip the creature while the creature adapts via its 6 height-sensing eyes.
- **Freeze time and inspect backprop:** Click **Freeze & inspect** and hit **Rewind**. Yellow arrows show `−∂loss/∂position` flowing backward from the future to the present, showing which mass points needed to be where to improve the score.
- **Add a new physical law in one line:** Add `const buoy = 0 range 0..15 "Buoyancy"` to the constants and append `+ buoy` to `let ay = ...`. A new slider appears automatically, complete with live `◀▶` sensitivity arrows (`∂loss/∂buoy`).
- **Evolve the body or push a ball:** Switch **Goal** to **Evolve body** (spring rest lengths become learnable parameters alongside the brain) or **Push the ball** (40 lines of ball-contact physics added to the world program, differentiated end to end).
- **Draw your own body:** Paint muscle (red) and bone (blue) cells on the left grid, or grab and throw the creature directly on the stage.

## Technical architecture

Zero external libraries, zero bundler, plain `<script>` files that also run under Node.js.

1. **Custom language & compiler (`∂L`):** Lexer/parser → static type and interval analysis → structured SSA IR → optimizations → **IR-to-IR reverse-mode AD** → JavaScript JIT (`src/core/dl_*.js`). For the default world, 311 forward `step` statements compile into 547 adjoint statements (836 with world-constant adjoints).
2. **Tape-free reverse mode:** Static single-assignment discipline (`=` writes each element once; arrays are written completely before being read; reductions use `+=`) eliminates the runtime tape. Interval analysis proves array indices in bounds at compile time, so the JIT emits bounds-check-free loops.
3. **Second adjoint for the world itself:** The compiler also differentiates with respect to `const` parameters (gravity, friction, spring stiffness, terrain height field `ground[G]`, and spring rest lengths `rest0[S]`). That single mechanism powers the slider `◀▶` indicators, ground arrows, adversarial terrain, and body design gradients.
4. **Contact physics in the graph:** Spring-damper forces, lagged muscle actuation (`tau`), height-field normal contact with Coulomb friction, and optional ball collisions are differentiated across all 200 steps (discrete adjoint method).
5. **In-page & automated verification:** On every compile, the left panel cross-checks (1) autodiff vs. central finite differences, (2) JIT vs. a bounds-checked reference interpreter, and (3) world adjoints vs. finite differences.

## Project layout

```text
index.html              Entry point (open directly in Edge / Chrome)
src/core/dl_parse.js    ∂L lexer and parser
src/core/dl_compile.js  Semantic/interval analysis, static AD checks, IR & optimization
src/core/dl_ad.js       Reverse-mode AD (IR → IR) and world adjoint generation
src/core/dl_exec.js     JavaScript JIT and reference interpreter
src/core/dl_print.js    Readable adjoint printer with source-line mapping
src/core/model.js       Rollout, backward pass, Adam, online trainer, gradCheck
src/core/creature.js    Grid / free-form body → mass-spring graph
src/core/presets.js     14 preset bodies
src/core/worlds.js      ∂L world programs (9 objectives) and terrains
src/ui/                 App logic, canvas renderer, quests, EN/JA i18n, CSS
test/                   Automated unit & differential fuzz tests (node:test)
tools/                  Headless Edge E2E suites and gait benchmarks
assets/ogp.png          1200×630 Open Graph screenshot
experiments/            Early exploration scripts used to pick body presets (unmaintained)
docs/LANGUAGE.md        ∂L language reference (Japanese; code blocks tested by test/docs.test.js)
```

## Running locally & testing

No install or build step. Double-click `index.html`, or open it via any static file server. Append `?lang=en` or `?lang=ja` to force a language, and `?fast` to skip the slow-motion startup phase.

Tests run on Node.js (v22+) with zero dependencies:

```bash
node --test "test/*.test.js"                    # 261 unit, AD, fuzz, and i18n tests (256 pass, 5 todo)
node test/helpers/fuzz.js --pos 3000 --neg 3000 # Differential fuzzing: JIT vs interpreter & AD vs central FD
node tools/e2e.mjs                              # 48-step headless Edge E2E (Japanese UI)
node tools/e2e_i18n.mjs                         # 15-step headless Edge E2E (English UI & switching)
```

## How this was built

Full disclosure: this project started as an overnight autonomous-coding experiment before a weekly usage-quota reset.

- **Core engine, compiler, physics, UI, and tests:** Generated autonomously in ~3h 52m from a single prompt by **Claude Fable 5.2** (`effort: xhigh`, `ultracode: true`), asked to build an interactive browser creation with no external libraries that would break under weaker models (explicitly banning generic particle/fractal/synth demos) and to iterate through self-critique, fuzzing, and headless browser E2E.
- **EN/JA i18n, OGP assets, and publishing prep:** Added afterward with **Claude Opus 5.5** (keeping the core compiler/physics files untouched) and edited with **Gemini 4 Neon**.

## Known limitations

- **Discrete contact transitions:** Contact on/off events are non-smooth, so gradients are exact within a fixed contact configuration (where finite differences match to ~`1e-8`). On terrain, a 1 mm step can cross a contact boundary, which is why **Learn terrain** uses line search and only accepts steps that actually move the predicted loss in the requested direction.
- **Online stability:** Fast gaits often look like hopping or tumbling rather than human walking. Because the controller learns online from the current pose, pausing learning can cause a fall after a few seconds; watchdog routines relax weights (`0.6×`) if loss stalls or muscle commands saturate.
- **Allied terrain noise:** In **Learn terrain → Ally**, each accepted step lowers the predicted loss, but the speed gain is small relative to run-to-run variance. Terrain deformation is much more visible in **Adversary** or stationary goals like **Stand tall**.
- **Viewport:** Designed for desktop screens (1400×850+). Narrower viewports stack the editor below the stage.
- **No self-collision:** Mass points collide with terrain and the ball, not with other parts of the same body.

## License

[MIT](LICENSE)
