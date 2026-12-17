// File System Access helpers.
//
// Chromium browsers let a web page keep a handle to a file the user picked and
// write back to it, which is what makes import/save behave like a desktop app.
// Firefox and Safari do not expose this API, so the app falls back to upload and
// download without file binding.

const YAML_TYPES = [
  {
    description: 'Blueprint draft.yaml',
    accept: {
      'application/yaml': ['.yaml', '.yml'],
      'text/yaml': ['.yaml', '.yml'],
    },
  },
]

export function supportsFileSystemAccess() {
  return (
    typeof window !== 'undefined' &&
    typeof window.showOpenFilePicker === 'function' &&
    typeof window.showSaveFilePicker === 'function'
  )
}

export function isAbortError(error) {
  return error?.name === 'AbortError' || error?.code === 20
}

export async function readDraftHandle(handle) {
  const file = await handle.getFile()
  return { handle, name: file.name, text: await file.text() }
}

export async function openDraftFile() {
  const [handle] = await window.showOpenFilePicker({
    types: YAML_TYPES,
    multiple: false,
    excludeAcceptAllOption: false,
  })
  return readDraftHandle(handle)
}

export async function chooseDraftSaveTarget(suggestedName = 'draft.yaml') {
  return window.showSaveFilePicker({ suggestedName, types: YAML_TYPES })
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

export async function writeDraftHandle(handle, text) {
  if (!(await ensureWritePermission(handle))) {
    throw new Error('Write permission was not granted for this file.')
  }

  const writable = await handle.createWritable()
  try {
    await writable.write(text)
  } finally {
    await writable.close()
  }
}

/** Read a dropped file, keeping its writable handle when the browser exposes one. */
export async function readDroppedFile(dataTransfer) {
  const item = dataTransfer?.items?.[0]
  if (item && typeof item.getAsFileSystemHandle === 'function') {
    try {
      const handle = await item.getAsFileSystemHandle()
      if (handle?.kind === 'file') return readDraftHandle(handle)
    } catch {
      // Fall through to a plain File (read-only).
    }
  }

  const file = dataTransfer?.files?.[0]
  if (!file) return null
  return { handle: null, name: file.name, text: await file.text() }
}
