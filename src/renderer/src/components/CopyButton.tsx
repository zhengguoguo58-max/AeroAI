import { useEffect, useRef, useState } from 'react'
import { copyToClipboard } from '../utils/clipboard'
import './CopyButton.css'

interface CopyButtonProps {
  text: string
  label?: string
  className?: string
}

function CopyButton({ text, label = '复制', className }: CopyButtonProps): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
    }
  }, [])

  const handleClick = async (): Promise<void> => {
    const ok = await copyToClipboard(text)
    if (!ok) return
    setCopied(true)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <button
      type="button"
      className={`copy-button${className ? ` ${className}` : ''}`}
      onClick={() => {
        void handleClick()
      }}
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
        <rect x="9" y="9" width="11" height="11" rx="2" />
        <path d="M5 15V5a2 2 0 0 1 2-2h8" />
      </svg>
      {copied ? '已复制' : label}
    </button>
  )
}

export default CopyButton
