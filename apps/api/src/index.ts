import { Hono } from 'hono'
import { cors } from 'hono/cors'
import sync from './sync'
import { auth, admin } from './auth'
import type { LoginRateLimiter } from './auth'
import content from './content'
import { community, ops } from './community'

type Bindings = {
  APP_ENV: 'local' | 'staging'
  PILOT_DAU_LIMIT: number
  LOGIN_RATE_LIMIT?: LoginRateLimiter
  COMMUNITY_RATE_LIMIT?: LoginRateLimiter
  SUPABASE_URL: string
  SUPABASE_PUBLISHABLE_KEY: string
}

const localWebOrigins = ['http://localhost:5173', 'http://127.0.0.1:5173']
const stagingWebOrigin = 'https://htn-web-staging.pages.dev'

const app = new Hono<{ Bindings: Bindings }>()

app.use('*', cors({
  origin: (origin, c) => {
    if (c.env.APP_ENV === 'staging' && origin === stagingWebOrigin) return origin
    if (c.env.APP_ENV === 'local' && localWebOrigins.includes(origin)) return origin
    return null
  },
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  allowHeaders: ['Authorization', 'Content-Type'],
  exposeHeaders: ['Retry-After'],
}))

app.route('/api/v1/sync', sync)
app.route('/api/v1/auth', auth)
app.route('/api/v1/admin/ops', ops)
app.route('/api/v1/admin', admin)
app.route('/api/v1/community', community)
app.route('/api/v1', content)
app.get('/health', (c) => c.json({ status: 'ok' }))
app.notFound((c) => c.json({ code: 'NOT_FOUND' }, 404))
app.onError((_error, c) => c.json({ code: 'INTERNAL_ERROR' }, 500))

export default app
