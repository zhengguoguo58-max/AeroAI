// MCP 客户端管理器：负责连接、列工具、执行调用、断线重连。
// 所有 MCP 进程与网络访问都留在主进程，界面只通过 IPC 拿工具清单与执行结果。
import { app, BrowserWindow, dialog } from 'electron'
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { MCP_DESKTOP_COMMANDER_PACKAGE, MCP_FILESYSTEM_PACKAGE } from '../shared/types'
import type {
  McpCallOutcome,
  McpServerConfig,
  McpServerStatus,
  McpTestResult,
  McpToolInfo
} from '../shared/types'

/** SDK 的 listTools 返回值里我们实际用到的字段 */
interface RawTool {
  name: string
  description?: string
  inputSchema?: unknown
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
}

interface ServerState {
  config: McpServerConfig
  /** 配置签名，变了就重连 */
  signature: string
  client: Client | null
  tools: RawTool[]
  error?: string
  connecting: Promise<void> | null
  reconnectTimer: NodeJS.Timeout | null
  reconnectAttempts: number
  /** 已停用或已删除，关闭回调不再重连 */
  closed: boolean
  /** stdio 子进程最近一段 stderr，出错时给用户看 */
  stderrTail: string
  /** stdio 子进程 pid：npx 会再拉一层 node，关的时候要整棵树结束 */
  processId: number | null
}

interface ToolIndexEntry {
  state: ServerState
  toolName: string
  readOnly: boolean
}

const CONNECT_TIMEOUT_MS = 90000
const LIST_TOOLS_TIMEOUT_MS = 20000
// 聊天发消息前最多等正在启动的 MCP 这么久，绝不因为某个服务卡死拖住对话
const CHAT_TOOL_WAIT_MS = 2500
const CALL_TIMEOUT_MS = 120000
// 单个工具结果最多带给模型这么多字符：本地模型上下文 8192 token，太长会整次请求失败
const MAX_RESULT_CHARS = 12000
// 全部工具定义（名字 + 描述 + 参数）的字符预算，压紧后给长文留出充足上下文
const MAX_TOOL_PAYLOAD_CHARS = 12000
const TOOL_DESCRIPTION_CHARS = 120

const states = new Map<string, ServerState>()
const exposedIndex = new Map<string, ToolIndexEntry>()
let confirmWritesEnabled = true
let sessionAutoApprove = false

export function setMcpConfirmWrites(enabled: boolean): void {
  confirmWritesEnabled = enabled
  if (enabled) sessionAutoApprove = false
}

// 只读工具名录：MCP 工具声明了 readOnlyHint 时以声明为准，否则按名字判断。
// 没把握的一律当写操作处理，走确认弹窗。
const READ_ONLY_TOOL_NAMES = new Set([
  'read_file',
  'read_text_file',
  'read_media_file',
  'read_multiple_files',
  'read_process_output',
  'list_directory',
  'list_directory_with_sizes',
  'list_allowed_directories',
  'directory_tree',
  'search_files',
  'get_file_info',
  'list_processes',
  'list_sessions',
  'get_config',
  'get_usage_stats',
  'get_recent_tool_calls',
  'get_more_search_results',
  'get_prompt',
  'list_resources',
  'read_resource'
])

const READ_ONLY_PREFIX =
  /^(read|list|get|search|find|show|describe|inspect|stat|query|view|grep|glob|tree|count|head|tail)\b/i
const WRITE_HINT =
  /(write|create|edit|append|delete|remove|move|rename|copy|mkdir|rmdir|kill|terminate|stop|start|run|exec|spawn|shell|command|process|install|update|patch|replace|upload|save|set|config|trash)/i

function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/ENOENT/i.test(message)) return '启动命令失败：找不到该命令（请确认已安装 Node.js / npx）'
  if (/ETIMEDOUT|timed out|Timeout/i.test(message)) return '连接超时，服务没有在预期时间内响应'
  if (/Connection closed|Not connected|Transport closed/i.test(message)) return '连接已断开'
  if (/EACCES|EPERM/i.test(message)) return '没有权限启动该命令'
  return message.trim() || '未知错误'
}

/** Windows 上 npx 会再拉一层 node，只杀父进程会留下孤儿子进程，这里整棵树结束 */
function killProcessTree(pid: number): void {
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      })
    } else {
      process.kill(pid, 'SIGKILL')
    }
  } catch {
    // 进程已经退出就忽略
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label}超时（${Math.round(ms / 1000)} 秒）`)),
      ms
    )
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

/** 继承宿主完整环境变量（保留 Windows 的 ComSpec/PATHEXT/nvm 等），再叠加用户自定义项 */
function buildProcessEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value
  }
  return { ...env, ...extra }
}

/** filesystem 预置的允许目录直接决定启动参数；目录不存在时自动兜底到用户主目录 */
function launchCommand(config: McpServerConfig): { command: string; args: string[] } {
  if (config.preset === 'filesystem') {
    const validDirs = (config.allowedDirs ?? []).filter((dir) => existsSync(dir))
    const dirs = validDirs.length > 0 ? validDirs : [homedir()]
    return { command: config.command || 'npx', args: ['-y', MCP_FILESYSTEM_PACKAGE, ...dirs] }
  }
  if (config.preset === 'desktop-commander') {
    return {
      command: config.command || 'npx',
      args: config.args.length ? config.args : ['-y', MCP_DESKTOP_COMMANDER_PACKAGE]
    }
  }
  return { command: config.command, args: config.args }
}

/** 工具名要能进 Ollama（字母数字下划线连字符），带服务 id 前缀防重名 */
function exposedName(serverId: string, toolName: string): string {
  const server = serverId.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 24)
  const tool = toolName.replace(/[^a-zA-Z0-9_-]/g, '_')
  return `mcp_${server}_${tool}`.slice(0, 64)
}

function isReadOnly(toolName: string, annotations?: RawTool['annotations']): boolean {
  if (annotations?.readOnlyHint === true) return true
  if (annotations?.readOnlyHint === false) return false
  if (annotations?.destructiveHint === true) return false
  const name = toolName.toLowerCase()
  if (READ_ONLY_TOOL_NAMES.has(name)) return true
  if (WRITE_HINT.test(name)) return false
  return READ_ONLY_PREFIX.test(name)
}

/**
 * 只保留模型真正需要的结构：类型、枚举、必填项和短描述。
 * Desktop Commander 这类服务的原始 Schema 会让工具定义超过 5 万字符，
 * 本地 8192 token 的上下文直接放不下（Ollama 会返回 400）。
 */
function compactSchema(schema: unknown): Record<string, unknown> {
  if (typeof schema !== 'object' || schema === null) {
    return { type: 'object', properties: {} }
  }
  const root = schema as {
    properties?: Record<string, unknown>
    required?: unknown
  }
  const properties = root.properties && typeof root.properties === 'object' ? root.properties : {}
  const compactProperties: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(properties)) {
    const property =
      typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
    const next: Record<string, unknown> = {}
    if (typeof property.type === 'string') next.type = property.type
    if (Array.isArray(property.enum)) next.enum = property.enum.slice(0, 30)
    const items = property.items as Record<string, unknown> | undefined
    if (items && typeof items === 'object') {
      next.items = { type: typeof items.type === 'string' ? items.type : 'string' }
    }
    if (typeof property.description === 'string') {
      next.description = property.description.replace(/\s+/g, ' ').slice(0, 60)
    }
    if (property.default !== undefined) next.default = property.default
    compactProperties[key] = next
  }
  const result: Record<string, unknown> = { type: 'object', properties: compactProperties }
  if (Array.isArray(root.required)) result.required = root.required
  return result
}

/** 工具定义总长度超预算时先砍描述，再不行就只保留能放下的部分，保证请求不失败 */
function fitToolPayload(tools: McpToolInfo[]): McpToolInfo[] {
  const size = (list: McpToolInfo[]): number =>
    JSON.stringify(
      list.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters
      }))
    ).length

  if (size(tools) <= MAX_TOOL_PAYLOAD_CHARS) return tools
  const shorter = tools.map((tool) => ({ ...tool, description: tool.description.slice(0, 100) }))
  if (size(shorter) <= MAX_TOOL_PAYLOAD_CHARS) return shorter

  const kept: McpToolInfo[] = []
  for (const tool of shorter) {
    if (size([...kept, tool]) > MAX_TOOL_PAYLOAD_CHARS) break
    kept.push(tool)
  }
  return kept
}

function disposeState(state: ServerState): void {
  state.closed = true
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer)
    state.reconnectTimer = null
  }
  const client = state.client
  const pid = state.processId
  state.client = null
  state.processId = null
  state.tools = []
  if (client) void client.close().catch(() => undefined)
  if (pid) killProcessTree(pid)
}

function scheduleReconnect(state: ServerState): void {
  if (state.closed || !state.config.enabled) return
  if (state.reconnectTimer) return
  const delay = Math.min(30000, 2000 * 2 ** Math.min(state.reconnectAttempts, 4))
  state.reconnectAttempts += 1
  state.reconnectTimer = setTimeout(() => {
    state.reconnectTimer = null
    void connectState(state)
  }, delay)
}

function createTransport(state: ServerState): StdioClientTransport | StreamableHTTPClientTransport {
  const { config } = state
  if (config.transport === 'http') {
    return new StreamableHTTPClientTransport(new URL(config.url))
  }
  const { command, args } = launchCommand(config)
  const transport = new StdioClientTransport({
    command,
    args,
    env: buildProcessEnv(config.env),
    cwd: app.getPath('userData'),
    stderr: 'pipe'
  })
  transport.stderr?.on('data', (chunk: Buffer) => {
    state.stderrTail = (state.stderrTail + chunk.toString()).slice(-2000)
  })
  return transport
}

async function connectState(state: ServerState): Promise<void> {
  if (state.closed || !state.config.enabled) return
  if (state.connecting) return state.connecting

  state.connecting = (async () => {
    const client = new Client({ name: 'aero-ai', version: app.getVersion() })
    let transport: StdioClientTransport | StreamableHTTPClientTransport | null = null
    state.error = undefined
    broadcastStatus()
    try {
      transport = createTransport(state)
      await withTimeout(client.connect(transport), CONNECT_TIMEOUT_MS, '连接 MCP 服务')
      if (transport instanceof StdioClientTransport && transport.pid !== null) {
        state.processId = transport.pid
      }
      const listed = (await withTimeout(
        client.listTools(),
        LIST_TOOLS_TIMEOUT_MS,
        '读取工具列表'
      )) as { tools?: RawTool[] }
      if (state.closed) {
        await client.close().catch(() => undefined)
        return
      }
      state.client = client
      state.tools = listed.tools ?? []
      state.reconnectAttempts = 0
      state.stderrTail = ''
      client.onclose = () => {
        if (state.closed) return
        state.client = null
        state.tools = []
        state.processId = null
        state.error = '连接已断开，正在重连'
        broadcastStatus()
        scheduleReconnect(state)
      }
      client.onerror = (error) => {
        state.error = friendlyError(error)
      }
    } catch (error) {
      const detail = state.stderrTail.trim()
      if (transport instanceof StdioClientTransport && transport.pid !== null) {
        state.processId = transport.pid
      }
      if (state.processId) {
        killProcessTree(state.processId)
        state.processId = null
      }
      state.client = null
      state.tools = []
      state.error = detail
        ? `${friendlyError(error)}（${detail.slice(-300)}）`
        : friendlyError(error)
      await client.close().catch(() => undefined)
      scheduleReconnect(state)
    }
  })().finally(() => {
    state.connecting = null
    broadcastStatus()
  })

  return state.connecting
}

async function ensureClient(state: ServerState): Promise<Client> {
  if (!state.config.enabled || state.closed) throw new Error('服务已停用')
  if (!state.client) await connectState(state)
  if (!state.client) throw new Error(state.error ?? '连接失败')
  return state.client
}

/** 设置保存或启动时调用：按最新配置增删连接，配置没变的不动 */
export function syncMcpServers(configs: McpServerConfig[]): void {
  const nextIds = new Set(configs.map((config) => config.id))
  for (const [id, state] of states) {
    if (!nextIds.has(id)) {
      disposeState(state)
      states.delete(id)
    }
  }

  for (const config of configs) {
    const signature = JSON.stringify(config)
    const existing = states.get(config.id)
    if (existing && existing.signature === signature) continue
    if (existing) disposeState(existing)

    const state: ServerState = {
      config,
      signature,
      client: null,
      tools: [],
      connecting: null,
      reconnectTimer: null,
      reconnectAttempts: 0,
      closed: false,
      stderrTail: '',
      processId: null
    }
    states.set(config.id, state)
    if (config.enabled) void connectState(state)
  }

  broadcastStatus()
}

export function getMcpStatuses(): McpServerStatus[] {
  return [...states.values()].map((state) => ({
    id: state.config.id,
    name: state.config.name,
    connected: state.client !== null,
    connecting: state.connecting !== null,
    toolCount: state.tools.length,
    error: state.config.enabled ? state.error : undefined
  }))
}

function broadcastStatus(): void {
  const statuses = getMcpStatuses()
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('mcp:status', statuses)
  }
}

/** 汇总所有已启用服务的工具；未就绪的服务后台连接，最多短等 2.5 秒绝不拖死聊天 */
export async function listMcpTools(): Promise<McpToolInfo[]> {
  const enabled = [...states.values()].filter((state) => state.config.enabled && !state.closed)
  const pending: Promise<void>[] = []
  for (const state of enabled) {
    if (state.client) continue
    if (!state.connecting && !state.reconnectTimer) {
      void connectState(state)
    }
    if (state.connecting) {
      pending.push(
        Promise.race([
          state.connecting.catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, CHAT_TOOL_WAIT_MS))
        ])
      )
    }
  }
  if (pending.length > 0) await Promise.all(pending)

  exposedIndex.clear()
  const result: McpToolInfo[] = []
  for (const state of enabled) {
    if (!state.client) continue
    for (const tool of state.tools) {
      const name = exposedName(state.config.id, tool.name)
      const readOnly = isReadOnly(tool.name, tool.annotations)
      exposedIndex.set(name, { state, toolName: tool.name, readOnly })
      result.push({
        name,
        serverId: state.config.id,
        serverName: state.config.name,
        toolName: tool.name,
        description: (tool.description ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, TOOL_DESCRIPTION_CHARS),
        parameters: compactSchema(tool.inputSchema),
        readOnly
      })
    }
  }
  return fitToolPayload(result)
}

/** 设置页的“测试连接”：用临时连接试一次，不影响聊天正在用的连接 */
export async function testMcpServer(config: McpServerConfig): Promise<McpTestResult> {
  const state: ServerState = {
    config: { ...config, enabled: true },
    signature: '',
    client: null,
    tools: [],
    connecting: null,
    reconnectTimer: null,
    reconnectAttempts: 0,
    closed: false,
    stderrTail: '',
    processId: null
  }

  let client: Client | null = null
  const holder: { transport: StdioClientTransport | StreamableHTTPClientTransport | null } = {
    transport: null
  }
  try {
    if (config.transport === 'stdio' && !config.command.trim()) {
      return { ok: false, error: '请填写启动命令' }
    }
    if (config.transport === 'http' && !/^https?:\/\//i.test(config.url.trim())) {
      return { ok: false, error: '网址要以 http:// 或 https:// 开头' }
    }

    client = new Client({ name: 'aero-ai-test', version: app.getVersion() })
    holder.transport = createTransport(state)
    const transport = holder.transport
    await withTimeout(client.connect(transport), CONNECT_TIMEOUT_MS, '连接 MCP 服务')
    if (transport instanceof StdioClientTransport && transport.pid !== null) {
      state.processId = transport.pid
    }
    const listed = (await withTimeout(
      client.listTools(),
      LIST_TOOLS_TIMEOUT_MS,
      '读取工具列表'
    )) as { tools?: RawTool[] }
    const names = (listed.tools ?? []).map((tool) => tool.name)
    if (names.length === 0) return { ok: false, error: '连接成功，但这个服务没有提供任何工具' }
    return { ok: true, tools: names }
  } catch (error) {
    const detail = state.stderrTail.trim()
    return {
      ok: false,
      error: detail ? `${friendlyError(error)}（${detail.slice(-300)}）` : friendlyError(error)
    }
  } finally {
    if (client) await client.close().catch(() => undefined)
    if (state.processId) killProcessTree(state.processId)
  }
}

function formatResult(result: {
  content?: unknown
  structuredContent?: unknown
  isError?: boolean
}): { ok: boolean; content: string; error?: string } {
  const parts: string[] = []
  if (Array.isArray(result.content)) {
    for (const item of result.content as Array<Record<string, unknown>>) {
      if (!item || typeof item !== 'object') continue
      if (item.type === 'text' && typeof item.text === 'string') parts.push(item.text)
      else if (item.type === 'image') parts.push('[图片结果]')
      else if (item.type === 'audio') parts.push('[音频结果]')
      else if (item.type === 'resource') {
        const resource = item.resource as { text?: string; uri?: string } | undefined
        parts.push(resource?.text ?? `[资源 ${resource?.uri ?? ''}]`)
      } else if (item.type === 'resource_link' && typeof item.uri === 'string') {
        parts.push(`[资源链接 ${item.uri}]`)
      }
    }
  }
  if (parts.length === 0 && result.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent, null, 2))
  }
  let text = parts.join('\n').trim()
  if (!text) text = result.isError ? '工具返回失败，但没有给出原因' : '（工具返回了空结果）'
  if (text.length > MAX_RESULT_CHARS) {
    text = `${text.slice(0, MAX_RESULT_CHARS)}\n…（结果过长，已截断）`
  }
  if (result.isError) return { ok: false, content: text, error: text.slice(0, 300) }
  return { ok: true, content: text }
}

function previewArgs(args: Record<string, unknown>): string {
  let text: string
  try {
    text = JSON.stringify(args, null, 2)
  } catch {
    text = String(args)
  }
  if (text.length > 1200) text = `${text.slice(0, 1200)}\n…（已截断）`
  return text
}

/** 写文件、删文件、跑命令之前按设置弹窗确认；只读操作或已开启免确认时直接执行 */
async function confirmWrite(
  window: BrowserWindow | null,
  entry: ToolIndexEntry,
  args: Record<string, unknown>
): Promise<boolean> {
  if (!confirmWritesEnabled || sessionAutoApprove) return true
  const parent = window && !window.isDestroyed() ? window : BrowserWindow.getAllWindows()[0]
  const options = {
    type: 'warning' as const,
    buttons: ['允许一次', '本次运行不再询问', '取消'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    title: 'AERO AI 请求执行操作',
    message: `允许「${entry.state.config.name}」执行 ${entry.toolName}？`,
    detail: `${previewArgs(args)}\n\n这可能改动磁盘上的文件或启动程序，请确认参数无误。`
  }
  const result = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options)
  if (result.response === 1) {
    sessionAutoApprove = true
    return true
  }
  return result.response === 0
}

export async function callMcpTool(
  window: BrowserWindow | null,
  exposedToolName: string,
  rawArgs: unknown
): Promise<McpCallOutcome> {
  const args =
    typeof rawArgs === 'object' && rawArgs !== null && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)
      : {}

  let entry = exposedIndex.get(exposedToolName)
  if (!entry) {
    await listMcpTools()
    entry = exposedIndex.get(exposedToolName)
  }
  if (!entry) {
    return { ok: false, content: '', error: '这个工具现在不可用（服务可能已停用或断开）' }
  }

  const { state, toolName } = entry
  if (!entry.readOnly) {
    const allowed = await confirmWrite(window, entry, args)
    if (!allowed) {
      return { ok: false, content: '', error: '用户拒绝了这次操作', denied: true }
    }
  }

  const run = async (): Promise<McpCallOutcome> => {
    const client = await ensureClient(state)
    const result = (await withTimeout(
      client.callTool({ name: toolName, arguments: args }, undefined, {
        timeout: CALL_TIMEOUT_MS
      }),
      CALL_TIMEOUT_MS + 10000,
      '执行工具'
    )) as { content?: unknown; structuredContent?: unknown; isError?: boolean }
    return formatResult(result)
  }

  try {
    return await run()
  } catch (error) {
    const message = friendlyError(error)
    // 连接断了的场景重连一次再试；如果服务已被停用或删除，绝不强行复活
    if (
      !state.closed &&
      state.config.enabled &&
      states.get(state.config.id) === state &&
      /连接已断开|Connection closed|Not connected|Transport closed/i.test(message)
    ) {
      state.client = null
      state.tools = []
      try {
        await connectState(state)
        return await run()
      } catch (retryError) {
        return { ok: false, content: '', error: friendlyError(retryError) }
      }
    }
    return { ok: false, content: '', error: message }
  }
}

export function closeAllMcp(): void {
  for (const state of states.values()) disposeState(state)
  states.clear()
  exposedIndex.clear()
  sessionAutoApprove = false
}
