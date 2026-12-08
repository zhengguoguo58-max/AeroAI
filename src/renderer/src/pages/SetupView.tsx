import { useCallback, useEffect, useState } from 'react'
import Logo from '../components/Logo'
import {
  cancelModelDownload,
  createModelFromGguf,
  downloadModelFile,
  loadSetupInfo,
  onCreateProgress,
  onDownloadProgress,
  pickGgufFile
} from '../services/setup'
import type { CreateProgress, DownloadProgress, PickedGguf, SetupInfo } from '../types'
import './SetupView.css'

export type SetupPhase = 'starting' | 'setup' | 'failed'

interface SetupViewProps {
  phase: SetupPhase
  /** 服务启动失败的原因 */
  error: string | null
  onReady: () => void
  onRetry: () => void
}

type Stage = 'idle' | 'downloading' | 'creating'

function formatGB(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1)
}

function formatMB(bytes: number): string {
  return (bytes / 1024 ** 2).toFixed(1)
}

/** 首次设置：模型缺失时才出现，模型就绪后直接进聊天 */
function SetupView({ phase, error, onReady, onRetry }: SetupViewProps): React.JSX.Element {
  const [info, setInfo] = useState<SetupInfo | null>(null)
  const [stage, setStage] = useState<Stage>('idle')
  const [download, setDownload] = useState<DownloadProgress | null>(null)
  const [creating, setCreating] = useState<CreateProgress | null>(null)
  const [localFile, setLocalFile] = useState<PickedGguf | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const refreshInfo = useCallback(async (): Promise<void> => {
    try {
      setInfo(await loadSetupInfo())
    } catch {
      setMessage('读取磁盘信息失败，请重试')
    }
  }, [])

  // 进入首次设置时查一次磁盘余量与模型状态
  useEffect(() => {
    if (phase !== 'setup') return
    let active = true
    loadSetupInfo()
      .then((value) => {
        if (active) setInfo(value)
      })
      .catch(() => {
        if (active) setMessage('读取磁盘信息失败，请重试')
      })
    return () => {
      active = false
    }
  }, [phase])

  // 下载与建模的进度都由主进程推过来
  useEffect(() => {
    const offDownload = onDownloadProgress((progress) => setDownload(progress))
    const offCreate = onCreateProgress((progress) => setCreating(progress))
    return () => {
      offDownload()
      offCreate()
    }
  }, [])

  const runCreate = async (ggufPath: string): Promise<void> => {
    setStage('creating')
    setCreating({ status: '正在读取模型文件…' })
    setMessage(null)
    const outcome = await createModelFromGguf(ggufPath)
    if (!outcome.ok) {
      setStage('idle')
      setMessage(outcome.error ?? '创建模型失败，请重试')
      return
    }
    setCreating({ status: '模型创建完成', percent: 100 })
    setStage('idle')
    onReady()
  }

  const handleDownload = async (): Promise<void> => {
    setMessage(null)
    setDownload({ receivedBytes: 0, totalBytes: 0, bytesPerSecond: 0 })
    setStage('downloading')
    const outcome = await downloadModelFile()
    if (outcome.cancelled) {
      setStage('idle')
      setDownload(null)
      setMessage('下载已取消')
      return
    }
    if (!outcome.ok || !outcome.path) {
      setStage('idle')
      setDownload(null)
      setMessage(outcome.error ?? '下载失败，请重试')
      void refreshInfo()
      return
    }
    await runCreate(outcome.path)
  }

  const handlePickLocal = async (): Promise<void> => {
    const outcome = await pickGgufFile()
    if (outcome.error) {
      setMessage(outcome.error)
      return
    }
    if (!outcome.file) return
    if (!/\.gguf$/i.test(outcome.file.name)) {
      setMessage('请选择 .gguf 格式的模型文件')
      return
    }
    setMessage(null)
    setLocalFile(outcome.file)
  }

  const spaceShort = info !== null && info.freeBytes < info.requiredBytes
  const busy = stage !== 'idle'
  const downloadPercent =
    download && download.totalBytes > 0
      ? Math.min(100, (download.receivedBytes / download.totalBytes) * 100)
      : 0
  const createPercent = creating?.percent ?? 0

  return (
    <div className="setup">
      <div className="setup__card">
        <div className="setup__brand">
          <Logo size={44} />
          <div className="setup__brand-text">
            <span className="setup__brand-name">AERO AI</span>
            <span className="setup__brand-sub">Local · Private</span>
          </div>
        </div>

        {phase === 'starting' ? (
          <div className="setup__body">
            <h1 className="setup__title">正在启动本地模型服务…</h1>
            <p className="setup__desc">
              先检查 127.0.0.1:11434 能不能通。没通的话会自动拉起安装包自带的
              Ollama，第一次一般几秒就好。
            </p>
            <div className="setup__progress">
              <div className="setup__progress-bar setup__progress-bar--pulse" />
            </div>
          </div>
        ) : phase === 'failed' ? (
          <div className="setup__body">
            <h1 className="setup__title">本地模型服务没有启动</h1>
            <p className="setup__error">{error ?? '未知原因'}</p>
            <p className="setup__desc">
              可以重试一次；如果一直失败，检查是否有程序占用了 11434 端口。
            </p>
            <div className="setup__actions">
              <button type="button" className="setup__primary" onClick={onRetry}>
                重试
              </button>
            </div>
          </div>
        ) : (
          <div className="setup__body">
            <h1 className="setup__title">首次使用，先准备模型</h1>
            <p className="setup__desc">
              AERO AI 用本机的 Ollama 运行 Aero 1 Illusion 模型。模型文件约 6.83
              GB，只需准备一次，之后每次打开直接进聊天。
            </p>

            <div className="setup__meta">
              <div className="setup__meta-row">
                <span className="setup__meta-label">保存位置</span>
                <code className="setup__meta-value">{info?.downloadDir ?? '检测中…'}</code>
              </div>
              <div className="setup__meta-row">
                <span className="setup__meta-label">模型目录</span>
                <code className="setup__meta-value">{info?.modelsDir ?? '检测中…'}</code>
              </div>
              <div className="setup__meta-row">
                <span className="setup__meta-label">磁盘剩余</span>
                <span
                  className={`setup__meta-value${spaceShort ? ' setup__meta-value--danger' : ''}`}
                >
                  {info ? `${formatGB(info.freeBytes)} GB` : '检测中…'}
                </span>
              </div>
            </div>

            {info?.legacyModelsDir ? (
              <p className="setup__desc">
                检测到旧版本用过的模型仓库：{info.legacyModelsDir}
                。AERO AI
                现在把模型放在上面的“模型目录”里（跟着设置页的数据存储位置走），旧仓库不会被改动；不想重新下载的话，用下面“选择本机已有的
                GGUF 文件”。
              </p>
            ) : null}

            {spaceShort ? (
              <p className="setup__error">
                磁盘剩余空间不足 8 GB，先清理一下再开始下载（模型文件 6.83
                GB，建模型时还要再占一份）。
              </p>
            ) : null}

            {stage === 'downloading' ? (
              <div className="setup__progress-block">
                <div className="setup__progress">
                  <div
                    className={`setup__progress-bar${downloadPercent > 0 ? '' : ' setup__progress-bar--pulse'}`}
                    style={downloadPercent > 0 ? { width: `${downloadPercent}%` } : undefined}
                  />
                </div>
                <div className="setup__progress-info">
                  <span>
                    {download && download.totalBytes > 0
                      ? `${formatGB(download.receivedBytes)} / ${formatGB(download.totalBytes)} GB（${downloadPercent.toFixed(0)}%）`
                      : `${formatGB(download?.receivedBytes ?? 0)} GB`}
                  </span>
                  <span>{formatMB(download?.bytesPerSecond ?? 0)} MB/s</span>
                </div>
                <div className="setup__actions">
                  <button type="button" className="setup__secondary" onClick={cancelModelDownload}>
                    取消下载
                  </button>
                </div>
              </div>
            ) : stage === 'creating' ? (
              <div className="setup__progress-block">
                <div className="setup__progress">
                  <div
                    className={`setup__progress-bar${createPercent > 0 ? '' : ' setup__progress-bar--pulse'}`}
                    style={createPercent > 0 ? { width: `${createPercent}%` } : undefined}
                  />
                </div>
                <div className="setup__progress-info">
                  <span>{creating?.status ?? '正在创建模型…'}</span>
                </div>
                <p className="setup__desc">正在把模型写入 Ollama，这期间请不要关闭软件。</p>
              </div>
            ) : (
              <div className="setup__actions setup__actions--column">
                {localFile ? (
                  <div className="setup__file">
                    <span className="setup__file-name" title={localFile.path}>
                      {localFile.name}
                    </span>
                    <span className="setup__file-size">{formatGB(localFile.size)} GB</span>
                  </div>
                ) : null}
                <button
                  type="button"
                  className="setup__primary"
                  disabled={localFile ? false : busy || spaceShort || info === null}
                  onClick={() => {
                    if (localFile) {
                      void runCreate(localFile.path)
                    } else {
                      void handleDownload()
                    }
                  }}
                >
                  {localFile ? '用这个文件创建模型' : '下载并安装（6.83 GB）'}
                </button>
                <button
                  type="button"
                  className="setup__secondary"
                  disabled={busy}
                  onClick={() => {
                    void handlePickLocal()
                  }}
                >
                  {localFile ? '重新选择文件' : '选择本机已有的 GGUF 文件'}
                </button>
                <p className="setup__hint">
                  已经下过这个模型的话，用“选择本机已有的 GGUF 文件”跳过下载就行。
                </p>
              </div>
            )}

            {message ? (
              <p
                className={`setup__message${message === '下载已取消' ? '' : ' setup__message--error'}`}
              >
                {message}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  )
}

export default SetupView
