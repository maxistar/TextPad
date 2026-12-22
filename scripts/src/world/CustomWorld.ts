import { IWorldOptions, World, setWorldConstructor } from '@cucumber/cucumber'
import { AppiumTextPadDriver } from '../drivers/AppiumTextPadDriver'
import {
  artifactPath,
  loadTestConfig,
  makeTestFileName,
  remotePath,
  type TestConfig,
} from '../support/config'
import { logger } from '../support/logger'
import { loadDemoConfig, verifyDemoTarget, type DemoConfig } from '../support/demoConfig'
import { prepareDemo } from '../support/prepareDemo'
import { DemoRecording } from '../support/demoRecording'

export class CustomWorld extends World {
  public readonly config: TestConfig
  public readonly artifactDir: string
  public readonly app: AppiumTextPadDriver
  public readonly demo?: DemoConfig
  public readonly isolated?: DemoConfig
  public recording?: DemoRecording
  public testFileName: string
  public testFilePath: string

  constructor(options: IWorldOptions) {
    super(options)
    this.config = loadTestConfig()
    if (process.env.TEXTPAD_MODE === 'demo' || process.env.TEXTPAD_MODE === 'fast') {
      this.isolated = loadDemoConfig()
      verifyDemoTarget(this.isolated)
      if (process.env.TEXTPAD_MODE === 'demo') this.demo = this.isolated
      this.config.android.udid = this.isolated.serial
    }
    this.artifactDir = artifactPath('save-flow')
    this.app = new AppiumTextPadDriver(
      this.config.serverUrl,
      this.config.android,
      this.artifactDir,
    )
    this.testFileName = makeTestFileName(this.config.testFilePrefix)
    this.testFilePath = remotePath(
      this.config.testFileDirectory,
      this.testFileName,
    )
  }

  async initSession(): Promise<void> {
    if (this.isolated) prepareDemo(this.isolated, this.config.android.appPackage)
    logger.info('Initializing TextPad session')
    await this.app.init()
  }

  async prepareApp(): Promise<void> {
    logger.info('Restarting TextPad before scenario')
    await this.app.restartApp()
  }

  async disposeSession(): Promise<void> {
    await this.app.dispose()
  }

  async resetTestFile(): Promise<void> {
    await this.app.removeFile(this.testFilePath)
  }

  async stopApp(): Promise<void> {
    logger.info('Stopping TextPad after scenario')
    await this.app.stopApp()
  }

  async captureDiagnostics(baseName: string): Promise<void> {
    await this.app.screenshot(baseName)
    await this.app.dumpDebug(baseName)
  }
}

setWorldConstructor(CustomWorld)
