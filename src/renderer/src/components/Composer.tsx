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
const MAX_ROWS = 5
const MAX_HEIGHT = LINE_HEIGHT * MAX_ROWS + 16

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
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // 输入框最多自动长到 5 行，再多就内部滚动
  useEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, MAX_HEIGHT)}px`
  }, [value])

  const handleSend = (): void => {
    const text = value.trim()
    if (isGenerating) return
    if (!text && !attachment) return
    onSend(text)
    setValue('')
  }

  // Enter 发送，Shift+Enter 换行；中文输入法组字时不发送
  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    handleSend()
  }

  return (
    <div className="composer">
      {attachment ? (
        <div className="composer__attachment">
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

      <div className="composer__row">
        <button
          type="button"
          className="composer__icon-btn"
          aria-label="添加附件"
          onClick={onPickFile}
        >
          <svg
            width="19"
            height="19"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21.44 11.05 12.25 20.24a6 6 0 0 1-8.49-8.49l8.57-8.57a4 4 0 0 1 5.66 5.66l-8.58 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
          </svg>
        </button>

        <textarea
          ref={textareaRef}
          className="composer__input"
          rows={1}
          placeholder="输入你的问题..."
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={handleKeyDown}
        />

        <button type="button" className="composer__icon-btn" aria-label="展开编辑">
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
            <path d="M8 3H5a2 2 0 0 0-2 2v3" />
            <path d="M16 3h3a2 2 0 0 1 2 2v3" />
            <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
            <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
          </svg>
        </button>

        {isGenerating ? (
          <button
            type="button"
            className="composer__send composer__send--stop"
            aria-label="停止生成"
            onClick={onStop}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <rect x="3" y="3" width="10" height="10" rx="2.5" />
            </svg>
          </button>
        ) : (
          <button type="button" className="composer__send" aria-label="发送" onClick={handleSend}>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m22 2-7 20-4-9-9-4Z" />
              <path d="M22 2 11 13" />
            </svg>
          </button>
        )}
      </div>
    </div>
  )
}

export default Composer
