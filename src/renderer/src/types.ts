import type { StoredAttachment, StoredToolCall } from '../../shared/types'

export {
  DEFAULT_MCP_SERVERS,
  DEFAULT_SETTINGS,
  DEFAULT_SYSTEM_PROMPT,
  MCP_DESKTOP_COMMANDER_PACKAGE,
  MCP_FILESYSTEM_PACKAGE,
  SETTINGS_LIMITS,
  normalizeSettings
} from '../../shared/types'
export type {
  Conversation,
  CreateModelOutcome,
  CreateProgress,
  DataLocationInfo,
  DownloadOutcome,
  DownloadProgress,
  HardwareProfile,
  McpCallOutcome,
  McpPreset,
  McpServerConfig,
  McpServerStatus,
  McpTestResult,
  McpToolInfo,
  McpTransportType,
  MigrationOutcome,
  MigrationPhase,
  MigrationProgress,
  OllamaRuntimeStatus,
  PickedFile,
  PickedGguf,
  PickFileOutcome,
  PickGgufOutcome,
  PickLocationOutcome,
  Settings,
  SetupInfo,
  StoredAttachment,
  StoredMessage,
  StoredRole,
  StoredToolCall,
  SystemPaths,
  ThinkLevel
} from '../../shared/types'

export type MessageRole = 'user' | 'assistant'

export interface ChatMessage {
  id: string
  role: MessageRole
  /** 正文，只放模型回复的 content，不混入思考内容 */
  content: string
  /** 模型的思考过程，单独存放，默认不展示在正文里 */
  thinking: string
  /** 本条用户消息带的附件 */
  attachment?: StoredAttachment
  /** 这条回复里调用过的 MCP 工具 */
  tools?: StoredToolCall[]
  time: number
  /** 生成被中断（用户点停止或连接断开），界面标注“已中断” */
  interrupted?: boolean
  /** 触及模型单次输出或上下文长度上限（done_reason === 'length'） */
  truncated?: boolean
}

/** checking = 正在检测，online = 通了且模型在，offline = Ollama 没开，model-missing = 模型不存在 */
export type ConnectionStatus = 'checking' | 'online' | 'offline' | 'model-missing'
