import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  // ES2022 matches tsconfig and unlocks top-level await used for async WebGPU init.
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          'three-webgpu': ['three/webgpu', 'three/tsl'],
        },
      },
    },
  },
});
