import { useState } from 'react'
import Logo from './Logo'
import type { ConnectionStatus, Conversation } from '../types'
import './Logo.css'
import './Sidebar.css'

interface SidebarProps {
  status: ConnectionStatus
  conversations: Conversation[]
  activeId: string | null
  settingsActive: boolean
  onNewChat: () => void
  onSelectConversation: (conversation: Conversation) => void
  onDeleteConversation: (id: string) => void
  onOpenSettings: () => void
}

function formatTime(time: number): string {
  const date = new Date(time)
  const now = new Date()
  const pad = (value: number): string => value.toString().padStart(2, '0')
  if (date.toDateString() === now.toDateString()) {
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

function Sidebar({
  status,
  conversations,
  activeId,
  settingsActive,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onOpenSettings
}: SidebarProps): React.JSX.Element {
  const [historyOpen, setHistoryOpen] = useState(false)
  const [confirmId, setConfirmId] = useState<string | null>(null)

  const online = status === 'online'
  const statusLabel = online ? '本地运行中' : status === 'checking' ? '检测中' : '未连接'

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <Logo size={40} />
        <div className="sidebar__brand-text">
          <span className="sidebar__brand-name">AERO AI</span>
          <span className="sidebar__brand-sub">Local · Private</span>
        </div>
      </div>

      <nav className="sidebar__nav">
        <button type="button" className="sidebar__new-chat" onClick={onNewChat}>
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4.5 4.5h15a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-8.6L6.5 20v-4H4.5a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1Z" />
          </svg>
          <span className="sidebar__item-label">新对话</span>
          <span className="sidebar__shortcut">Ctrl+N</span>
        </button>

        <button
          type="button"
          className="sidebar__item"
          aria-expanded={historyOpen}
          onClick={() => {
            setConfirmId(null)
            setHistoryOpen((open) => !open)
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="8.5" />
            <path d="M12 7.5V12l3 2" />
          </svg>
          <span className="sidebar__item-label">历史记录</span>
          <svg
            className={`sidebar__chevron${historyOpen ? ' sidebar__chevron--open' : ''}`}
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9.5 6l6 6-6 6" />
          </svg>
        </button>

        {historyOpen ? (
          <div className="sidebar__history">
            {conversations.length === 0 ? (
              <p className="sidebar__history-empty">还没有历史对话</p>
            ) : (
              conversations.map((conversation) => {
                const confirming = confirmId === conversation.id
                const activeItem = activeId === conversation.id

                if (confirming) {
                  return (
                    <div
                      key={conversation.id}
                      className="sidebar__history-item sidebar__history-item--confirm"
                    >
                      <span className="sidebar__history-confirm-text">删除这条对话？</span>
                      <button
                        type="button"
                        className="sidebar__history-confirm-btn"
                        onClick={() => {
                          setConfirmId(null)
                          onDeleteConversation(conversation.id)
                        }}
                      >
                        删除
                      </button>
                      <button
                        type="button"
                        className="sidebar__history-confirm-btn"
                        onClick={() => setConfirmId(null)}
                      >
                        取消
                      </button>
                    </div>
                  )
                }

                return (
                  <div
                    key={conversation.id}
                    className={`sidebar__history-item${activeItem ? ' sidebar__history-item--active' : ''}`}
                  >
                    <button
                      type="button"
                      className="sidebar__history-open"
                      title={conversation.title}
                      onClick={() => onSelectConversation(conversation)}
                    >
                      <span className="sidebar__history-title">{conversation.title}</span>
                      <span className="sidebar__history-time">
                        {formatTime(conversation.updatedAt)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="sidebar__history-delete"
                      aria-label="删除对话"
                      onClick={() => setConfirmId(conversation.id)}
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M4 7h16" />
                        <path d="M9 7V4h6v3" />
                        <path d="M6.5 7l1 13h9l1-13" />
                      </svg>
                    </button>
                  </div>
                )
              })
            )}
          </div>
        ) : null}
      </nav>

      <div className="sidebar__footer">
        <button
          type="button"
          className={`sidebar__item${settingsActive ? ' sidebar__item--active' : ''}`}
          onClick={onOpenSettings}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3.2" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z" />
          </svg>
          <span className="sidebar__item-label">设置</span>
        </button>

        <div className="sidebar__status">
          <span className={`sidebar__status-dot${online ? '' : ' sidebar__status-dot--offline'}`} />
          <span>{statusLabel}</span>
        </div>
      </div>
    </aside>
  )
}

export default Sidebar
