const starters = ['pebble', 'spark', 'ember', 'cloud', 'byte'] as const
export type Starter = (typeof starters)[number]
type Metadata = { name: string; accent: string }
export type ImagePet = Metadata & { id: string; src: string }
export type Pet = (Metadata & { id: Starter }) | ImagePet
type Manifest = {
  starters: (Metadata & { id: string })[]
  images: (Metadata & { file: string })[]
}

// Drop still images in public/pets before dev startup or build. Optional manifest
// overrides use { "file": "Otter.png", "name": "Otter", "accent": "#54dcba" }.
export function buildPack(manifest: Manifest, files: string[]): Pet[] {
  const images = files
    .filter((file) => /^[\p{L}\p{N}_ -][\p{L}\p{N}_. -]*\.(png|webp)$/iu.test(file))
    .sort()
  for (const entry of [...manifest.starters, ...manifest.images]) {
    if (
      !entry.name.trim() ||
      !/^#[a-f\d]{6}$/i.test(entry.accent) ||
      ('file' in entry && !images.includes(entry.file))
    )
      throw new Error('Invalid pet metadata for ' + entry.name)
  }
  if (manifest.starters.length !== starters.length) throw Error('Expected five starter pets')
  const vectors = starters.map((id) => {
    const pet = manifest.starters.find((item) => item.id === id)
    if (!pet) throw Error('Missing starter ' + id)
    return { id, name: pet.name, accent: pet.accent }
  })
  return [
    ...vectors,
    ...images.map((file) => {
      const override = manifest.images.find((item) => item.file === file)
      return {
        id: 'pack:' + file,
        name: override?.name ?? file.slice(0, file.lastIndexOf('.')),
        accent: override?.accent ?? '#8ce6c1',
        src: '/pets/' + encodeURIComponent(file),
      }
    }),
  ]
}
