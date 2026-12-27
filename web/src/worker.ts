import { decodeDeep } from '../../codecs/decode'
import { createEncoder, type Encoder, type ExportInfo } from '../../codecs/encode'

export type Request =
  | { id: number; op: 'decode'; bytes: ArrayBuffer }
  | { id: number; op: 'begin'; info: ExportInfo }
  | { id: number; op: 'strip'; rgb: Float32Array<ArrayBuffer>; rows: number }
  | { id: number; op: 'end' }

let encoder: Encoder | undefined
async function handle(m: Request): Promise<unknown> {
  if (m.op === 'decode') return decodeDeep(new Uint8Array(m.bytes))
  if (m.op === 'begin') {
    encoder = createEncoder(m.info)
    return new Blob(await encoder.begin())
  }
  if (!encoder) throw new Error('Export was not started')
  return new Blob(m.op === 'strip' ? await encoder.strip(m.rgb, m.rows) : await encoder.end())
}
self.onmessage = async (e: MessageEvent<Request>) => {
  const id = e.data.id
  try {
    const value = await handle(e.data)
    const move = value && typeof value === 'object' && 'data' in value ? [(value as { data: Uint16Array }).data.buffer] : []
    self.postMessage({ id, value }, { transfer: move })
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
