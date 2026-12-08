import Logo from './Logo'
import type { ConnectionStatus } from '../types'
import './WelcomeView.css'

interface WelcomeViewProps {
  status: ConnectionStatus
  onRetry: () => void
}

function WelcomeView({ status, onRetry }: WelcomeViewProps): React.JSX.Element {
  const offline = status === 'offline'
  const modelMissing = status === 'model-missing'

  return (
    <div className="welcome">
      <div className="welcome__logo">
        <Logo size={84} />
      </div>
      <h1 className="welcome__title">你好，</h1>
      <p className="welcome__subtitle">有什么想聊的？</p>

      {offline || modelMissing ? (
        <div className="welcome__notice">
          <span>{offline ? 'Ollama 未运行，请先启动 Ollama' : '未找到 qwen-heretic'}</span>
          <button type="button" className="welcome__retry" onClick={onRetry}>
            重新检测
          </button>
        </div>
      ) : null}
    </div>
  )
}

export default WelcomeView
