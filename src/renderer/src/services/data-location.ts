// 数据存储位置：界面只调这里，不直接碰 ipcRenderer
import type {
  DataLocationInfo,
  MigrationOutcome,
  MigrationProgress,
  PickLocationOutcome
} from '../types'

export function loadDataLocationInfo(): Promise<DataLocationInfo> {
  return window.api.dataLocation.info()
}

export function pickDataLocation(): Promise<PickLocationOutcome> {
  return window.api.dataLocation.pick()
}

export function migrateDataLocation(target: string): Promise<MigrationOutcome> {
  return window.api.dataLocation.migrate(target)
}

export function onMigrateProgress(callback: (progress: MigrationProgress) => void): () => void {
  return window.api.dataLocation.onMigrateProgress(callback)
}

export function restartApp(): void {
  window.api.dataLocation.restart()
}
