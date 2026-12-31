import fs from 'fs'
import path from 'path'
import { remote, type Browser } from 'webdriverio'
import type { Selector } from '../pages/Selectors'
import { ensureArtifactDir } from '../support/config'
import type { AndroidConfig } from '../support/config'
import { logger } from '../support/logger'
import type { Driver } from './Driver'
import sharp from 'sharp'

export class AppiumTextPadDriver implements Driver {
  private client?: Browser

  constructor(
    private readonly serverUrl: string,
    private readonly androidConfig: AndroidConfig,
    private readonly artifactDir: string,
  ) {}

  async init(): Promise<void> {
    const endpoint = new URL(this.serverUrl)
    logger.info(
      `Starting Appium session for ${this.androidConfig.name} (${this.androidConfig.appPackage})`,
    )
    this.client = await remote({
      protocol: endpoint.protocol.replace(':', ''),
      hostname: endpoint.hostname,
      port: Number(endpoint.port || 4723),
      path: endpoint.pathname,
      logLevel: 'info',
      connectionRetryTimeout: 120000,
      connectionRetryCount: 1,
      capabilities: {
        platformName: 'Android',
        'appium:automationName': this.androidConfig.automationName,
        'appium:deviceName': this.androidConfig.name,
        'appium:udid': this.androidConfig.udid,
        'appium:platformVersion': this.androidConfig.platformVersion,
        'appium:appPackage': this.androidConfig.appPackage,
        'appium:appActivity': this.androidConfig.appActivity,
        'appium:appWaitActivity': '*',
        'appium:noReset': true,
        'appium:newCommandTimeout': 180,
        'appium:autoGrantPermissions': true,
      },
    })

    await this.restartApp()
  }

  async dispose(): Promise<void> {
    await this.client?.deleteSession()
  }

  async restartApp(): Promise<void> {
    if (!this.client) {
      throw new Error('Appium session is not initialized')
    }

    await this.stopApp()
    await sleep(1000)
    await this.activateApp()
  }

  async stopApp(): Promise<void> {
    await this.forceStopApp()
  }

  async click(selector: Selector, timeoutMs?: number): Promise<void> {
    const element = await this.findElement(selector, timeoutMs)
    await element.click()
  }

  async fill(selector: Selector, value: string): Promise<void> {
    const element = await this.findElement(selector)
    await element.clearValue()
    await element.setValue(value)
  }

  async text(selector: Selector, timeoutMs?: number): Promise<string> {
    const element = await this.findElement(selector, timeoutMs)
    return (await element.getText()).trim()
  }

  /** Preserve whitespace and Unicode for assertions about editor contents. */
  async exactText(selector: Selector): Promise<string> {
    return (await this.findElement(selector)).getText()
  }

  async hideKeyboard(): Promise<void> {
    if (!this.client) throw new Error('Appium session is not initialized')
    if (await this.client.isKeyboardShown()) await this.client.hideKeyboard()
  }

  async scrollToText(value: string): Promise<void> {
    if (!this.client) throw new Error('Appium session is not initialized')
    if (!/^[\p{L} ]+$/u.test(value)) throw new Error('Unsupported settings label')
    const element = await this.client.$(`android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(new UiSelector().text("${value}"))`)
    await element.waitForDisplayed({ timeout: 15000 })
  }

  async back(): Promise<void> {
    if (!this.client) throw new Error('Appium session is not initialized')
    await this.client.back()
  }

  async enablePreference(label: string): Promise<void> {
    if (!/^[\p{L} ]+$/u.test(label)) throw new Error('Unsupported settings label')
    const checkbox: Selector = { kind: 'xpath', value: `//*[@resource-id="android:id/title" and @text="${label}"]/ancestor::*[.//*[@resource-id="android:id/checkbox"]][1]//*[@resource-id="android:id/checkbox"]` }
    const element = await this.findElement(checkbox)
    if (await element.getAttribute('checked') !== 'true') await this.click({ kind: 'text', value: label })
    if (await (await this.findElement(checkbox)).getAttribute('checked') !== 'true') throw new Error(`Could not enable ${label}`)
  }

  /** Measure the visible first line of the fixed text probe, excluding the caret. */
  async editorProbeHeight(): Promise<number> {
    if (!this.client) throw new Error('Appium session is not initialized')
    const editor = await this.findElement({ kind: 'id', value: 'com.maxistar.textpad:id/editText1' })
    const { x, y } = await editor.getLocation()
    const { width, height } = await editor.getSize()
    const screenshot = Buffer.from(await this.client.takeScreenshot(), 'base64')
    const region = await sharp(screenshot).extract({ left: Math.round(x + 4), top: Math.round(y + 4), width: Math.round(Math.min(width / 4, 200)), height: Math.round(Math.min(height, 250)) }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const rows: number[] = []
    for (let row = 0; row < region.info.height; row++) {
      let dark = 0
      for (let col = 0; col < region.info.width; col++) {
        const index = (row * region.info.width + col) * region.info.channels
        if (region.data[index] < 80 && region.data[index + 1] < 80 && region.data[index + 2] < 80) dark++
      }
      if (dark >= 4) rows.push(row)
    }
    if (!rows.length) throw new Error('Could not measure the editor text in the screenshot')
    return rows[rows.length - 1] - rows[0] + 1
  }

  async typeText(selector: Selector, value: string, delayMs = 0): Promise<void> {
    const element = await this.findElement(selector)
    await element.clearValue()
    if (!delayMs) {
      await element.setValue(value)
      return
    }
    await element.click()
    for (const character of value) {
      await this.client!.execute('mobile: type', { text: character })
      await sleep(delayMs)
    }
  }

  async waitForVisible(selector: Selector, timeoutMs = 10000): Promise<void> {
    const element = await this.findElement(selector, timeoutMs)
    await element.waitForDisplayed({ timeout: timeoutMs })
  }

  async isVisible(selector: Selector, timeoutMs = 1000): Promise<boolean> {
    try {
      await this.waitForVisible(selector, timeoutMs)
      return true
    } catch {
      return false
    }
  }

  async screenshot(name: string): Promise<string> {
    const dir = ensureArtifactDir(this.artifactDir)
    const file = path.join(dir, `${name}.png`)
    await this.client?.saveScreenshot(file)
    return file
  }

  async dumpDebug(name: string): Promise<void> {
    const dir = ensureArtifactDir(this.artifactDir)
    const source = (await this.client?.getPageSource()) || ''
    fs.writeFileSync(path.join(dir, `${name}.xml`), source, 'utf8')
  }

  async readFile(remotePath: string): Promise<string> {
    if (!this.client) {
      throw new Error('Appium session is not initialized')
    }

    const content = await (
      this.client as Browser & { pullFile(path: string): Promise<string> }
    ).pullFile(remotePath)
    return Buffer.from(content, 'base64').toString('utf8')
  }

  async removeFile(remotePath: string): Promise<void> {
    if (!this.client) {
      throw new Error('Appium session is not initialized')
    }

    try {
      await this.client.execute('mobile: shell', {
        command: 'rm',
        args: ['-f', remotePath],
      })
    } catch (error) {
      logger.info(
        `Could not remove ${remotePath}; continuing because cleanup is best-effort. ${String(error)}`,
      )
    }
  }

  protected async findElement(selector: Selector, timeoutMs = 10000) {
    if (!this.client) {
      throw new Error('Appium session is not initialized')
    }

    const query = selectorToQuery(selector)
    const element = await this.client.$(query)
    await element.waitForExist({ timeout: timeoutMs })
    return element
  }

  private async activateApp(): Promise<void> {
    if (!this.client) {
      throw new Error('Appium session is not initialized')
    }

    await (
      this.client as Browser & {
        activateApp(appId: string): Promise<void>
      }
    ).activateApp(this.androidConfig.appPackage)
  }

  private async forceStopApp(): Promise<void> {
    if (!this.client) {
      throw new Error('Appium session is not initialized')
    }

    try {
      await this.client.execute('mobile: shell', {
        command: 'am',
        args: ['force-stop', this.androidConfig.appPackage],
      })
      return
    } catch (error) {
      logger.info(
        `Could not force-stop ${this.androidConfig.appPackage} through mobile shell; falling back to terminateApp. ${String(error)}`,
      )
    }

    try {
      await (
        this.client as Browser & {
          terminateApp(appId: string): Promise<boolean>
        }
      ).terminateApp(this.androidConfig.appPackage)
    } catch (error) {
      logger.info(
        `Could not confirm ${this.androidConfig.appPackage} termination; continuing with activateApp. ${String(error)}`,
      )
    }
  }
}

function sleep(durationMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, durationMs))
}

function selectorToQuery(selector: Selector): string {
  switch (selector.kind) {
    case 'accessibilityId':
      return `~${selector.value}`
    case 'className':
      return `class name:${selector.value}`
    case 'id':
      return `id:${selector.value}`
    case 'xpath':
      return selector.value
    case 'text':
      return `//*[@text=${escapeXPathLiteral(selector.value)} or @content-desc=${escapeXPathLiteral(selector.value)}]`
    default:
      throw new Error(`Unsupported selector: ${JSON.stringify(selector)}`)
  }
}

function escapeXPathLiteral(value: string): string {
  if (!value.includes('"')) {
    return `"${value}"`
  }
  if (!value.includes("'")) {
    return `'${value}'`
  }

  const parts = value.split('"')
  return `concat(${parts
    .map((part, index) => {
      const literal = `"${part}"`
      return index < parts.length - 1 ? `${literal}, '"', ` : literal
    })
    .join('')})`
}
