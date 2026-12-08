import { useCallback, useEffect, useState } from 'react'
import type { McpPreset, McpServerConfig, McpServerStatus, McpTransportType } from '../types'
import { MCP_FILESYSTEM_PACKAGE } from '../types'
import { listMcpStatus, onMcpStatus, pickMcpDirectory, testMcpServer } from '../services/mcp'
import './McpSettings.css'

interface McpSettingsProps {
  servers: McpServerConfig[]
  confirmWrites: boolean
  onToggleConfirmWrites: (enabled: boolean) => void
  /** 用函数式更新，避免同一批里连续改两项时互相覆盖 */
  onChange: (updater: (servers: McpServerConfig[]) => McpServerConfig[]) => void
}

interface ServerForm {
  id: string | null
  name: string
  transport: McpTransportType
  command: string
  argsText: string
  envText: string
  url: string
  preset?: McpPreset
  allowedDirs?: string[]
}

const EMPTY_FORM: ServerForm = {
  id: null,
  name: '',
  transport: 'stdio',
  command: 'npx',
  argsText: '',
  envText: '',
  url: ''
}

function splitArgs(text: string): string[] {
  // 一行一个参数，保留带空格的路径
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

function parseEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const index = trimmed.indexOf('=')
    if (index <= 0) continue
    env[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim()
  }
  return env
}

function formatEnv(env: Record<string, string>): string {
  return Object.entries(env)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')
}

/** filesystem 预置的允许目录变了就同步启动参数，主进程按 allowedDirs 重新拼 */
function withDirs(server: McpServerConfig, dirs: string[]): McpServerConfig {
  return {
    ...server,
    allowedDirs: dirs,
    args: ['-y', MCP_FILESYSTEM_PACKAGE, ...dirs]
  }
}

function launchSummary(server: McpServerConfig): string {
  if (server.transport === 'http') return server.url
  const args =
    server.preset === 'filesystem'
      ? ['-y', MCP_FILESYSTEM_PACKAGE, ...(server.allowedDirs ?? [])]
      : server.args
  return [server.command, ...args].join(' ')
}

function toForm(server: McpServerConfig): ServerForm {
  return {
    id: server.id,
    name: server.name,
    transport: server.transport,
    command: server.command || 'npx',
    argsText: (server.preset === 'filesystem'
      ? ['-y', MCP_FILESYSTEM_PACKAGE, ...(server.allowedDirs ?? [])]
      : server.args
    ).join('\n'),
    envText: formatEnv(server.env),
    url: server.url,
    preset: server.preset,
    allowedDirs: server.allowedDirs
  }
}

function McpSettings({
  servers,
  confirmWrites,
  onToggleConfirmWrites,
  onChange
}: McpSettingsProps): React.JSX.Element {
  const [statuses, setStatuses] = useState<McpServerStatus[]>([])
  const [statusTick, setStatusTick] = useState(0)
  const [form, setForm] = useState<ServerForm | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string }>>({})
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)

  const refreshStatus = useCallback(async (): Promise<void> => {
    try {
      setStatuses(await listMcpStatus())
    } catch {
      setStatuses([])
    }
  }, [])

  // 挂载后查一次状态，之后主进程有变化就推过来
  useEffect(() => {
    const timer = window.setTimeout(() => void refreshStatus(), 0)
    const unsubscribe = onMcpStatus((next) => setStatuses(next))
    return () => {
      window.clearTimeout(timer)
      unsubscribe()
    }
  }, [refreshStatus, statusTick])

  function statusOf(id: string): McpServerStatus | undefined {
    return statuses.find((item) => item.id === id)
  }

  function updateServer(id: string, patch: Partial<McpServerConfig>): void {
    onChange((list) => list.map((server) => (server.id === id ? { ...server, ...patch } : server)))
    setResults((previous) => {
      const next = { ...previous }
      delete next[id]
      return next
    })
  }

  const handleAddDir = async (server: McpServerConfig): Promise<void> => {
    const dir = await pickMcpDirectory()
    if (!dir) return
    const dirs = server.allowedDirs ?? []
    if (!dirs.includes(dir)) updateServer(server.id, withDirs(server, [...dirs, dir]))
  }

  const handleRemoveDir = (server: McpServerConfig, dir: string): void => {
    const dirs = (server.allowedDirs ?? []).filter((item) => item !== dir)
    updateServer(server.id, withDirs(server, dirs))
  }

  const handleTest = async (server: McpServerConfig): Promise<void> => {
    setTestingId(server.id)
    try {
      const result = await testMcpServer(server)
      setResults((previous) => ({
        ...previous,
        [server.id]: {
          ok: result.ok,
          message: result.ok
            ? `连接成功，共 ${result.tools?.length ?? 0} 个工具：${(result.tools ?? [])
                .slice(0, 6)
                .join('、')}${(result.tools?.length ?? 0) > 6 ? '…' : ''}`
            : `连接失败：${result.error ?? '未知原因'}`
        }
      }))
    } catch {
      setResults((previous) => ({
        ...previous,
        [server.id]: { ok: false, message: '测试失败，请重试' }
      }))
    } finally {
      setTestingId(null)
      setStatusTick((value) => value + 1)
    }
  }

  const handleDelete = (id: string): void => {
    if (pendingDelete !== id) {
      setPendingDelete(id)
      return
    }
    onChange((list) => list.filter((server) => server.id !== id))
    setPendingDelete(null)
  }

  const openForm = (server?: McpServerConfig): void => {
    setForm(server ? toForm(server) : { ...EMPTY_FORM })
    setFormError(null)
  }

  const submitForm = (): void => {
    if (!form) return
    const name = form.name.trim()
    if (!name) {
      setFormError('请给这个服务起个名字')
      return
    }
    if (form.transport === 'stdio' && !form.command.trim()) {
      setFormError('请填写启动命令，例如 npx')
      return
    }
    if (form.transport === 'http' && !/^https?:\/\//i.test(form.url.trim())) {
      setFormError('网址要以 http:// 或 https:// 开头')
      return
    }

    const existing = form.id ? servers.find((server) => server.id === form.id) : undefined
    const next: McpServerConfig = {
      id: existing?.id ?? `mcp-${Date.now().toString(36)}`,
      name,
      transport: form.transport,
      enabled: existing?.enabled ?? true,
      command: form.transport === 'stdio' ? form.command.trim() : '',
      args: form.transport === 'stdio' ? splitArgs(form.argsText) : [],
      env: parseEnv(form.envText),
      url: form.transport === 'http' ? form.url.trim() : ''
    }
    if (existing?.preset) {
      next.preset = existing.preset
      if (existing.preset === 'filesystem') {
        // 如果用户编辑了参数里的目录，尝试同步回 allowedDirs；否则沿用原允许目录
        const pkgIdx = next.args.findIndex((arg) => arg.includes('server-filesystem'))
        const parsedDirs = pkgIdx >= 0 ? next.args.slice(pkgIdx + 1) : []
        next.allowedDirs = parsedDirs.length > 0 ? parsedDirs : (existing.allowedDirs ?? [])
      }
    }

    onChange((list) =>
      existing ? list.map((server) => (server.id === existing.id ? next : server)) : [...list, next]
    )
    setForm(null)
  }

  return (
    <div className="settings-panel">
      <div className="settings-panel__intro">
        <h2 className="settings-panel__title">MCP 工具服务</h2>
        <p className="settings-panel__desc">
          开启后模型可在对话中调用本机工具读写文件与执行命令，所有改动自动保存并同步连接。
        </p>
      </div>

      <div className="settings-card">
        <div className="settings__row">
          <div>
            <div className="settings__row-label">写操作前弹窗确认</div>
            <div className="settings__row-hint">
              关闭后写文件、删文件与运行命令将直接执行；开启时也可在弹窗里选「本次运行不再询问」
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={confirmWrites}
            aria-label="写操作前弹窗确认"
            className={`switch${confirmWrites ? ' switch--on' : ''}`}
            onClick={() => onToggleConfirmWrites(!confirmWrites)}
          >
            <span className="switch__knob" />
          </button>
        </div>
      </div>

      <div className="mcp">
        {servers.length === 0 ? (
          <p className="mcp__empty">还没有 MCP 服务，点下面的“添加服务”新建一个。</p>
        ) : null}

        {servers.map((server) => {
          const status = statusOf(server.id)
          const result = results[server.id]
          return (
            <div key={server.id} className={`mcp__row${server.enabled ? '' : ' mcp__row--off'}`}>
              <div className="mcp__row-head">
                <span className="mcp__name">{server.name}</span>
                <span className="mcp__badge">
                  {server.transport === 'http' ? 'Streamable HTTP' : '本地命令'}
                </span>
                {server.preset ? <span className="mcp__badge mcp__badge--preset">预置</span> : null}
                <button
                  type="button"
                  role="switch"
                  aria-checked={server.enabled}
                  aria-label={`启用 ${server.name}`}
                  className={`switch${server.enabled ? ' switch--on' : ''}`}
                  onClick={() => updateServer(server.id, { enabled: !server.enabled })}
                >
                  <span className="switch__knob" />
                </button>
              </div>

              <code className="mcp__cmd">{launchSummary(server)}</code>

              {server.preset === 'filesystem' ? (
                <div className="mcp__dirs">
                  <span className="mcp__dirs-label">允许目录</span>
                  {(server.allowedDirs ?? []).map((dir) => (
                    <span key={dir} className="mcp__dir">
                      {dir}
                      <button
                        type="button"
                        aria-label={`移除 ${dir}`}
                        onClick={() => handleRemoveDir(server, dir)}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    className="mcp__link"
                    onClick={() => void handleAddDir(server)}
                  >
                    添加目录
                  </button>
                </div>
              ) : null}

              <div className="mcp__row-foot">
                <span className={`mcp__state${status?.connected ? ' mcp__state--on' : ''}`}>
                  {server.enabled
                    ? status?.connected
                      ? `已连接 · ${status.toolCount} 个工具`
                      : status?.connecting
                        ? '连接中…'
                        : (status?.error ?? '未连接')
                    : '已关闭'}
                </span>
                <div className="mcp__row-actions">
                  <button
                    type="button"
                    className="mcp__action"
                    disabled={testingId === server.id}
                    onClick={() => void handleTest(server)}
                  >
                    {testingId === server.id ? '测试中…' : '测试连接'}
                  </button>
                  <button type="button" className="mcp__action" onClick={() => openForm(server)}>
                    编辑
                  </button>
                  <button
                    type="button"
                    className={`mcp__action${pendingDelete === server.id ? ' mcp__action--danger' : ''}`}
                    onClick={() => handleDelete(server.id)}
                  >
                    {pendingDelete === server.id ? '确认删除' : '删除'}
                  </button>
                </div>
              </div>

              {result ? (
                <p className={`mcp__result${result.ok ? '' : ' mcp__result--error'}`}>
                  {result.message}
                </p>
              ) : null}
            </div>
          )
        })}

        {form ? (
          <div className="mcp__form">
            <div className="mcp__field">
              <span className="mcp__label">名字</span>
              <input
                className="settings__input"
                type="text"
                placeholder="例如：文件系统"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </div>

            <div className="mcp__field">
              <span className="mcp__label">类型</span>
              <div className="segmented">
                <button
                  type="button"
                  className={`segmented__item${form.transport === 'stdio' ? ' segmented__item--active' : ''}`}
                  onClick={() => setForm({ ...form, transport: 'stdio' })}
                >
                  本地命令
                </button>
                <button
                  type="button"
                  className={`segmented__item${form.transport === 'http' ? ' segmented__item--active' : ''}`}
                  onClick={() => setForm({ ...form, transport: 'http' })}
                >
                  网址（HTTP）
                </button>
              </div>
            </div>

            {form.transport === 'stdio' ? (
              <>
                <div className="mcp__field">
                  <span className="mcp__label">启动命令</span>
                  <input
                    className="settings__input"
                    type="text"
                    placeholder="npx"
                    value={form.command}
                    onChange={(event) => setForm({ ...form, command: event.target.value })}
                  />
                </div>
                <div className="mcp__field mcp__field--stack">
                  <span className="mcp__label">参数（每行一个）</span>
                  <textarea
                    className="settings__textarea mcp__textarea"
                    rows={3}
                    placeholder={
                      '-y\n@modelcontextprotocol/server-filesystem@2.4.1\nC:\\Users\\YourName\\Desktop'
                    }
                    value={form.argsText}
                    onChange={(event) => setForm({ ...form, argsText: event.target.value })}
                  />
                </div>
              </>
            ) : (
              <div className="mcp__field mcp__field--stack">
                <span className="mcp__label">网址</span>
                <input
                  className="settings__input"
                  type="text"
                  placeholder="http://127.0.0.1:3001/mcp"
                  value={form.url}
                  onChange={(event) => setForm({ ...form, url: event.target.value })}
                />
              </div>
            )}

            <div className="mcp__field mcp__field--stack">
              <span className="mcp__label">环境变量（KEY=VALUE，每行一个）</span>
              <textarea
                className="settings__textarea mcp__textarea"
                rows={2}
                placeholder="API_KEY=..."
                value={form.envText}
                onChange={(event) => setForm({ ...form, envText: event.target.value })}
              />
            </div>

            {formError ? <p className="mcp__result mcp__result--error">{formError}</p> : null}

            <div className="mcp__form-actions">
              <button
                type="button"
                className="settings-btn settings-btn--primary"
                onClick={submitForm}
              >
                {form.id ? '保存修改' : '添加服务'}
              </button>
              <button type="button" className="settings-btn" onClick={() => setForm(null)}>
                取消
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="mcp__add" onClick={() => openForm()}>
            + 添加自定义 MCP 服务
          </button>
        )}
      </div>
    </div>
  )
}

export default McpSettings
