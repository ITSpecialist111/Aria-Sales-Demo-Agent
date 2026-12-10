import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import { createBridge } from './bridge.ts'

const bridge = await createBridge()
const root = resolve('dist')
const port = Number(process.env.PORT ?? 4173)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be an unprivileged TCP port.')
const server = createServer((request, response) => {
  void bridge(request, response, () => {
    void (async () => {
      try {
        const path = resolve(root, `.${decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)}`)
        if (path !== root && !path.startsWith(root + sep)) { response.writeHead(403).end(); return }
        let file = path
        try { if (!(await stat(path)).isFile()) file = resolve(root, 'index.html') }
        catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') file = resolve(root, 'index.html'); else throw error }
        const types: Record<string, string> = {
          '.html': 'text/html',
          '.js': 'application/javascript',
          '.css': 'text/css',
          '.svg': 'image/svg+xml',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
        }
        response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream')
        response.setHeader('X-Content-Type-Options', 'nosniff')
        response.setHeader('Referrer-Policy', 'no-referrer')
        response.setHeader('Cache-Control', extname(file) === '.html' ? 'no-store' : 'private, max-age=3600')
        response.end(await readFile(file))
      } catch {
        console.error('[aria-server] Static asset could not be served.')
        response.writeHead(500).end('Application assets unavailable. Run npm run build.')
      }
    })()
  })
})
server.listen(port, '127.0.0.1', () => console.log(`Aria operator studio: http://127.0.0.1:${port}`))
