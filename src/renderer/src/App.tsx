import { useCallback, useEffect, useRef, useState } from 'react'
import Sidebar from './components/Sidebar'
import TopBar from './components/TopBar'
import WelcomeView from './components/WelcomeView'
import ChatView from './components/ChatView'
import Composer from './components/Composer'
import SettingsView from './pages/SettingsView'
import SetupView from './pages/SetupView'
import type { SetupPhase } from './pages/SetupView'
import { chatStream, checkOllamaConnection } from './services/ollama'
import type { OllamaMessage } from './services/ollama'
import { listConversations, removeConversation, saveConversation } from './services/storage'
import { loadSettings, persistSettings } from './services/settings'
import { pickTextFile } from './services/files'
import { ensureOllama } from './services/setup'
import { callMcpTool, listMcpTools } from './services/mcp'
import { DEFAULT_SETTINGS } from './types'
import type {
  ChatMessage,
  ConnectionStatus,
  Conversation,
  Settings,
  StoredAttachment,
  StoredMessage,
  StoredToolCall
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

/** 有工具时强调必须真的调用，失败或拒绝要如实说 */
const TOOL_GUIDE =
  '你是 AERO AI，一个跑在这台 Windows 电脑上的本地助手，已经接入了 MCP 工具。需要真实文件内容、目录列表或命令输出时，先调用对应工具拿到结果再回答；工具调用失败或被用户拒绝时，如实说明，不要编造结果。'

/** 没有工具时必须明说做不到，避免模型编造（描述性写法，模型不会复读） */
const NO_TOOL_GUIDE =
  '你是 AERO AI，一个跑在这台 Windows 电脑上的本地助手。这次对话没有接入任何工具，因此你无法读取文件、查看目录或运行命令。遇到这类请求时，坦白说明现在做不到，并提示用户去设置页开启 MCP 服务；不要猜测或编造文件列表与命令输出。'

/** 带附件时把文件名和全文拼进请求内容；界面气泡仍只显示用户输入的文字 */
function requestContent(message: ChatMessage): string {
  if (!message.attachment) return message.content
  const suffix = message.attachment.truncated ? '（原文超过 200KB，仅取前 200KB）' : ''
  const header = `【附件：${message.attachment.name}${suffix}】`
  const body = `${header}\n${message.attachment.content}\n\n${message.content}`
  return body.trim()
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
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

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
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [bootstrap])

  const handleNewChat = useCallback((): void => {
    abortRef.current?.abort()
    setActive(null)
    setMessages([])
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
    if (!active) setActive(conversation)

    const assistantId = createId('m')
    const assistantMessage: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      thinking: '',
      time: Date.now()
    }

    setError(null)
    setMessages([...history, assistantMessage])
    setIsGenerating(true)

    const controller = new AbortController()
    abortRef.current = controller

    const reply = { content: '', thinking: '' }
    const toolActivities: StoredToolCall[] = []
    let completed = false

    // 工具调用的界面状态：先插一条“运行中”，执行完再改成功/失败/已拒绝
    const pushTool = (activity: StoredToolCall): void => {
      toolActivities.push(activity)
      setMessages((previous) =>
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
      setMessages((previous) =>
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

      const chatMessages: OllamaMessage[] = history.map((message) => ({
        role: message.role,
        content: requestContent(message)
      }))

      // 工具可用性与提示词保持一致：没有工具时明确告诉模型做不到
      const systemPrompt = [
        settings.systemPrompt.trim(),
        tools.length > 0 ? TOOL_GUIDE : NO_TOOL_GUIDE
      ]
        .filter(Boolean)
        .join('\n\n')

      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        if (round === MAX_TOOL_ROUNDS) {
          reply.content += '\n\n（工具已经连续调用 6 次，先停在这里。可以继续追问。）'
          setMessages((previous) =>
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

        const toolCalls = await chatStream({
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
            reply.content += chunk
            setMessages((previous) =>
              previous.map((message) =>
                message.id === assistantId
                  ? { ...message, content: message.content + chunk }
                  : message
              )
            )
          },
          onThinking: (chunk) => {
            reply.thinking += chunk
            setMessages((previous) =>
              previous.map((message) =>
                message.id === assistantId
                  ? { ...message, thinking: message.thinking + chunk }
                  : message
              )
            )
          }
        })

        if (toolCalls.length === 0) break

        chatMessages.push({ role: 'assistant', content: '', tool_calls: toolCalls })

        for (const call of toolCalls) {
          const definition = mcpTools.find((tool) => tool.name === call.function.name)
          const args = parseToolArgs(call.function.arguments)
          const activity: StoredToolCall = {
            id: createId('t'),
            serverName: definition?.serverName ?? 'MCP',
            toolName: definition?.toolName ?? call.function.name,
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
      if (!controller.signal.aborted) {
        const detail = error instanceof Error ? error.message : ''
        setError(
          detail.startsWith('Ollama 请求失败')
            ? detail
            : '与 Ollama 的连接中断，请确认 Ollama 正在运行'
        )
        void refreshConnection()
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      setIsGenerating(false)

      // 中断或失败：保留已生成文字和工具记录并标注“已中断”；什么都没有就整条移除
      if (!completed) {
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
          setError('对话历史保存失败')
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
    abortRef.current?.abort()
    setPage('chat')
    setActive({
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt
    })
    setMessages(toChatMessages(conversation))
    setError(null)
  }

  const handleDeleteConversation = async (id: string): Promise<void> => {
    const list = await removeConversation(id)
    setConversations(list)
    if (active?.id === id) {
      abortRef.current?.abort()
      setActive(null)
      setMessages([])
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
    abortRef.current?.abort()
    setPage('settings')
  }

  // 首次设置完成：模型已在 Ollama 里，重新探活一次再进聊天
  const handleSetupReady = useCallback(async (): Promise<void> => {
    await refreshConnection()
    setBoot('ready')
  }, [refreshConnection])

  const view = page === 'settings' ? 'settings' : messages.length > 0 ? 'chat' : 'welcome'

  // 启动中 / 服务起不来 / 模型缺失：整窗显示启动页或首次设置页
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
      </div>
    )
  }

  return (
    <div className="app-shell">
      <Sidebar
        status={connection}
        conversations={conversations}
        activeId={active?.id ?? null}
        settingsActive={page === 'settings'}
        onNewChat={handleNewChat}
        onSelectConversation={handleSelectConversation}
        onDeleteConversation={(id) => {
          void handleDeleteConversation(id)
        }}
        onOpenSettings={openSettings}
      />
      <section className="main-area">
        <TopBar displayName={settings.displayName} />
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
            />
          ) : (
            <WelcomeView
              status={connection}
              onRetry={() => {
                void refreshConnection()
              }}
            />
          )}
        </div>
        {view === 'settings' ? null : (
          <Composer
            isGenerating={isGenerating}
            attachment={attachment}
            attachmentError={attachmentError}
            onSend={handleSend}
            onStop={() => abortRef.current?.abort()}
            onPickFile={() => {
              void handlePickFile()
            }}
            onRemoveAttachment={() => setAttachment(null)}
          />
        )}
      </section>
    </div>
  )
}

export default App
