import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig } from 'vite'
import appConfig from '../vite.config.ts'

const route = '/preview/n5-edrdg'

export default defineConfig(({ command, isPreview }) => {
  if (command !== 'serve' || isPreview) {
    throw new Error('The N5 preview config only supports the local Vite development server.')
  }

  return mergeConfig(appConfig, {
    envDir: false,
    cacheDir: fileURLToPath(new URL('../../../build/p14/n5-preview-vite', import.meta.url)),
    server: { host: '127.0.0.1', port: 51952, strictPort: true, hmr: false },
    plugins: [{
      name: 'htn-p14-n5-local-preview',
      configResolved(config) {
        if (config.server.host !== '127.0.0.1') {
          throw new Error('The N5 preview must bind to 127.0.0.1.')
        }
      },
      configureServer(server) {
        // Keep the preview outside the app entry and its account/workspace initialization.
        const html = readFileSync(new URL('./n5-edrdg.html', import.meta.url))
        server.middlewares.use((request, response, next) => {
          if (request.url?.split('?', 1)[0] !== route) return next()
          if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { Allow: 'GET, HEAD' }).end()
            return
          }

          response.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          }).end(request.method === 'HEAD' ? undefined : html)
        })
      },
    }],
  })
})
