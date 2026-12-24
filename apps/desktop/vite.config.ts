import { readdirSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { buildPack } from './src/pack'
import manifest from './public/pets/manifest.json'

const directory = new URL('./public/pets/', import.meta.url)
const files = readdirSync(directory, { withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => f.name)
const pets = buildPack(manifest, files)
// CSS can't pause APNG or animated WebP playback. Use the in-app importer
// to flatten animated art before including it in a reduced-motion pack.
for (const pet of pets) {
  if (!('src' in pet)) continue
  const bytes = readFileSync(new URL(pet.src.slice('/pets/'.length), directory))
  const animated = pet.src.toLowerCase().endsWith('.png')
    ? bytes.includes('acTL')
    : bytes.toString('ascii', 12, 16) === 'VP8X' && ((bytes[20] ?? 0) & 2) !== 0
  if (animated) throw Error('Use a still image for ' + pet.name)
}

export default defineConfig({
  plugins: [react()],
  define: { __PET_PACK__: JSON.stringify(pets) },
  server: { host: '127.0.0.1', port: 1420, strictPort: true },
  build: { target: 'safari16' },
  test: {
    maxWorkers: 1,
    testTimeout: 20000,
    environment: 'jsdom',
    setupFiles: ['./src/setup-tests.ts'],
  },
})
