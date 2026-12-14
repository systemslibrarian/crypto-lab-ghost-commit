import { defineConfig } from 'vitest/config'
import pyodideAssets from 'crypto-lab-hidden-bit/vite-pyodide'
import pythonKit from 'crypto-lab-hidden-bit/vite-python-kit'

export default defineConfig({
  base: '/crypto-lab-ghost-commit/',
  plugins: [
    pyodideAssets(),
    pythonKit({
      directory: 'python',
      fileName: 'ghost-commit-python-kit.zip',
      prefix: 'ghost-commit-python-kit',
    }),
  ],
  build: { target: 'es2022', sourcemap: true },
  test: {
    // e2e/ holds Playwright specs — keep them out of the Vitest run.
    include: ['src/**/*.test.ts'],
    environment: 'node',
    globals: true,
  },
})
