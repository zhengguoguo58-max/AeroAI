import { useCallback, useEffect, useRef, useState } from 'react'
import Sidebar from './components/Sidebar'
import SplashScreen from './components/SplashScreen'
import TopBar from './components/TopBar'
import WelcomeView from './components/WelcomeView'
import ChatView from './components/ChatView'
import Composer from './components/Composer'
import SettingsView from './pages/SettingsView'
import SetupView from './pages/SetupView'
import type { SetupPhase } from './pages/SetupView'
import { chatStream, checkOllamaConnection, warmupModel } from './services/ollama'
import type { OllamaMessage } from './services/ollama'
import { listConversations, removeConversation, saveConversation } from './services/storage'
import { loadSettings, persistSettings } from './services/settings'
import { pickTextFile } from './services/files'
import { ensureOllama } from './services/setup'
import { callMcpTool, listMcpTools } from './services/mcp'
import { DEFAULT_SETTINGS, DEFAULT_SYSTEM_PROMPT } from './types'
import type {
  ChatMessage,
  ConnectionStatus,
  Conversation,
  Settings,
  StoredAttachment,
  StoredMessage,
  StoredToolCall,
  SystemPaths
} from './types'

let seed = 0

/** 启动阶段：多了 ready 表示可以进聊天 */
type BootPhase = SetupPhase | 'ready'

function createId(prefix: string): string {
  seed += 1
  return `${prefix}${Date.now()}-${seed}`
}

interface ActiveConversation {
  id: string
  title: string
  createdAt: number
}

function toChatMessages(conversation: Conversation): ChatMessage[] {
  return conversation.messages.map((message, index) => ({
    id: `${conversation.id}-${index}`,
    role: message.role,
    content: message.content,
    thinking: message.thinking ?? '',
    attachment: message.attachment,
    tools: message.tools?.map((tool) => ({ ...tool })),
    time: message.time
  }))
}

function toStoredMessage(message: ChatMessage): StoredMessage {
  return {
    role: message.role,
    content: message.content,
    thinking: message.thinking || undefined,
    attachment: message.attachment,
    // 落盘时不给“运行中”留尾巴：被中断的调用一律记成失败
    tools: message.tools?.length
      ? message.tools.map((tool) =>
          tool.status === 'running'
            ? { ...tool, status: 'error' as const, detail: '已中断' }
            : { ...tool }
        )
      : undefined,
    time: message.time
  }
}

/** 工具参数可能给对象，也可能给 JSON 字符串 */
function parseToolArgs(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed: unknown = JSON.parse(value)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      // 不是合法 JSON，就当没有参数
    }
  }
  return {}
}

function shortText(text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, ' ').trim()
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed
}

/** 一轮对话最多连续执行几次工具，防止模型原地打转 */
const MAX_TOOL_ROUNDS = 6

/** 有工具时强调必须真的调用，并动态附带当前电脑的真实常用目录 */
function buildToolGuide(paths: SystemPaths | null): string {
  const lines = [
    '工具能力：当前对话已接入 MCP 本地工具。需要查看真实目录/文件、执行复制/移动/创建/删除/修改或运行命令时，必须在本轮实际调用工具并收到成功结果后才能回答“已完成”。',
    '严禁假装执行：包括“再复制一份”“再来一次”这类追问，只要本轮没有实际调用工具，就绝对禁止声称已经复制、创建、修改或删除了任何文件，也禁止编造未查证的文件名。复制 PDF、图片、文档等文件时，优先调用命令工具执行 PowerShell Copy-Item 保证文件完整，不要用 write_pdf 替代文件复制；工具调用失败或被用户拒绝时，如实说明。'
  ]
  if (paths) {
    const entries = [
      paths.desktop ? `桌面：${paths.desktop}` : '',
      paths.documents ? `文档：${paths.documents}` : '',
      paths.downloads ? `下载：${paths.downloads}` : '',
      paths.home ? `用户主目录：${paths.home}` : ''
    ].filter(Boolean)
    if (entries.length > 0) {
      lines.push(
        `当前电脑真实目录（请直接使用，不要猜测 Public 或 Administrator 路径）：${entries.join('；')}。若指定的子文件夹或文件一次未找到，先列出其上一级真实目录核对准确名称再回答。`
      )
    }
  }
  return lines.join('\n')
}

/** 没有工具时只在涉及本机操作时才提示，日常对话不主动提 MCP */
const NO_TOOL_GUIDE =
  '工具能力：当前对话未接入任何 MCP 本地工具，因此暂时无法直接读取本机文件、查看目录或执行系统命令。只有当用户请求这类本机操作时，才坦白说明做不到并提示前往设置页开启 MCP 服务，不要编造文件列表或命令输出；日常问答无需主动提及 MCP。'

/** 组装用户消息内容（带附件时拼入附件全文） */
function requestContent(message: ChatMessage): string {
  if (!message.attachment) return message.content
  const suffix = message.attachment.truncated ? '（原文超过 200KB，仅取前 200KB）' : ''
  const header = `【附件：${message.attachment.name}${suffix}】`
  const body = `${header}\n${message.attachment.content}\n\n${message.content}`
  return body.trim()
}

/**
 * 将历史对话还原为 Ollama 原生多轮消息格式：
 * 包含工具调用的历史助手消息，必须还原为 assistant(tool_calls) -> tool -> assistant(正文)，
 * 否则本地模型在第二轮会模仿纯文本直接声称“已完成”而不触发真正的工具调用。
 */
function buildOllamaHistory(
  history: ChatMessage[],
  mcpTools: Array<{ name: string; serverName: string; toolName: string }>
): OllamaMessage[] {
  const result: OllamaMessage[] = []
  for (const message of history) {
    if (message.role === 'assistant' && message.tools && message.tools.length > 0) {
      const toolCalls = message.tools.map((tool) => {
        const matched =
          tool.exposedName ??
          mcpTools.find(
            (item) => item.toolName === tool.toolName && item.serverName === tool.serverName
          )?.name ??
          mcpTools.find((item) => item.toolName === tool.toolName)?.name ??
          tool.toolName
        return {
          exposedName: matched,
          call: {
            function: {
              name: matched,
              arguments: parseToolArgs(tool.args)
            }
          },
          tool
        }
      })

      result.push({
        role: 'assistant',
        content: '',
        tool_calls: toolCalls.map((item) => item.call)
      })

      for (const item of toolCalls) {
        const fallback =
          item.tool.status === 'ok'
            ? '执行成功'
            : item.tool.status === 'denied'
              ? '工具调用被用户拒绝'
              : '工具调用失败'
        result.push({
          role: 'tool',
          tool_name: item.exposedName,
          content: item.tool.detail || fallback
        })
      }

      if (message.content.trim()) {
        result.push({ role: 'assistant', content: message.content })
      }
      continue
    }

    result.push({
      role: message.role,
      content: requestContent(message)
    })
  }
  return result
}

function App(): React.JSX.Element {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [active, setActive] = useState<ActiveConversation | null>(null)
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [attachment, setAttachment] = useState<StoredAttachment | null>(null)
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const [page, setPage] = useState<'chat' | 'settings'>('chat')
  const [connection, setConnection] = useState<ConnectionStatus>('checking')
  const [boot, setBoot] = useState<BootPhase>('starting')
  const [bootError, setBootError] = useState<string | null>(null)
  const [showSplash, setShowSplash] = useState(true)
  const [splashExiting, setSplashExiting] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = window.localStorage.getItem('aero-ai-theme')
    return saved === 'light' ? 'light' : 'dark'
  })
  const activeIdRef = useRef<string | null>(null)
  const streamsRef = useRef<Map<string, { controller: AbortController; messages: ChatMessage[] }>>(
    new Map()
  )
  const systemPathsRef = useRef<SystemPaths | null>(null)
  const bootStartedAtRef = useRef<number | null>(null)

  const patchStreamMessages = useCallback(
    (conversationId: string, updater: (prev: ChatMessage[]) => ChatMessage[]): void => {
      const entry = streamsRef.current.get(conversationId)
      if (entry) {
        entry.messages = updater(entry.messages)
      }
      if (activeIdRef.current === conversationId) {
        setMessages((prev) => updater(prev))
      }
    },
    []
  )

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    window.localStorage.setItem('aero-ai-theme', theme)
  }, [theme])

  const handleToggleTheme = useCallback((): void => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }, [])

  const refreshConnection = useCallback(async (): Promise<void> => {
    setConnection('checking')
    setConnection(await checkOllamaConnection(settings.ollamaUrl, settings.model))
  }, [settings.ollamaUrl, settings.model])

  // 启动流程：先确保 127.0.0.1:11434 可用（不通就拉起自带的 ollama serve），
  // 再读设置，最后看模型在不在：在就直接进聊天，不在就进首次设置
  const bootstrap = useCallback(async (): Promise<void> => {
    setBoot('starting')
    setBootError(null)
    setConnection('checking')

    const runtime = await ensureOllama()
    if (!runtime.reachable) {
      setConnection('offline')
      setBootError(runtime.error ?? '本地模型服务未能启动')
      setBoot('failed')
      return
    }

    const loaded = await loadSettings()
    setSettings(loaded)
    const status = await checkOllamaConnection(loaded.ollamaUrl, loaded.model)
    setConnection(status)
    setBoot(status === 'model-missing' ? 'setup' : 'ready')
    if (status === 'online') {
      void warmupModel(loaded.ollamaUrl, loaded.model, loaded.num_ctx)
    }
  }, [])

  // 启动时：走一遍启动流程，同时读历史（放到下一个任务里跑，避免渲染期间连锁 setState）
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      void bootstrap()
    }, 0)
    void listConversations().then((list) => {
      if (!cancelled) setConversations(list)
    })
    void window.api.system
      .paths()
      .then((paths) => {
        if (!cancelled) systemPathsRef.current = paths
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [bootstrap])

  const handleNewChat = useCallback((): void => {
    activeIdRef.current = null
    setActive(null)
    setMessages([])
    setIsGenerating(false)
    setError(null)
    setAttachment(null)
    setAttachmentError(null)
    setPage('chat')
  }, [])

  // Ctrl+N 新建对话
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        handleNewChat()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleNewChat])

  // 统一生成入口：history 最后一条必须是用户消息，助手回复由这里追加
  const runGeneration = async (history: ChatMessage[]): Promise<void> => {
    const lastUser = [...history].reverse().find((message) => message.role === 'user')
    if (!lastUser) return

    // 新对话的标题取第一条用户消息前 20 个字（没有文字就用附件名）
    const conversation: ActiveConversation = active ?? {
      id: createId('c'),
      title: (lastUser.content || lastUser.attachment?.name || '新对话').slice(0, 20),
      createdAt: Date.now()
    }
    activeIdRef.current = conversation.id
    if (!active) setActive(conversation)

    // 提问瞬间先落盘到侧边栏，避免中途切去别的历史对话时当前对话“消失”
    void saveConversation({
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt,
      updatedAt: Date.now(),
      messages: history.map(toStoredMessage)
    })
      .then((list) => setConversations(list))
      .catch(() => undefined)

    const assistantId = createId('m')
    const assistantMessage: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      thinking: '',
      time: Date.now()
    }

    const initialMessages = [...history, assistantMessage]
    const controller = new AbortController()
    streamsRef.current.set(conversation.id, { controller, messages: initialMessages })

    setError(null)
    setMessages(initialMessages)
    setIsGenerating(true)

    const reply = { content: '', thinking: '' }
    const toolActivities: StoredToolCall[] = []
    let completed = false
    let truncatedByLength = false

    // 工具调用的界面状态：先插一条“运行中”，执行完再改成功/失败/已拒绝
    const pushTool = (activity: StoredToolCall): void => {
      toolActivities.push(activity)
      patchStreamMessages(conversation.id, (previous) =>
        previous.map((message) =>
          message.id === assistantId
            ? { ...message, tools: [...(message.tools ?? []), activity] }
            : message
        )
      )
    }

    const patchTool = (id: string, patch: Partial<StoredToolCall>): void => {
      const target = toolActivities.find((activity) => activity.id === id)
      if (target) Object.assign(target, patch)
      patchStreamMessages(conversation.id, (previous) =>
        previous.map((message) =>
          message.id === assistantId && message.tools
            ? {
                ...message,
                tools: message.tools.map((activity) =>
                  activity.id === id ? { ...activity, ...patch } : activity
                )
              }
            : message
        )
      )
    }

    try {
      // 每次发送都重新取一遍：服务可能在设置页刚被打开、关掉或换过目录
      const mcpTools = await listMcpTools().catch(() => [])
      const tools = mcpTools.map((tool) => ({
        type: 'function' as const,
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters
        }
      }))

      const chatMessages: OllamaMessage[] = buildOllamaHistory(history, mcpTools)

      // 基础身份指令 + 工具能力说明一并发送，避免 Ollama 的 system 消息覆盖 Modelfile 身份
      const basePrompt = settings.systemPrompt.trim() || DEFAULT_SYSTEM_PROMPT
      const systemPrompt = [
        basePrompt,
        tools.length > 0 ? buildToolGuide(systemPathsRef.current) : NO_TOOL_GUIDE
      ]
        .filter(Boolean)
        .join('\n\n')

      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        if (round === MAX_TOOL_ROUNDS) {
          reply.content += '\n\n（工具已经连续调用 6 次，先停在这里。可以继续追问。）'
          patchStreamMessages(conversation.id, (previous) =>
            previous.map((message) =>
              message.id === assistantId
                ? {
                    ...message,
                    content:
                      message.content + '\n\n（工具已经连续调用 6 次，先停在这里。可以继续追问。）'
                  }
                : message
            )
          )
          break
        }

        let roundContent = ''
        let needsRoundBreak = round > 0 && reply.content.trim().length > 0

        const { toolCalls, doneReason } = await chatStream({
          baseUrl: settings.ollamaUrl,
          model: settings.model,
          systemPrompt,
          think: settings.think,
          thinkLevel: settings.thinkLevel,
          options: {
            temperature: settings.temperature,
            top_p: settings.top_p,
            top_k: settings.top_k,
            num_ctx: settings.num_ctx
          },
          messages: chatMessages,
          tools: tools.length > 0 ? tools : undefined,
          signal: controller.signal,
          onContent: (chunk) => {
            const prefix = needsRoundBreak && chunk.trim().length > 0 ? '\n\n' : ''
            if (prefix) needsRoundBreak = false
            const piece = prefix + chunk
            roundContent += chunk
            reply.content += piece
            patchStreamMessages(conversation.id, (previous) =>
              previous.map((message) =>
                message.id === assistantId
                  ? { ...message, content: message.content + piece }
                  : message
              )
            )
          },
          onThinking: (chunk) => {
            reply.thinking += chunk
            patchStreamMessages(conversation.id, (previous) =>
              previous.map((message) =>
                message.id === assistantId
                  ? { ...message, thinking: message.thinking + chunk }
                  : message
              )
            )
          }
        })

        if (toolCalls.length === 0) {
          if (doneReason === 'length') truncatedByLength = true
          break
        }

        chatMessages.push({ role: 'assistant', content: roundContent, tool_calls: toolCalls })

        for (const call of toolCalls) {
          const definition = mcpTools.find((tool) => tool.name === call.function.name)
          const args = parseToolArgs(call.function.arguments)
          const activity: StoredToolCall = {
            id: createId('t'),
            serverName: definition?.serverName ?? 'MCP',
            toolName: definition?.toolName ?? call.function.name,
            exposedName: call.function.name,
            args: shortText(JSON.stringify(args), 200),
            status: 'running'
          }
          pushTool(activity)

          let outcome: Awaited<ReturnType<typeof callMcpTool>>
          try {
            outcome = await callMcpTool(call.function.name, args)
          } catch {
            outcome = { ok: false, content: '', error: '执行工具时出错，请重试' }
          }

          if (controller.signal.aborted) {
            patchTool(activity.id, { status: 'error', detail: '已中断' })
            throw new DOMException('已中断', 'AbortError')
          }

          patchTool(
            activity.id,
            outcome.ok
              ? { status: 'ok', detail: shortText(outcome.content, 200) }
              : {
                  status: outcome.denied ? 'denied' : 'error',
                  detail: shortText(outcome.error ?? '执行失败', 200)
                }
          )

          chatMessages.push({
            role: 'tool',
            content: outcome.ok
              ? outcome.content
              : `工具调用失败：${outcome.error ?? '未知原因'}。请如实告诉用户，不要编造结果。`,
            tool_name: call.function.name
          })
        }
      }

      completed = true
    } catch (error) {
      if (!controller.signal.aborted && activeIdRef.current === conversation.id) {
        const detail = error instanceof Error ? error.message : ''
        setError(
          detail.startsWith('Ollama 请求失败')
            ? detail
            : '与 Ollama 的连接中断，请确认 Ollama 正在运行'
        )
        void refreshConnection()
      }
    } finally {
      if (streamsRef.current.get(conversation.id)?.controller === controller) {
        streamsRef.current.delete(conversation.id)
      }
      if (activeIdRef.current === conversation.id) {
        setIsGenerating(false)
      }

      // 触及长度上限：标记 truncated，界面展示“已达长度上限”与“继续生成”按钮
      if (completed && truncatedByLength && activeIdRef.current === conversation.id) {
        setMessages((previous) =>
          previous.map((message) =>
            message.id === assistantId ? { ...message, truncated: true } : message
          )
        )
      }

      // 中断或失败：保留已生成文字和工具记录并标注“已中断”；什么都没有就整条移除
      if (!completed && activeIdRef.current === conversation.id) {
        setMessages((previous) =>
          previous.flatMap((message) => {
            if (message.id !== assistantId) return [message]
            if (!reply.content && !message.tools?.length) return []
            return [{ ...message, interrupted: true }]
          })
        )
      }

      // 有文字或调过工具才落盘：回复完成或中途停止都保存一次
      if (reply.content || toolActivities.length > 0) {
        const storedMessages = history.map(toStoredMessage)
        storedMessages.push({
          role: 'assistant',
          content: reply.content,
          thinking: reply.thinking || undefined,
          tools: toolActivities.map((activity) =>
            activity.status === 'running'
              ? { ...activity, status: 'error' as const, detail: '已中断' }
              : { ...activity }
          ),
          time: Date.now()
        })
        try {
          const list = await saveConversation({
            id: conversation.id,
            title: conversation.title,
            createdAt: conversation.createdAt,
            updatedAt: Date.now(),
            messages: storedMessages
          })
          setConversations(list)
        } catch {
          if (activeIdRef.current === conversation.id) setError('对话历史保存失败')
        }
      }
    }
  }

  const handleSend = async (value: string): Promise<void> => {
    const text = value.trim()
    if ((!text && !attachment) || isGenerating) return

    const userMessage: ChatMessage = {
      id: createId('m'),
      role: 'user',
      content: text,
      thinking: '',
      time: Date.now(),
      attachment: attachment ?? undefined
    }

    setAttachment(null)
    setAttachmentError(null)
    await runGeneration([...messages, userMessage])
  }

  // 重新生成：丢掉最后一条助手回复，把同样的上文再发一遍
  const handleRegenerate = (): void => {
    if (isGenerating) return
    let lastUserIndex = -1
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === 'user') {
        lastUserIndex = index
        break
      }
    }
    if (lastUserIndex < 0) return
    void runGeneration(messages.slice(0, lastUserIndex + 1))
  }

  // 继续生成：无缝接着最后一条未写完的助手回复继续往下写
  const handleContinue = async (): Promise<void> => {
    if (isGenerating || messages.length === 0) return
    const last = messages[messages.length - 1]
    if (last.role !== 'assistant' || !last.content.trim()) return

    const assistantId = last.id
    const prefixMessages = messages.slice(0, -1)
    const conversation: ActiveConversation = active ?? {
      id: createId('c'),
      title: '继续对话',
      createdAt: Date.now()
    }
    activeIdRef.current = conversation.id
    if (!active) setActive(conversation)

    const initialMessages = messages.map((message) =>
      message.id === assistantId ? { ...message, truncated: false, interrupted: false } : message
    )
    const controller = new AbortController()
    streamsRef.current.set(conversation.id, { controller, messages: initialMessages })

    setError(null)
    setIsGenerating(true)
    setMessages(initialMessages)

    let appended = ''
    let completed = false
    let truncatedByLength = false

    try {
      const mcpTools = await listMcpTools().catch(() => [])
      const basePrompt = settings.systemPrompt.trim() || DEFAULT_SYSTEM_PROMPT
      const chatMessages: OllamaMessage[] = [
        ...buildOllamaHistory(messages, mcpTools),
        {
          role: 'user',
          content: '请紧接上面最后一句直接继续往下写，不要重复前面已经写过的内容，也不要加开场白。'
        }
      ]

      const { doneReason } = await chatStream({
        baseUrl: settings.ollamaUrl,
        model: settings.model,
        systemPrompt: basePrompt,
        think: settings.think,
        thinkLevel: settings.thinkLevel,
        options: {
          temperature: settings.temperature,
          top_p: settings.top_p,
          top_k: settings.top_k,
          num_ctx: settings.num_ctx
        },
        messages: chatMessages,
        signal: controller.signal,
        onContent: (chunk) => {
          appended += chunk
          patchStreamMessages(conversation.id, (previous) =>
            previous.map((message) =>
              message.id === assistantId
                ? { ...message, content: message.content + chunk }
                : message
            )
          )
        },
        onThinking: () => undefined
      })

      if (doneReason === 'length') truncatedByLength = true
      completed = true
    } catch (error) {
      if (!controller.signal.aborted && activeIdRef.current === conversation.id) {
        const detail = error instanceof Error ? error.message : ''
        setError(
          detail.startsWith('Ollama 请求失败')
            ? detail
            : '与 Ollama 的连接中断，请确认 Ollama 正在运行'
        )
        void refreshConnection()
      }
    } finally {
      if (streamsRef.current.get(conversation.id)?.controller === controller) {
        streamsRef.current.delete(conversation.id)
      }
      if (activeIdRef.current === conversation.id) {
        setIsGenerating(false)
      }

      if (completed && truncatedByLength && activeIdRef.current === conversation.id) {
        setMessages((previous) =>
          previous.map((message) =>
            message.id === assistantId ? { ...message, truncated: true } : message
          )
        )
      } else if (!completed && activeIdRef.current === conversation.id) {
        setMessages((previous) =>
          previous.map((message) =>
            message.id === assistantId ? { ...message, interrupted: true } : message
          )
        )
      }

      if (appended) {
        const storedMessages = prefixMessages.map(toStoredMessage)
        storedMessages.push({
          ...toStoredMessage(last),
          content: last.content + appended,
          time: Date.now()
        })
        try {
          const list = await saveConversation({
            id: conversation.id,
            title: conversation.title,
            createdAt: conversation.createdAt,
            updatedAt: Date.now(),
            messages: storedMessages
          })
          setConversations(list)
        } catch {
          if (activeIdRef.current === conversation.id) setError('对话历史保存失败')
        }
      }
    }
  }

  const handlePickFile = async (): Promise<void> => {
    const outcome = await pickTextFile()
    if (outcome.error) {
      setAttachmentError(outcome.error)
      return
    }
    if (outcome.file) {
      setAttachment({
        name: outcome.file.name,
        content: outcome.file.content,
        truncated: outcome.file.truncated
      })
      setAttachmentError(null)
    }
  }

  const handleSelectConversation = (conversation: Conversation): void => {
    activeIdRef.current = conversation.id
    setPage('chat')
    setActive({
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt
    })
    const running = streamsRef.current.get(conversation.id)
    if (running) {
      setMessages(running.messages)
      setIsGenerating(true)
    } else {
      setMessages(toChatMessages(conversation))
      setIsGenerating(false)
    }
    setError(null)
  }

  const handleDeleteConversation = async (id: string): Promise<void> => {
    streamsRef.current.get(id)?.controller.abort()
    streamsRef.current.delete(id)
    const list = await removeConversation(id)
    setConversations(list)
    if (active?.id === id) {
      activeIdRef.current = null
      setActive(null)
      setMessages([])
      setIsGenerating(false)
      setError(null)
    }
  }

  // 保存设置：落盘后立即用新值，地址或模型变了就重新敲门
  const handleSaveSettings = async (next: Settings): Promise<void> => {
    const saved = await persistSettings(next)
    const reconnect = saved.ollamaUrl !== settings.ollamaUrl || saved.model !== settings.model
    setSettings(saved)
    if (reconnect) {
      setConnection('checking')
      setConnection(await checkOllamaConnection(saved.ollamaUrl, saved.model))
    }
  }

  const openSettings = (): void => {
    setPage('settings')
  }

  // 开机动画退场：最短展示 1150ms 保证动画完整优雅，随后平滑淡出衔接到主界面
  useEffect(() => {
    if (boot === 'starting') {
      bootStartedAtRef.current = Date.now()
      return
    }
    if (!showSplash) return

    const startedAt = bootStartedAtRef.current ?? Date.now()
    const elapsed = Date.now() - startedAt
    const holdMs = Math.max(0, 1150 - elapsed)
    let hideTimer: number | null = null
    const exitTimer = window.setTimeout(() => {
      setSplashExiting(true)
      hideTimer = window.setTimeout(() => {
        setShowSplash(false)
        setSplashExiting(false)
      }, 420)
    }, holdMs)

    return () => {
      window.clearTimeout(exitTimer)
      if (hideTimer !== null) window.clearTimeout(hideTimer)
    }
  }, [boot, showSplash])

  // 首次设置完成：模型已在 Ollama 里，重新探活一次再进聊天
  const handleSetupReady = useCallback(async (): Promise<void> => {
    await refreshConnection()
    setBoot('ready')
  }, [refreshConnection])

  const view = page === 'settings' ? 'settings' : messages.length > 0 ? 'chat' : 'welcome'

  // 启动中：展示开机动画；服务起不来或模型缺失则进入首次设置页
  if (boot === 'starting') {
    return (
      <div className="app-shell">
        <SplashScreen exiting={false} />
      </div>
    )
  }

  if (boot !== 'ready') {
    return (
      <div className="app-shell">
        <SetupView
          phase={boot}
          error={bootError}
          onReady={() => {
            void handleSetupReady()
          }}
          onRetry={() => {
            void bootstrap()
          }}
        />
        {showSplash ? <SplashScreen exiting={splashExiting} /> : null}
      </div>
    )
  }

  return (
    <div className="app-shell">
      {showSplash ? <SplashScreen exiting={splashExiting} /> : null}
      <Sidebar
        status={connection}
        conversations={conversations}
        activeId={active?.id ?? null}
        settingsActive={page === 'settings'}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onNewChat={handleNewChat}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={(id) => {
          void handleDeleteConversation(id)
        }}
        onOpenSettings={openSettings}
      />
      <section className="main-area">
        <TopBar
          displayName={settings.displayName}
          status={connection}
          onOpenSettings={openSettings}
        />
        <div className={`main-area__body main-area__body--${view}`}>
          {view === 'settings' ? (
            <SettingsView
              settings={settings}
              onBack={() => setPage('chat')}
              onSave={handleSaveSettings}
            />
          ) : view === 'chat' ? (
            <ChatView
              messages={messages}
              isGenerating={isGenerating}
              error={error}
              onRegenerate={handleRegenerate}
              onContinue={() => {
                void handleContinue()
              }}
            />
          ) : (
            <WelcomeView
              status={connection}
              onRetry={() => {
                void refreshConnection()
              }}
              onQuickPrompt={(prompt) => {
                void handleSend(prompt)
              }}
            />
          )}
        </div>
        {view === 'settings' ? null : (
          <div className="composer-dock">
            <Composer
              isGenerating={isGenerating}
              attachment={attachment}
              attachmentError={attachmentError}
              onSend={handleSend}
              onStop={() => {
                if (activeIdRef.current) {
                  streamsRef.current.get(activeIdRef.current)?.controller.abort()
                }
              }}
              onPickFile={() => {
                void handlePickFile()
              }}
              onRemoveAttachment={() => setAttachment(null)}
            />
          </div>
        )}
      </section>
    </div>
  )
}

export default App
