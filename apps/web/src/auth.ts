import { isObject, isUuid } from '@htn/contracts'

export type Access = 'owner' | 'needs_mfa' | 'admin'
export type OwnerSession = { ownerId: string; accessToken: string; access: Access; email?: string }

export function apiOrigin() {
  const host = window.location.hostname
  if (host === 'localhost' || host === '127.0.0.1') return 'http://' + host + ':8787'
  const origin = import.meta.env.VITE_API_ORIGIN
  if (host === 'htn-web-staging.pages.dev' && origin && new URL(origin).protocol === 'https:'
    && new URL(origin).origin === origin) return origin
  throw new Error('Chưa có cấu hình API cho địa chỉ này.')
}

export async function accountRequest(
  path: string, session?: OwnerSession, data?: object, method = data ? 'POST' : 'GET',
): Promise<unknown> {
  const response = await fetch(new URL('/api/v1/' + path, apiOrigin()), {
    method,
    cache: 'no-store',
    redirect: 'error',
    headers: {
      ...(session ? { Authorization: 'Bearer ' + session.accessToken } : {}),
      ...(data ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  })
  if (response.status === 401) {
    if (path === 'auth/refresh') throw new ExpiredSession()
    if (session && path !== 'auth/delete') clearLogin(session)
  }
  if (!response.ok) throw new Error(response.status === 429 ? 'Thử lại sau ít phút.' : 'Yêu cầu tài khoản chưa thành công.')
  return response.status === 204 ? null : response.json()
}

export function readSession(value: unknown): OwnerSession {
  if (!isObject(value) || !isUuid(value.ownerId) || typeof value.accessToken !== 'string' ||
      (value.access !== 'owner' && value.access !== 'needs_mfa' && value.access !== 'admin')) {
    throw new Error('Phiên đăng nhập không hợp lệ.')
  }
  return { ownerId: value.ownerId.toLowerCase(), accessToken: value.accessToken, access: value.access,
    email: typeof value.email === 'string' ? value.email : undefined }
}

class ExpiredSession extends Error {}

const refreshKey = 'htn-refresh'
let active: OwnerSession | undefined

function saved() {
  try {
    const storage = sessionStorage.getItem(refreshKey) ? sessionStorage : localStorage
    const refreshToken = storage.getItem(refreshKey)
    if (refreshToken) return { storage, refreshToken }
  } catch { /* Private browsing can disable storage. */ }
}

export function hasSavedSession() { return Boolean(saved()) }

export function clearLogin(session?: OwnerSession) {
  if (session && active !== session) return
  active = undefined
  try {
    sessionStorage.removeItem(refreshKey)
    localStorage.removeItem(refreshKey)
  } catch { /* Storage unavailable. */ }
}

export function startSession(data: unknown, remember: boolean) {
  const session = readSession(data)
  clearLogin()
  if (session.access === 'owner' && isObject(data) && typeof data.refreshToken === 'string') {
    const storage = remember ? localStorage : sessionStorage
    storage.setItem(refreshKey, data.refreshToken)
    active = session
  }
  return session
}

export async function resumeSession() {
  async function rotate() {
    const entry = saved()
    if (!entry) return
    const { storage, refreshToken } = entry
    let data: unknown
    try {
      data = await accountRequest('auth/refresh', undefined, { refreshToken })
    } catch (error) {
      if (error instanceof ExpiredSession && storage.getItem(refreshKey) === refreshToken) storage.removeItem(refreshKey)
      throw error
    }
    if (storage.getItem(refreshKey) !== refreshToken) return
    if (!isObject(data) || data.access !== 'owner' || !data.refreshToken) {
      clearLogin()
      return
    }
    return startSession(data, storage === localStorage)
  }
  return navigator.locks ? navigator.locks.request(refreshKey, rotate) : rotate()
}
