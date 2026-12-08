import mascotHero from '../assets/mascot/hero.png'
import type { ConnectionStatus } from '../types'
import './WelcomeView.css'

interface WelcomeViewProps {
  status: ConnectionStatus
  onRetry: () => void
  onQuickPrompt: (prompt: string) => void
}

const QUICK_PROMPTS = [
  {
    title: '梳理思路与计划',
    desc: '帮我把今天要做的事情按优先级排个清单',
    prompt: '帮我梳理一份今天的高效工作计划模板，按优先级分为核心任务、常规任务和待办事项。'
  },
  {
    title: '润色与改写文案',
    desc: '把一段随手写的话改成更专业自然的表达',
    prompt: '我有一段文字想请你帮我润色，让它更简洁专业，准备好后我发给你。'
  },
  {
    title: '技术概念速览',
    desc: '用通俗直观的例子讲清楚一个复杂原理',
    prompt: '请用通俗易懂的例子，帮我解释什么是 MCP（Model Context Protocol）以及它能做什么。'
  },
  {
    title: '编写实用脚本',
    desc: '快速生成 Python / PowerShell 自动化小工具',
    prompt: '帮我写一个简洁的 PowerShell 脚本，用来统计指定文件夹里占用空间最大的前 10 个文件。'
  }
]

function WelcomeView({ status, onRetry, onQuickPrompt }: WelcomeViewProps): React.JSX.Element {
  const offline = status === 'offline'
  const modelMissing = status === 'model-missing'

  return (
    <div className="welcome">
      <div className="welcome__mascot-stage">
        <div className="welcome__mascot-glow" aria-hidden="true" />
        <img
          className="welcome__mascot-img"
          src={mascotHero}
          alt="AERO AI 品牌形象"
          draggable={false}
        />
      </div>
      <h1 className="welcome__title">你好，我是 AERO AI</h1>
      <p className="welcome__subtitle">完全运行在你的本地电脑上，随时可以开始对话</p>

      {offline || modelMissing ? (
        <div className="welcome__notice">
          <span>
            {offline ? 'Ollama 未运行，请先启动 Ollama' : '未找到本地模型 Aero 1 Illusion'}
          </span>
          <button type="button" className="welcome__retry" onClick={onRetry}>
            重新检测
          </button>
        </div>
      ) : (
        <div className="welcome__prompts">
          {QUICK_PROMPTS.map((item) => (
            <button
              key={item.title}
              type="button"
              className="welcome__prompt-card"
              onClick={() => onQuickPrompt(item.prompt)}
            >
              <span className="welcome__prompt-title">{item.title}</span>
              <span className="welcome__prompt-desc">{item.desc}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default WelcomeView
