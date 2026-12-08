import { useEffect, useRef, useState } from 'react'
import type { StoredAttachment } from '../types'
import './Composer.css'

interface ComposerProps {
  isGenerating: boolean
  attachment: StoredAttachment | null
  attachmentError: string | null
  onSend: (value: string) => void
  onStop: () => void
  onPickFile: () => void
  onRemoveAttachment: () => void
}

const LINE_HEIGHT = 24
const COMPACT_MAX_HEIGHT = LINE_HEIGHT * 6 + 8
const EXPANDED_MAX_HEIGHT = LINE_HEIGHT * 12 + 8

function Composer({
  isGenerating,
  attachment,
  attachmentError,
  onSend,
  onStop,
  onPickFile,
  onRemoveAttachment
}: ComposerProps): React.JSX.Element {
  const [value, setValue] = useState('')
  const [expanded, setExpanded] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const canSend = Boolean(value.trim() || attachment)

  // 自动增高：普通模式最多 6 行，展开模式最多 12 行
  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    const maxHeight = expanded ? EXPANDED_MAX_HEIGHT : COMPACT_MAX_HEIGHT
    textarea.style.height = 'auto'
    const nextHeight = expanded
      ? Math.max(140, Math.min(textarea.scrollHeight, maxHeight))
      : Math.min(textarea.scrollHeight, maxHeight)
    textarea.style.height = `${nextHeight}px`
  }, [value, expanded])

  const handleSend = (): void => {
    const text = value.trim()
    if (isGenerating) return
    if (!text && !attachment) return
    onSend(text)
    setValue('')
    setExpanded(false)
  }

  // Enter 发送，Shift+Enter 换行；中文输入法组字时不发送
  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    handleSend()
  }

  return (
    <div className={`composer${expanded ? ' composer--expanded' : ''}`}>
      {attachment ? (
        <div className="composer__attachment">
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
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
            <path d="M14 3v5h5" />
          </svg>
          <span className="composer__attachment-name">{attachment.name}</span>
          {attachment.truncated ? (
            <span className="composer__attachment-note">仅前 200KB</span>
          ) : null}
          <button
            type="button"
            className="composer__attachment-remove"
            aria-label="移除附件"
            onClick={onRemoveAttachment}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      ) : null}

      {attachmentError ? <p className="composer__error">{attachmentError}</p> : null}

      <textarea
        ref={textareaRef}
        className="composer__input"
        rows={1}
        placeholder="输入你的问题，按 Enter 发送..."
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={handleKeyDown}
      />

      <div className="composer__toolbar">
        <div className="composer__tools-left">
          <button
            type="button"
            className="composer__icon-btn"
            aria-label="添加附件"
            title="添加文本附件"
            onClick={onPickFile}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21.44 11.05 12.25 20.24a6 6 0 0 1-8.49-8.49l8.57-8.57a4 4 0 0 1 5.66 5.66l-8.58 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
            </svg>
          </button>

          <button
            type="button"
            className={`composer__icon-btn${expanded ? ' composer__icon-btn--active' : ''}`}
            aria-label={expanded ? '收起编辑区' : '展开编辑区'}
            title={expanded ? '收起编辑区' : '展开编辑区'}
            onClick={() => {
              setExpanded((prev) => !prev)
              textareaRef.current?.focus()
            }}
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
              {expanded ? (
                <>
                  <path d="M4 14h6v6" />
                  <path d="M20 10h-6V4" />
                  <path d="M14 10l7-7" />
                  <path d="M3 21l7-7" />
                </>
              ) : (
                <>
                  <path d="M15 3h6v6" />
                  <path d="M9 21H3v-6" />
                  <path d="M21 3l-7 7" />
                  <path d="M3 21l7-7" />
                </>
              )}
            </svg>
          </button>
        </div>

        <div className="composer__tools-right">
          <span className="composer__hint">Shift+Enter 换行</span>

          {isGenerating ? (
            <button
              type="button"
              className="composer__send composer__send--stop"
              aria-label="停止生成"
              title="停止生成"
              onClick={onStop}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="currentColor"
                aria-hidden="true"
              >
                <rect x="3" y="3" width="10" height="10" rx="2.5" />
              </svg>
            </button>
          ) : (
            <button
              type="button"
              className="composer__send"
              aria-label="发送"
              title="发送 (Enter)"
              disabled={!canSend}
              onClick={handleSend}
            >
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 19V5" />
                <path d="m5 12 7-7 7 7" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

export default Composer
