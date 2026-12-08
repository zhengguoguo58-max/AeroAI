import mascotHero from '../assets/mascot/hero.png'
import './SplashScreen.css'

interface SplashScreenProps {
  exiting: boolean
  statusText?: string
}

function SplashScreen({
  exiting,
  statusText = '正在唤醒本地推理引擎…'
}: SplashScreenProps): React.JSX.Element {
  return (
    <div
      className={`splash${exiting ? ' splash--exiting' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="正在启动 AERO AI"
    >
      <div className="splash__ambient" aria-hidden="true" />
      <div className="splash__ambient splash__ambient--secondary" aria-hidden="true" />

      <div className="splash__center">
        <div className="splash__mascot-wrap">
          <span className="splash__ring splash__ring--outer" aria-hidden="true" />
          <span className="splash__ring splash__ring--inner" aria-hidden="true" />
          <img className="splash__mascot" src={mascotHero} alt="AERO AI" draggable={false} />
        </div>

        <h1 className="splash__brand">AERO AI</h1>
        <p className="splash__tagline">Fly Beyond Your Desktop</p>

        <div className="splash__loader" aria-hidden="true">
          <div className="splash__loader-bar" />
        </div>
        <p className="splash__status">{exiting ? '准备就绪' : statusText}</p>
      </div>
    </div>
  )
}

export default SplashScreen
