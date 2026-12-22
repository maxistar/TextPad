const assert = require('node:assert/strict')
const test = require('node:test')
const { loadDemoConfig } = require('../dist/src/support/demoConfig')

test('requires a named emulator before any demo setup', () => {
  assert.throws(() => loadDemoConfig({}), /TEXTPAD_DEMO_SERIAL/)
  assert.throws(() => loadDemoConfig({ TEXTPAD_DEMO_SERIAL: '57191JEBF06986', TEXTPAD_DEMO_AVD: 'TextPad_Demo' }), /emulator/)
  assert.throws(() => loadDemoConfig({ TEXTPAD_DEMO_SERIAL: 'emulator-5554' }), /TEXTPAD_DEMO_AVD/)
})

test('preserves editable Unicode content and validates display profile', () => {
  const config = loadDemoConfig({ TEXTPAD_DEMO_SERIAL: 'emulator-5554', TEXTPAD_DEMO_AVD: 'TextPad_Demo', TEXTPAD_DEMO_LOCALE: 'ru', TEXTPAD_DEMO_TEXT: 'Привет, мир!', TEXTPAD_DEMO_SIZE: '1080x1920' })
  assert.equal(config.content, 'Привет, мир!')
  assert.equal(config.locale, 'ru')
  assert.deepEqual([config.width, config.height], [1080, 1920])
  assert.throws(() => loadDemoConfig({ TEXTPAD_DEMO_SERIAL: 'emulator-5554', TEXTPAD_DEMO_AVD: 'TextPad_Demo', TEXTPAD_DEMO_SIZE: 'bad' }), /WIDTHxHEIGHT/)
})
