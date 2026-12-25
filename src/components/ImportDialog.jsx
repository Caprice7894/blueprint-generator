import { useCallback, useEffect, useRef, useState } from 'react'
import { importDraft } from '../blueprint/importer'
import {
  isAbortError,
  onNativeFileDrop,
  openDraftFile,
  readDroppedFile,
  supportsFileBinding,
} from '../blueprint/fileSystem'
import { AlertIcon, CheckIcon, InfoIcon, UploadIcon, XIcon } from './icons'

const EXAMPLE = `models:
  Post:
    title: string:400
    content: longText
    relationships:
      belongsTo: User

controllers:
  Post:
    resource: web

seeders: Post`

export default function ImportDialog({ onClose, onImport }) {
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState('')
  const [fileHandle, setFileHandle] = useState(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(null)
  const [dragging, setDragging] = useState(false)
  const fileInputRef = useRef(null)

  const loadFile = useCallback((file) => {
    setError('')
    setPending(null)
    setText(file.text)
    setFileName(file.name)
    setFileHandle(file.handle || null)
  }, [])

  useEffect(() => {
    let disposed = false
    let unlisten = null

    onNativeFileDrop({
      onDragState: setDragging,
      onDrop: (file, dropError) => {
        if (dropError) {
          setError('Could not read the dropped file.')
          return
        }
        if (file) loadFile(file)
      },
    })
      .then((stop) => {
        if (disposed) stop()
        else unlisten = stop
      })
      .catch(() => {
        // Native drag/drop is optional; the web fallback still works.
      })

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [loadFile])

  const readFile = async (file) => {
    if (!file) return
    setError('')
    setPending(null)
    try {
      loadFile({ name: file.name, text: await file.text(), handle: null })
    } catch {
      setError(`Could not read ${file.name}.`)
    }
  }

  const chooseFile = async () => {
    if (!supportsFileBinding()) {
      fileInputRef.current?.click()
      return
    }

    try {
      const picked = await openDraftFile()
      if (picked) loadFile(picked)
    } catch (cause) {
      if (!isAbortError(cause)) setError('Could not open that file.')
    }
  }

  const handleDrop = async (event) => {
    event.preventDefault()
    setDragging(false)
    try {
      const dropped = await readDroppedFile(event.dataTransfer)
      if (dropped) loadFile(dropped)
    } catch {
      setError('Could not read the dropped file.')
    }
  }

  const parse = () => {
    setError('')
    setPending(null)
    try {
      const result = importDraft(text)
      if (result.warnings.length) setPending(result)
      else onImport(result, { handle: fileHandle, name: fileName })
    } catch (parseError) {
      setError(parseError.message)
    }
  }

  const accept = () => {
    if (!pending) return
    onImport(pending, { handle: fileHandle, name: fileName })
  }

  const warnings = pending?.warnings || []
  const linked = Boolean(fileHandle)

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={onClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <div
        className="import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="import-dialog__head">
          <span className="import-dialog__icon">
            <UploadIcon size={17} />
          </span>
          <div className="import-dialog__title">
            <h2 id="import-title">Import draft.yaml</h2>
            <p>Paste a Blueprint draft or open a file from disk.</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            title="Close"
            aria-label="Close import dialog"
          >
            <XIcon size={15} />
          </button>
        </div>

        <div
          className={`import-drop${dragging ? ' is-dragging' : ''}${linked ? ' is-linked' : ''}`}
          role="button"
          tabIndex={0}
          onClick={chooseFile}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') chooseFile()
          }}
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <UploadIcon size={18} />
          <span>
            {linked ? (
              <>
                Linked to <strong>{fileName}</strong> · edits save back to this file
              </>
            ) : fileName ? (
              <>
                Loaded <strong>{fileName}</strong>
              </>
            ) : (
              <>
                Drop a <strong>.yaml</strong> file here or click to browse
              </>
            )}
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept=".yaml,.yml,text/yaml,text/x-yaml,text/plain"
            hidden
            onChange={(event) => readFile(event.target.files?.[0])}
          />
        </div>

        <textarea
          className="import-textarea"
          value={text}
          spellCheck={false}
          placeholder={EXAMPLE}
          aria-label="draft.yaml contents"
          onChange={(event) => {
            setText(event.target.value)
            setPending(null)
            setError('')
          }}
        />

        {error && (
          <div className="import-error">
            <AlertIcon size={13} />
            <span>{error}</span>
          </div>
        )}

        {pending && (
          <div className="import-warnings">
            <div className="import-warnings__head">
              <InfoIcon size={13} />
              <strong>Imported with {warnings.length} warning{warnings.length === 1 ? '' : 's'}</strong>
            </div>
            <ul>
              {warnings.slice(0, 8).map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
            {warnings.length > 8 && <p>+{warnings.length - 8} more</p>}
          </div>
        )}

        <div className="import-dialog__foot">
          <span className="import-dialog__hint">
            <CheckIcon size={12} />
            {supportsFileBinding()
              ? 'Open a file to keep it in sync automatically'
              : 'Supports models, controllers and seeders'}
          </span>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!text.trim()}
            onClick={pending ? accept : parse}
          >
            {pending ? 'Import anyway' : 'Import draft'}
          </button>
        </div>
      </div>
    </div>
  )
}
