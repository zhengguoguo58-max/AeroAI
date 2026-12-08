import { readdir, stat, statfs } from 'fs/promises'
import type { Dirent } from 'fs'
import { join } from 'path'

// 磁盘相关的公用小工具：剩余空间与目录体积。模型下载与“数据存储位置”迁移共用同一套算法

/** 目录所在磁盘的根（D:\AeroAI\data → D:\），路径不存在也能取到盘符 */
export function volumeRoot(target: string): string {
  const match = /^[a-zA-Z]:[\\/]/.exec(target)
  return match ? match[0] : target
}

/** 某个目录所在磁盘的剩余字节数（取不到就返回 0，调用方按“空间不足”处理） */
export async function freeBytesOf(target: string): Promise<number> {
  try {
    const info = await statfs(volumeRoot(target))
    return Number(info.bavail) * Number(info.bsize)
  } catch {
    return 0
  }
}

export interface DirStats {
  bytes: number
  files: number
}

/** 递归统计目录体积；目录不存在或读不了按 0 处理，不抛错 */
export async function dirStats(dir: string): Promise<DirStats> {
  const total: DirStats = { bytes: 0, files: 0 }
  let entries: Dirent[]
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return total
  }

  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      const sub = await dirStats(full)
      total.bytes += sub.bytes
      total.files += sub.files
      continue
    }
    if (!entry.isFile()) continue
    try {
      const info = await stat(full)
      total.bytes += info.size
      total.files += 1
    } catch {
      // 统计不到的文件直接跳过
    }
  }

  return total
}
