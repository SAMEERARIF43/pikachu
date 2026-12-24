import { afterEach, expect, it, vi } from 'vitest'
import { Client } from './api'

afterEach(() => vi.unstubAllGlobals())

it.each([false, true])('rejects an oversized complete SSE frame (fragmented: %s)', async (fragmented) => {
  const frame = ':' + 'x'.repeat(65536) + '\n\n'
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const pieces = fragmented ? [frame.slice(0, 32768), frame.slice(32768)] : [frame]
      for (const piece of pieces) controller.enqueue(encoder.encode(piece))
      controller.close()
    },
  })
  vi.stubGlobal('fetch', async () => new Response(body))
  const client = new Client({ base: 'http://127.0.0.1:8000', token: 'test', scope: 'test' })
  async function read() {
    for await (const _event of client.events('job', 0, new AbortController().signal)) {
      // Consume the stream until it ends or rejects the oversized frame.
    }
  }
  await expect(read()).rejects.toThrow('Invalid frame')
})
