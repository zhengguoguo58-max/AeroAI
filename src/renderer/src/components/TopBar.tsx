import type { ConnectionStatus } from '../types'
import './TopBar.css'

interface TopBarProps {
  displayName: string
  status: ConnectionStatus
  onOpenSettings: () => void
}

function WindowControls(): React.JSX.Element {
  return (
    <div className="window-controls">
      <button
        type="button"
        className="window-controls__btn"
        aria-label="最小化"
        onClick={() => window.api.windowControls.minimize()}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2 6h8" />
        </svg>
      </button>

      <button
        type="button"
        className="window-controls__btn"
        aria-label="最大化"
        onClick={() => window.api.windowControls.maximize()}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.2" />
        </svg>
      </button>

      <button
        type="button"
        className="window-controls__btn window-controls__btn--close"
        aria-label="关闭"
        onClick={() => window.api.windowControls.close()}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
        </svg>
      </button>
    </div>
  )
}

function TopBar({ displayName, status, onOpenSettings }: TopBarProps): React.JSX.Element {
  const online = status === 'online'

  return (
    <header className="topbar">
      <div className="topbar__left">
        <button
          type="button"
          className="model-pill"
          title={`当前模型：${displayName}（点击前往设置）`}
          onClick={onOpenSettings}
        >
          <span
            className={`model-pill__dot${online ? '' : ' model-pill__dot--offline'}`}
            aria-hidden="true"
          />
          <span className="model-pill__name">{displayName}</span>
          <span className="model-pill__tag">本地</span>
        </button>
      </div>

      <WindowControls />
    </header>
  )
}

export default TopBar
