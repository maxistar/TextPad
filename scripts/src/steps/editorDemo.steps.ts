import { Then, When } from '@cucumber/cucumber'
import { selectors } from '../pages/Selectors'
import { CustomWorld } from '../world/CustomWorld'

function configuredText(world: CustomWorld): string {
  return world.demo?.content ?? process.env.TEXTPAD_DEMO_TEXT ?? 'Simple text editing.\nFast. No ads.\nOpen source.'
}

When('I enter the configured editor text', async function (this: CustomWorld) {
  await this.app.typeText(selectors.editorInput, configuredText(this), this.demo ? 100 : 0)
})

Then('the editor contains the configured text exactly', async function (this: CustomWorld) {
  const expected = configuredText(this)
  const actual = await this.app.exactText(selectors.editorInput)
  if (actual !== expected) {
    throw new Error(`Editor text differs: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
  if (this.demo) {
    await this.app.hideKeyboard()
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
})
