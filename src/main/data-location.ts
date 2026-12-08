import { app, BrowserWindow, dialog } from 'electron'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync } from 'fs'
import type { Dirent } from 'fs'
import { mkdir, readdir, rename, rm, stat, writeFile } from 'fs/promises'
import { pipeline } from 'stream/promises'
import { isAbsolute, join, relative, resolve } from 'path'
import { dirStats, freeBytesOf } from './disk'
import type {
  DataLocationInfo,
  MigrationOutcome,
  MigrationPhase,
  MigrationProgress,
  PickLocationOutcome
} from '../shared/types'

// 数据存储位置：聊天记录、设置、模型都放在同一个根目录下，用户可以在设置页把它挪到别的盘。
// 根目录 = 默认的 %APPDATA%\AeroAI，或者用户选的位置；具体在哪个位置由默认位置里的小指向文件决定
export const DEFAULT_DATA_FOLDER = 'AeroAI'
export const DATA_DIR_NAME = 'data'
export const MODELS_DIR_NAME = 'models'
export const OLLAMA_STORE_NAME = 'ollama'
export const POINTER_FILE_NAME = 'data-location.json'

// 与首次下载模型同一个门槛：目标磁盘至少 8GB，再留 1GB 给系统与临时文件
const REQUIRED_BYTES = 8 * 1024 ** 3
const SAFETY_BYTES = 1 * 1024 ** 3
// 迁移前的备份放在旧位置，名字带时间戳，确认没问题前不删
const BACKUP_PREFIX = '.migration-backup-'

/** 本次运行实际使用的数据根目录（迁移成功后立即切过去，不用等重启） */
let activeDataRoot: string | null = null

/** 出厂默认位置：%APPDATA%\AeroAI */
export function defaultDataRoot(): string {
  return join(app.getPath('appData'), DEFAULT_DATA_FOLDER)
}

/** 默认位置里的指向文件：只记新路径，settings.json 自己会被搬走，所以不能靠它 */
export function pointerFilePath(): string {
  return join(defaultDataRoot(), POINTER_FILE_NAME)
}

/** 当前数据根目录：聊天记录、设置、模型都相对它定位 */
export function dataRoot(): string {
  if (!activeDataRoot) activeDataRoot = app.getPath('userData')
  return activeDataRoot
}

/** 迁移成功后切到新位置，之后写聊天记录与设置就直接落到新盘 */
export function setActiveDataRoot(dir: string): void {
  activeDataRoot = dir
}

/** 自带 Ollama 的模型仓库：跟着数据位置走，迁移时和数据一起搬 */
export function modelsStoreDir(root: string = dataRoot()): string {
  return join(root, MODELS_DIR_NAME, OLLAMA_STORE_NAME)
}

function samePath(a: string, b: string): boolean {
  return a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase()
}

/** child 是不是在 parent 里面（用于拒绝“目标套在源里”这类危险路径） */
function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function timestamp(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/**
 * 启动时第一件事（ready 之前）：先读默认位置的指向文件，再决定 userData 定到哪。
 * 没有指向文件、内容坏了、目录建不出来，都回落到默认位置，保证软件总能打开。
 */
export function resolveDataRoot(): string {
  const fallback = defaultDataRoot()
  let resolved = fallback

  try {
    const pointer = pointerFilePath()
    if (existsSync(pointer)) {
      const parsed = JSON.parse(readFileSync(pointer, 'utf-8')) as { dataLocation?: unknown }
      const value = parsed.dataLocation
      if (typeof value === 'string' && value.trim()) {
        const target = resolve(value.trim())
        if (isAbsolute(target) && !samePath(target, fallback)) {
          mkdirSync(target, { recursive: true })
          resolved = target
        }
      }
    }
  } catch (error) {
    console.warn('[aero] 数据位置记录读取失败，使用默认位置：', error)
  }

  activeDataRoot = resolved
  return resolved
}

interface LocationSizes {
  dataBytes: number
  modelsBytes: number
  totalBytes: number
}

async function locationSizes(root: string): Promise<LocationSizes> {
  const [data, models] = await Promise.all([
    dirStats(join(root, DATA_DIR_NAME)),
    dirStats(join(root, MODELS_DIR_NAME))
  ])
  return { dataBytes: data.bytes, modelsBytes: models.bytes, totalBytes: data.bytes + models.bytes }
}

/** 设置页要显示的东西：当前位置、剩余空间、要搬多少 */
export async function getDataLocationInfo(): Promise<DataLocationInfo> {
  const current = dataRoot()
  const sizes = await locationSizes(current)
  return {
    currentDir: current,
    defaultDir: defaultDataRoot(),
    isDefault: samePath(current, defaultDataRoot()),
    freeBytes: await freeBytesOf(current),
    dataBytes: sizes.dataBytes,
    modelsBytes: sizes.modelsBytes,
    modelsDir: modelsStoreDir(current),
    requiredBytes: REQUIRED_BYTES
  }
}

/** 点“更改”时的原生文件夹选择框：只选位置，先不搬 */
export async function pickDataLocation(): Promise<PickLocationOutcome> {
  const empty: PickLocationOutcome = {
    dir: null,
    freeBytes: 0,
    dataBytes: 0,
    modelsBytes: 0,
    totalBytes: 0,
    requiredBytes: REQUIRED_BYTES
  }

  const result = await dialog.showOpenDialog({
    title: '选择数据存储位置',
    buttonLabel: '选这个文件夹',
    properties: ['openDirectory', 'createDirectory']
  })
  if (result.canceled || result.filePaths.length === 0) return empty

  const current = dataRoot()
  const dir = resolve(result.filePaths[0])
  const sizes = await locationSizes(current)
  const freeBytes = await freeBytesOf(dir)
  let error: string | undefined

  if (samePath(dir, current)) {
    error = '这个就是现在的位置，不用迁移'
  } else if (isInside(current, dir) || isInside(dir, current)) {
    error = '新位置不能和当前位置互相包含，请换一个单独的文件夹'
  } else if (
    existsSync(join(dir, DATA_DIR_NAME, 'conversations.json')) ||
    existsSync(join(dir, DATA_DIR_NAME, 'settings.json'))
  ) {
    error = '这个文件夹里已经有 AERO AI 的数据，请换一个空文件夹'
  } else if (freeBytes < REQUIRED_BYTES) {
    error = `这个位置剩余空间不足 8 GB（当前 ${(freeBytes / 1024 ** 3).toFixed(1)} GB），请换一个磁盘`
  }

  return {
    dir: error ? null : dir,
    freeBytes,
    dataBytes: sizes.dataBytes,
    modelsBytes: sizes.modelsBytes,
    totalBytes: sizes.totalBytes,
    requiredBytes: REQUIRED_BYTES,
    error
  }
}

function emitProgress(win: BrowserWindow | null, progress: MigrationProgress): void {
  if (win && !win.isDestroyed()) win.webContents.send('data-location:migrate-progress', progress)
}

async function copyFileWithProgress(
  from: string,
  to: string,
  onBytes: (delta: number) => void
): Promise<void> {
  const reader = createReadStream(from)
  reader.on('data', (chunk) => onBytes(chunk.length))
  await pipeline(reader, createWriteStream(to))
}

/** 递归复制整个目录（迁移用，按字节回报进度） */
async function copyTree(from: string, to: string, onBytes: (delta: number) => void): Promise<void> {
  await mkdir(to, { recursive: true })
  const entries = await readdir(from, { withFileTypes: true })
  for (const entry of entries) {
    const source = join(from, entry.name)
    const target = join(to, entry.name)
    if (entry.isDirectory()) {
      await copyTree(source, target, onBytes)
      continue
    }
    if (!entry.isFile()) continue
    await copyFileWithProgress(source, target, onBytes)
  }
}

/** 目录里每个文件的相对路径与大小，用来校验复制是否完整 */
async function treeSizes(dir: string, base = dir): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  let entries: Dirent[]
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return map
  }

  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      const sub = await treeSizes(full, base)
      for (const [key, value] of sub) map.set(key, value)
      continue
    }
    if (!entry.isFile()) continue
    try {
      const info = await stat(full)
      map.set(relative(base, full), info.size)
    } catch {
      // 读不到大小就不放进校验表
    }
  }

  return map
}

/** 校验复制结果：返回第一条不一致的说明，全部一致返回 null */
async function verifyTree(from: string, to: string): Promise<string | null> {
  const source = await treeSizes(from)
  const target = await treeSizes(to)

  if (source.size !== target.size) {
    return `文件数量不一致（${source.size} → ${target.size}）`
  }
  for (const [file, size] of source) {
    const copied = target.get(file)
    if (copied === undefined) return `少了文件 ${file}`
    if (copied !== size) return `文件大小不一致 ${file}`
  }
  return null
}

/** 写指向文件；目标是默认位置时把指向文件删掉（等于回到出厂状态） */
async function writePointerFile(target: string | null): Promise<void> {
  const file = pointerFilePath()
  if (!target) {
    await rm(file, { force: true })
    return
  }
  await mkdir(defaultDataRoot(), { recursive: true })
  const tempFile = `${file}.tmp`
  await writeFile(tempFile, JSON.stringify({ dataLocation: target }, null, 2), 'utf-8')
  await rename(tempFile, file)
}

/**
 * 从当前位置迁到用户选的新位置：
 * 备份 → 复制聊天记录与设置 → 复制模型 → 校验 → 写指向文件 → 删旧位置数据。
 * 任何一步失败都删掉刚复制的部分、保留旧数据与原来的指向文件，用户可以直接重试。
 */
export async function migrateDataLocation(
  target: string,
  win: BrowserWindow | null
): Promise<MigrationOutcome> {
  const current = dataRoot()
  const destination = resolve(target.trim())

  if (!isAbsolute(destination)) {
    return { ok: false, error: '请选择一个有效的文件夹' }
  }
  if (samePath(destination, current)) {
    return { ok: false, error: '新位置和当前位置一样，不用迁移' }
  }
  if (isInside(current, destination) || isInside(destination, current)) {
    return { ok: false, error: '新位置不能和当前位置互相包含，请换一个单独的文件夹' }
  }
  if (
    existsSync(join(destination, DATA_DIR_NAME, 'conversations.json')) ||
    existsSync(join(destination, DATA_DIR_NAME, 'settings.json'))
  ) {
    return { ok: false, error: '这个文件夹里已经有 AERO AI 的数据，请换一个空文件夹' }
  }

  const sizes = await locationSizes(current)
  const freeBytes = await freeBytesOf(destination)
  if (freeBytes < REQUIRED_BYTES) {
    return {
      ok: false,
      error: `目标位置剩余空间不足 8 GB（当前 ${(freeBytes / 1024 ** 3).toFixed(
        1
      )} GB），请换一个磁盘`
    }
  }
  if (freeBytes < sizes.totalBytes + SAFETY_BYTES) {
    return {
      ok: false,
      error: `目标位置空间不够：需要约 ${(sizes.totalBytes / 1024 ** 3).toFixed(1)} GB，当前剩 ${(
        freeBytes /
        1024 ** 3
      ).toFixed(1)} GB`
    }
  }

  const sourceData = join(current, DATA_DIR_NAME)
  const sourceModels = join(current, MODELS_DIR_NAME)
  const destinationData = join(destination, DATA_DIR_NAME)
  const destinationModels = join(destination, MODELS_DIR_NAME)
  const backupDir = join(current, `${BACKUP_PREFIX}${timestamp()}`)
  const copiedDirs: string[] = []

  // 备份一份 + 正式复制一份数据 + 复制模型，进度按这三段字节数算
  const workTotal = sizes.dataBytes * 2 + sizes.modelsBytes
  let copiedBytes = 0
  let lastEmit = 0
  let phase: MigrationPhase = 'backup'
  let label = '正在备份聊天记录与设置…'

  const report = (force = false): void => {
    const now = Date.now()
    if (!force && now - lastEmit < 200) return
    lastEmit = now
    emitProgress(win, {
      phase,
      label,
      copiedBytes,
      totalBytes: workTotal,
      percent: workTotal <= 0 ? 100 : Math.min(99, Math.round((copiedBytes / workTotal) * 100))
    })
  }

  report(true)
  try {
    // 1) 备份：留在旧位置，确认新位置能用之前不删
    if (existsSync(sourceData)) {
      await copyTree(sourceData, join(backupDir, DATA_DIR_NAME), (delta) => {
        copiedBytes += delta
        report()
      })
    }

    // 2) 复制到新位置
    phase = 'data'
    label = '正在搬聊天记录与设置…'
    report(true)
    if (existsSync(sourceData)) {
      await mkdir(destinationData, { recursive: true })
      copiedDirs.push(destinationData)
      await copyTree(sourceData, destinationData, (delta) => {
        copiedBytes += delta
        report()
      })
    }

    // 3) 模型（自带 Ollama 的仓库 + 首次下载的 GGUF）一起搬；
    //    用户自己装的 Ollama 仓库不在这里面，不会被碰到
    if (sizes.modelsBytes > 0 && existsSync(sourceModels)) {
      phase = 'models'
      label = '正在搬模型文件…'
      report(true)
      await mkdir(destinationModels, { recursive: true })
      copiedDirs.push(destinationModels)
      await copyTree(sourceModels, destinationModels, (delta) => {
        copiedBytes += delta
        report()
      })
    }

    // 4) 校验：文件数量与每个文件大小都要对得上
    phase = 'verify'
    label = '正在校验复制结果…'
    report(true)
    if (existsSync(sourceData)) {
      const dataProblem = await verifyTree(sourceData, destinationData)
      if (dataProblem) throw new Error(`聊天记录校验失败：${dataProblem}`)
    }
    if (sizes.modelsBytes > 0 && existsSync(sourceModels)) {
      const modelsProblem = await verifyTree(sourceModels, destinationModels)
      if (modelsProblem) throw new Error(`模型文件校验失败：${modelsProblem}`)
    }

    // 5) 写指向文件：下次启动先读它，再决定 userData 落哪
    phase = 'cleanup'
    label = '正在记录新的存储位置…'
    report(true)
    await writePointerFile(samePath(destination, defaultDataRoot()) ? null : destination)

    // 6) 清掉旧位置的数据（备份还在），让“旧位置的数据已搬走”成立
    label = '正在清理旧位置…'
    report(true)
    let warning: string | undefined
    try {
      await rm(sourceData, { recursive: true, force: true })
      if (sizes.modelsBytes > 0) await rm(sourceModels, { recursive: true, force: true })
    } catch (error) {
      warning = `旧位置有文件没删掉（可能被占用），重启后可以手动清理：${
        error instanceof Error ? error.message : '未知原因'
      }`
    }

    setActiveDataRoot(destination)
    emitProgress(win, {
      phase: 'cleanup',
      label: '迁移完成',
      copiedBytes: workTotal,
      totalBytes: workTotal,
      percent: 100
    })

    return { ok: true, newDir: destination, backupDir, needsRestart: true, warning }
  } catch (error) {
    // 回滚：删掉新位置刚复制进去的目录；旧数据与指向文件都没动过
    for (const dir of copiedDirs) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
    const message = error instanceof Error ? error.message : '未知错误'
    return { ok: false, error: `迁移失败：${message}（旧位置的数据都还在，可以重试）` }
  }
}
