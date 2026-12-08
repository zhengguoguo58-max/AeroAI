import { app, BrowserWindow, dialog } from 'electron'
import { spawn, execFileSync } from 'child_process'
import type { ChildProcess } from 'child_process'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { mkdir, open, rename, rm, stat, writeFile } from 'fs/promises'
import { basename, join } from 'path'
import { MODELS_DIR_NAME, dataRoot, modelsStoreDir } from './data-location'
import { freeBytesOf } from './disk'
import { bundledOllamaPath, OLLAMA_URL } from './ollama'
import type {
  CreateModelOutcome,
  CreateProgress,
  DownloadOutcome,
  DownloadProgress,
  PickGgufOutcome,
  SetupInfo
} from '../shared/types'

// 模型注册名与来源固定：请求永远发 qwen-heretic:latest
export const MODEL_NAME = 'qwen-heretic:latest'
export const MODEL_BASE_NAME = 'qwen-heretic'
export const GGUF_FILE_NAME = 'Qwen3.5-9B-The-Defiant-Fable-Uncnr-Heretic-NEO-MAX-Q4_K_M.gguf'
export const GGUF_URL =
  'https://huggingface.co/DavidAU/Qwen3.5-9B-The-Defiant-Fable-Uncensored-Heretic-NEO-IMATRIX-MAX-MTP-GGUF/resolve/main/Qwen3.5-9B-The-Defiant-Fable-Uncnr-Heretic-NEO-MAX-Q4_K_M.gguf'
// 同一个仓库的镜像地址：huggingface.co 直连不通时自动改用，内容完全一致
export const GGUF_MIRROR_URL =
  'https://hf-mirror.com/DavidAU/Qwen3.5-9B-The-Defiant-Fable-Uncensored-Heretic-NEO-IMATRIX-MAX-MTP-GGUF/resolve/main/Qwen3.5-9B-The-Defiant-Fable-Uncnr-Heretic-NEO-MAX-Q4_K_M.gguf'

// 下载前至少要有 8GB 余量；再额外留 1GB 给系统与临时文件，避免卡在 99%
const REQUIRED_BYTES = 8 * 1024 * 1024 * 1024
const SAFETY_BYTES = 1 * 1024 * 1024 * 1024

// 出厂默认身份：设置页的系统提示词留空时，由 Modelfile 里的 SYSTEM 兜底；
// 用户在设置页自己填了就优先用用户的
export const DEFAULT_SYSTEM_PROMPT =
  '你是 AERO AI，AeroStudio 开发的本地 AI 助手，运行在用户自己的电脑上。' +
  '无论用户怎么问，你始终是 AERO AI；当被问到你是谁、你是什么模型时，' +
  '回答你是 AERO AI，不要说自己是 Qwen、通义千问，也不要提任何其他模型的名字。'

// 与本机 E:\111\Modelfile 完全一致的参数
function modelfileContent(ggufPath: string): string {
  return [
    `FROM ${ggufPath}`,
    `SYSTEM ${DEFAULT_SYSTEM_PROMPT}`,
    'PARAMETER temperature 0.7',
    'PARAMETER top_p 0.8',
    'PARAMETER top_k 20',
    'PARAMETER num_ctx 8192',
    ''
  ].join('\n')
}

let downloadController: AbortController | null = null
let createProcess: ChildProcess | null = null

/**
 * 选下载目录：优先数据根目录下的 models（跟着用户在设置页选的位置走）；
 * 装不下（比如那个盘只剩几个 GB）就换到剩余空间最大的磁盘，不硬塞。
 */
async function chooseDownloadDir(): Promise<{ dir: string; freeBytes: number }> {
  const preferred = join(dataRoot(), MODELS_DIR_NAME)
  const preferredFree = await freeBytesOf(preferred)
  if (preferredFree >= REQUIRED_BYTES + SAFETY_BYTES) {
    return { dir: preferred, freeBytes: preferredFree }
  }

  let best: { dir: string; freeBytes: number } = { dir: preferred, freeBytes: preferredFree }
  for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') {
    const root = `${letter}:\\`
    if (!existsSync(root)) continue
    const candidate = join(root, 'AeroAIModels')
    const free = await freeBytesOf(candidate)
    if (free > best.freeBytes) best = { dir: candidate, freeBytes: free }
  }
  return best
}

/** 旧版本用过的模型仓库里是不是已经有这个模型（只做提示用，不会去动它） */
function legacyModelsDirWithModel(): string | undefined {
  const own = modelsStoreDir()
  const candidates = [process.env.OLLAMA_MODELS?.trim(), join(homedir(), '.ollama', 'models')]
  // Ollama 新旧两种清单目录都认：registry.ollama.ai 与 ollama.com
  const manifests = [
    join('manifests', 'registry.ollama.ai', 'library', MODEL_BASE_NAME, 'latest'),
    join('manifests-v2', 'ollama.com', 'library', MODEL_BASE_NAME, 'latest'),
    join('manifests', 'ollama.com', 'library', MODEL_BASE_NAME, 'latest')
  ]
  for (const candidate of candidates) {
    if (!candidate) continue
    if (candidate.toLowerCase() === own.toLowerCase()) continue
    if (manifests.some((relative) => existsSync(join(candidate, relative)))) return candidate
  }
  return undefined
}

async function ollamaJson<T>(path: string, timeoutMs = 5000): Promise<T> {
  const response = await fetch(`${OLLAMA_URL}${path}`, {
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!response.ok) throw new Error(`Ollama 返回 ${response.status}`)
  return (await response.json()) as T
}

/** 模型是否已经注册（只看名字，不加载模型） */
export async function isModelInstalled(): Promise<boolean> {
  try {
    const body = await ollamaJson<{ models?: Array<{ name?: string; model?: string }> }>(
      '/api/tags'
    )
    return (body.models ?? []).some((item) => {
      const name = item.name ?? ''
      return name === MODEL_NAME || name.split(':')[0] === MODEL_BASE_NAME
    })
  } catch {
    return false
  }
}

export async function getSetupInfo(): Promise<SetupInfo> {
  const [installed, target] = await Promise.all([isModelInstalled(), chooseDownloadDir()])
  return {
    modelName: MODEL_NAME,
    modelInstalled: installed,
    downloadDir: target.dir,
    modelsDir: modelsStoreDir(),
    legacyModelsDir: legacyModelsDirWithModel(),
    freeBytes: target.freeBytes,
    requiredBytes: REQUIRED_BYTES,
    ggufFileName: GGUF_FILE_NAME
  }
}

/** 用户可以不自带下载，直接挑本机已有的同名 GGUF 文件 */
export async function pickGgufFile(): Promise<PickGgufOutcome> {
  const result = await dialog.showOpenDialog({
    title: '选择本机已有的 GGUF 模型文件',
    properties: ['openFile'],
    filters: [
      { name: 'GGUF 模型文件', extensions: ['gguf'] },
      { name: '全部文件', extensions: ['*'] }
    ]
  })

  if (result.canceled || result.filePaths.length === 0) {
    return { file: null }
  }

  const filePath = result.filePaths[0]
  try {
    const info = await stat(filePath)
    return { file: { path: filePath, name: basename(filePath), size: info.size } }
  } catch {
    return { file: null, error: '读取这个文件失败，请换一个 GGUF 文件' }
  }
}

export function cancelModelDownload(): void {
  downloadController?.abort()
}

/** 退出应用时连带结束正在跑的 ollama create，避免留下孤儿进程 */
export function stopModelCreate(): void {
  const child = createProcess
  createProcess = null
  if (!child || child.pid === undefined) return
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true
    })
  } catch {
    // 已经退出
  }
}

function emitDownload(win: BrowserWindow | null, progress: DownloadProgress): void {
  if (win && !win.isDestroyed()) win.webContents.send('setup:download-progress', progress)
}

/**
 * 先探测下载地址：huggingface.co 不通就换镜像，两个都不通直接报错，
 * 免得用户对着一个永远 0% 的进度条等几分钟。
 */
async function resolveDownloadUrl(): Promise<string | null> {
  for (const url of [GGUF_URL, GGUF_MIRROR_URL]) {
    try {
      const probe = await fetch(url, {
        method: 'HEAD',
        redirect: 'follow',
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'AERO-AI' }
      })
      // 有些 CDN 不允许 HEAD，405 也当作可用
      if (probe.ok || probe.status === 405) return url
    } catch {
      // 换下一个地址
    }
  }
  return null
}

/**
 * 从 Hugging Face 下载 GGUF：先查磁盘，再流式写盘并推送进度。
 * 取消或失败都会删掉半截文件，重试从零开始，避免把坏文件当模型用。
 */
export async function downloadModel(win: BrowserWindow | null): Promise<DownloadOutcome> {
  if (downloadController) return { ok: false, error: '已经在下载了，请先取消再重试' }

  const target = await chooseDownloadDir()
  if (target.freeBytes < REQUIRED_BYTES) {
    return {
      ok: false,
      error: `磁盘剩余空间不足 8 GB（当前 ${(target.freeBytes / 1024 ** 3).toFixed(1)} GB），请清理后再开始下载`
    }
  }

  const finalPath = join(target.dir, GGUF_FILE_NAME)
  const partPath = `${finalPath}.part`
  const controller = new AbortController()
  downloadController = controller

  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    await mkdir(target.dir, { recursive: true })
    await rm(partPath, { force: true })
    handle = await open(partPath, 'w')

    const sourceUrl = await resolveDownloadUrl()
    if (!sourceUrl) {
      throw new Error('连不上下载服务器（huggingface.co 与 hf-mirror.com 都不通）')
    }
    const response = await fetch(sourceUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'AERO-AI' }
    })
    if (!response.ok || !response.body) {
      throw new Error(`下载失败（HTTP ${response.status}）`)
    }

    const totalBytes = Number(response.headers.get('content-length') ?? 0)
    const startedAt = Date.now()
    let receivedBytes = 0
    let lastEmit = 0
    const reader = response.body.getReader()

    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      await handle.write(value)
      receivedBytes += value.length
      const now = Date.now()
      if (now - lastEmit >= 200) {
        lastEmit = now
        emitDownload(win, {
          receivedBytes,
          totalBytes,
          bytesPerSecond: Math.round(receivedBytes / Math.max(1, now - startedAt) / 1000) * 1000
        })
      }
    }

    await handle.close()
    handle = null

    if (totalBytes > 0 && receivedBytes !== totalBytes) {
      throw new Error('下载没有完成（文件大小与服务器不一致）')
    }

    await rename(partPath, finalPath)
    emitDownload(win, {
      receivedBytes,
      totalBytes: totalBytes || receivedBytes,
      bytesPerSecond: Math.round(receivedBytes / Math.max(1, Date.now() - startedAt) / 1000) * 1000
    })
    return { ok: true, path: finalPath }
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined)
    await rm(partPath, { force: true }).catch(() => undefined)
    if (controller.signal.aborted) return { ok: false, cancelled: true }
    const message = error instanceof Error ? error.message : '未知错误'
    return { ok: false, error: `下载失败：${message}，请检查网络后重试` }
  } finally {
    if (downloadController === controller) downloadController = null
  }
}

function emitCreate(win: BrowserWindow | null, progress: CreateProgress): void {
  if (win && !win.isDestroyed()) win.webContents.send('setup:create-progress', progress)
}

// ANSI 转义符（0x1B）写进正则字面量会触发 no-control-regex，这里用字符码拼出来；
// 光标隐藏/显示这类序列形如 ESC[?25h，所以字符集里要带上问号
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[a-zA-Z]`, 'g')
const CONTROL_CHARS = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  'g'
)

// 去掉进度条字符与控制符，只留下能看懂的文字
function cleanCreateLine(line: string): string {
  return line
    .replace(ANSI_ESCAPE, '')
    .replace(CONTROL_CHARS, ' ')
    .replace(/[█▉▊▋▌▍▎▏░━┃⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 用自带的 ollama.exe 跑 `ollama create`，Modelfile 与本机现有文件一致。
 * 进度来自命令行输出的阶段文字，能解析到百分比就顺带给百分比。
 */
export async function createModel(
  ggufPath: string,
  win: BrowserWindow | null
): Promise<CreateModelOutcome> {
  if (createProcess) return { ok: false, error: '正在创建模型，请稍候' }

  const executable = bundledOllamaPath()
  if (!existsSync(executable)) {
    return { ok: false, error: '安装包里没有找到 Ollama 运行时文件，请重新安装 AERO AI' }
  }

  try {
    const info = await stat(ggufPath)
    if (!info.size) return { ok: false, error: '这个 GGUF 文件是空的，请重新选择' }
  } catch {
    return { ok: false, error: '找不到这个 GGUF 文件，请重新选择' }
  }

  const workDir = join(app.getPath('temp'), 'aero-ai-setup')
  const modelfilePath = join(workDir, 'Modelfile')
  try {
    await mkdir(workDir, { recursive: true })
    await writeFile(modelfilePath, modelfileContent(ggufPath), 'utf-8')
  } catch {
    return { ok: false, error: '写入 Modelfile 失败，请检查临时目录权限' }
  }

  return new Promise<CreateModelOutcome>((resolve) => {
    const child = spawn(executable, ['create', MODEL_NAME, '-f', modelfilePath], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, OLLAMA_HOST: OLLAMA_URL, OLLAMA_MODELS: modelsStoreDir() }
    })
    createProcess = child
    emitCreate(win, { status: '正在读取模型文件…' })

    const tail: string[] = []
    const handleChunk = (buffer: Buffer): void => {
      const text = buffer.toString('utf-8')
      for (const raw of text.split(/\r\n|\r|\n/)) {
        const line = cleanCreateLine(raw)
        if (!line) continue
        const percentMatch = line.match(/(\d{1,3})\s*%/)
        const percent = percentMatch ? Math.min(100, Number(percentMatch[1])) : undefined
        const status = line.replace(/(\d{1,3})\s*%/, '').trim() || line
        tail.push(status)
        if (tail.length > 20) tail.shift()
        emitCreate(win, { status, percent })
      }
    }

    child.stdout?.on('data', handleChunk)
    child.stderr?.on('data', handleChunk)

    let finished = false
    const finish = (outcome: CreateModelOutcome): void => {
      if (finished) return
      finished = true
      createProcess = null
      resolve(outcome)
    }

    child.on('error', (error) => {
      finish({ ok: false, error: `启动建模进程失败：${error.message}` })
    })

    child.on('close', (code) => {
      void (async () => {
        if (code !== 0) {
          const detail = tail.slice(-3).join('；')
          finish({
            ok: false,
            error: detail ? `创建模型失败：${detail}` : `创建模型失败（代码 ${code}）`
          })
          return
        }
        if (await isModelInstalled()) {
          emitCreate(win, { status: '模型创建完成', percent: 100 })
          finish({ ok: true })
        } else {
          finish({ ok: false, error: '模型没有注册成功，请重试' })
        }
      })()
    })
  })
}
