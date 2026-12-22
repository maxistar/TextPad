import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { type DemoConfig, verifyDemoTarget } from './demoConfig'

const MAX_BYTES = 20 * 1024 * 1024

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024 })
}

export class DemoRecording {
  readonly dir: string
  readonly raw: string
  private active = false
  private startedAt = 0
  private content: string

  constructor(private readonly config: DemoConfig, private readonly scenario: string) {
    const name = scenario.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '') || 'scenario'
    this.dir = fs.mkdtempSync(path.join(ensureDir(config.artifactRoot), `${name}-`))
    this.raw = path.join(this.dir, 'raw.webm')
    this.content = config.content
  }

  setContent(content: string): void { this.content = content }

  start(): void {
    verifyDemoTarget(this.config)
    // Fail before recording if post-processing tools are unavailable.
    run('ffmpeg', ['-version'])
    run('ffprobe', ['-version'])
    const result = run('adb', ['-s', this.config.serial, 'emu', 'screenrecord', 'start', '--time-limit', '180', this.raw])
    if (!/^OK\s*$/m.test(result) || /\bKO\b/.test(result)) throw new Error(`Could not start recording: ${result}`)
    this.active = true
    this.startedAt = Date.now()
  }

  stop(): void {
    if (!this.active) return
    try {
      const result = run('adb', ['-s', this.config.serial, 'emu', 'screenrecord', 'stop'])
      if (!/^OK\s*$/m.test(result) || /\bKO\b/.test(result)) throw new Error(`Could not stop recording: ${result}`)
      if (result.includes('already stopped') || Date.now() - this.startedAt >= 180000) {
        throw new Error('Recording stopped before the scenario finished (180 second emulator limit)')
      }
    } finally {
      this.active = false
    }
  }

  finish(): void {
    this.stop()
    const tmpVideo = path.join(this.dir, 'processing.webm')
    const tmpPoster = path.join(this.dir, 'processing.png')
    run('ffmpeg', ['-y', '-v', 'error', '-i', this.raw, '-an', '-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0', tmpVideo])
    const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', tmpVideo]))
    const video = probe.streams.find((stream: { codec_type: string }) => stream.codec_type === 'video')
    const duration = Number(probe.format.duration)
    const size = fs.statSync(tmpVideo).size
    if (!video || video.width !== this.config.width || video.height !== this.config.height || !Number.isFinite(duration) || duration < 1 || duration >= 180 || !size || size > MAX_BYTES || probe.streams.some((stream: { codec_type: string }) => stream.codec_type === 'audio')) {
      throw new Error(`Invalid demo video: ${JSON.stringify({ video, duration, size })}`)
    }
    // Decode the entire stream and reject clips whose sampled frames are identical.
    const hashes = run('ffmpeg', ['-v', 'error', '-i', tmpVideo, '-vf', 'fps=1', '-f', 'framemd5', '-'])
      .split('\n').filter(line => line && !line.startsWith('#')).map(line => line.split(',').pop()?.trim())
    if (new Set(hashes).size < 2) throw new Error('Demo recording has no changing frames')
    run('ffmpeg', ['-y', '-v', 'error', '-ss', String(Math.max(0, duration - 0.5)), '-i', tmpVideo, '-frames:v', '1', tmpPoster])
    const app = run('adb', ['-s', this.config.serial, 'shell', 'dumpsys', 'package', 'com.maxistar.textpad'])
    const metadata = {
      scenario: this.scenario, appVersion: app.match(/versionName=([^\s]+)/)?.[1],
      locale: this.config.locale, text: this.content,
      emulator: { serial: this.config.serial, avd: this.config.avdName, androidVersion: run('adb', ['-s', this.config.serial, 'shell', 'getprop', 'ro.build.version.release']).trim(), width: video.width, height: video.height, density: 420 },
      durationSeconds: duration, bytes: size, sizeBudgetBytes: MAX_BYTES,
      keyboard: run('adb', ['-s', this.config.serial, 'shell', 'settings', 'get', 'secure', 'default_input_method']).trim(),
      tools: { ffmpeg: run('ffmpeg', ['-version']).split('\n')[0], adb: run('adb', ['version']).split('\n')[0], node: process.version },
    }
    if (!metadata.appVersion || !fs.existsSync(tmpPoster) || !fs.statSync(tmpPoster).size) throw new Error('Demo metadata or poster is incomplete')
    fs.renameSync(tmpVideo, path.join(this.dir, 'demo.webm'))
    fs.renameSync(tmpPoster, path.join(this.dir, 'poster.png'))
    fs.writeFileSync(path.join(this.dir, 'metadata.json'), JSON.stringify(metadata, null, 2) + '\n')
    console.log(`[textpad-demo] Review artifacts: ${this.dir}`)
  }
}

function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
