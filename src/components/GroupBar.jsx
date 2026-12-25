import { useRef, useState } from 'react'
import { ChevronIcon, FolderIcon } from './icons'

export default function GroupBar({
  group,
  classPath = '',
  effectiveClass = '',
  count,
  onExit,
  onRename,
  onSetClass,
  onUngroup,
}) {
  const [draft, setDraft] = useState(group)
  const [classDraft, setClassDraft] = useState(classPath || '')
  const cancelRef = useRef(false)
  const classCancelRef = useRef(false)

  const submit = () => {
    if (cancelRef.current) {
      cancelRef.current = false
      setDraft(group)
      return
    }
    const accepted = onRename(group, draft)
    setDraft(accepted || group)
  }

  const submitClass = () => {
    if (classCancelRef.current) {
      classCancelRef.current = false
      setClassDraft(classPath || '')
      return
    }
    const accepted = onSetClass(group, classDraft)
    setClassDraft(accepted === null ? classPath || '' : accepted)
  }

  return (
    <div className="group-bar" role="region" aria-label={`Group ${group}`}>
      <button
        type="button"
        className="group-bar__back"
        onClick={onExit}
        title="Back to all nodes (Esc)"
      >
        <ChevronIcon size={14} className="group-bar__back-icon" />
        All nodes
      </button>

      <span className="group-bar__sep" />

      <span className="group-bar__icon">
        <FolderIcon size={14} />
      </span>

      <input
        className="group-bar__name"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={submit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          }
          if (event.key === 'Escape') {
            event.preventDefault()
            cancelRef.current = true
            event.currentTarget.blur()
          }
        }}
        aria-label="Group name"
        spellCheck={false}
      />

      <label className="group-bar__class" title="Laravel namespace for models in this group. Controllers are not prefixed.">
        <span>Model class</span>
        <input
          className="group-bar__class-input"
          value={classDraft}
          onChange={(event) => setClassDraft(event.target.value)}
          onBlur={submitClass}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.currentTarget.blur()
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              classCancelRef.current = true
              event.currentTarget.blur()
            }
          }}
          placeholder={effectiveClass || 'Namespace'}
          aria-label="Group model class name"
          spellCheck={false}
        />
      </label>

      <span className="group-bar__count">
        {count} {count === 1 ? 'node' : 'nodes'}
      </span>

      <button
        type="button"
        className="group-bar__ungroup"
        onClick={onUngroup}
        title="Remove this group and keep its nodes"
      >
        Ungroup
      </button>
    </div>
  )
}
