import { mount } from 'svelte'
import App from './App.svelte'
import './app.css'

mount(App, { target: document.getElementById('app')! })
if (import.meta.env.PROD) void navigator.serviceWorker?.register('./sw.js')
if (import.meta.env.DEV) {
  const [{ editor }, { exportPhoto }] = await Promise.all([import('./state.svelte'), import('./files')])
  Object.assign(window, { dev: { editor, exportPhoto } })
}
