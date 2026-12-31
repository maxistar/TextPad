import path from 'path'
import { execFileSync } from 'child_process'

export interface DemoConfig {
  serial: string
  avdName: string
  locale: string
  content: string
  width: number
  height: number
  artifactRoot: string
}

/** Validate the target before any operation that could modify device state. */
export function loadDemoConfig(env: NodeJS.ProcessEnv = process.env): DemoConfig {
  const serial = env.TEXTPAD_DEMO_SERIAL || ''
  const avdName = env.TEXTPAD_DEMO_AVD || ''
  if (!/^emulator-\d+$/.test(serial)) {
    throw new Error('TEXTPAD_DEMO_SERIAL must explicitly identify an Android emulator')
  }
  if (!avdName || !/^[A-Za-z0-9._-]+$/.test(avdName)) {
    throw new Error('TEXTPAD_DEMO_AVD must name the dedicated test AVD')
  }
  const locale = env.TEXTPAD_DEMO_LOCALE || 'en'
  if (!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(locale)) {
    throw new Error('TEXTPAD_DEMO_LOCALE must be a language tag such as en or ru-RU')
  }
  const dimensions = /^(\d{3,4})x(\d{3,4})$/.exec(env.TEXTPAD_DEMO_SIZE || '1080x1920')
  if (!dimensions) throw new Error('TEXTPAD_DEMO_SIZE must be WIDTHxHEIGHT')
  return {
    serial, avdName, locale,
    content: env.TEXTPAD_DEMO_TEXT ?? 'Simple text editing.\nFast. No ads.\nOpen source.',
    width: Number(dimensions[1]), height: Number(dimensions[2]),
    artifactRoot: path.resolve(env.TEXTPAD_DEMO_ARTIFACT_ROOT || 'artifacts/demos'),
  }
}

/** Confirm the running AVD identity, not merely the serial's spelling. */
export function verifyDemoTarget(config: DemoConfig): void {
  const actual = execFileSync('adb', ['-s', config.serial, 'emu', 'avd', 'name'], {
    encoding: 'utf8', timeout: 10000,
  }).split(/\r?\n/)[0].trim()
  if (actual !== config.avdName) {
    throw new Error(`Expected dedicated AVD ${config.avdName}, found ${actual || '(none)'}`)
  }
}
