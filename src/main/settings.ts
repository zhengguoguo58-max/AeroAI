import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { DATA_DIR_NAME, dataRoot } from './data-location'
import { DEFAULT_SETTINGS, normalizeSettings } from '../shared/types'
import type { Settings } from '../shared/types'

// 与对话同样的存储方式：<数据根目录>/data/settings.json，先写临时文件再替换
function settingsFile(): string {
  return join(dataRoot(), DATA_DIR_NAME, 'settings.json')
}

export async function readSettings(): Promise<Settings> {
  try {
    const raw = await readFile(settingsFile(), 'utf-8')
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return { ...DEFAULT_SETTINGS }
    return normalizeSettings(parsed as Partial<Settings>)
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export async function writeSettings(input: Partial<Settings>): Promise<Settings> {
  const settings = normalizeSettings(input)
  const file = settingsFile()
  await mkdir(dirname(file), { recursive: true })
  const tempFile = `${file}.tmp`
  await writeFile(tempFile, JSON.stringify(settings, null, 2), 'utf-8')
  await rename(tempFile, file)
  return settings
}
