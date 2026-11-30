import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts', 'src/cli/migrate.ts', 'src/cli/createPlatformAdmin.ts', 'src/cli/seedDemo.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  // The shared contracts are bundled in; everything from npm stays outside.
  noExternal: ['@gh/contracts'],
});
