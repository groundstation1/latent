import { CRC } from './encode'

/** Minimal zip files: stored entries out, stored or deflated entries in. */
async function crc32(b: Blob): Promise<number> {
  let c = 0xffffffff
  const step = 1 << 22
  for (let at = 0; at < b.size; at += step) for (const v of new Uint8Array(await b.slice(at, at + step).arrayBuffer())) c = CRC[(c ^ v) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const LIMIT = 0xfffffffe

export async function writeZip(files: { name: string; data: Blob }[]): Promise<Blob[]> {
  const body: Blob[] = []
  const list: Blob[] = []
  let at = 0
  let listSize = 0
  for (const f of files) {
    const name = new TextEncoder().encode(f.name)
    const crc = await crc32(f.data)
    if (at + f.data.size + 1024 > LIMIT) throw new Error('This photo is too large for an editable file (4 GB limit).')
    // version, UTF-8 names, stored, 1 Jan 1980
    const common = (v: DataView, o: number) => {
      v.setUint16(o, 20, true)
      v.setUint16(o + 2, 0x0800, true)
      v.setUint16(o + 8, 0x21, true)
      v.setUint32(o + 10, crc, true)
      v.setUint32(o + 14, f.data.size, true)
      v.setUint32(o + 18, f.data.size, true)
      v.setUint16(o + 22, name.length, true)
    }
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    common(local, 4)
    const central = new DataView(new ArrayBuffer(46))
    central.setUint32(0, 0x02014b50, true)
    central.setUint16(4, 20, true)
    common(central, 6)
    central.setUint32(42, at, true)
    body.push(new Blob([local, name]), f.data)
    list.push(new Blob([central, name]))
    at += 30 + name.length + f.data.size
    listSize += 46 + name.length
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, listSize, true)
  end.setUint32(16, at, true)
  return [...body, ...list, new Blob([end])]
}

export async function isZip(b: Blob): Promise<boolean> {
  const v = new DataView(await b.slice(0, 4).arrayBuffer())
  return v.byteLength === 4 && v.getUint32(0, true) === 0x04034b50
}

export async function readZip(b: Blob): Promise<Map<string, () => Promise<Blob>>> {
  const broken = () => new Error('This file is damaged or incomplete.')
  const from = Math.max(0, b.size - 65557)
  const tail = new DataView(await b.slice(from).arrayBuffer())
  let e = tail.byteLength - 22
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--
  if (e < 0) throw broken()
  const start = tail.getUint32(e + 16, true)
  const dir = new DataView(await b.slice(start, start + tail.getUint32(e + 12, true)).arrayBuffer())
  const out = new Map<string, () => Promise<Blob>>()
  let p = 0
  for (let i = tail.getUint16(e + 10, true); i > 0; i--) {
    if (p + 46 > dir.byteLength || dir.getUint32(p, true) !== 0x02014b50) throw broken()
    const method = dir.getUint16(p + 10, true)
    const crc = dir.getUint32(p + 16, true)
    const packed = dir.getUint32(p + 20, true)
    const n = dir.getUint16(p + 28, true)
    const at = dir.getUint32(p + 42, true)
    if (p + 46 + n > dir.byteLength) throw broken()
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, n))
    out.set(name, async () => {
      const h = new DataView(await b.slice(at, at + 30).arrayBuffer())
      if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw broken()
      const data = at + 30 + h.getUint16(26, true) + h.getUint16(28, true)
      let file = b.slice(data, data + packed)
      if (method === 8) file = await new Response(file.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob()
      else if (method !== 0) throw new Error('This file uses a kind of compression that is not supported.')
      if ((await crc32(file)) !== crc) throw broken()
      return file
    })
    p += 46 + n + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true)
  }
  return out
}
