import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { DATA_DIR_NAME, dataRoot } from './data-location'
import type { Conversation, StoredMessage } from '../shared/types'

// 数据只存本机数据目录：<数据根目录>/data/conversations.json
// 根目录默认是 %APPDATA%\AeroAI，用户可以在设置页改到别的盘
function dataFile(): string {
  return join(dataRoot(), DATA_DIR_NAME, 'conversations.json')
}

function isStoredMessage(value: unknown): value is StoredMessage {
  if (typeof value !== 'object' || value === null) return false
  const message = value as Record<string, unknown>
  const attachmentOk =
    message.attachment === undefined ||
    (typeof message.attachment === 'object' &&
      message.attachment !== null &&
      typeof (message.attachment as Record<string, unknown>).name === 'string' &&
      typeof (message.attachment as Record<string, unknown>).content === 'string')
  const toolsOk = message.tools === undefined || Array.isArray(message.tools)
  return (
    (message.role === 'user' || message.role === 'assistant') &&
    typeof message.content === 'string' &&
    typeof message.time === 'number' &&
    (message.thinking === undefined || typeof message.thinking === 'string') &&
    attachmentOk &&
    toolsOk
  )
}

function isConversation(value: unknown): value is Conversation {
  if (typeof value !== 'object' || value === null) return false
  const conversation = value as Record<string, unknown>
  return (
    typeof conversation.id === 'string' &&
    typeof conversation.title === 'string' &&
    typeof conversation.createdAt === 'number' &&
    typeof conversation.updatedAt === 'number' &&
    Array.isArray(conversation.messages) &&
    conversation.messages.every(isStoredMessage)
  )
}

function sortByUpdatedAt(list: Conversation[]): Conversation[] {
  return [...list].sort((a, b) => b.updatedAt - a.updatedAt)
}

async function readAll(): Promise<Conversation[]> {
  try {
    const raw = await readFile(dataFile(), 'utf-8')
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return sortByUpdatedAt(parsed.filter(isConversation))
  } catch {
    // 文件不存在或内容损坏都当作没有历史，不抛错
    return []
  }
}

// 先写临时文件再替换正式文件，断电或崩溃也不会把历史写坏
async function writeAll(list: Conversation[]): Promise<void> {
  const file = dataFile()
  await mkdir(dirname(file), { recursive: true })
  const tempFile = `${file}.tmp`
  await writeFile(tempFile, JSON.stringify(list, null, 2), 'utf-8')
  await rename(tempFile, file)
}

export async function listConversations(): Promise<Conversation[]> {
  return readAll()
}

export async function saveConversation(conversation: Conversation): Promise<Conversation[]> {
  if (!isConversation(conversation)) return readAll()

  const list = await readAll()
  const index = list.findIndex((item) => item.id === conversation.id)
  if (index >= 0) {
    list[index] = conversation
  } else {
    list.push(conversation)
  }

  const sorted = sortByUpdatedAt(list)
  await writeAll(sorted)
  return sorted
}

export async function removeConversation(id: string): Promise<Conversation[]> {
  const list = (await readAll()).filter((item) => item.id !== id)
  await writeAll(list)
  return list
}
