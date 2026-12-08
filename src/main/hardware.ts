// 本机硬件探测：识别显卡型号、真实显存与内存，动态计算适合当前电脑的上下文长度推荐值与安全上限
import { execFile } from 'child_process'
import { totalmem } from 'os'
import type { HardwareProfile } from '../shared/types'

let cachedProfile: HardwareProfile | null = null

function execText(file: string, args: string[], timeoutMs = 4000): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true }, (error, stdout) => {
      if (error) {
        resolve('')
        return
      }
      resolve(stdout.trim())
    })
  })
}

async function detectNvidiaGpu(): Promise<{ name: string; vramGB: number } | null> {
  const out = await execText('nvidia-smi', [
    '--query-gpu=name,memory.total',
    '--format=csv,noheader,nounits'
  ])
  if (!out) return null

  let best: { name: string; vramGB: number } | null = null
  for (const line of out.split(/\r?\n/)) {
    const parts = line.split(',').map((item) => item.trim())
    if (parts.length < 2) continue
    const mb = Number(parts[1])
    if (!Number.isFinite(mb) || mb <= 0) continue
    const vramGB = Math.round((mb / 1024) * 10) / 10
    if (!best || vramGB > best.vramGB) {
      best = { name: parts[0], vramGB }
    }
  }
  return best
}

/** 非 N 卡（AMD / Intel Arc / 核显）通过 64 位注册表项读取真实显存，避免 WMI 4GB 溢出 */
async function detectWindowsGpuFallback(): Promise<{ name: string; vramGB: number } | null> {
  if (process.platform !== 'win32') return null
  const script = [
    '$items = Get-ItemProperty "HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*" -ErrorAction SilentlyContinue |',
    '  Where-Object { $_.DriverDesc -and $_."HardwareInformation.qwMemorySize" } |',
    '  ForEach-Object { [PSCustomObject]@{ Name = $_.DriverDesc; Bytes = [int64]$_."HardwareInformation.qwMemorySize" } } |',
    '  Sort-Object Bytes -Descending | Select-Object -First 1;',
    'if ($items) { "$($items.Name)|$($items.Bytes)" }'
  ].join(' ')

  const out = await execText('powershell', ['-NoProfile', '-Command', script], 5000)
  if (!out || !out.includes('|')) return null
  const [name, bytesText] = out.split('|')
  const bytes = Number(bytesText)
  if (!name?.trim() || !Number.isFinite(bytes) || bytes <= 0) return null
  return { name: name.trim(), vramGB: Math.round((bytes / 1024 ** 3) * 10) / 10 }
}

function computeLimits(
  gpu: { name: string; vramGB: number } | null,
  ramGB: number
): HardwareProfile {
  const vram = gpu?.vramGB ?? 0

  // 独立显卡 / 高显存（9B Q4_K_M 模型本体约占 6.4GB，其余留给 KV Cache 与系统）
  if (gpu && vram >= 20) {
    return {
      gpuName: gpu.name,
      vramGB: vram,
      ramGB,
      recommendedCtx: 24576,
      maxCtx: 32768,
      summary: `检测到 ${gpu.name}（${vram} GB 显存），推荐 24576，最高 32768`
    }
  }
  if (gpu && vram >= 14) {
    return {
      gpuName: gpu.name,
      vramGB: vram,
      ramGB,
      recommendedCtx: 16384,
      maxCtx: 28672,
      summary: `检测到 ${gpu.name}（${vram} GB 显存），推荐 16384，最高 28672`
    }
  }
  if (gpu && vram >= 10) {
    return {
      gpuName: gpu.name,
      vramGB: vram,
      ramGB,
      recommendedCtx: 12288,
      maxCtx: 20480,
      summary: `检测到 ${gpu.name}（${vram} GB 显存），推荐 12288，最高 20480`
    }
  }
  if (gpu && vram >= 7) {
    return {
      gpuName: gpu.name,
      vramGB: vram,
      ramGB,
      recommendedCtx: 8192,
      maxCtx: 12288,
      summary: `检测到 ${gpu.name}（${vram} GB 显存），推荐 8192，最高 12288`
    }
  }
  if (gpu && vram >= 5) {
    return {
      gpuName: gpu.name,
      vramGB: vram,
      ramGB,
      recommendedCtx: 4096,
      maxCtx: 8192,
      summary: `检测到 ${gpu.name}（${vram} GB 显存），推荐 4096，最高 8192`
    }
  }

  // 核显或纯内存推理：按系统总内存分级
  if (ramGB >= 30) {
    return {
      gpuName: gpu?.name ?? 'CPU / 核显',
      vramGB: vram,
      ramGB,
      recommendedCtx: 8192,
      maxCtx: 16384,
      summary: `未检测到独立大显存（系统内存 ${ramGB} GB），推荐 8192，最高 16384`
    }
  }
  return {
    gpuName: gpu?.name ?? 'CPU / 核显',
    vramGB: vram,
    ramGB,
    recommendedCtx: 4096,
    maxCtx: 8192,
    summary: `未检测到独立大显存（系统内存 ${ramGB} GB），推荐 4096，最高 8192`
  }
}

export async function detectHardwareProfile(): Promise<HardwareProfile> {
  if (cachedProfile) return cachedProfile
  const ramGB = Math.max(1, Math.round(totalmem() / 1024 ** 3))
  const gpu = (await detectNvidiaGpu()) ?? (await detectWindowsGpuFallback())
  cachedProfile = computeLimits(gpu, ramGB)
  return cachedProfile
}
