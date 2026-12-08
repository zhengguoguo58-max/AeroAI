import { useCallback, useEffect, useRef, useState } from 'react'
import { SETTINGS_LIMITS } from '../types'
import type {
  DataLocationInfo,
  MigrationOutcome,
  MigrationProgress,
  PickLocationOutcome
} from '../types'
import type { Settings, ThinkLevel } from '../types'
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

interface NumberFieldProps {
  label: string
  code: string
  min: number
  max: number
  step: number
  value: number
  hint?: string
  onChange: (value: number) => void
}

const THINK_LEVELS: ThinkLevel[] = ['low', 'medium', 'high']

function NumberField({
  label,
  code,
  min,
  max,
  step,
  value,
  hint,
  onChange
}: NumberFieldProps): React.JSX.Element {
  const clamp = (raw: number): number => Math.min(max, Math.max(min, raw))

  return (
    <div className="field">
      <div className="field__head">
        <span className="field__label">{label}</span>
        <code className="field__code">{code}</code>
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
        value={value}
        onChange={(event) => onChange(clamp(Number(event.target.value)))}
      />
      {hint ? <p className="field__hint">{hint}</p> : null}
    </div>
  )
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return '0 MB'
  if (bytes < 1024 ** 2) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

/** 数据存储位置：看当前路径与剩余空间 → 选新位置 → 显示要搬多少 → 确认后显示进度 */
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

  // 进设置页时查一次当前位置（放到下一个任务里跑，避免渲染期间连锁 setState）
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [refresh])

  // 进度由主进程推过来，迁移中不重渲染别的东西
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
  const busy = migrating

  return (
    <section className="settings__section">
      <h2 className="settings__section-title">数据存储位置</h2>
      <p className="settings__section-desc">
        聊天记录、设置和模型都放在这个目录下，默认在系统盘。改到别的盘以后，新的聊天记录与首次下载的模型都会存到新位置。
      </p>
      <div className="storage">
        <div className="storage__row">
          <span className="storage__label">当前位置</span>
          <code className="storage__value">{info?.currentDir ?? '读取中…'}</code>
        </div>
        <div className="storage__row">
          <span className="storage__label">剩余空间</span>
          <span className="storage__value">{info ? formatSize(info.freeBytes) : '读取中…'}</span>
        </div>
        <div className="storage__row">
          <span className="storage__label">已占用</span>
          <span className="storage__value">
            {info
              ? `聊天与设置 ${formatSize(info.dataBytes)} · 模型 ${formatSize(info.modelsBytes)}`
              : '读取中…'}
          </span>
        </div>
        <div className="storage__row">
          <span className="storage__label">模型目录</span>
          <code className="storage__value storage__value--muted">
            {info?.modelsDir ?? '读取中…'}
          </code>
        </div>
        <p className="storage__hint">
          {info?.isDefault === false
            ? `自定义位置：指向文件在 ${info.defaultDir} 里，删掉它就回到默认位置。`
            : '现在是出厂默认位置。'}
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
                  ? `${formatSize(progress.copiedBytes)} / ${formatSize(progress.totalBytes)}（${
                      progress.percent
                    }%）`
                  : ''}
              </span>
            </div>
            <p className="storage__hint">迁移期间请不要关闭软件，模型文件较大时会慢一些。</p>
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
                {`${formatSize(picked.totalBytes)}（聊天与设置 ${formatSize(
                  picked.dataBytes
                )}，模型 ${formatSize(picked.modelsBytes)}）`}
              </span>
            </div>
            {spaceShort ? (
              <p className="storage__warning">新位置剩余空间不足 8 GB，请换一个磁盘再开始迁移。</p>
            ) : (
              <p className="storage__hint">
                迁移前会先备份到旧位置，失败自动回滚，旧数据在确认成功前不会被删。
              </p>
            )}
            <div className="storage__actions">
              <button
                type="button"
                className="settings__save"
                disabled={spaceShort}
                onClick={() => {
                  void handleMigrate()
                }}
              >
                确认迁移
              </button>
              <button
                type="button"
                className="settings__back"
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
                  迁移前的备份留在 {outcome.backupDir}，确认数据都在之后可以删掉。
                </p>
              ) : null}
              {outcome.warning ? <p className="storage__warning">{outcome.warning}</p> : null}
              <div className="storage__actions">
                <button type="button" className="settings__save" onClick={restartApp}>
                  立即重启
                </button>
              </div>
            </div>
          ) : (
            <div className="storage__actions">
              <button
                type="button"
                className="settings__test"
                disabled={busy}
                onClick={() => void handlePick()}
              >
                更改
              </button>
            </div>
          )
        ) : null}
        {infoError ? <p className="settings__result settings__result--error">{infoError}</p> : null}
        {error ? <p className="settings__result settings__result--error">{error}</p> : null}
      </div>
    </section>
  )
}

function SettingsView({ settings, onBack, onSave }: SettingsViewProps): React.JSX.Element {
  const [draft, setDraft] = useState<Settings>(settings)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const savedTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current)
    }
  }, [])

  function update<K extends keyof Settings>(key: K, value: Settings[K]): void {
    setDraft((previous) => ({ ...previous, [key]: value }))
    setSaved(false)
    if (key === 'ollamaUrl' || key === 'model') setTestResult(null)
  }

  const handleSave = async (): Promise<void> => {
    setSaving(true)
    try {
      await onSave(draft)
      setSaved(true)
      if (savedTimer.current !== null) window.clearTimeout(savedTimer.current)
      savedTimer.current = window.setTimeout(() => setSaved(false), 2000)
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async (): Promise<void> => {
    setTesting(true)
    try {
      const status = await checkOllamaConnection(draft.ollamaUrl, draft.model)
      if (status === 'online') {
        setTestResult({ ok: true, message: '连接成功，模型可用' })
      } else if (status === 'model-missing') {
        setTestResult({ ok: false, message: '连接成功，但未找到 qwen-heretic' })
      } else {
        setTestResult({ ok: false, message: '连接失败，请检查地址或确认 Ollama 已启动' })
      }
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="settings">
      <header className="settings__header">
        <button type="button" className="settings__back" onClick={onBack}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M14.5 6l-6 6 6 6" />
          </svg>
          返回
        </button>
        <h1 className="settings__title">设置</h1>
        <button
          type="button"
          className="settings__save"
          disabled={saving}
          onClick={() => {
            void handleSave()
          }}
        >
          {saved ? '已保存' : saving ? '保存中…' : '保存'}
        </button>
      </header>

      <section className="settings__section">
        <h2 className="settings__section-title">模型参数</h2>
        <p className="settings__section-desc">
          参数随请求发出，保存后下一句就生效，不用重建模型、不用重启 Ollama。
        </p>

        <NumberField
          label="温度"
          code="temperature"
          min={SETTINGS_LIMITS.temperature.min}
          max={SETTINGS_LIMITS.temperature.max}
          step={0.1}
          value={draft.temperature}
          hint="越大回答越发散，越小越稳重"
          onChange={(value) => update('temperature', value)}
        />
        <NumberField
          label="候选范围"
          code="top_p"
          min={SETTINGS_LIMITS.top_p.min}
          max={SETTINGS_LIMITS.top_p.max}
          step={0.05}
          value={draft.top_p}
          hint="候选词的取舍范围，一般不用动"
          onChange={(value) => update('top_p', value)}
        />
        <NumberField
          label="候选数量"
          code="top_k"
          min={SETTINGS_LIMITS.top_k.min}
          max={SETTINGS_LIMITS.top_k.max}
          step={1}
          value={draft.top_k}
          hint="每步只看前几个候选词，一般不用动"
          onChange={(value) => update('top_k', value)}
        />
        <NumberField
          label="上下文长度"
          code="num_ctx"
          min={SETTINGS_LIMITS.num_ctx.min}
          max={SETTINGS_LIMITS.num_ctx.max}
          step={256}
          value={draft.num_ctx}
          hint="笔记本 4060 8GB 不要超过 12288，越大越吃显存"
          onChange={(value) => update('num_ctx', value)}
        />
      </section>

      <section className="settings__section">
        <h2 className="settings__section-title">思考过程</h2>
        <div className="settings__row">
          <div>
            <div className="settings__row-label">开启思考</div>
            <div className="settings__row-hint">默认关闭，日常聊天更快；难题再打开</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draft.think}
            aria-label="开启思考"
            className={`switch${draft.think ? ' switch--on' : ''}`}
            onClick={() => update('think', !draft.think)}
          >
            <span className="switch__knob" />
          </button>
        </div>
        <div className="settings__row">
          <div>
            <div className="settings__row-label">思考强度</div>
            <div className="settings__row-hint">只在开启思考时生效</div>
          </div>
          <div className="segmented">
            {THINK_LEVELS.map((level) => (
              <button
                key={level}
                type="button"
                className={`segmented__item${draft.thinkLevel === level ? ' segmented__item--active' : ''}`}
                disabled={!draft.think}
                onClick={() => update('thinkLevel', level)}
              >
                {level}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="settings__section">
        <h2 className="settings__section-title">系统提示词</h2>
        <p className="settings__section-desc">
          每次请求都会作为 system 消息放在最前面，留空则不加。
        </p>
        <textarea
          className="settings__textarea"
          rows={4}
          placeholder="例如：你是一个简洁、直接的中文助手。"
          value={draft.systemPrompt}
          onChange={(event) => update('systemPrompt', event.target.value)}
        />
      </section>

      <section className="settings__section">
        <h2 className="settings__section-title">Ollama 连接</h2>
        <div className="settings__row settings__row--stack">
          <div>
            <div className="settings__row-label">地址</div>
            <div className="settings__row-hint">只连本机，聊天内容不出这台电脑</div>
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
              className="settings__test"
              disabled={testing}
              onClick={() => {
                void handleTest()
              }}
            >
              {testing ? '检测中…' : '测试连接'}
            </button>
          </div>
        </div>
        {testResult ? (
          <p className={`settings__result${testResult.ok ? '' : ' settings__result--error'}`}>
            {testResult.message}
          </p>
        ) : null}
      </section>

      <McpSettings
        servers={draft.mcpServers}
        onChange={(updater) => {
          setDraft((previous) => ({ ...previous, mcpServers: updater(previous.mcpServers) }))
          setSaved(false)
        }}
      />

      <StorageSection />
    </div>
  )
}

export default SettingsView
