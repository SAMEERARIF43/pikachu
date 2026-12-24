import userEvent from '@testing-library/user-event'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { SampleRunner } from './runner'
import { importImage, readLibrary } from './importPet'
import { readPrefs } from './desktop'
import { buildPack } from './pack'
import { pack, PetView, type Pose } from './Pet'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const bytes = () => Uint8Array.from(atob(png), (c) => c.charCodeAt(0))
const pngFile = (content: BlobPart) => new File([content], 'spot.png', { type: 'image/png' })
const button = (name: string) => screen.queryByLabelText(name) ?? screen.getByText(name)
const click = (name: string) => fireEvent.click(button(name))
const open = () => render(<App runner={new SampleRunner({ instant: true })} />)

// jsdom has no bitmap decoder or canvas. Keep the actual FileReader, storage,
// validation, React views and app restart in this test.
function mockBitmap(decode = async () => {}) {
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 1
      naturalHeight = 1
      decode = decode
    },
  )
  const ctx = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,' + png)
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('imports a named PNG, restores its accent and badge, resets without deleting, then deletes locally', async () => {
  mockBitmap()
  const { unmount } = open()
  click('Settings')
  click('Add Custom Pet')
  expect(button('Save pet')).toBeDisabled()
  await userEvent.upload(screen.getByLabelText('Pet image'), pngFile(bytes()))
  fireEvent.change(screen.getByLabelText('Custom name'), { target: { value: 'Spot' } })
  fireEvent.change(screen.getByLabelText('Accent color'), { target: { value: '#aa6699' } })
  expect(button('Save pet')).toBeEnabled()
  expect(screen.getByLabelText('Custom name')).toBeValid()
  // jsdom does not update native required-file validity after userEvent.upload.
  fireEvent.submit(button('Save pet').closest('form')!)
  expect(await screen.findByLabelText('Select Spot', {}, { timeout: 5000 })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(readLibrary()).toMatchObject([{ name: 'Spot', accent: '#aa6699' }])
  unmount()
  const { container } = open()
  expect(readPrefs()).toMatchObject({ name: 'Spot', color: '#aa6699' })
  expect(container.querySelector('.hero .image-pet.neutral img')).toHaveAttribute(
    'src',
    'data:image/png;base64,' + png,
  )
  expect(container.querySelector('.hero .badge')).toBeVisible()
  click('Settings')
  click('Reset pet')
  expect(button('Select Pebble')).toHaveAttribute('aria-pressed', 'true')
  click('Select Spot')
  click('Delete pet')
  expect(screen.queryByRole('button', { name: 'Select Spot' })).toBeNull()
  expect(readLibrary()).toEqual([])
  expect(readPrefs().petId).toBe('pebble')
})

it('rejects oversized, forged and excessive-resolution images before decoding', async () => {
  await expect(importImage(pngFile(new Uint8Array(2 * 1024 * 1024 + 1)))).rejects.toThrow(/2 MB/)
  await expect(importImage(pngFile('not a PNG'.repeat(9)))).rejects.toThrow(/valid/)
  const wide = bytes()
  wide[16] = 1
  await expect(importImage(pngFile(wide))).rejects.toThrow(/megapixels/)
  await expect(importImage(new File([bytes()], 'test.webp', { type: 'image/webp' }))).rejects.toThrow(
    /valid/,
  )
})

it('accepts simple SVG and rejects active SVG, external content and malformed XML', async () => {
  mockBitmap()
  const svg = (body: string) =>
    new File(['<svg xmlns="http://www.w3.org/2000/svg">' + body + '</svg>'], 'pet.svg', {
      type: 'image/svg+xml',
    })
  await expect(importImage(svg('<circle r="10" fill="#ff1122"/>'))).resolves.toContain('data:image/png')
  for (const body of [
    '<script/>',
    '<circle onclick="alert(1)"/>',
    '<image href="https://example.com"/>',
    '<path fill="url(#x)"/>',
    '<animate/>',
    '<g>',
  ]) {
    await expect(importImage(svg(body))).rejects.toThrow(/valid/)
  }
})

it('discovers only local PNG/WebP filenames and applies optional manifest metadata', () => {
  const starters = pack.filter((p) => !('src' in p))
  const pets = buildPack({ starters, images: [{ file: 'Spot.png', name: 'Dot', accent: '#ffccaa' }] }, [
    'Spot.png',
    'Blue sky.WEBP',
    '../escape.png',
    'external.svg',
    'manifest.json',
  ])
  expect(pets.slice(5)).toMatchObject([
    { name: 'Blue sky', src: '/pets/Blue%20sky.WEBP' },
    { name: 'Dot', src: '/pets/Spot.png', accent: '#ffccaa' },
  ])
})

it('renders all eight poses on each vector starter and each image badge', () => {
  const poses: Pose[] = [
    'neutral',
    'attentive',
    'working',
    'waiting',
    'question',
    'success',
    'error',
    'sleeping',
  ]
  const pets = [
    ...pack,
    { id: 'custom:1', name: 'Spot', src: 'data:image/png;base64,' + png, accent: '#ffffff' },
  ]
  const { container, rerender } = render(<div />)
  for (const pet of pets) {
    const outputs = new Set<string>()
    for (const pose of poses) {
      rerender(<PetView pet={pet} pose={pose} color={pet.accent} glasses flower />)
      expect(container.firstElementChild).toHaveClass(pose)
      const graphic = container.querySelector('src' in pet ? '.badge svg' : 'svg.pet')!
      expect(graphic).toBeInTheDocument()
      outputs.add(graphic.innerHTML)
    }
    expect(outputs.size).toBe(8)
  }
})

it('never restores a deleted pet when an earlier import finishes decoding', async () => {
  const saved = {
    id: 'custom:spot',
    name: 'Spot',
    accent: '#ddffaa',
    src: 'data:image/png;base64,' + png,
  }
  localStorage.setItem('pebble.customPets', JSON.stringify([saved]))
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const decode = vi.fn(() => pending)
  mockBitmap(decode)
  open()
  click('Settings')
  click('Select Spot')
  click('Add Custom Pet')
  await userEvent.upload(screen.getByLabelText('Pet image'), pngFile(bytes()))
  fireEvent.change(screen.getByLabelText('Custom name'), { target: { value: 'Pip' } })
  fireEvent.submit(button('Save pet').closest('form')!)
  await vi.waitFor(() => expect(decode).toHaveBeenCalled())
  click('Delete pet')
  await act(async () => {
    finish()
    await pending
  })
  expect(readLibrary()).toEqual([])
  expect(readPrefs().petId).toBe('pebble')
})
