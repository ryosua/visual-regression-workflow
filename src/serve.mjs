import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve, sep } from 'node:path'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
}

const isFile = (path) => existsSync(path) && statSync(path).isFile()

/**
 * Maps a request path onto a built site, the way static hosts do: `/about` tries `about`,
 * `about.html` and `about/index.html`. Unknown paths get `index.html` with `spa`, or the site's
 * `404.html` with a 404 status.
 *
 * @returns {{ file: string, status: number } | undefined}
 */
export const resolveRequest = (root, urlPath, { spa = false } = {}) => {
  const decoded = decodeURIComponent(urlPath.split('?')[0].split('#')[0])
  const target = normalize(join(root, decoded))
  if (target !== root && !target.startsWith(root + sep)) return undefined

  for (const candidate of [target, `${target}.html`, join(target, 'index.html')]) {
    if (isFile(candidate)) return { file: candidate, status: 200 }
  }
  if (spa && !extname(decoded) && isFile(join(root, 'index.html'))) {
    return { file: join(root, 'index.html'), status: 200 }
  }
  if (isFile(join(root, '404.html'))) return { file: join(root, '404.html'), status: 404 }
  return undefined
}

/**
 * A foreground static server for a built site. Playwright's `webServer` starts it, waits on the URL
 * and kills it with the run; framework preview commands that daemonize or watch files are a poor fit
 * for that, and this serves exactly what was built.
 */
export const serve = ({ dir = 'dist', port = 4173, host = '127.0.0.1', spa = false } = {}) => {
  const root = resolve(dir)
  if (!existsSync(root)) throw new Error(`Nothing to serve: ${root} does not exist. Build the site first.`)

  const server = createServer((request, response) => {
    const found = resolveRequest(root, request.url ?? '/', { spa })
    if (!found) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      response.end('Not found')
      return
    }
    response.writeHead(found.status, {
      'content-type': TYPES[extname(found.file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    })
    createReadStream(found.file).pipe(response)
  })

  server.listen(port, host, () => console.log(`Serving ${root} at http://${host}:${port}`))
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)))
  return server
}
