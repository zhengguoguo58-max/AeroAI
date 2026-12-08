// 对话历史的读写一律经 Preload 暴露的 list / save / remove，界面不直接碰文件
import type { Conversation } from '../types'

export function listConversations(): Promise<Conversation[]> {
  return window.api.conversations.list()
}

export function saveConversation(conversation: Conversation): Promise<Conversation[]> {
  return window.api.conversations.save(conversation)
}

export function removeConversation(id: string): Promise<Conversation[]> {
  return window.api.conversations.remove(id)
}
