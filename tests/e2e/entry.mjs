/** Activate the real entry once per navigation, including an offline reload. */
export async function enterRookie(page,skip=true) {
  const enter=page.locator('#enter-rookie')
  if(await enter.isVisible())await enter.click()
  const reveal=page.locator('#skip-rookie')
  if(skip&&await reveal.isVisible())await reveal.click()
  await page.locator('#arrival').waitFor({state:'detached'})
}
export async function openPrivateSetup(page) {
  await enterRookie(page)
  await page.locator('[data-cue-command="play"]').click()
  await page.locator('[data-cue-command="online-setup"]').click()
  await page.getByRole('heading',{name:'Invitation table'}).waitFor()
}
export async function setOnlinePower(page,percent) {
  const controls=page.getByRole('button',{name:'Power and spin',exact:true})
  if(await controls.isVisible()&&await controls.getAttribute('aria-expanded')==='false')await controls.click()
  await page.getByLabel('Online shot power',{exact:true}).fill(String(percent))
}
/** Enter the chosen training fixture using the same title and drill selectors as a player. */
export async function trainingTable(page,sport='pool',drill='opening',keyboard=false) {
  await enterRookie(page)
  for(const id of ['training','train-'+sport,'drill-'+drill]){
    const option=page.locator('[data-cue-command="'+id+'"]')
    if(keyboard){await option.focus();await page.keyboard.press('Enter')}
    else await option.click()
  }
}
