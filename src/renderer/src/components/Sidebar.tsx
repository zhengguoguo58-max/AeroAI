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
  theme: 'dark' | 'light'
  onToggleTheme: () => void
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
    return `${date.getMonth() + 1}/${date.getDate()}`
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

function Sidebar({
  status,
  conversations,
  activeId,
  settingsActive,
  theme,
  onToggleTheme,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onOpenSettings
}: SidebarProps): React.JSX.Element {
  const [historyOpen, setHistoryOpen] = useState(true)
  const [confirmId, setConfirmId] = useState<string | null>(null)

  const online = status === 'online'
  const statusLabel = online
    ? '本地模型运行中'
    : status === 'checking'
      ? '检测服务中…'
      : '本地服务未连接'

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <div className="sidebar__logo-badge">
          <Logo size={24} />
        </div>
        <div className="sidebar__brand-text">
          <span className="sidebar__brand-name">AERO AI</span>
          <span className="sidebar__brand-sub">Local · Private</span>
        </div>
      </div>

      <div className="sidebar__actions">
        <button type="button" className="sidebar__new-chat" onClick={onNewChat}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
          <span className="sidebar__item-label">新对话</span>
          <kbd className="sidebar__shortcut">Ctrl+N</kbd>
        </button>
      </div>

      <nav className="sidebar__nav" aria-label="对话历史">
        <button
          type="button"
          className="sidebar__section-toggle"
          aria-expanded={historyOpen}
          onClick={() => {
            setConfirmId(null)
            setHistoryOpen((open) => !open)
          }}
        >
          <span className="sidebar__section-title">最近对话</span>
          {conversations.length > 0 ? (
            <span className="sidebar__section-count">{conversations.length}</span>
          ) : null}
          <svg
            className={`sidebar__chevron${historyOpen ? ' sidebar__chevron--open' : ''}`}
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>

        {historyOpen ? (
          <div className="sidebar__history">
            {conversations.length === 0 ? (
              <p className="sidebar__history-empty">暂无历史对话</p>
            ) : (
              conversations.map((conversation) => {
                const confirming = confirmId === conversation.id
                const activeItem = activeId === conversation.id && !settingsActive

                if (confirming) {
                  return (
                    <div
                      key={conversation.id}
                      className="sidebar__history-item sidebar__history-item--confirm"
                    >
                      <span className="sidebar__history-confirm-text">确认删除？</span>
                      <button
                        type="button"
                        className="sidebar__history-confirm-btn sidebar__history-confirm-btn--danger"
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
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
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
        <div className="sidebar__footer-row">
          <button
            type="button"
            className={`sidebar__item${settingsActive ? ' sidebar__item--active' : ''}`}
            onClick={onOpenSettings}
          >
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
              <circle cx="12" cy="12" r="3.2" />
              <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1Z" />
            </svg>
            <span className="sidebar__item-label">设置</span>
          </button>

          <button
            type="button"
            className="sidebar__theme-btn"
            aria-label={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
            title={theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'}
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
              </svg>
            ) : (
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
              </svg>
            )}
          </button>
        </div>

        <div className="sidebar__status">
          <span className={`sidebar__status-dot${online ? '' : ' sidebar__status-dot--offline'}`} />
          <span className="sidebar__status-text">{statusLabel}</span>
        </div>
      </div>
    </aside>
  )
}

export default Sidebar
