// 设置的读写一律经 Preload，界面与主进程都不直接碰文件
import type { Settings } from '../types'

export function loadSettings(): Promise<Settings> {
  return window.api.settings.get()
}

export function persistSettings(settings: Settings): Promise<Settings> {
  return window.api.settings.save(settings)
}
