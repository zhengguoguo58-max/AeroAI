// 选文件与读取都在主进程完成，这里只转发
import type { PickFileOutcome } from '../types'

export function pickTextFile(): Promise<PickFileOutcome> {
  return window.api.files.pickTextFile()
}
