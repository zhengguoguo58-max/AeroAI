import { app, BrowserWindow, dialog, ipcMain, net, protocol, screen } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { appendFileSync, cpSync, existsSync, mkdirSync, writeFileSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { listConversations, removeConversation, saveConversation } from './conversations'
import { readSettings, writeSettings } from './settings'
import { pickTextFile } from './files'
import { detectHardwareProfile } from './hardware'
import { ensureOllama, stopBundledOllama } from './ollama'
import {
  DATA_DIR_NAME,
  getDataLocationInfo,
  migrateDataLocation,
  pickDataLocation,
  resolveDataRoot
} from './data-location'
import {
  cancelModelDownload,
  createModel,
  downloadModel,
  getSetupInfo,
  pickGgufFile,
  stopModelCreate
} from './model-setup'
import {
  callMcpTool,
  closeAllMcp,
  getMcpStatuses,
  listMcpTools,
  setMcpConfirmWrites,
  syncMcpServers,
  testMcpServer
} from './mcp'
import type { Conversation, McpServerConfig, Settings, SystemPaths } from '../shared/types'

// 打包后不用 file://（Origin 为 null 会被 Ollama 403），改用自定义 app:// 标准协议
const APP_SCHEME = 'app'
const APP_HOST = 'aero'
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`
const USER_DATA_FOLDER = 'AeroAI'
// 旧版本的 userData 目录：改名前后都可能出现过，迁移时都看一眼
const LEGACY_DATA_FOLDERS = ['aero-ai', 'AERO AI']

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

// 固定数据目录：先读 %APPDATA%\AeroAI\data-location.json 决定这次 userData 落哪
// （没有这个文件就用默认位置）；用默认位置时再把旧目录里的历史/设置搬过来（只补缺，不覆盖）
function prepareUserData(): void {
  const appData = app.getPath('appData')
  const defaultRoot = join(appData, USER_DATA_FOLDER)
  const root = resolveDataRoot()
  app.setPath('userData', root)

  // 用户把数据放到别的盘时，旧目录的迁移只对默认位置有意义，直接跳过
  if (root.toLowerCase() !== defaultRoot.toLowerCase()) return

  const targetData = join(defaultRoot, DATA_DIR_NAME)

  for (const legacy of LEGACY_DATA_FOLDERS) {
    const legacyData = join(appData, legacy, DATA_DIR_NAME)
    if (!existsSync(legacyData)) continue
    mkdirSync(targetData, { recursive: true })
    for (const file of ['conversations.json', 'settings.json']) {
      const from = join(legacyData, file)
      const to = join(targetData, file)
      if (existsSync(from) && !existsSync(to)) cpSync(from, to)
    }
  }
}

prepareUserData()

// 崩溃日志：落到 <userData>/logs/crash.log，避免新环境下静默闪退无迹可寻
function logCrash(source: string, error: unknown): void {
  try {
    const logDir = join(app.getPath('userData'), 'logs')
    mkdirSync(logDir, { recursive: true })
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
    appendFileSync(join(logDir, 'crash.log'), `[${new Date().toISOString()}] [${source}] ${message}\n`)
  } catch {
    // 写日志本身绝不能二次抛错
  }
}

process.on('uncaughtException', (error) => {
  console.error('[aero] uncaughtException:', error)
  logCrash('uncaughtException', error)
})

process.on('unhandledRejection', (reason) => {
  console.error('[aero] unhandledRejection:', reason)
  logCrash('unhandledRejection', reason)
})

// GPU 兼容兜底：支持环境变量强制软渲染，或在检测到上次 GPU 进程崩溃后自动关闭硬件加速，避免虚拟机/RDP/老驱动黑屏死循环
const gpuFallbackFlag = join(app.getPath('appData'), USER_DATA_FOLDER, 'gpu-fallback.flag')
if (process.env.AEROAI_DISABLE_GPU === '1' || existsSync(gpuFallbackFlag)) {
  app.disableHardwareAcceleration()
}

// 单实例锁：避免重复启动导致多个窗口并发读写数据文件或争抢 Ollama 端口
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

let mainWindowRef: BrowserWindow | null = null

app.on('second-instance', () => {
  const win = mainWindowRef ?? BrowserWindow.getAllWindows()[0]
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  win.focus()
})

app.on('child-process-gone', (_event, details) => {
  if (details.type === 'GPU' && details.reason !== 'clean-exit') {
    logCrash('gpu-process-gone', `${details.reason} (exitCode=${details.exitCode})`)
    try {
      mkdirSync(join(app.getPath('appData'), USER_DATA_FOLDER), { recursive: true })
      writeFileSync(gpuFallbackFlag, `${new Date().toISOString()} ${details.reason}\n`, 'utf-8')
    } catch {
      // 忽略写入失败
    }
  }
})

function createWindow(): void {
  // 按当前主屏工作区动态约束窗口尺寸，避免 1366x768 + 125%/150% DPI 笔记本溢出屏幕
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const width = Math.min(1280, Math.max(760, workArea.width - 40))
  const height = Math.min(800, Math.max(520, workArea.height - 40))
  const minWidth = Math.min(1024, width)
  const minHeight = Math.min(640, height)

  const mainWindow = new BrowserWindow({
    width,
    height,
    minWidth,
    minHeight,
    show: false,
    frame: false,
    backgroundColor: '#10131D',
    autoHideMenuBar: true,
    ...(process.platform !== 'darwin' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindowRef = mainWindow

  const showWindowSafely = (): void => {
    if (!mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show()
    }
  }

  mainWindow.once('ready-to-show', showWindowSafely)
  // 软渲染或低配环境下若 ready-to-show 延迟，2.5 秒兜底展示窗口，避免永远停在后台
  const showFallbackTimer = setTimeout(showWindowSafely, 2500)
  mainWindow.on('closed', () => {
    clearTimeout(showFallbackTimer)
    if (mainWindowRef === mainWindow) mainWindowRef = null
  })

  let rendererReloaded = false
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    logCrash('render-process-gone', `${details.reason} (exitCode=${details.exitCode})`)
    if (!rendererReloaded && !mainWindow.isDestroyed()) {
      rendererReloaded = true
      mainWindow.reload()
    }
  })

  // HMR for renderer base on electron-vite cli.
  // 开发用本地 dev server；打包后用 app:// 协议加载，来源是 app://aero
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadURL(`${APP_ORIGIN}/index.html`)
  }
}

// app://aero/xxx 映射到打包后的 out/renderer 目录，禁止跳出该目录
function registerAppProtocol(): void {
  protocol.handle(APP_SCHEME, (request) => {
    const { pathname } = new URL(request.url)
    const relative = decodeURIComponent(pathname).replace(/^\/+/, '')
    const rendererRoot = join(__dirname, '../renderer')
    const filePath = join(rendererRoot, relative || 'index.html')

    if (!filePath.toLowerCase().startsWith(rendererRoot.toLowerCase())) {
      return new Response('Not Found', { status: 404 })
    }

    return net.fetch(pathToFileURL(filePath).toString())
  })
}

// 窗口控制：渲染进程只能通过 Preload 暴露的接口调用这三个通道
function registerWindowControls(): void {
  ipcMain.on('window:minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })

  ipcMain.on('window:maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (win.isMaximized()) {
      win.unmaximize()
    } else {
      win.maximize()
    }
  })

  ipcMain.on('window:close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })
}

// 对话历史：只开放读列表、保存、删除三个通道，文件读写全在主进程
function registerConversationIpc(): void {
  ipcMain.handle('conversations:list', () => listConversations())

  ipcMain.handle('conversations:save', (_event, conversation: Conversation) =>
    saveConversation(conversation)
  )

  ipcMain.handle('conversations:remove', (_event, id: string) => removeConversation(id))
}

// 设置：读取与保存各一个通道；保存后顺便把 MCP 连接切到最新配置
function registerSettingsIpc(): void {
  ipcMain.handle('settings:get', () => readSettings())

  ipcMain.handle('settings:save', async (_event, settings: Partial<Settings>) => {
    const saved = await writeSettings(settings)
    setMcpConfirmWrites(saved.mcpConfirmWrites)
    syncMcpServers(saved.mcpServers)
    return saved
  })
}

// MCP：列工具、查状态、测试连接、执行调用、选允许目录。
// 执行调用必须由主进程判断只读/写操作，写操作在这里弹原生确认框。
function registerMcpIpc(): void {
  ipcMain.handle('mcp:tools', () => listMcpTools())
  ipcMain.handle('mcp:status', () => getMcpStatuses())
  ipcMain.handle('mcp:test', (_event, config: McpServerConfig) => testMcpServer(config))
  ipcMain.handle('mcp:call', (event, name: string, args: unknown) =>
    callMcpTool(BrowserWindow.fromWebContents(event.sender), name, args)
  )
  ipcMain.handle('mcp:pick-directory', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: '选择 MCP 服务允许访问的目录',
      properties: ['openDirectory' as const, 'createDirectory' as const]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })
}

// 本机常用目录：运行时由系统 API 动态获取，适配任意用户电脑（含 D 盘迁移 / OneDrive 桌面）
function readSystemPaths(): SystemPaths {
  const safePath = (name: 'home' | 'desktop' | 'documents' | 'downloads'): string => {
    try {
      return app.getPath(name)
    } catch {
      return ''
    }
  }
  return {
    home: safePath('home'),
    desktop: safePath('desktop'),
    documents: safePath('documents'),
    downloads: safePath('downloads')
  }
}

function registerSystemIpc(): void {
  ipcMain.handle('system:paths', () => readSystemPaths())
  ipcMain.handle('system:hardware', () => detectHardwareProfile())
}

// 附件：只开一个“选文件并读出文本”的通道
function registerFileIpc(): void {
  ipcMain.handle('files:pick', () => pickTextFile())
}

// Ollama 运行时与首次设置：下载/建模进度都从主进程推给界面
function registerOllamaIpc(): void {
  // 探活：通了直接用（外部 Ollama 不动），不通才拉起安装包自带的 ollama serve
  ipcMain.handle('ollama:ensure', () => ensureOllama())

  ipcMain.handle('setup:info', () => getSetupInfo())
  ipcMain.handle('setup:pick-gguf', () => pickGgufFile())
  ipcMain.handle('setup:download', (event) =>
    downloadModel(BrowserWindow.fromWebContents(event.sender))
  )
  ipcMain.on('setup:cancel-download', () => cancelModelDownload())
  ipcMain.handle('setup:create', (event, ggufPath: string) =>
    createModel(ggufPath, BrowserWindow.fromWebContents(event.sender))
  )
}

// 数据存储位置：查当前位置、原生选文件夹、迁移；迁移前先停掉自己拉起的 ollama，
// 否则模型文件正被占用，旧位置删不掉，复制过程中也可能读到半截写入
function registerDataLocationIpc(): void {
  ipcMain.handle('data-location:info', () => getDataLocationInfo())

  ipcMain.handle('data-location:pick', () => pickDataLocation())

  ipcMain.handle('data-location:migrate', (event, target: string) => {
    stopBundledOllama()
    return migrateDataLocation(target, BrowserWindow.fromWebContents(event.sender))
  })

  // 迁移完成后重启应用：先把自己拉起的子进程收干净，再重开（新位置下次启动才完全生效）
  ipcMain.on('app:relaunch', () => {
    cleanupChildren()
    app.relaunch()
    app.exit(0)
  })
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
if (gotSingleInstanceLock) {
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.aeroai.app')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerWindowControls()
  registerConversationIpc()
  registerSettingsIpc()
  registerMcpIpc()
  registerSystemIpc()
  registerFileIpc()
  registerOllamaIpc()
  registerDataLocationIpc()
  registerAppProtocol()
  createWindow()

  // 启动时按设置里的 MCP 配置建立连接（默认两个预置服务都是关闭的，不会拉起任何进程）
  void readSettings().then((settings) => {
    setMcpConfirmWrites(settings.mcpConfirmWrites)
    syncMcpServers(settings.mcpServers)
  })

  // 窗口一出现就开始探活：通了直接用，不通就拉起自带的 ollama serve
  void ensureOllama().then((runtime) => {
    const detail = runtime.reachable
      ? `已连接（${runtime.startedByApp ? '由 AERO AI 启动' : '使用已有 Ollama'}）`
      : `未连接：${runtime.error ?? '未知原因'}`
    console.log(`[aero] ollama ${detail}`)
  })

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
}

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// 退出时只关自己拉起的那个 ollama serve（连同 llama-server 子进程）和正在跑的建模进程，
// 用户自己装的 Ollama 一律不碰；三个钩子互为兜底，正常退出不会留孤儿进程。
function cleanupChildren(): void {
  stopModelCreate()
  stopBundledOllama()
  closeAllMcp()
}

app.on('before-quit', cleanupChildren)
app.on('will-quit', cleanupChildren)
process.on('exit', cleanupChildren)
