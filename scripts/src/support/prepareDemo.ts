import { execFileSync } from 'child_process'
import { type DemoConfig, verifyDemoTarget } from './demoConfig'

/** Reset only the named app on the explicitly verified dedicated emulator. */
export function prepareDemo(config: DemoConfig, appPackage: string): void {
  if (appPackage !== 'com.maxistar.textpad') {
    throw new Error('Demo setup only supports the dedicated TextPad package')
  }
  verifyDemoTarget(config)
  const adb = (...args: string[]) => execFileSync('adb', ['-s', config.serial, ...args], {
    encoding: 'utf8', timeout: 30000,
  }).trim()
  const cleared = adb('shell', 'pm', 'clear', appPackage)
  if (cleared !== 'Success') throw new Error(`Could not clear demo app data: ${cleared}`)
  const packageInfo = adb('shell', 'dumpsys', 'package', appPackage)
  const version = packageInfo.match(/versionName=([^\s]+)/)?.[1]
  if (!version) throw new Error('Could not determine installed TextPad version')
  console.log(`[textpad-demo] Installed TextPad version: ${version}`)
  adb('shell', 'cmd', 'locale', 'set-app-locales', appPackage, '--locales', config.locale)
  const locale = adb('shell', 'cmd', 'locale', 'get-app-locales', appPackage)
  if (!locale.includes(`[${config.locale}]`)) throw new Error(`Could not set demo locale: ${locale}`)
  adb('shell', 'wm', 'size', `${config.width}x${config.height}`)
  adb('shell', 'wm', 'density', '420')
  adb('shell', 'settings', 'put', 'system', 'font_scale', '1.0')
  adb('shell', 'cmd', 'uimode', 'night', 'no')
  adb('shell', 'settings', 'put', 'global', 'sysui_demo_allowed', '1')
  adb('shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'enter')
  adb('shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'clock', '-e', 'hhmm', '1200')
  adb('shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', 'battery', '-e', 'level', '100', '-e', 'plugged', 'false')
  adb('shell', 'cmd', 'statusbar', 'send-disable-flag', 'notification-icons')
}
