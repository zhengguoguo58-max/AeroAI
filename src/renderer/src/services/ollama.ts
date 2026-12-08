// 与 Ollama 的全部通信都集中在这里，界面组件不直接调 fetch
import type { ThinkLevel } from '../types'

export type OllamaStatus = 'online' | 'offline' | 'model-missing'

/** 发给模型的一条工具调用（流式分片会先合并再返回） */
export interface OllamaToolCall {
  function: {
    /** 工具名（已带 MCP 服务前缀） */
    name: string
    /** Ollama 返回的是对象；其它实现可能给 JSON 字符串 */
    arguments: unknown
  }
}

/** tools 字段的定义，直接由 MCP 的 inputSchema 转换而来 */
export interface OllamaTool {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  /** assistant 消息里的工具调用 */
  tool_calls?: OllamaToolCall[]
  /** tool 消息对应的工具名 */
  tool_name?: string
}

/** 采样参数，来自设置页 */
export interface ModelOptions {
  temperature: number
  top_p: number
  top_k: number
  num_ctx: number
}

export interface ChatStreamOptions {
  /** 设置页里的 Ollama 地址 */
  baseUrl: string
  /** 请求永远发注册名（带 tag） */
  model: string
  systemPrompt: string
  think: boolean
  thinkLevel: ThinkLevel
  options: ModelOptions
  messages: OllamaMessage[]
  /** 已启用 MCP 服务提供的工具；为空则不传 tools 字段 */
  tools?: OllamaTool[]
  signal: AbortSignal
  onContent: (chunk: string) => void
  onThinking: (chunk: string) => void
}

interface RawToolCall {
  id?: string
  type?: string
  function?: {
    index?: number
    name?: string
    arguments?: unknown
  }
}

interface ChatStreamChunk {
  message?: {
    role?: string
    content?: string
    thinking?: string
    tool_calls?: RawToolCall[]
  }
  error?: string
  done?: boolean
  done_reason?: string
}

export interface ChatStreamResult {
  toolCalls: OllamaToolCall[]
  doneReason?: string
}

export function trimBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

/** 注册名可能带 tag，核对时两种写法都算命中 */
function modelNames(model: string): string[] {
  const base = model.split(':')[0]
  return base && base !== model ? [model, base] : [model]
}

/**
 * 敲门：先问 Ollama 在不在，再核对模型在不在。
 * 探活失败返回 offline；通了但模型缺失返回 model-missing。
 */
export async function checkOllamaConnection(baseUrl: string, model: string): Promise<OllamaStatus> {
  const root = trimBaseUrl(baseUrl)

  try {
    const versionResponse = await fetch(`${root}/api/version`)
    if (!versionResponse.ok) return 'offline'
  } catch {
    return 'offline'
  }

  try {
    const tagsResponse = await fetch(`${root}/api/tags`)
    if (!tagsResponse.ok) return 'offline'
    const body = (await tagsResponse.json()) as {
      models?: Array<{ name?: string; model?: string }>
    }
    const wanted = modelNames(model)
    const installed = (body.models ?? []).some(
      (item) => wanted.includes(item.name ?? '') || wanted.includes(item.model ?? '')
    )
    return installed ? 'online' : 'model-missing'
  } catch {
    return 'offline'
  }
}

interface PendingToolCall {
  name: string
  args: unknown
}

function mergeArgValue(previous: unknown, next: unknown): unknown {
  if (previous === undefined) return next
  if (next === undefined) return previous
  const bothObjects =
    typeof previous === 'object' && previous !== null && typeof next === 'object' && next !== null
  if (bothObjects) return { ...(previous as object), ...(next as object) }
  if (typeof previous === 'string' && typeof next === 'string') return previous + next
  return next
}

/** 流式分片里的 tool_calls 按 function.index 合并，最后一次性返回 */
function mergeToolCalls(target: Map<number, PendingToolCall>, incoming: RawToolCall[]): void {
  incoming.forEach((call, position) => {
    const index = typeof call.function?.index === 'number' ? call.function.index : position
    const current = target.get(index)
    target.set(index, {
      name: call.function?.name?.trim() || current?.name || '',
      args: mergeArgValue(current?.args, call.function?.arguments)
    })
  })
}

function handleLine(
  line: string,
  onContent: (chunk: string) => void,
  onThinking: (chunk: string) => void,
  toolCalls: Map<number, PendingToolCall>,
  meta: { doneReason?: string }
): void {
  let chunk: ChatStreamChunk
  try {
    chunk = JSON.parse(line) as ChatStreamChunk
  } catch {
    return
  }
  if (chunk.error) {
    throw new Error(chunk.error)
  }
  if (chunk.message?.content) onContent(chunk.message.content)
  if (chunk.message?.thinking) onThinking(chunk.message.thinking)
  if (Array.isArray(chunk.message?.tool_calls)) {
    mergeToolCalls(toolCalls, chunk.message.tool_calls)
  }
  if (chunk.done && typeof chunk.done_reason === 'string') {
    meta.doneReason = chunk.done_reason
  }
}

/** 静默预热：软件就绪后提前把模型按当前 num_ctx 加载进显存，首条消息秒吐字 */
export async function warmupModel(baseUrl: string, model: string, numCtx: number): Promise<void> {
  try {
    await fetch(`${trimBaseUrl(baseUrl)}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [],
        keep_alive: '30m',
        options: { num_ctx: numCtx }
      })
    })
  } catch {
    // 预热失败不影响正常使用
  }
}

/**
 * 流式聊天：POST /api/chat，逐行解析 NDJSON。
 * 系统提示词、思考开关、采样参数全部来自设置页；
 * 返回本次模型请求的工具调用（已合并），没有就是空数组。
 */
export async function chatStream({
  baseUrl,
  model,
  systemPrompt,
  think,
  thinkLevel,
  options,
  messages,
  tools,
  signal,
  onContent,
  onThinking
}: ChatStreamOptions): Promise<ChatStreamResult> {
  const prompt = systemPrompt.trim()
  const requestMessages: OllamaMessage[] = prompt
    ? [{ role: 'system', content: prompt }, ...messages]
    : messages

  const body: Record<string, unknown> = {
    model,
    messages: requestMessages,
    stream: true,
    keep_alive: '30m',
    think: think ? thinkLevel : false,
    // 显式设 num_predict=-1：不人为限制输出长度，直到模型自然写完或触及 num_ctx
    options: { ...options, num_predict: -1 }
  }
  if (tools && tools.length > 0) body.tools = tools

  const response = await fetch(`${trimBaseUrl(baseUrl)}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify(body)
  })

  if (!response.ok || !response.body) {
    // Ollama 的错误体里有原因（比如上下文不足），尽量带出来给用户看
    let detail: string
    try {
      const text = await response.text()
      const parsed = JSON.parse(text) as { error?: string }
      detail = parsed.error ?? text.slice(0, 200)
    } catch {
      detail = ''
    }
    throw new Error(
      detail
        ? `Ollama 请求失败（${response.status}）：${detail}`
        : `Ollama 请求失败（${response.status}）`
    )
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const toolCalls = new Map<number, PendingToolCall>()
  const meta: { doneReason?: string } = {}
  let buffer = ''

  const flush = (text: string): void => {
    const line = text.trim()
    if (line) handleLine(line, onContent, onThinking, toolCalls, meta)
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let newlineIndex = buffer.indexOf('\n')
    while (newlineIndex >= 0) {
      flush(buffer.slice(0, newlineIndex))
      buffer = buffer.slice(newlineIndex + 1)
      newlineIndex = buffer.indexOf('\n')
    }
  }

  buffer += decoder.decode()
  flush(buffer)

  return {
    toolCalls: [...toolCalls.entries()]
      .sort(([left], [right]) => left - right)
      .filter(([, call]) => call.name !== '')
      .map(([, call]) => ({ function: { name: call.name, arguments: call.args ?? {} } })),
    doneReason: meta.doneReason
  }
}
