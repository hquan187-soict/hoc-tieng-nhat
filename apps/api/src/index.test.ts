import { expect, test } from 'vitest'
import app from './index'

const staging = { APP_ENV: 'staging' as const, PILOT_DAU_LIMIT: 15, SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '' }
const local = { ...staging, APP_ENV: 'local' as const }
const origin = 'https://htn-web-staging.pages.dev'

test('returns a stable health result and allows the staging Pages origin', async () => {
  const response = await app.request('/health', { headers: { Origin: origin } }, staging)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ status: 'ok' })
  expect(response.headers.get('access-control-allow-origin')).toBe(origin)
})

test('keeps local origins out of staging CORS', async () => {
  const request = { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173' } }
  expect((await app.request('/health', request, staging)).headers.get('access-control-allow-origin')).toBeNull()
  expect((await app.request('/health', request, local)).headers.get('access-control-allow-origin')).toBe('http://localhost:5173')
})

test('returns a JSON error for an unknown route', async () => {
  const response = await app.request('/missing', undefined, staging)
  expect(response.status).toBe(404)
  expect(await response.json()).toEqual({ code: 'NOT_FOUND' })
})
