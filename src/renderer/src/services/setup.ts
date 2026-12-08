// 本地模型服务与首次设置：界面只调这里，不直接碰 ipcRenderer
import type {
  CreateModelOutcome,
  CreateProgress,
  DownloadOutcome,
  DownloadProgress,
  OllamaRuntimeStatus,
  PickGgufOutcome,
  SetupInfo
} from '../types'

export function ensureOllama(): Promise<OllamaRuntimeStatus> {
  return window.api.ollama.ensure()
}

export function loadSetupInfo(): Promise<SetupInfo> {
  return window.api.setup.info()
}

export function pickGgufFile(): Promise<PickGgufOutcome> {
  return window.api.setup.pickGguf()
}

export function downloadModelFile(): Promise<DownloadOutcome> {
  return window.api.setup.download()
}

export function cancelModelDownload(): void {
  window.api.setup.cancelDownload()
}

export function createModelFromGguf(ggufPath: string): Promise<CreateModelOutcome> {
  return window.api.setup.create(ggufPath)
}

export function onDownloadProgress(callback: (progress: DownloadProgress) => void): () => void {
  return window.api.setup.onDownloadProgress(callback)
}

export function onCreateProgress(callback: (progress: CreateProgress) => void): () => void {
  return window.api.setup.onCreateProgress(callback)
}
