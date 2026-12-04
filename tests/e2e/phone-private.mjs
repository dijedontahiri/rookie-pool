import assert from 'node:assert/strict'

const action = (page, name) => page.getByRole('button', { name, exact: true })

export async function observerPhoneCheck(browser, ui, invitation) {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  await page.goto(ui)
  if(await page.locator('#enter-rookie').count())await page.locator('#enter-rookie').click()
  await action(page, 'Online').click();await action(page, 'Invite a friend').click()
  await action(page, 'Join with an invitation').click()
  await page.getByPlaceholder('Paste an invitation').fill(invitation)
  await action(page, 'Watch table').click()
  await page.getByText('Waiting for play.', { exact: true }).waitFor()
  assert.equal(await action(page, 'Phone cue').count(), 0)
  await page.close()
}

async function pair(browser, player) {
  await action(player, 'Match menu').click()
  await action(player, 'Phone cue').click()
  const invite = await player
    .getByRole('link', { name: 'Open phone controller link' })
    .getAttribute('href')
  const handset = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  await handset.goto(invite)
  await player.getByText('Phone connected', { exact: true }).waitFor()
  await action(player, 'Return to game').click()
  return handset
}

export async function phoneBreak(browser, actor, waiting) {
  const other = await pair(browser, waiting)
  await other.locator('#status').filter({hasText:/^Opponent’s turn$/}).waitFor()
  assert.equal(await other.locator('#shoot').isEnabled(), false)
  assert.equal(await other.locator('#choices button').count(), 0)
  await other.locator('#options').click()
  await action(other, 'Disconnect').click()
  await other.waitForFunction(
    () => document.querySelector('#link').innerText === 'Disconnected',
  )
  await other.close()
  const striker = await pair(browser, actor)
  await striker.waitForFunction(
    () => !document.querySelector('#shoot').disabled,
  )
  await striker.locator('#shoot').click()
  await striker.waitForFunction(() => document.querySelector('#shoot').disabled)
  return striker
}
