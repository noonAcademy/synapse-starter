import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// jsdom 27 loads some ES modules with require(). Node 20.17 and 20.18 allow that only behind this
// flag; newer releases allow it by default. The spread keeps the config valid on older Vitest types.
const needsRequireEsmFlag =
  Reflect.get(process.features, 'require_module') !== true &&
  process.allowedNodeEnvironmentFlags.has('--experimental-require-module');
const requireEsm = needsRequireEsmFlag
  ? { execArgv: ['--experimental-require-module', '--disable-warning=ExperimentalWarning'] }
  : {};

export default defineConfig({
  // The React plugin transforms client .tsx the same way the app build does, so component
  // tests run against real JSX. Server tests default to the node environment; the one
  // component test opts into jsdom via a `@vitest-environment jsdom` docblock.
  plugins: [react()],
  test: {
    ...requireEsm,
    environment: 'node',
    include: ['server/**/*.test.ts', 'client/**/*.test.tsx', 'scripts/**/*.test.ts'],
  },
});
