import { After, Before, Status, setDefaultTimeout } from '@cucumber/cucumber'
import { CustomWorld } from '../world/CustomWorld'
import { DemoRecording } from './demoRecording'

setDefaultTimeout(180000)

Before(async function (this: CustomWorld, { pickle }) {
  await this.initSession()
  await this.prepareApp()
  await this.resetTestFile()
  if (this.demo) {
    this.recording = new DemoRecording(this.demo, pickle.name)
    if (!pickle.tags.some(tag => tag.name === '@record-after-setup')) this.recording.start()
  }
})

After(async function (this: CustomWorld, { result, pickle }) {
  try {
    if (result?.status === Status.FAILED) {
      const scenarioName = pickle.name.replace(/\s+/g, '_')
      await this.captureDiagnostics(`${scenarioName}_failure`)
    }
  } finally {
    try {
      try {
        if (result?.status === Status.PASSED) this.recording?.finish()
        else this.recording?.stop()
      } catch (error) {
        await this.captureDiagnostics('recording_failure')
        throw error
      }
    } finally {
      try {
        await this.stopApp()
      } finally {
        await this.disposeSession()
      }
    }
  }
})
