import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { promisify } from 'node:util'
import { it, expect } from 'vitest'

// One-off check against the production bundle in the Ubuntu web-and-contracts job.
it('checks the built Sprint 5 disclosures at narrow and desktop widths in Chrome', async () => {
  const html = readFileSync('dist/index.html', 'utf8').replace('<head>', `<head><script>
    localStorage.setItem('pebble.preferences', JSON.stringify({hidden:true,plain:true}))
    window.errors = 0
    window.onerror = () => { window.errors++ }
    window.onunhandledrejection = () => { window.errors++ }
    console.error = () => { window.errors++ }
  </script>`)
  const harness = `<!doctype html><body><iframe width="1024" height="850" src="/"></iframe>
    <output>waiting</output><script>
    const frame = document.querySelector('iframe'), result = document.querySelector('output')
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
    async function exercise() {
      const doc = frame.contentDocument
      function find(label) {
        return [...doc.querySelectorAll('button')].find(b =>
          (b.getAttribute('aria-label') || b.textContent).trim() === label && !b.disabled)
      }
      async function click(label) {
        for(let i=0; i<100 && !find(label); i++) await sleep(50)
        if (!find(label)) throw Error('Missing ' + label)
        find(label).click()
        await sleep(60)
      }
      async function sizes(surface) {
        if (!doc.querySelector('main')) throw Error('Missing workspace')
        for(const width of [320,360,375,390,414,480,600,710,711,768,850,900,1024,1280,1360]) {
          frame.width = String(width)
          await sleep(20)
          const nodes = doc.querySelectorAll('html,body,.frame,main,.results,.facts,.draft,.inspector,.work-summary,.timeline,.agent-bar,.agent-review,.detail-top')
          for(const n of nodes) if (n.clientWidth && n.scrollWidth > n.clientWidth)
            throw Error(surface + ' overflow ' + width + ' ' + n.tagName + '.' + n.className +
              ' by ' + (n.scrollWidth - n.clientWidth))
        }
      }
      await click('Try sample')
      await click('Inspect evidence (3)')
      if (find('Send') || doc.querySelector('.pet,.plain') || !doc.querySelector('.draft'))
        throw Error('Unsafe draft or fallback')
      if (doc.getAnimations().length) throw Error('Unexpected animation')
      await sizes('evidence and draft')
      await click('Agent preview')
      await click('Start local preview')
      await sleep(1000)
      if(!find('Stop / Kill') || doc.activeElement !== find('Stop / Kill')) throw Error('Stop focus')
      await sizes('agent')
      await click('Stop / Kill')
      await sleep(350)
      if(!doc.body.textContent.includes('Local preview stopped')) throw Error('Stop status')
      await click('Open launcher')
      await click('Revoked Gmail')
      await sleep(4200)
      if(!doc.querySelector('.work-summary')) throw Error('Missing partial summary')
      await sizes('partial')
      if(frame.contentWindow.errors) throw Error('console or page errors ' + frame.contentWindow.errors)
      result.textContent = 'PASS Sprint 5 disclosures at 15 widths with zero errors'
    }
    frame.onload = () => exercise().catch(e => result.textContent = e.message)
    </script>`
  const server = createServer((req, res) => {
    const path = req.url ?? ''
    if (path === '/' || path === '/test') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.end(path === '/' ? html : harness)
    } else if (/^\/assets\/[a-zA-Z0-9_-]+\.(css|js)$/.test(path)) {
      res.setHeader('Content-Type', path.endsWith('js') ? 'text/javascript' : 'text/css')
      res.end(readFileSync('dist' + path))
    } else {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('No local listener')
    const { stdout } = await promisify(execFile)('google-chrome', [
      '--headless', '--disable-gpu', '--disable-background-networking', '--no-first-run',
      '--virtual-time-budget=23000', '--dump-dom', 'http://127.0.0.1:' + address.port + '/test',
    ], { timeout: 15000 })
    const result = stdout.match(/<output>([^<]*)<\/output>/)?.[1]
    expect(result).toBe('PASS Sprint 5 disclosures at 15 widths with zero errors')
    console.log(result)
  } finally {
    server.close()
  }
})
