import { app } from 'electron'
import { execFileSync, spawn } from 'child_process'
import type { ChildProcess } from 'child_process'
import { existsSync, mkdirSync } from 'fs'
import http from 'http'
import { dirname, join } from 'path'
import { modelsStoreDir } from './data-location'
import type { OllamaRuntimeStatus } from '../shared/types'

// 全软件只认这一个本机地址：渲染层发请求、主进程探活与建模都用它
export const OLLAMA_HOST = '127.0.0.1'
export const OLLAMA_PORT = 11434
export const OLLAMA_URL = `http://${OLLAMA_HOST}:${OLLAMA_PORT}`

// 自带的 ollama serve 冷启动一般 1-2 秒，留足 20 秒；期间不断探活
const START_TIMEOUT_MS = 20000
const START_POLL_INTERVAL_MS = 200

let bundledProcess: ChildProcess | null = null
let bundledStarted = false
let startFailure = ''
let starting: Promise<OllamaRuntimeStatus> | null = null

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 安装包里的 Ollama 运行时位置：
 * 打包后是 <安装目录>\resources\ollama\ollama.exe，开发时是项目 resources\ollama\ollama.exe
 */
export function bundledOllamaPath(): string {
  const root = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
  return join(root, 'ollama', process.platform === 'win32' ? 'ollama.exe' : 'ollama')
}

/** GET /api/version 探活：超时或连不上都算没通 */
export function probeOllama(timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const request = http.get(
      { host: OLLAMA_HOST, port: OLLAMA_PORT, path: '/api/version', timeout: timeoutMs },
      (response) => {
        response.resume()
        resolve(response.statusCode === 200)
      }
    )
    request.on('timeout', () => {
      request.destroy()
      resolve(false)
    })
    request.on('error', () => resolve(false))
  })
}

/** 只关自己拉起来的那个进程树（llama-server 是它的子进程） */
export function stopBundledOllama(): void {
  const child = bundledProcess
  bundledProcess = null
  bundledStarted = false
  if (!child || child.pid === undefined) return

  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      })
    } else {
      child.kill('SIGTERM')
    }
  } catch {
    // 进程已经退出，不用处理
  }
}

async function startBundledOllama(): Promise<OllamaRuntimeStatus> {
  const executable = bundledOllamaPath()
  if (!existsSync(executable)) {
    return {
      reachable: false,
      startedByApp: false,
      error: '安装包里没有找到 Ollama 运行时文件，请重新安装 AERO AI'
    }
  }

  // 自带的 Ollama 用 AERO AI 自己的模型仓库（跟着数据位置走，迁移时一起搬）；
  // 用户自己装的 Ollama 一直走“探活成功直接复用”那条路，它的仓库一律不碰
  const modelsDir = modelsStoreDir()
  try {
    mkdirSync(modelsDir, { recursive: true })
  } catch (error) {
    console.warn('[aero] 模型仓库目录创建失败：', error)
  }

  startFailure = ''
  const child = spawn(executable, ['serve'], {
    cwd: dirname(executable),
    windowsHide: true,
    stdio: 'ignore',
    // 开启 Flash Attention 与 q8_0 KV Cache 量化：大幅降低显存占用，让 8GB 显卡尽量 100% GPU 推理
    env: {
      ...process.env,
      OLLAMA_HOST: `${OLLAMA_HOST}:${OLLAMA_PORT}`,
      OLLAMA_MODELS: modelsDir,
      OLLAMA_FLASH_ATTENTION: process.env.OLLAMA_FLASH_ATTENTION ?? '1',
      OLLAMA_KV_CACHE_TYPE: process.env.OLLAMA_KV_CACHE_TYPE ?? 'q8_0'
    }
  })

  bundledProcess = child
  bundledStarted = true

  child.on('error', (error) => {
    startFailure = `启动本地模型服务失败：${error.message}`
  })
  child.on('exit', (code) => {
    if (bundledProcess === child) {
      bundledProcess = null
      bundledStarted = false
      if (code !== null && code !== 0) startFailure = `本地模型服务异常退出（代码 ${code}）`
    }
  })

  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    await delay(START_POLL_INTERVAL_MS)
    if (await probeOllama(600)) {
      return { reachable: true, startedByApp: true }
    }
    // 进程已经退出就没必要再等满 20 秒
    if (bundledProcess !== child && startFailure) break
  }

  stopBundledOllama()
  return {
    reachable: false,
    startedByApp: false,
    error: startFailure || '本地模型服务启动超时，请重试（安全软件拦截也可能导致失败）'
  }
}

/**
 * 启动时的第一件事：先敲 127.0.0.1:11434。
 * 通了就直接用（可能是用户自己装的 Ollama，绝不重复启动、退出时也不碰它）；
 * 不通才拉起安装包自带的 ollama serve，等探活成功再返回。
 */
export function ensureOllama(): Promise<OllamaRuntimeStatus> {
  if (!starting) {
    starting = (async (): Promise<OllamaRuntimeStatus> => {
      if (await probeOllama()) {
        return { reachable: true, startedByApp: bundledStarted }
      }
      return startBundledOllama()
    })().finally(() => {
      starting = null
    })
  }
  return starting
}

/** 当前服务是不是本次应用自己启动的（用于日志与状态展示） */
export function isBundledRunning(): boolean {
  return bundledStarted
}
