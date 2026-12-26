// A fixed-resolution alpha mask keeps native hit testing independent of monitor DPI.
const side = 128

export async function petMask(root: HTMLElement): Promise<number[]> {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = side
  const context = canvas.getContext('2d')
  if (!context) throw Error('Canvas unavailable')
  const plain = root.querySelector('.plain')
  if (plain) {
    context.beginPath()
    context.roundRect(28, 28, 72, 72, 22)
    context.fill()
  } else {
    const image = root.querySelector('img') ?? new Image()
    const vector = root.querySelector('svg.pet')
    if (vector) {
      const svg = new XMLSerializer().serializeToString(vector)
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    }
    await image.decode()
    const scale = side / Math.max(image.naturalWidth, image.naturalHeight)
    const width = image.naturalWidth * scale
    const height = image.naturalHeight * scale
    context.drawImage(image, (side - width) / 2, (side - height) / 2, width, height)
  }
  // Both overlays are circular and positioned relative to the pet window.
  for (const control of root.querySelectorAll('.badge, .remove-pet')) {
    const bounds = root.getBoundingClientRect()
    const rect = control.getBoundingClientRect()
    const scale = side / bounds.width
    context.beginPath()
    context.arc(
      (rect.left - bounds.left + rect.width / 2) * scale,
      (rect.top - bounds.top + rect.height / 2) * scale,
      (rect.width * scale) / 2,
      0,
      Math.PI * 2,
    )
    context.fill()
  }
  const pixels = context.getImageData(0, 0, side, side).data
  return Array.from({ length: side * side }, (_, i) => Number(pixels[i * 4 + 3]! > 0))
}
