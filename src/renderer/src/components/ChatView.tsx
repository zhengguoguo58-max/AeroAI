import { useEffect, useRef } from 'react'
import avatarHappy from '../assets/mascot/avatar-happy.png'
import avatarThinking from '../assets/mascot/avatar-thinking.png'
import avatarStar from '../assets/mascot/avatar-star.png'
import Markdown from './Markdown'
import CopyButton from './CopyButton'
import type { ChatMessage } from '../types'
import './ChatView.css'

interface ChatViewProps {
  messages: ChatMessage[]
  isGenerating: boolean
  error: string | null
  onRegenerate: () => void
  onContinue: () => void
}

function ChatView({
  messages,
  isGenerating,
  error,
  onRegenerate,
  onContinue
}: ChatViewProps): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)

  // 每次贴新片段都滚到底
  useEffect(() => {
    const container = scrollRef.current
    if (container) container.scrollTop = container.scrollHeight
  }, [messages])

  let lastAssistantIndex = -1
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'assistant') {
      lastAssistantIndex = index
      break
    }
  }

  return (
    <div className="chat-view" ref={scrollRef}>
      <div className="chat-view__list">
        {messages.map((message, index) => {
          const streaming =
            isGenerating && index === messages.length - 1 && message.role === 'assistant'
          const hasContent = message.content.trim().length > 0
          const hasTools = (message.tools?.length ?? 0) > 0
          const showActions = message.role === 'assistant' && !streaming && (hasContent || hasTools)
          const canRegenerate = showActions && index === lastAssistantIndex && !isGenerating

          const hasRunningTool = (message.tools ?? []).some((tool) => tool.status === 'running')
          const hasCompletedTool =
            hasTools && (message.tools ?? []).every((tool) => tool.status === 'ok')
          const avatarSrc =
            streaming || hasRunningTool
              ? avatarThinking
              : hasCompletedTool
                ? avatarStar
                : avatarHappy

          return (
            <div key={message.id} className={`message message--${message.role}`}>
              {message.role === 'assistant' ? (
                <div className="message__header">
                  <span
                    className={`message__avatar${streaming || hasRunningTool ? ' message__avatar--active' : ''}`}
                    aria-hidden="true"
                  >
                    <img className="message__avatar-img" src={avatarSrc} alt="" draggable={false} />
                  </span>
                  <span className="message__author">AERO AI</span>
                  {streaming ? <span className="message__streaming-tag">生成中…</span> : null}
                </div>
              ) : null}

              <div className="message__body">
                {hasTools ? (
                  <div className="tool-calls">
                    {message.tools?.map((tool) => (
                      <div key={tool.id} className={`tool-call tool-call--${tool.status}`}>
                        <span className="tool-call__dot" aria-hidden="true" />
                        <span className="tool-call__name">
                          {tool.serverName} · {tool.toolName}
                        </span>
                        <span className="tool-call__status">
                          {tool.status === 'running'
                            ? '执行中…'
                            : tool.status === 'ok'
                              ? '成功'
                              : tool.status === 'denied'
                                ? '已拒绝'
                                : '失败'}
                        </span>
                        {tool.args ? <code className="tool-call__args">{tool.args}</code> : null}
                        {tool.status !== 'ok' && tool.detail ? (
                          <span className="tool-call__detail">{tool.detail}</span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
                {message.role === 'assistant' ? (
                  <Markdown text={message.content} caret={streaming} />
                ) : (
                  <>
                    {message.attachment ? (
                      <div className="message__attachment">
                        <svg
                          width="13"
                          height="13"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
                          <path d="M14 3v5h5" />
                        </svg>
                        <span className="message__attachment-name">{message.attachment.name}</span>
                        {message.attachment.truncated ? (
                          <span className="message__attachment-note">仅前 200KB</span>
                        ) : null}
                      </div>
                    ) : null}
                    {message.content}
                  </>
                )}
                {message.interrupted ? <span className="message__interrupted">已中断</span> : null}
                {message.truncated ? (
                  <span className="message__interrupted">
                    已达单次输出上限，可点击下方「继续生成」
                  </span>
                ) : null}
              </div>

              {showActions ? (
                <div className="message__actions">
                  {hasContent ? <CopyButton text={message.content} /> : null}
                  {canRegenerate && hasContent && (message.truncated || message.interrupted) ? (
                    <button
                      type="button"
                      className="message__action message__action--primary"
                      onClick={onContinue}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M5 12h14M13 5l7 7-7 7" />
                      </svg>
                      继续生成
                    </button>
                  ) : null}
                  {canRegenerate ? (
                    <button type="button" className="message__action" onClick={onRegenerate}>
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
                        <path d="M20 11a8 8 0 1 0-2.3 5.7" />
                        <path d="M20 5v6h-6" />
                      </svg>
                      重新生成
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
      {error ? <p className="chat-view__error">{error}</p> : null}
    </div>
  )
}

export default ChatView
