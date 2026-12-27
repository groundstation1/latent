import { decode } from './curves'

/**
 * Suggests an exposure correction in stops from the photo's own tones (encoded 0..1).
 * Moves typical brightness most of the way to middle grey and protects highlights.
 */
export function autoExposure(tone: Float32Array): number {
  const lin = Float32Array.from(tone, decode).sort()
  const at = (p: number) => Math.max(1e-4, lin[Math.min(lin.length - 1, Math.floor(p * lin.length))])
  const logMean = lin.reduce((s, v) => s + Math.log2(Math.max(v, 1e-3)), 0) / lin.length
  const typical = (Math.log2(at(0.5)) + logMean) / 2
  // 70% of the way: dark scenes should still read as dark
  const wanted = (Math.log2(0.18) - typical) * 0.7
  // Brighten only as far as the bright 3% allow
  const room = Math.max(0, Math.log2(1 / at(0.97)))
  return Math.round(Math.min(2.5, Math.max(-2, Math.min(wanted, room))) * 20) / 20
}
