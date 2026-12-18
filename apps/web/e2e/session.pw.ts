import { expect, test } from '@playwright/test'
import { connectFixture, ownerId, sessionFixture } from './local-fixture'

for (const remember of [true, false]) {
  test('restores and rotates ' + (remember ? 'persistent' : 'tab-only') + ' login', async ({ page, browser, baseURL }) => {
    await connectFixture(page)
    let generation = 0
    await page.route('**/api/v1/auth/{login,refresh}', async route => {
      const request = route.request()
      if (request.method() === 'OPTIONS') return route.fallback()
      const headers = { 'Access-Control-Allow-Origin': baseURL! }
      if (request.url().endsWith('/refresh')) {
        expect(request.postDataJSON()).toEqual({ refreshToken: 'fixture-' + generation })
        if (generation === 3) return route.fulfill({ headers, status: 401, json: {} })
      }
      await route.fulfill({ headers, json: { ownerId, accessToken: sessionFixture, access: 'owner',
        refreshToken: 'fixture-' + ++generation, email: 'learner@example.invalid' } })
    })
    await page.goto('/ca-nhan')
    const toggle = page.getByRole('switch', { name: 'Ghi nhớ đăng nhập' })
    await expect(toggle).toBeChecked()
    if (!remember) await toggle.click()
    await page.getByLabel('Email', { exact: true }).fill('learner@example.invalid')
    await page.getByLabel('Mật khẩu', { exact: true }).fill('synthetic-input')
    await page.getByRole('button', { name: 'Hiện mật khẩu' }).click()
    await expect(page.getByLabel('Mật khẩu', { exact: true })).toHaveAttribute('type', 'text')
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
    const signOut = page.getByRole('button', { name: 'Đăng xuất' })
    await expect(signOut).toBeVisible()
    await page.reload()
    await expect(signOut).toBeVisible()
    const presence = () => page.evaluate(() => [localStorage, sessionStorage].map(s => !!s.getItem('htn-refresh')))
    expect(await presence()).toEqual([remember, !remember])
    if (!remember) {
      const context = await browser.newContext({ storageState: await page.context().storageState() })
      const fresh = await context.newPage()
      await fresh.goto(baseURL + '/ca-nhan')
      await expect(fresh.getByRole('switch')).toBeVisible()
      await context.close()
      await signOut.click()
    } else {
      await page.reload()
      await expect(signOut).toBeVisible()
      await page.reload()
    }
    await expect(toggle).toBeVisible()
    expect(await presence()).toEqual([false, false])
  })
}
