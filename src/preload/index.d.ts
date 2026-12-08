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

export interface WindowControlsApi {
  minimize: () => void
  maximize: () => void
  close: () => void
}

export interface ConversationsApi {
  list: () => Promise<Conversation[]>
  save: (conversation: Conversation) => Promise<Conversation[]>
  remove: (id: string) => Promise<Conversation[]>
}

export interface SettingsApi {
  get: () => Promise<Settings>
  save: (settings: Settings) => Promise<Settings>
}

export interface FilesApi {
  pickTextFile: () => Promise<PickFileOutcome>
}

export interface SystemApi {
  paths: () => Promise<SystemPaths>
  hardware: () => Promise<HardwareProfile>
}

export interface McpApi {
  /** 所有已启用服务的工具（name 已带服务前缀） */
  tools: () => Promise<McpToolInfo[]>
  status: () => Promise<McpServerStatus[]>
  /** 用临时连接试一次，返回工具名清单 */
  test: (config: McpServerConfig) => Promise<McpTestResult>
  /** 执行一次工具调用；写操作由主进程弹确认框 */
  call: (name: string, args: Record<string, unknown>) => Promise<McpCallOutcome>
  /** 原生文件夹选择框（filesystem 预置的允许目录） */
  pickDirectory: () => Promise<string | null>
  /** 连接状态变化，返回取消订阅函数 */
  onStatus: (callback: (statuses: McpServerStatus[]) => void) => () => void
}

export interface OllamaApi {
  /** 探活并按需拉起安装包自带的 ollama serve */
  ensure: () => Promise<OllamaRuntimeStatus>
}

export interface SetupApi {
  info: () => Promise<SetupInfo>
  pickGguf: () => Promise<PickGgufOutcome>
  download: () => Promise<DownloadOutcome>
  cancelDownload: () => void
  create: (ggufPath: string) => Promise<CreateModelOutcome>
  /** 返回取消订阅函数 */
  onDownloadProgress: (callback: (progress: DownloadProgress) => void) => () => void
  onCreateProgress: (callback: (progress: CreateProgress) => void) => () => void
}

export interface DataLocationApi {
  /** 当前位置、剩余空间、要搬多少 */
  info: () => Promise<DataLocationInfo>
  /** 原生文件夹选择框，选完先回体积信息，等确认再搬 */
  pick: () => Promise<PickLocationOutcome>
  migrate: (target: string) => Promise<MigrationOutcome>
  /** 迁移完成后重启应用 */
  restart: () => void
  /** 迁移进度，返回取消订阅函数 */
  onMigrateProgress: (callback: (progress: MigrationProgress) => void) => () => void
}

export interface AeroApi {
  windowControls: WindowControlsApi
  conversations: ConversationsApi
  settings: SettingsApi
  files: FilesApi
  system: SystemApi
  ollama: OllamaApi
  setup: SetupApi
  dataLocation: DataLocationApi
  mcp: McpApi
}

declare global {
  interface Window {
    api: AeroApi
  }
}
