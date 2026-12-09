import { defineConfig, mergeConfig } from 'vite'
import type { Plugin } from 'vite'
import appConfig from '../vite.config.ts'
import { fixtureReleaseRoute, fixtureReleaseStore } from './p14-release.ts'
import { makeFixtureRelease } from './p14-release-fixture.ts'

export function localReleaseConfig(store: ReturnType<typeof fixtureReleaseStore> = fixtureReleaseStore()) {
  const plugin: Plugin = {
    name: 'p14-fixture-release',
    configResolved(config) {
      if (config.command !== 'serve' || config.server.host !== '127.0.0.1') {
        throw new Error('P14 fixture preview is development-only on loopback.')
      }
    },
    async configureServer(server) {
      if (!store.read()) await store.activate(makeFixtureRelease(1), 0)
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split('?', 1)[0]
        if (!path?.startsWith(fixtureReleaseRoute)) return next()
        if (request.method !== 'GET') return response.writeHead(405, { Allow: 'GET' }).end()
        const key = path.slice(fixtureReleaseRoute.length)
        const [version, media, track, ...rest] = key.split('/')
        if (media === 'audio' && track && !rest.length && /^\d+$/.test(version)) {
          const bytes = store.audio(Number(version), track)
          if (!bytes) return response.writeHead(404).end()
          return response.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' }).end(bytes)
        }
        const release = key === 'active' ? store.read() : /^\d+$/.test(key) ? store.read(Number(key)) : undefined
        if (!release) return response.writeHead(404).end()
        response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(release))
      })
    },
  }
  return mergeConfig(appConfig, {
    envDir: false, publicDir: false, server: { host: '127.0.0.1', port: 51956, strictPort: true, hmr: false },
    plugins: [plugin],
  })
}

export default defineConfig(({ command, isPreview }) => {
  if (command !== 'serve' || isPreview) throw new Error('P14 fixture config only supports the local Vite development server.')
  return localReleaseConfig()
})
