import './TopBar.css'

interface TopBarProps {
  displayName: string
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
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2.5 6h7" />
        </svg>
      </button>

      <button
        type="button"
        className="window-controls__btn"
        aria-label="最大化"
        onClick={() => window.api.windowControls.maximize()}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="2.5" y="2.5" width="7" height="7" rx="1" />
        </svg>
      </button>

      <button
        type="button"
        className="window-controls__btn window-controls__btn--close"
        aria-label="关闭"
        onClick={() => window.api.windowControls.close()}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
        </svg>
      </button>
    </div>
  )
}

function TopBar({ displayName }: TopBarProps): React.JSX.Element {
  return (
    <header className="topbar">
      <div className="topbar__left">
        <button type="button" className="model-pill" title={displayName}>
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3.2 20 7.6v8.8L12 20.8 4 16.4V7.6L12 3.2Z" />
            <path d="M4 7.6 12 12l8-4.4" />
            <path d="M12 12v8.8" />
          </svg>
          <span className="model-pill__name">{displayName}</span>
          <svg
            className="model-pill__chevron"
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
            <path d="M6 9.5l6 6 6-6" />
          </svg>
        </button>

        <div className="status-pill">
          <span className="status-pill__dot" />
          <span>本地模型</span>
        </div>
      </div>

      <WindowControls />
    </header>
  )
}

export default TopBar
