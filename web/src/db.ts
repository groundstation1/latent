import type { Recipe } from '../../engine'

export interface Session {
  name: string
  file: Blob | null // null = built-in test scene
  recipe: Recipe
  look: string
}
export interface UserPreset {
  id: string
  name: string
  recipe: Recipe
}

let db: Promise<IDBDatabase> | undefined
const open = () =>
  (db ??= new Promise((resolve, reject) => {
    const q = indexedDB.open('latent', 1)
    q.onupgradeneeded = () => {
      q.result.createObjectStore('session')
      q.result.createObjectStore('presets', { keyPath: 'id' })
    }
    q.onsuccess = () => resolve(q.result)
    q.onerror = () => reject(q.error)
  }))
async function run<T>(store: string, mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction(store, mode)
  const q = f(tx.objectStore(store))
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(q.result)
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Could not save on this device'))
  })
}
export const saveFile = (v: Pick<Session, 'name' | 'file'>) => run('session', 'readwrite', (s) => s.put(v, 'file'))
export const saveEdit = (v: Pick<Session, 'recipe' | 'look'>) => run('session', 'readwrite', (s) => s.put(v, 'edit'))
export async function loadSession(): Promise<Session | null> {
  const f = await run<Pick<Session, 'name' | 'file'> | undefined>('session', 'readonly', (s) => s.get('file'))
  const e = await run<Pick<Session, 'recipe' | 'look'> | undefined>('session', 'readonly', (s) => s.get('edit'))
  return f && e ? { ...f, ...e } : null
}
export const savePreset = (p: UserPreset) => run('presets', 'readwrite', (s) => s.put(p))
export const deletePreset = (id: string) => run('presets', 'readwrite', (s) => s.delete(id))
export const loadPresets = () => run<UserPreset[]>('presets', 'readonly', (s) => s.getAll())
