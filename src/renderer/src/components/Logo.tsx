import './Logo.css'

interface LogoProps {
  size?: number
}

// AERO AI 的 A 标志：两个蓝色调三角面拼成 A 形，左面冰蓝、右面强调蓝
function Logo({ size = 40 }: LogoProps): React.JSX.Element {
  return (
    <svg
      className="logo"
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="AERO AI"
    >
      <polygon className="logo__face logo__face--left" points="26,4 2,58 12,58 32,26 32,4" />
      <polygon className="logo__face logo__face--right" points="32,4 38,4 62,58 52,58 32,26" />
    </svg>
  )
}

export default Logo
