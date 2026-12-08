import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  Conversation,
  CreateModelOutcome,
  CreateProgress,
  DataLocationInfo,
  DownloadOutcome,
  DownloadProgress,
  HardwareProfile,
  McpCallOutcome,
  McpServerConfig,
  McpServerStatus,
  McpTestResult,
  McpToolInfo,
  MigrationOutcome,
  MigrationProgress,
  OllamaRuntimeStatus,
  PickFileOutcome,
  PickGgufOutcome,
  PickLocationOutcome,
  Settings,
  SetupInfo,
  SystemPaths
} from '../shared/types'

// 渲染进程可用的能力：窗口控制 + 对话历史 + 设置 + 选文件 + 本地模型服务 + 数据存储位置，
// 不暴露 ipcRenderer 本身
const api = {
  windowControls: {
    minimize: (): void => ipcRenderer.send('window:minimize'),
    maximize: (): void => ipcRenderer.send('window:maximize'),
    close: (): void => ipcRenderer.send('window:close')
  },
  conversations: {
    list: (): Promise<Conversation[]> => ipcRenderer.invoke('conversations:list'),
    save: (conversation: Conversation): Promise<Conversation[]> =>
      ipcRenderer.invoke('conversations:save', conversation),
    remove: (id: string): Promise<Conversation[]> => ipcRenderer.invoke('conversations:remove', id)
  },
  settings: {
    get: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
    save: (settings: Settings): Promise<Settings> => ipcRenderer.invoke('settings:save', settings)
  },
  files: {
    pickTextFile: (): Promise<PickFileOutcome> => ipcRenderer.invoke('files:pick')
  },
  system: {
    paths: (): Promise<SystemPaths> => ipcRenderer.invoke('system:paths'),
    hardware: (): Promise<HardwareProfile> => ipcRenderer.invoke('system:hardware')
  },
  // MCP：工具清单与执行都在主进程；写操作由主进程弹确认框
  mcp: {
    tools: (): Promise<McpToolInfo[]> => ipcRenderer.invoke('mcp:tools'),
    status: (): Promise<McpServerStatus[]> => ipcRenderer.invoke('mcp:status'),
    test: (config: McpServerConfig): Promise<McpTestResult> =>
      ipcRenderer.invoke('mcp:test', config),
    call: (name: string, args: Record<string, unknown>): Promise<McpCallOutcome> =>
      ipcRenderer.invoke('mcp:call', name, args),
    pickDirectory: (): Promise<string | null> => ipcRenderer.invoke('mcp:pick-directory'),
    onStatus: (callback: (statuses: McpServerStatus[]) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, statuses: McpServerStatus[]): void =>
        callback(statuses)
      ipcRenderer.on('mcp:status', listener)
      return () => {
        ipcRenderer.removeListener('mcp:status', listener)
      }
    }
  },
  ollama: {
    // 探活并按需拉起安装包自带的 ollama serve
    ensure: (): Promise<OllamaRuntimeStatus> => ipcRenderer.invoke('ollama:ensure')
  },
  setup: {
    info: (): Promise<SetupInfo> => ipcRenderer.invoke('setup:info'),
    pickGguf: (): Promise<PickGgufOutcome> => ipcRenderer.invoke('setup:pick-gguf'),
    download: (): Promise<DownloadOutcome> => ipcRenderer.invoke('setup:download'),
    cancelDownload: (): void => ipcRenderer.send('setup:cancel-download'),
    create: (ggufPath: string): Promise<CreateModelOutcome> =>
      ipcRenderer.invoke('setup:create', ggufPath),
    onDownloadProgress: (callback: (progress: DownloadProgress) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, progress: DownloadProgress): void =>
        callback(progress)
      ipcRenderer.on('setup:download-progress', listener)
      return () => {
        ipcRenderer.removeListener('setup:download-progress', listener)
      }
    },
    onCreateProgress: (callback: (progress: CreateProgress) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, progress: CreateProgress): void =>
        callback(progress)
      ipcRenderer.on('setup:create-progress', listener)
      return () => {
        ipcRenderer.removeListener('setup:create-progress', listener)
      }
    }
  },
  dataLocation: {
    info: (): Promise<DataLocationInfo> => ipcRenderer.invoke('data-location:info'),
    pick: (): Promise<PickLocationOutcome> => ipcRenderer.invoke('data-location:pick'),
    migrate: (target: string): Promise<MigrationOutcome> =>
      ipcRenderer.invoke('data-location:migrate', target),
    /** 迁移完成后重启应用 */
    restart: (): void => ipcRenderer.send('app:relaunch'),
    onMigrateProgress: (callback: (progress: MigrationProgress) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, progress: MigrationProgress): void =>
        callback(progress)
      ipcRenderer.on('data-location:migrate-progress', listener)
      return () => {
        ipcRenderer.removeListener('data-location:migrate-progress', listener)
      }
    }
  }
}

export type AeroApi = typeof api

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.api = api
}
