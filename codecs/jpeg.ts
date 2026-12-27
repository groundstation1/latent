import { ascii, concat, type Bytes } from './bytes'

/** Baseline JPEG encoder, 4:4:4, fed with float RGB strips so nothing is rounded twice. */
const ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]
const QY = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99]
const QC = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, ...new Array(32).fill(99)]
const hex = (s: string) => Uint8Array.from(s.match(/../g)!, (h) => parseInt(h, 16))
const DCY = { n: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], v: hex('000102030405060708090a0b') }
const DCC = { n: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], v: hex('000102030405060708090a0b') }
const ACY = {
  n: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125],
  v: hex('01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa'),
}
const ACC = {
  n: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119],
  v: hex('0001020311040521310612415107617113223281081442 91a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa'.replace(' ', '')),
}
type Spec = { n: number[]; v: Uint8Array }
function codes(t: Spec) {
  const code = new Uint16Array(256)
  const size = new Uint8Array(256)
  let c = 0
  let k = 0
  for (let l = 1; l <= 16; l++) {
    for (let i = 0; i < t.n[l - 1]; i++) {
      code[t.v[k]] = c++
      size[t.v[k++]] = l
    }
    c <<= 1
  }
  return { code, size }
}
const HD = [codes(DCY), codes(DCC)]
const HA = [codes(ACY), codes(ACC)]
const COS = Float32Array.from({ length: 64 }, (_, i) => {
  const u = i >> 3
  const x = i & 7
  return (u ? 0.5 : Math.SQRT1_2 / 2) * Math.cos(((2 * x + 1) * u * Math.PI) / 16)
})

export class JpegEncoder {
  private buf = new Uint8Array(1 << 20)
  private n = 0
  private acc = 0
  private bits = 0
  private dc = [0, 0, 0]
  private q: Uint8Array[]
  private tmp = new Float32Array(64)
  private blk = new Float32Array(64)
  private zz = new Int32Array(64)
  private noise = 12345

  constructor(private w: number, private h: number, quality: number) {
    if (w > 65535 || h > 65535) throw new Error('JPEG files can be at most 65535 pixels per side. Use TIFF instead.')
    const s = quality < 50 ? 5000 / quality : 200 - quality * 2
    this.q = [QY, QC].map((t) => Uint8Array.from(t, (v) => Math.min(255, Math.max(1, Math.floor((v * s + 50) / 100)))))
  }

  header(exif: Bytes | null, icc: Bytes): Bytes {
    const seg = (m: number, ...body: Uint8Array[]) => {
      const b = concat(body)
      return concat([Uint8Array.of(0xff, m, (b.length + 2) >> 8, (b.length + 2) & 255), b])
    }
    const dht = (cls: number, t: Spec) => concat([Uint8Array.of(cls), Uint8Array.from(t.n), t.v])
    const { w, h } = this
    return concat([
      Uint8Array.of(0xff, 0xd8),
      seg(0xe0, ascii('JFIF\0'), Uint8Array.of(1, 1, 0, 0, 1, 0, 1, 0, 0)),
      ...(exif ? [seg(0xe1, ascii('Exif\0\0'), exif)] : []),
      seg(0xe2, ascii('ICC_PROFILE\0'), Uint8Array.of(1, 1), icc),
      ...this.q.map((q, i) => seg(0xdb, Uint8Array.of(i), Uint8Array.from(ZZ, (z) => q[z]))),
      seg(0xc0, Uint8Array.of(8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1)),
      seg(0xc4, dht(0x00, DCY), dht(0x10, ACY), dht(0x01, DCC), dht(0x11, ACC)),
      seg(0xda, Uint8Array.of(3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0)),
    ])
  }

  private put(v: number, len: number) {
    this.acc = (this.acc << len) | v
    this.bits += len
    while (this.bits >= 8) {
      const b = (this.acc >>> (this.bits - 8)) & 255
      this.buf[this.n++] = b
      if (b === 255) this.buf[this.n++] = 0
      this.bits -= 8
    }
    this.acc &= (1 << this.bits) - 1
  }

  private block(c: number) {
    const { blk, tmp, zz } = this
    const t = c ? 1 : 0
    const q = this.q[t]
    for (let y = 0; y < 64; y += 8)
      for (let u = 0; u < 8; u++) {
        let s = 0
        for (let x = 0; x < 8; x++) s += blk[y + x] * COS[u * 8 + x]
        tmp[y + u] = s
      }
    for (let i = 0; i < 64; i++) {
      const z = ZZ[i]
      const v = z >> 3
      const u = z & 7
      let s = 0
      for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * COS[v * 8 + y]
      zz[i] = Math.round(s / q[z])
    }
    const emit = (h: { code: Uint16Array; size: Uint8Array }, run: number, val: number) => {
      const a = Math.abs(val)
      const n = 32 - Math.clz32(a)
      const sym = (run << 4) | n
      this.put(h.code[sym], h.size[sym])
      if (n) this.put(val < 0 ? val + (1 << n) - 1 : val, n)
    }
    emit(HD[t], 0, zz[0] - this.dc[c])
    this.dc[c] = zz[0]
    let run = 0
    let last = 63
    while (last > 0 && !zz[last]) last--
    for (let i = 1; i <= last; i++) {
      if (!zz[i]) {
        run++
        continue
      }
      while (run > 15) {
        this.put(HA[t].code[0xf0], HA[t].size[0xf0])
        run -= 16
      }
      emit(HA[t], run, zz[i])
      run = 0
    }
    if (last < 63) this.put(HA[t].code[0], HA[t].size[0])
  }

  /** rows must be a multiple of 8, except for the last strip. */
  strip(rgb: Float32Array, rows: number): Bytes {
    const w = this.w
    const need = w * rows * 6 + 4096
    if (this.buf.length < need) this.buf = new Uint8Array(need)
    this.n = 0
    const planes = [new Float32Array(64), new Float32Array(64), new Float32Array(64)]
    for (let by = 0; by < rows; by += 8)
      for (let bx = 0; bx < w; bx += 8) {
        let grey = true
        for (let y = 0; y < 8; y++)
          for (let x = 0; x < 8; x++) {
            const p = (Math.min(rows - 1, by + y) * w + Math.min(w - 1, bx + x)) * 3
            const r = rgb[p] * 255
            const g = rgb[p + 1] * 255
            const b = rgb[p + 2] * 255
            if (r !== g || g !== b) grey = false
            const i = y * 8 + x
            this.noise = (Math.imul(this.noise, 1664525) + 1013904223) | 0
            const n = this.noise / 4294967296
            planes[0][i] = 0.299 * r + 0.587 * g + 0.114 * b - 128 + n * 0.5
            planes[1][i] = -0.168736 * r - 0.331264 * g + 0.5 * b
            planes[2][i] = 0.5 * r - 0.418688 * g - 0.081312 * b
          }
        if (grey) {
          planes[1].fill(0)
          planes[2].fill(0)
        }
        for (let c = 0; c < 3; c++) {
          this.blk = planes[c]
          this.block(c)
        }
      }
    return this.buf.slice(0, this.n)
  }

  end(): Bytes {
    this.n = 0
    if (this.bits) this.put((1 << (8 - this.bits)) - 1, 8 - this.bits)
    return concat([this.buf.slice(0, this.n), Uint8Array.of(0xff, 0xd9)])
  }
}
