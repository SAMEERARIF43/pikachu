import { readdirSync, readFileSync } from 'node:fs'
import { Ajv, _ } from 'ajv'
import addFormats from 'ajv-formats'
import standalone from 'ajv/dist/standalone/index.js'
import schema from '@pikachu/contracts/schema.json' with { type: 'json' }
import type { Plugin } from 'vite'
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

// Compile only the repository schema in Node. The webview receives plain ESM
// functions, so validation never needs dynamic code generation or unsafe-eval.
function contractValidators(): Plugin {
  const id = 'virtual:contract-validators'
  return {
    name: 'pebble-contract-validators',
    resolveId(source) {
      if (source === id) return '\0' + id
    },
    load(source) {
      if (source !== '\0' + id) return
      const ajv = new Ajv({
        strict: true,
        ownProperties: true,
        inlineRefs: false,
        code: { source: true, esm: true, formats: _`fullFormats` },
      })
      addFormats(ajv)
      ajv.addSchema(schema)
      const names = Object.keys(schema.definitions)
      const refs = Object.fromEntries(names.map((name) => [name, schema.$id + '#/definitions/' + name]))
      const code = standalone(ajv, refs)
      if (code.includes('require(')) throw Error('A contract helper needs an explicit ESM import')
      return `import { fullFormats } from 'ajv-formats/dist/formats.js'
        ${code}
        export default { ${names.join(', ')} }`
    },
  }
}

export default defineConfig({
  plugins: [react(), contractValidators()],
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
