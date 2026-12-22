// File helpers for the web build and the Tauri desktop build.
//
// Web: Chromium exposes the File System Access API, which lets us keep a
// writable handle to the file the user picked. Firefox/Safari fall back to
// upload/download.
//
// Desktop: Tauri talks to the OS through small Rust commands, so we keep an
// absolute path as the writable binding. Both paths are represented by the same
// `{ kind, ... }` binding object so the rest of the app stays platform-agnostic.

import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { isTauri } from '../platform'

const YAML_TYPES = [
  {
    description: 'Blueprint draft.yaml',
    accept: {
      'application/yaml': ['.yaml', '.yml'],
      'text/yaml': ['.yaml', '.yml'],
    },
  },
]

const DEFAULT_NAME = 'draft.yaml'

function browserBinding(handle) {
  return {
    kind: 'browser',
    handle,
    name: handle?.name || DEFAULT_NAME,
  }
}

function tauriBinding(path, name) {
  return {
    kind: 'tauri',
    path,
    name: name || path.split(/[\\/]/).pop() || DEFAULT_NAME,
  }
}

function normalizeBinding(binding) {
  if (!binding) return null
  if (binding.kind) return binding
  // Legacy/raw FileSystemFileHandle.
  if (typeof binding.getFile === 'function') return browserBinding(binding)
  return null
}

function browserFileSystemAvailable() {
  return (
    typeof window !== 'undefined' &&
    typeof window.showOpenFilePicker === 'function' &&
    typeof window.showSaveFilePicker === 'function'
  )
}

/** Can this platform keep a file linked for automatic saves? */
export function supportsFileBinding() {
  return isTauri() || browserFileSystemAvailable()
}

// Kept as an alias for callers that predate the Tauri migration.
export const supportsFileSystemAccess = supportsFileBinding

export function isAbortError(error) {
  return error?.name === 'AbortError' || error?.code === 20
}

/** Read a file binding (browser handle or Tauri path) into text. */
export async function readDraftHandle(handle) {
  const binding = normalizeBinding(handle)
  if (!binding) throw new Error('No file was selected.')

  if (binding.kind === 'tauri') {
    const file = await invoke('read_draft_path', { path: binding.path })
    return {
      handle: tauriBinding(file.path, file.name),
      name: file.name,
      text: file.text,
    }
  }

  const file = await binding.handle.getFile()
  return { handle: binding, name: file.name, text: await file.text() }
}

/** Open a YAML draft with the platform file picker. */
export async function openDraftFile() {
  if (isTauri()) {
    const picked = await invoke('open_draft')
    if (!picked) return null
    return {
      handle: tauriBinding(picked.path, picked.name),
      name: picked.name,
      text: picked.text,
    }
  }

  const [handle] = await window.showOpenFilePicker({
    types: YAML_TYPES,
    multiple: false,
    excludeAcceptAllOption: false,
  })
  return readDraftHandle(browserBinding(handle))
}

/** Ask for a save target without writing anything yet. */
export async function chooseDraftSaveTarget(suggestedName = DEFAULT_NAME) {
  if (isTauri()) {
    const path = await invoke('choose_draft_save_path', { suggestedName })
    return path ? tauriBinding(path) : null
  }
  if (!browserFileSystemAvailable()) return null
  const handle = await window.showSaveFilePicker({ suggestedName, types: YAML_TYPES })
  return browserBinding(handle)
}

async function ensureWritePermission(handle) {
  if (!handle?.createWritable) return false
  if (typeof handle.queryPermission !== 'function') return true

  const options = { mode: 'readwrite' }
  let permission = await handle.queryPermission(options)
  if (permission === 'prompt' && typeof handle.requestPermission === 'function') {
    permission = await handle.requestPermission(options)
  }
  return permission === 'granted'
}

/** Write text back to a linked file (browser handle or Tauri path). */
export async function writeDraftHandle(handle, text) {
  const binding = normalizeBinding(handle)
  if (!binding) throw new Error('This file is not linked to a writable location.')

  if (binding.kind === 'tauri') {
    await invoke('write_draft_file', { path: binding.path, contents: text })
    return
  }

  const browserHandle = binding.handle
  if (!(await ensureWritePermission(browserHandle))) {
    throw new Error('Write permission was not granted for this file.')
  }

  const writable = await browserHandle.createWritable()
  try {
    await writable.write(text)
  } finally {
    await writable.close()
  }
}

/**
 * Save a copy through the platform save dialog. Used by the Download/Export
 * button; unlike Import, the returned file is not linked for autosave.
 */
export async function saveDraftAs(text, suggestedName = DEFAULT_NAME) {
  if (isTauri()) {
    const saved = await invoke('save_draft', { contents: text, suggestedName })
    return saved
      ? { handle: tauriBinding(saved.path, saved.name), name: saved.name }
      : null
  }

  const blob = new Blob([text], { type: 'text/yaml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = suggestedName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
  return { handle: null, name: suggestedName }
}

/** Read a dropped browser file, keeping its writable handle when exposed. */
export async function readDroppedFile(dataTransfer) {
  const item = dataTransfer?.items?.[0]
  if (item && typeof item.getAsFileSystemHandle === 'function') {
    try {
      const handle = await item.getAsFileSystemHandle()
      if (handle?.kind === 'file') return readDraftHandle(browserBinding(handle))
    } catch {
      // Fall through to a plain File (read-only).
    }
  }

  const file = dataTransfer?.files?.[0]
  if (!file) return null
  return { handle: null, name: file.name, text: await file.text() }
}

/** Read a path supplied by a Tauri native drag/drop event. */
export async function readDraftPath(path) {
  const file = await invoke('read_draft_path', { path })
  return {
    handle: tauriBinding(file.path, file.name),
    name: file.name,
    text: file.text,
  }
}

/**
 * Subscribe to Tauri's native file drop events. Returns an unlisten function,
 * or a no-op on the web where HTML5 drag/drop is used instead.
 */
export function onNativeFileDrop({ onDrop, onDragState } = {}) {
  if (!isTauri()) return Promise.resolve(() => {})

  return getCurrentWebview().onDragDropEvent(async (event) => {
    const payload = event?.payload || {}

    if (payload.type === 'enter' || payload.type === 'over') {
      onDragState?.(true)
      return
    }
    if (payload.type === 'leave') {
      onDragState?.(false)
      return
    }
    if (payload.type !== 'drop') return

    onDragState?.(false)
    const path = payload.paths?.[0]
    if (!path) return

    try {
      onDrop?.(await readDraftPath(path))
    } catch (error) {
      onDrop?.(null, error)
    }
  })
}
