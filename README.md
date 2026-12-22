# Jelly Study

Browser playground of soft-body jelly fruit. `npm install`, then `npm run dev`. `npm run build` writes one self-contained `dist/index.html`.

- `src/geometry` – solids as distance functions, meshing, cutting, picking
- `src/physics` – lattice soft body (`SoftBody`), contacts, grabs, skewer (`World`)
- `src/render` – GPU deformation, jelly shading, contact shadow, camera
- `src/ui` – DOM controls only
- `src/app` – scene state and pointer gestures

The solver runs on the CPU (about 6 ms a frame for 12 pieces); the GPU deforms the detailed surface and shades it. WebGL 2 is required; without it a labelled still is shown.

Checks: `npm run test:physics`; after a build, `npm run test:e2e` (needs Playwright). `node tests/still.mjs` regenerates the still preview.
