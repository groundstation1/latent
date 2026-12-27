import { isZip, readZip, writeZip } from '../../codecs/zip'
import { parseRecipe, type Recipe } from '../../engine'
import type { Session } from './db'

/**
 * An editable file is an ordinary zip under its own extension: the untouched original
 * and the settings. The finished JPEG is exported next to it as its own file. Renamed to .zip, any computer can open it.
 */
export const PROJECT_EXTENSION = 'latent'
const KIND = 'latent-edit'

export async function writeProject(s: Session): Promise<File> {
  const original = s.file && `original/${s.name.replace(/[/\\]/g, '_')}`
  const settings = { kind: KIND, version: 1, name: s.name, original, type: s.file?.type ?? '', look: s.look, recipe: s.recipe }
  const files = [
    { name: 'settings.json', data: new Blob([JSON.stringify(settings, null, 2)]) as Blob },
  ]
  if (s.file && original) files.push({ name: original, data: s.file })
  const base = s.name.replace(/\.[^.]+$/, '') || 'photo'
  return new File(await writeZip(files), `${base}.${PROJECT_EXTENSION}`, { type: 'application/octet-stream' })
}

export const isProject = isZip

export async function readProject(b: Blob): Promise<Session> {
  const zip = await readZip(b)
  const entry = zip.get('settings.json')
  if (!entry) throw new Error('This is a zip file, but not one saved by this app.')
  const s = JSON.parse(await (await entry()).text()) as { kind?: unknown; version?: unknown; name?: unknown; original?: unknown; type?: unknown; look?: unknown; recipe?: unknown }
  if (s.kind !== KIND) throw new Error('This is a zip file, but not one saved by this app.')
  if (s.version !== 1) throw new Error('This file was saved by a newer version of the app.')
  if (typeof s.name !== 'string' || typeof s.look !== 'string') throw new Error('The settings in this file are damaged.')
  const recipe: Recipe = parseRecipe(s.recipe)
  let file: Blob | null = null
  if (s.original !== null) {
    const photo = zip.get(String(s.original))
    if (!photo) throw new Error('The original photo is missing from this file.')
    file = new Blob([await photo()], { type: typeof s.type === 'string' ? s.type : '' })
  }
  return { name: s.name, file, recipe, look: s.look }
}
