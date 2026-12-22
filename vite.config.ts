import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
// One self-contained HTML file: fonts, still preview and code are all inlined.
export default defineConfig({ base: './', plugins: [viteSingleFile()], build: { assetsInlineLimit: 1e8, chunkSizeWarningLimit: 2000 } });
