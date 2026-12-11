import { useRef, useState } from 'react'
import { importDraft } from '../blueprint/importer'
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
  const [error, setError] = useState('')
  const [pending, setPending] = useState(null)
  const [dragging, setDragging] = useState(false)
  const fileInputRef = useRef(null)

  const readFile = async (file) => {
    if (!file) return
    setError('')
    setPending(null)
    try {
      const content = await file.text()
      setText(content)
      setFileName(file.name)
    } catch {
      setError(`Could not read ${file.name}.`)
    }
  }

  const handleDrop = (event) => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files?.[0]
    if (file) readFile(file)
  }

  const parse = () => {
    setError('')
    setPending(null)
    try {
      const result = importDraft(text)
      if (result.warnings.length) setPending(result)
      else onImport(result)
    } catch (parseError) {
      setError(parseError.message)
    }
  }

  const warnings = pending?.warnings || []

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
            <p>Paste a Blueprint draft or choose a file from disk.</p>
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
          className={`import-drop${dragging ? ' is-dragging' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') fileInputRef.current?.click()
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
            {fileName ? (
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
            Supports models, controllers and seeders
          </span>
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!text.trim()}
            onClick={pending ? () => onImport(pending) : parse}
          >
            {pending ? 'Import anyway' : 'Import draft'}
          </button>
        </div>
      </div>
    </div>
  )
}
