import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { enterRookie } from './entry.mjs'

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-webgpu'] })
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(45000)
  const command = id => page.locator('[data-cue-command="' + id + '"]')
  await page.goto(process.env.ROOKIE_URL ?? 'http://127.0.0.1:4176/')
  await enterRookie(page)
  await command('settings').click()
  await page.getByRole('tab', { name: 'System', exact: true }).click()
  await page.getByRole('button', { name: /Save for offline/i }).click()
  await page.getByRole('button', { name: /Saved for offline/i }).waitFor({ timeout: 240000 })
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  console.log('Saved the game for offline play.')
  await context.setOffline(true)
  await page.reload()
  await enterRookie(page)
  await command('play').click()
  await command('sport-snooker').click()
  await command('opponent-local').click()
  await command('start-match').click()
  await command('take-turn').click()
  await page.locator('.strike:enabled').waitFor()
  await page.locator('.world canvas').focus()
  await page.keyboard.press('Space')
  await command('finish-roll').click()
  assert.deepEqual(errors, [])
  console.log('Played a snooker stroke after a network-disabled reload.')
} finally {
  await browser.close()
}
