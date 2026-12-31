import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { promisify } from 'node:util'
import { it, expect } from 'vitest'

// One-off check against the production bundle in the Ubuntu web-and-contracts job.
it('checks the built History previews at narrow and desktop widths in Chrome', async () => {
  const html = readFileSync('dist/index.html', 'utf8').replace('<head>', `<head><script>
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
        if (!doc.querySelector('.history-review')) throw Error('Missing review')
        for(const width of [320,360,375,390,414,480,600,710,711,768,850,900,1024,1280,1360]) {
          frame.width = String(width)
          await sleep(20)
          const nodes = doc.querySelectorAll('html,body,.frame,main,.history-actions,.history-review,.history-review *')
          for(const n of nodes) if (n.clientWidth && n.scrollWidth > n.clientWidth + 1)
            throw Error(surface + ' overflow ' + width + ' ' + n.tagName + '.' + n.className +
              ' by ' + (n.scrollWidth - n.clientWidth))
        }
      }
      await click('Try sample')
      await sleep(5500)
      await click('Back to activity')
      await click('Export local JSON')
      await sizes('job export')
      await click('Cancel')
      await click('Delete job')
      await sizes('job deletion')
      await click('Cancel')
      const win = frame.contentWindow
      win.fetch = async url => {
        const path = new URL(url).pathname
        if(path.endsWith('/jobs')) return win.Response.json({items:[], next_offset:null})
        if(path.endsWith('/voice')) return win.Response.json({state:'off',available:true})
        if(path.endsWith('/activity')) return win.Response.json({enabled:false,labels:false,
          paused:false,generation:null,kill_switch:false,preserves_pause_on_delete:true})
        if(path.endsWith('/intervals') || path.endsWith('/recaps')) return win.Response.json([])
        return new win.Response(null,{status:404})
      }
      await click('Open settings')
      const mode = doc.querySelector('.runner-settings select')
      mode.value = 'api'
      mode.dispatchEvent(new win.Event('change', { bubbles:true }))
      await sleep(100)
      const token = doc.querySelector('.runner-settings input[type=password]')
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,'value').set.call(token,'fixture')
      token.dispatchEvent(new win.Event('input', {bubbles:true}))
      doc.querySelector('.runner-settings input[type=checkbox]').click()
      await click('Save runner')
      await sleep(400)
      await click('Daily activity')
      await click('Export activity JSON')
      await sizes('activity export')
      await click('Cancel')
      await click('Delete activity history')
      await sizes('activity deletion')
      await click('Cancel')
      if(frame.contentWindow.errors) throw Error('console or page errors ' + frame.contentWindow.errors)
      result.textContent = 'PASS job and daily previews at 15 widths with zero errors'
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
      '--virtual-time-budget=17000', '--dump-dom', 'http://127.0.0.1:' + address.port + '/test',
    ], { timeout: 15000 })
    const result = stdout.match(/<output>([^<]*)<\/output>/)?.[1]
    expect(result).toBe('PASS job and daily previews at 15 widths with zero errors')
    console.log(result)
  } finally {
    server.close()
  }
})
