import { isObject, isUuid } from '@htn/contracts'

export type Access = 'owner' | 'needs_mfa' | 'admin'
export type OwnerSession = { ownerId: string; accessToken: string; access: Access }

export function apiOrigin() {
  const host = window.location.hostname
  if (host === 'localhost' || host === '127.0.0.1') return 'http://' + host + ':8787'
  if (host === 'htn-web-staging.pages.dev') return 'https://worker.example.invalid'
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
  if (!response.ok) throw new Error(response.status === 429 ? 'Thử lại sau ít phút.' : 'Yêu cầu tài khoản chưa thành công.')
  return response.status === 204 ? null : response.json()
}

export function readSession(value: unknown): OwnerSession {
  if (!isObject(value) || !isUuid(value.ownerId) || typeof value.accessToken !== 'string' ||
      (value.access !== 'owner' && value.access !== 'needs_mfa' && value.access !== 'admin')) {
    throw new Error('Phiên đăng nhập không hợp lệ.')
  }
  return { ownerId: value.ownerId.toLowerCase(), accessToken: value.accessToken, access: value.access }
}
