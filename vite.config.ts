import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

const stockfishFiles = new Map([
  [
    'stockfish.wasm.js',
    {
      path: resolve(process.cwd(), 'node_modules/stockfish.js/stockfish.wasm.js'),
      contentType: 'text/javascript',
    },
  ],
  [
    'stockfish.wasm',
    {
      path: resolve(process.cwd(), 'node_modules/stockfish.js/stockfish.wasm'),
      contentType: 'application/wasm',
    },
  ],
]);

function stockfishAssets() {
  return {
    name: 'puzzlo-stockfish-assets',
    configureServer(server: { middlewares: { use: (handler: (req: { url?: string }, res: any, next: () => void) => void) => void } }) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split('?')[0] ?? '';
        const filename = pathname.match(/\/stockfish\/(stockfish\.wasm(?:\.js)?)$/)?.[1];
        if (!filename) {
          next();
          return;
        }
        const asset = stockfishFiles.get(filename);
        if (!asset) {
          next();
          return;
        }
        res.setHeader('Content-Type', asset.contentType);
        res.end(readFileSync(asset.path));
      });
    },
    generateBundle(this: any) {
      for (const [filename, asset] of stockfishFiles) {
        this.emitFile({
          type: 'asset',
          fileName: `stockfish/${filename}`,
          source: readFileSync(asset.path),
        });
      }
    },
  };
}

export default defineConfig({
  base: process.env.GITHUB_PAGES === 'true' ? '/puzzlo/' : '/',
  plugins: [stockfishAssets()],
  test: {
    environment: 'node',
    restoreMocks: true,
  },
});
