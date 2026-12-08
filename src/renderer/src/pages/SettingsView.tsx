import { useCallback, useEffect, useRef, useState } from 'react'
import { SETTINGS_LIMITS } from '../types'
import type {
  DataLocationInfo,
  HardwareProfile,
  MigrationOutcome,
  MigrationProgress,
  PickLocationOutcome,
  Settings,
  ThinkLevel
} from '../types'
import { checkOllamaConnection } from '../services/ollama'
import McpSettings from '../components/McpSettings'
import {
  loadDataLocationInfo,
  migrateDataLocation,
  onMigrateProgress,
  pickDataLocation,
  restartApp
} from '../services/data-location'
import './SettingsView.css'

interface SettingsViewProps {
  settings: Settings
  onBack: () => void
  onSave: (settings: Settings) => Promise<void>
}

type SettingsTab = 'model' | 'mcp' | 'service' | 'storage'

interface NumberFieldProps {
  label: string
  code: string
  min: number
  max: number
  step: number
  value: number
  hint?: string
  actionLabel?: string
  onAction?: () => void
  onChange: (value: number) => void
}

const THINK_LEVELS: Array<{ value: ThinkLevel; label: string }> = [
  { value: 'low', label: '轻度' },
  { value: 'medium', label: '标准' },
  { value: 'high', label: '深度' }
]

function NumberField({
  label,
  code,
  min,
  max,
  step,
  value,
  hint,
  actionLabel,
  onAction,
  onChange
}: NumberFieldProps): React.JSX.Element {
  const clamp = (raw: number): number => Math.min(max, Math.max(min, raw))

  return (
    <div className="param-card">
      <div className="param-card__head">
        <div className="param-card__title">
          <span className="param-card__label">{label}</span>
          <code className="param-card__code">{code}</code>
        </div>
        <input
          className="field__number"
          type="number"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(event) => {
            const next = Number(event.target.value)
            if (!Number.isNaN(next)) onChange(clamp(next))
          }}
        />
      </div>
      <input
        className="field__range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        onChange={(event) => onChange(clamp(Number(event.target.value)))}
      />
      {hint || (actionLabel && onAction) ? (
        <div className="param-card__foot">
          {hint ? <p className="param-card__hint">{hint}</p> : <span />}
          {actionLabel && onAction ? (
            <button type="button" className="param-card__action" onClick={onAction}>
              {actionLabel}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return '0 MB'
  if (bytes < 1024 ** 2) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** 数据存储位置 */
function StorageSection(): React.JSX.Element {
  const [info, setInfo] = useState<DataLocationInfo | null>(null)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [picked, setPicked] = useState<PickLocationOutcome | null>(null)
  const [progress, setProgress] = useState<MigrationProgress | null>(null)
  const [migrating, setMigrating] = useState(false)
  const [outcome, setOutcome] = useState<MigrationOutcome | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setInfo(await loadDataLocationInfo())
      setInfoError(null)
    } catch {
      setInfoError('读取存储位置失败，请重试')
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  useEffect(() => onMigrateProgress((value) => setProgress(value)), [])

  const handlePick = async (): Promise<void> => {
    setError(null)
    setOutcome(null)
    setProgress(null)
    try {
      const result = await pickDataLocation()
      if (result.error) {
        setPicked(null)
        setError(result.error)
        return
      }
      setPicked(result.dir ? result : null)
    } catch {
      setPicked(null)
      setError('打开文件夹选择框失败，请重试')
    }
  }

  const handleMigrate = async (): Promise<void> => {
    if (!picked?.dir) return
    setMigrating(true)
    setError(null)
    setProgress(null)
    try {
      const result = await migrateDataLocation(picked.dir)
      setOutcome(result)
      if (!result.ok) setError(result.error ?? '迁移失败，请重试')
      setPicked(null)
      await refresh()
    } catch {
      setError('迁移失败，请重试')
    } finally {
      setMigrating(false)
    }
  }

  const spaceShort = picked !== null && picked.freeBytes < picked.requiredBytes

  return (
    <div className="settings-panel">
      <div className="settings-panel__intro">
        <h2 className="settings-panel__title">数据与存储</h2>
        <p className="settings-panel__desc">
          聊天记录、配置与本地模型都存放在同一个目录下，可随时迁移至其他磁盘。
        </p>
      </div>

      <div className="storage-metrics">
        <div className="storage-metric">
          <span className="storage-metric__label">当前磁盘剩余空间</span>
          <span className="storage-metric__value">
            {info ? formatSize(info.freeBytes) : '读取中…'}
          </span>
        </div>
        <div className="storage-metric">
          <span className="storage-metric__label">模型与数据占用</span>
          <span className="storage-metric__value">
            {info ? formatSize(info.dataBytes + info.modelsBytes) : '读取中…'}
          </span>
          {info ? (
            <span className="storage-metric__sub">
              聊天与设置 {formatSize(info.dataBytes)} · 模型 {formatSize(info.modelsBytes)}
            </span>
          ) : null}
        </div>
      </div>

      <div className="settings-card">
        <div className="storage__row">
          <span className="storage__label">当前位置</span>
          <code className="storage__value">{info?.currentDir ?? '读取中…'}</code>
        </div>
        <div className="storage__row">
          <span className="storage__label">模型目录</span>
          <code className="storage__value storage__value--muted">
            {info?.modelsDir ?? '读取中…'}
          </code>
        </div>
        <p className="storage__hint">
          {info?.isDefault === false
            ? `自定义位置：指向文件保存在 ${info.defaultDir}，删除该指向文件即可恢复默认位置。`
            : '当前使用出厂默认位置。'}
        </p>

        {migrating ? (
          <div className="storage__progress">
            <div className="storage__progress-track">
              <div
                className={`storage__progress-bar${progress ? '' : ' storage__progress-bar--pulse'}`}
                style={progress ? { width: `${progress.percent}%` } : undefined}
              />
            </div>
            <div className="storage__progress-info">
              <span>{progress?.label ?? '正在准备迁移…'}</span>
              <span>
                {progress
                  ? `${formatSize(progress.copiedBytes)} / ${formatSize(progress.totalBytes)}（${progress.percent}%）`
                  : ''}
              </span>
            </div>
            <p className="storage__hint">迁移期间请不要关闭软件，模型文件较大时会稍慢。</p>
          </div>
        ) : null}

        {!migrating && picked ? (
          <div className="storage__confirm">
            <div className="storage__row">
              <span className="storage__label">新位置</span>
              <code className="storage__value">{picked.dir}</code>
            </div>
            <div className="storage__row">
              <span className="storage__label">剩余空间</span>
              <span className="storage__value">{formatSize(picked.freeBytes)}</span>
            </div>
            <div className="storage__row">
              <span className="storage__label">需要迁移</span>
              <span className="storage__value">
                {`${formatSize(picked.totalBytes)}（聊天与设置 ${formatSize(picked.dataBytes)}，模型 ${formatSize(picked.modelsBytes)}）`}
              </span>
            </div>
            {spaceShort ? (
              <p className="storage__warning">新位置剩余空间不足 8 GB，请换一个磁盘再开始迁移。</p>
            ) : (
              <p className="storage__hint">
                迁移前会先备份到旧位置，失败自动回滚，确认成功前不会删除旧数据。
              </p>
            )}
            <div className="storage__actions">
              <button
                type="button"
                className="settings-btn settings-btn--primary"
                disabled={spaceShort}
                onClick={() => {
                  void handleMigrate()
                }}
              >
                确认迁移
              </button>
              <button
                type="button"
                className="settings-btn"
                onClick={() => {
                  setPicked(null)
                  setError(null)
                }}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}

        {!migrating && !picked ? (
          outcome?.ok ? (
            <div className="storage__result">
              <p className="storage__result-text">
                已迁移到 <code>{outcome.newDir}</code>，重启应用后完全生效。
              </p>
              {outcome.backupDir ? (
                <p className="storage__hint">
                  迁移前备份保留在 {outcome.backupDir}，确认无误后可手动清理。
                </p>
              ) : null}
              {outcome.warning ? <p className="storage__warning">{outcome.warning}</p> : null}
              <div className="storage__actions">
                <button
                  type="button"
                  className="settings-btn settings-btn--primary"
                  onClick={restartApp}
                >
                  立即重启
                </button>
              </div>
            </div>
          ) : (
            <div className="storage__actions">
              <button
                type="button"
                className="settings-btn"
                disabled={migrating}
                onClick={() => void handlePick()}
              >
                更改存储位置
              </button>
            </div>
          )
        ) : null}

        {infoError ? <p className="settings__result settings__result--error">{infoError}</p> : null}
        {error ? <p className="settings__result settings__result--error">{error}</p> : null}
      </div>
    </div>
  )
}

function SettingsView({ settings, onBack, onSave }: SettingsViewProps): React.JSX.Element {
  const [tab, setTab] = useState<SettingsTab>('model')
  const [draft, setDraft] = useState<Settings>(settings)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [hardware, setHardware] = useState<HardwareProfile | null>(null)

  useEffect(() => {
    let cancelled = false
    void window.api.system
      .hardware()
      .then((profile) => {
        if (!cancelled) setHardware(profile)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const draftRef = useRef<Settings>(settings)
  const dirtyRef = useRef(false)
  const debounceTimer = useRef<number | null>(null)
  const savedTimer = useRef<number | null>(null)
  const onSaveRef = useRef(onSave)

  useEffect(() => {
    onSaveRef.current = onSave
  }, [onSave])

  const commitSave = useCallback(async (target: Settings): Promise<void> => {
    if (debounceTimer.current !== null) {
      window.clearTimeout(debounceTimer.current)
      debounceTimer.current = null
    }
    dirtyRef.current = false
    setSaving(true)
    setSaveError(null)
    try {
      await onSaveRef.current(target)
      setSaved(true)
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current)
      savedTimer.current = window.setTimeout(() => setSaved(false), 2200)
    } catch {
      dirtyRef.current = true
      setSaveError('保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }, [])

  const scheduleAutoSave = useCallback(
    (next: Settings): void => {
      draftRef.current = next
      dirtyRef.current = true
      setSaved(false)
      setSaveError(null)
      if (debounceTimer.current !== null) window.clearTimeout(debounceTimer.current)
      debounceTimer.current = window.setTimeout(() => {
        void commitSave(draftRef.current)
      }, 350)
    },
    [commitSave]
  )

  useEffect(() => {
    return () => {
      if (debounceTimer.current !== null) window.clearTimeout(debounceTimer.current)
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current)
      if (dirtyRef.current) {
        dirtyRef.current = false
        void onSaveRef.current(draftRef.current)
      }
    }
  }, [])

  function update<K extends keyof Settings>(key: K, value: Settings[K]): void {
    setDraft((previous) => {
      const next = { ...previous, [key]: value }
      scheduleAutoSave(next)
      return next
    })
    if (key === 'ollamaUrl' || key === 'model') setTestResult(null)
  }

  const handleBack = async (): Promise<void> => {
    if (dirtyRef.current) {
      await commitSave(draftRef.current)
    }
    onBack()
  }

  const handleTest = async (): Promise<void> => {
    setTesting(true)
    try {
      const status = await checkOllamaConnection(draft.ollamaUrl, draft.model)
      if (status === 'online') {
        setTestResult({ ok: true, message: '连接成功，本地模型可用' })
      } else if (status === 'model-missing') {
        setTestResult({ ok: false, message: '连接成功，但未找到 Aero 1 Illusion' })
      } else {
        setTestResult({ ok: false, message: '连接失败，请检查地址或确认 Ollama 已启动' })
      }
    } finally {
      setTesting(false)
    }
  }

  const enabledMcpCount = draft.mcpServers.filter((server) => server.enabled).length

  return (
    <div className="settings">
      <div className="settings__container">
        <header className="settings__header">
          <button
            type="button"
            className="settings__back"
            onClick={() => {
              void handleBack()
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M15 6l-6 6 6 6" />
            </svg>
            返回对话
          </button>

          <h1 className="settings__title">设置</h1>

          <div className="settings__save-status" aria-live="polite">
            {saveError ? (
              <span className="settings__pill settings__pill--error">{saveError}</span>
            ) : saving ? (
              <span className="settings__pill">保存中…</span>
            ) : saved ? (
              <span className="settings__pill settings__pill--ok">
                <span className="settings__pill-dot" />
                已自动保存
              </span>
            ) : (
              <span className="settings__pill settings__pill--muted">修改自动保存</span>
            )}
          </div>
        </header>

        <nav className="settings__tabs" aria-label="设置分类">
          <button
            type="button"
            className={`settings__tab${tab === 'model' ? ' settings__tab--active' : ''}`}
            onClick={() => setTab('model')}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 3v3M12 18v3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M3 12h3M18 12h3M4.93 19.07l2.12-2.12M16.95 7.05l2.12-2.12" />
            </svg>
            模型与对话
          </button>

          <button
            type="button"
            className={`settings__tab${tab === 'mcp' ? ' settings__tab--active' : ''}`}
            onClick={() => setTab('mcp')}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
            </svg>
            MCP 工具
            {enabledMcpCount > 0 ? (
              <span className="settings__tab-badge">{enabledMcpCount}</span>
            ) : null}
          </button>

          <button
            type="button"
            className={`settings__tab${tab === 'service' ? ' settings__tab--active' : ''}`}
            onClick={() => setTab('service')}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="4" width="18" height="6" rx="2" />
              <rect x="3" y="14" width="18" height="6" rx="2" />
              <path d="M7 7h.01M7 17h.01" />
            </svg>
            本地服务
          </button>

          <button
            type="button"
            className={`settings__tab${tab === 'storage' ? ' settings__tab--active' : ''}`}
            onClick={() => setTab('storage')}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 6a2 2 0 0 1 2-2h4.6a2 2 0 0 1 1.4.6l1.4 1.4a2 2 0 0 0 1.4.6H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6Z" />
            </svg>
            数据与存储
          </button>
        </nav>

        <div className="settings__content">
          {tab === 'model' ? (
            <div className="settings-panel">
              <div className="settings-panel__intro">
                <h2 className="settings-panel__title">思考与回复风格</h2>
                <p className="settings-panel__desc">
                  调整思考模式、自定义系统提示词与采样参数，改动后下一条消息立即生效。
                </p>
              </div>

              <div className="settings-card">
                <div className="settings__row">
                  <div>
                    <div className="settings__row-label">开启思考模式</div>
                    <div className="settings__row-hint">
                      默认关闭以获得更快响应；处理复杂推理或编程难题时建议开启
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.think}
                    aria-label="开启思考模式"
                    className={`switch${draft.think ? ' switch--on' : ''}`}
                    onClick={() => update('think', !draft.think)}
                  >
                    <span className="switch__knob" />
                  </button>
                </div>

                <div className="settings__divider" />

                <div className="settings__row">
                  <div>
                    <div className="settings__row-label">思考强度</div>
                    <div className="settings__row-hint">仅在开启思考模式时生效</div>
                  </div>
                  <div className="segmented">
                    {THINK_LEVELS.map((level) => (
                      <button
                        key={level.value}
                        type="button"
                        className={`segmented__item${draft.thinkLevel === level.value ? ' segmented__item--active' : ''}`}
                        disabled={!draft.think}
                        onClick={() => update('thinkLevel', level.value)}
                      >
                        {level.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="settings-card">
                <div className="settings-card__head">
                  <div>
                    <div className="settings__row-label">自定义系统提示词</div>
                    <div className="settings__row-hint">
                      留空则使用 AERO AI 出厂默认身份指令；填写后将优先使用你的指令
                    </div>
                  </div>
                </div>
                <textarea
                  className="settings__textarea"
                  rows={4}
                  placeholder="留空即使用默认设定。例如：请用简洁、直接的中文回答，代码优先使用 TypeScript。"
                  value={draft.systemPrompt}
                  onChange={(event) => update('systemPrompt', event.target.value)}
                />
              </div>

              <div className="settings-panel__subhead">高级采样参数</div>
              <div className="param-grid">
                <NumberField
                  label="温度"
                  code="temperature"
                  min={SETTINGS_LIMITS.temperature.min}
                  max={SETTINGS_LIMITS.temperature.max}
                  step={0.1}
                  value={draft.temperature}
                  hint="越大越发散，越小越稳重严谨"
                  onChange={(value) => update('temperature', value)}
                />
                <NumberField
                  label="候选范围"
                  code="top_p"
                  min={SETTINGS_LIMITS.top_p.min}
                  max={SETTINGS_LIMITS.top_p.max}
                  step={0.05}
                  value={draft.top_p}
                  hint="核采样阈值，一般保持默认即可"
                  onChange={(value) => update('top_p', value)}
                />
                <NumberField
                  label="候选数量"
                  code="top_k"
                  min={SETTINGS_LIMITS.top_k.min}
                  max={SETTINGS_LIMITS.top_k.max}
                  step={1}
                  value={draft.top_k}
                  hint="每步采样的候选词上限"
                  onChange={(value) => update('top_k', value)}
                />
                <NumberField
                  label="上下文长度"
                  code="num_ctx"
                  min={SETTINGS_LIMITS.num_ctx.min}
                  max={hardware?.maxCtx ?? 12288}
                  step={256}
                  value={draft.num_ctx}
                  hint={hardware ? hardware.summary : '正在检测当前显卡与内存上限…'}
                  actionLabel={
                    hardware && draft.num_ctx !== hardware.recommendedCtx
                      ? `按本机推荐 (${hardware.recommendedCtx})`
                      : undefined
                  }
                  onAction={hardware ? () => update('num_ctx', hardware.recommendedCtx) : undefined}
                  onChange={(value) => update('num_ctx', value)}
                />
              </div>
            </div>
          ) : null}

          {tab === 'mcp' ? (
            <McpSettings
              servers={draft.mcpServers}
              confirmWrites={draft.mcpConfirmWrites}
              onToggleConfirmWrites={(enabled) => update('mcpConfirmWrites', enabled)}
              onChange={(updater) => {
                setDraft((previous) => {
                  const next = { ...previous, mcpServers: updater(previous.mcpServers) }
                  scheduleAutoSave(next)
                  return next
                })
              }}
            />
          ) : null}

          {tab === 'service' ? (
            <div className="settings-panel">
              <div className="settings-panel__intro">
                <h2 className="settings-panel__title">本地推理服务</h2>
                <p className="settings-panel__desc">
                  AERO AI 通过本机 Ollama 运行 Aero 1 Illusion 模型，所有推理均离线完成。
                </p>
              </div>

              <div className="settings-card">
                <div className="settings-card__head">
                  <div>
                    <div className="settings__row-label">Ollama 服务地址</div>
                    <div className="settings__row-hint">默认 127.0.0.1:11434，数据绝不离开本机</div>
                  </div>
                </div>
                <div className="settings__url">
                  <input
                    className="settings__input"
                    type="text"
                    value={draft.ollamaUrl}
                    onChange={(event) => update('ollamaUrl', event.target.value)}
                  />
                  <button
                    type="button"
                    className="settings-btn"
                    disabled={testing}
                    onClick={() => {
                      void handleTest()
                    }}
                  >
                    {testing ? '检测中…' : '测试连接'}
                  </button>
                </div>
                {testResult ? (
                  <p
                    className={`settings__result${testResult.ok ? ' settings__result--ok' : ' settings__result--error'}`}
                  >
                    {testResult.message}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          {tab === 'storage' ? <StorageSection /> : null}
        </div>
      </div>
    </div>
  )
}

export default SettingsView
