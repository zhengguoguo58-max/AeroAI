import { dialog } from 'electron'
import { open, stat } from 'fs/promises'
import { basename, extname } from 'path'
import type { PickFileOutcome } from '../shared/types'

// 只收纯文本与常见代码文件，最多读 200KB
const MAX_BYTES = 200 * 1024

const ALLOWED_EXTENSIONS = [
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.css',
  '.scss',
  '.less',
  '.html',
  '.htm',
  '.vue',
  '.svelte',
  '.py',
  '.java',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cs',
  '.go',
  '.rs',
  '.rb',
  '.php',
  '.kt',
  '.swift',
  '.lua',
  '.sh',
  '.ps1',
  '.bat',
  '.sql',
  '.xml',
  '.yml',
  '.yaml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.log',
  '.csv'
]

const EXTENSION_LABELS = ALLOWED_EXTENSIONS.map((ext) => ext.slice(1))

async function readHead(filePath: string, size: number): Promise<string> {
  const length = Math.min(size, MAX_BYTES)
  const buffer = Buffer.alloc(length)
  const handle = await open(filePath, 'r')
  try {
    await handle.read(buffer, 0, length, 0)
  } finally {
    await handle.close()
  }
  return buffer.toString('utf8')
}

/** 回形针按钮：原生文件框 → 校验类型 → 读前 200KB */
export async function pickTextFile(): Promise<PickFileOutcome> {
  const result = await dialog.showOpenDialog({
    title: '选择文本或代码文件',
    properties: ['openFile'],
    filters: [
      { name: '文本与代码', extensions: EXTENSION_LABELS },
      { name: '全部文件', extensions: ['*'] }
    ]
  })

  if (result.canceled || result.filePaths.length === 0) {
    return { file: null }
  }

  const filePath = result.filePaths[0]
  if (!ALLOWED_EXTENSIONS.includes(extname(filePath).toLowerCase())) {
    return { file: null, error: '只支持 txt、md 和常见代码文本文件' }
  }

  try {
    const info = await stat(filePath)
    const content = await readHead(filePath, info.size)

    if (content.includes('\u0000')) {
      return { file: null, error: '这个文件不是纯文本，无法读取' }
    }

    return {
      file: {
        name: basename(filePath),
        content,
        size: info.size,
        truncated: info.size > MAX_BYTES
      }
    }
  } catch {
    return { file: null, error: '文件读取失败，请换一个文件试试' }
  }
}
