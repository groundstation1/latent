export type Bytes = Uint8Array<ArrayBuffer>
export const ascii = (s: string): Bytes => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff)
export const text = (b: Uint8Array) => String.fromCharCode(...b)
export function concat(parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}
export async function pump(data: Bytes, stream: CompressionStream | DecompressionStream): Promise<Bytes> {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer())
}
export const inflate = (d: Bytes) => pump(d, new DecompressionStream('deflate'))
export const deflate = (d: Bytes) => pump(d, new CompressionStream('deflate'))
