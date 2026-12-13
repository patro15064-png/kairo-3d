import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// The app source is TypeScript with extensionless relative imports, so plain `node --test`
// cannot load it directly. Vite is already a dev dependency and its SSR loader runs the real
// modules through the same pipeline the bundle uses, so the tests exercise shipped code.
const projectRoot = fileURLToPath(new URL('..', import.meta.url));

let server = null;

export async function loadModules(paths) {
  if (!server) {
    server = await createServer({
      configFile: false,
      root: projectRoot,
      logLevel: 'error',
      appType: 'custom',
      // node --test runs files concurrently, so each process needs its own HMR socket
      // or Vite reports "Port 24678 is already in use" on every extra file.
      server: { middlewareMode: true, hmr: { port: 24000 + (process.pid % 2000) } },
    });
  }

  const modules = {};
  for (const path of paths) {
    modules[path] = await server.ssrLoadModule(path);
  }
  return modules;
}

export async function closeHarness() {
  if (!server) return;
  const active = server;
  server = null;
  await active.close();
}
