import { Given, Then, When } from '@cucumber/cucumber'
import { selectors } from '../pages/Selectors'
import { CustomWorld } from '../world/CustomWorld'

Given(
  'the TextPad app is open and ready for editing',
  async function (this: CustomWorld) {
    await this.app.waitForVisible(
      selectors.editorInput,
      this.config.waitTimeoutMs,
    )
  },
)

When(
  'I enter the text {string}',
  async function (this: CustomWorld, text: string) {
    await this.app.fill(selectors.editorInput, text)
    const actual = await this.app.exactText(selectors.editorInput)
    if (actual !== text) {
      throw new Error(`Editor input did not persist before saving: expected ${JSON.stringify(text)}, got ${JSON.stringify(actual)}`)
    }
  },
)

When(
  'I save the text as a generated test file',
  async function (this: CustomWorld) {
    await saveTestFile(this)
  },
)

export async function saveTestFile(world: CustomWorld, locale = 'en'): Promise<void> {
  await world.app.click(selectors.editorOverflow, world.config.waitTimeoutMs)
  const label = locale.startsWith('ru') ? 'Сохранить' : 'Save'
  await world.app.click({ kind: 'text', value: label }, world.config.waitTimeoutMs)
  if (await world.app.isVisible(selectors.androidFileNameInput, world.config.waitTimeoutMs)) {
    await world.app.fill(selectors.androidFileNameInput, world.testFileName)
    await world.app.click(selectors.androidConfirmButton, world.config.waitTimeoutMs)
    return
  }
  await world.app.fill(selectors.legacyFileNameInput, world.testFileName)
  await world.app.click(selectors.legacyCreateButton, world.config.waitTimeoutMs)
}

Then('the editor remains ready after saving', async function (this: CustomWorld) {
  await this.app.waitForVisible(selectors.editorInput, this.config.waitTimeoutMs)
})

Then(
  'the saved test file contains {string}',
  async function (this: CustomWorld, expected: string) {
    const actual = await waitForFileContent(this, this.testFilePath)
    if (actual !== expected) {
      throw new Error(
        `Expected ${this.testFilePath} to contain ${JSON.stringify(
          expected,
        )}, but found ${JSON.stringify(actual)}`,
      )
    }
  },
)

async function waitForFileContent(
  world: CustomWorld,
  remotePath: string,
): Promise<string> {
  const deadline = Date.now() + world.config.waitTimeoutMs
  let lastError: unknown

  while (Date.now() < deadline) {
    try {
      return await world.app.readFile(remotePath)
    } catch (error) {
      lastError = error
      await sleep(500)
    }
  }

  throw new Error(
    `Could not read saved file ${remotePath}. Configure TEXTPAD_E2E_TEST_FILE_DIR if the Android document picker saved the file elsewhere. Last error: ${String(
      lastError,
    )}`,
  )
}

function sleep(durationMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, durationMs))
}
