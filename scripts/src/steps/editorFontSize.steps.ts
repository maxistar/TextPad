import { Then, When } from '@cucumber/cucumber'
import { selectors, type Selector } from '../pages/Selectors'
import { CustomWorld } from '../world/CustomWorld'
import { saveTestFile } from './saveTextFile.steps'

const labels: Record<string, { settings: string; fontSize: string; main: string; openLast: string; open: string }> = {
  en: { settings: 'Settings', fontSize: 'Font Size', main: 'Main Settings', openLast: 'Open Last', open: 'Open' },
  ru: { settings: 'Настройки', fontSize: 'Размер шрифта', main: 'Главные настройки', openLast: 'Открывать последний', open: 'Открыть' },
}
const text = (value: string): Selector => ({ kind: 'text', value })
const probe = 'TextPad'
const beforeHeights = new WeakMap<CustomWorld, number>()
const pause = (world: CustomWorld) => new Promise(resolve => setTimeout(resolve, world.demo ? 1000 : 0))

When('I increase the editor font size', async function (this: CustomWorld) {
  const language = (this.demo?.locale ?? process.env.TEXTPAD_DEMO_LOCALE ?? 'en').split('-')[0]
  const locale = labels[language]
  if (!locale) throw new Error(`Font-size scenario does not support locale ${language}`)
  this.recording?.setContent(probe)
  await this.app.typeText(selectors.editorInput, probe)
  await this.app.hideKeyboard()
  await saveTestFile(this, language)
  await this.app.waitForVisible(selectors.editorInput)
  if (await this.app.exactText(selectors.editorInput) !== probe) throw new Error('Editor probe was lost while saving')
  // Opening the saved file establishes the last-opened document.
  await this.app.click(selectors.editorOverflow)
  await this.app.click(text(locale.open))
  await this.app.click(text(this.testFileName))
  await this.app.waitForVisible(selectors.editorInput)
  if (await this.app.exactText(selectors.editorInput) !== probe) throw new Error('Could not reopen the saved editor probe')
  await this.app.click(selectors.editorOverflow)
  await this.app.click(text(locale.settings))
  await this.app.enablePreference(locale.openLast)
  await this.app.back()
  await this.app.waitForVisible(selectors.editorInput)
  if (await this.app.exactText(selectors.editorInput) !== probe) throw new Error('Editor probe changed during setup')
  beforeHeights.set(this, await this.app.editorProbeHeight())
  this.recording?.start()
  await pause(this)
  await this.app.click(selectors.editorOverflow)
  await this.app.click(text(locale.settings))
  await pause(this)
  await this.app.scrollToText(locale.fontSize)
  await this.app.click(text(locale.fontSize))
  await pause(this)
  await this.app.click(text('Extra Huge'))
  await this.app.click({ kind: 'id', value: 'android:id/button1' })
  await pause(this)
  await this.app.back()
  if (await this.app.isVisible(text(locale.main), 2000)) await this.app.back()
  await this.app.waitForVisible(selectors.editorInput)
})

Then('the editor displays larger text', async function (this: CustomWorld) {
  const actual = await this.app.exactText(selectors.editorInput)
  if (actual !== probe) throw new Error(`Editor probe changed unexpectedly: ${JSON.stringify(actual)}`)
  const before = beforeHeights.get(this)
  const after = await this.app.editorProbeHeight()
  if (before === undefined || after <= before * 1.2) throw new Error(`Expected visibly larger text; measured ${before} -> ${after} pixels`)
  // Let the Android "opened last file" toast disappear before the poster frame.
  if (this.demo) await new Promise(resolve => setTimeout(resolve, 5000))
})
