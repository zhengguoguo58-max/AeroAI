import { existsSync } from 'fs'
import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { DATA_DIR_NAME, dataRoot } from './data-location'
import { detectHardwareProfile } from './hardware'
import { DEFAULT_SETTINGS, normalizeSettings } from '../shared/types'
import type { Settings } from '../shared/types'

// 与对话同样的存储方式：<数据根目录>/data/settings.json，先写临时文件再替换
function settingsFile(): string {
  return join(dataRoot(), DATA_DIR_NAME, 'settings.json')
}

// 串行化写入，避免自动保存频繁触发时在 Windows 下并发占用同一个 .tmp 文件
let writeQueue: Promise<unknown> = Promise.resolve()

export async function readSettings(): Promise<Settings> {
  const file = settingsFile()
  if (!existsSync(file)) {
    // 首次在新电脑上启动时，按当前硬件自动采用推荐上下文长度；
    // 最多等待 1.2 秒，避免无 N 卡机器上 PowerShell 探测拖慢首屏启动
    const hardware = await Promise.race([
      detectHardwareProfile().catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200))
    ])
    return {
      ...DEFAULT_SETTINGS,
      num_ctx: hardware?.recommendedCtx ?? DEFAULT_SETTINGS.num_ctx
    }
  }
  try {
    const raw = await readFile(file, 'utf-8')
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULT_SETTINGS }
    return normalizeSettings(parsed as Partial<Settings>)
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function writeSettings(input: Partial<Settings>): Promise<Settings> {
  const settings = normalizeSettings(input)
  const task = writeQueue.then(async (): Promise<Settings> => {
    const file = settingsFile()
    await mkdir(dirname(file), { recursive: true })
    const tempFile = `${file}.${Date.now()}.tmp`
    await writeFile(tempFile, JSON.stringify(settings, null, 2), 'utf-8')
    await rename(tempFile, file)
    return settings
  })
  writeQueue = task.catch(() => undefined)
  return task
}
