import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { canonicalWorkspace, workspaceSignature } from '../collab/workspace'

const HISTORY_LIMIT = 50
const COALESCE_MS = 420

function entryFor(nodes, projectName) {
  const snapshot = canonicalWorkspace(nodes, projectName)
  return { snapshot, signature: workspaceSignature(snapshot) }
}

/** True when only transient fields (selection, measurements) changed. */
function sameHistoryContent(previous, nodes, projectName, previousProjectName) {
  if (!previous || previousProjectName !== projectName) return false
  if (previous.length !== nodes.length) return false
  for (let index = 0; index < nodes.length; index += 1) {
    const left = previous[index]
    const right = nodes[index]
    if (
      !left ||
      !right ||
      left.id !== right.id ||
      left.type !== right.type ||
      left.data !== right.data ||
      left.position?.x !== right.position?.x ||
      left.position?.y !== right.position?.y
    ) {
      return false
    }
  }
  return true
}

/**
 * Coalesced undo/redo for the workspace (nodes + project name).
 *
 * Rapid changes such as dragging a node or typing are recorded as one step
 * once the user pauses, and selection-only changes never create history
 * entries because `canonicalWorkspace` strips transient node fields.
 */
export function useWorkspaceHistory({ nodes, projectName, apply }) {
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)
  const [initialEntry] = useState(() => entryFor(nodes, projectName))

  const baselineRef = useRef(null)
  const latestRef = useRef(null)
  const previousContentRef = useRef(null)
  const pastRef = useRef([])
  const futureRef = useRef([])
  const timerRef = useRef(null)
  const applyingRef = useRef(false)

  const syncFlags = useCallback((current = null) => {
    const entry =
      current || entryFor(latestRef.current.nodes, latestRef.current.projectName)
    const pending = entry.signature !== baselineRef.current.signature
    setCanUndo(pastRef.current.length > 0 || pending)
    setCanRedo(futureRef.current.length > 0 && !pending)
  }, [])

  const commit = useCallback((current = null) => {
    const entry =
      current || entryFor(latestRef.current.nodes, latestRef.current.projectName)
    if (entry.signature === baselineRef.current.signature) return false

    pastRef.current.push(baselineRef.current)
    if (pastRef.current.length > HISTORY_LIMIT) pastRef.current.shift()
    baselineRef.current = entry
    futureRef.current = []
    return true
  }, [])

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }, [])

  useLayoutEffect(() => {
    if (!baselineRef.current) baselineRef.current = initialEntry
    latestRef.current = { nodes, projectName }
  })

  useEffect(() => clearTimer, [clearTimer])

  useEffect(() => {
    const previous = previousContentRef.current
    previousContentRef.current = { nodes, projectName }

    if (!applyingRef.current && !previous) return undefined
    if (
      !applyingRef.current &&
      sameHistoryContent(previous.nodes, nodes, projectName, previous.projectName)
    ) {
      return undefined
    }

    if (applyingRef.current) {
      applyingRef.current = false
      const current = entryFor(nodes, projectName)
      clearTimer()
      baselineRef.current = current
      syncFlags(current)
      return undefined
    }

    // A drag or fast typing run can fire this effect on every frame. Defer the
    // full workspace snapshot/signature until the user pauses so transient
    // allocations do not pile up on large canvases.
    clearTimer()
    setCanUndo(true)
    setCanRedo(false)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      const latest = entryFor(latestRef.current.nodes, latestRef.current.projectName)
      commit(latest)
      syncFlags(latest)
    }, COALESCE_MS)
    return undefined
  }, [nodes, projectName, clearTimer, commit, syncFlags])

  const restore = useCallback(
    (entry) => {
      applyingRef.current = true
      baselineRef.current = entry
      apply(entry.snapshot)
    },
    [apply],
  )

  const undo = useCallback(() => {
    clearTimer()
    commit()

    if (!pastRef.current.length) {
      syncFlags()
      return false
    }

    const previous = pastRef.current.pop()
    futureRef.current.push(baselineRef.current)
    restore(previous)
    setCanUndo(pastRef.current.length > 0)
    setCanRedo(futureRef.current.length > 0)
    return true
  }, [clearTimer, commit, restore, syncFlags])

  const redo = useCallback(() => {
    clearTimer()
    const current = entryFor(latestRef.current.nodes, latestRef.current.projectName)

    // Uncommitted edits invalidate the redo branch.
    if (current.signature !== baselineRef.current.signature) {
      syncFlags(current)
      return false
    }
    if (!futureRef.current.length) {
      syncFlags(current)
      return false
    }

    const next = futureRef.current.pop()
    pastRef.current.push(baselineRef.current)
    restore(next)
    setCanUndo(pastRef.current.length > 0)
    setCanRedo(futureRef.current.length > 0)
    return true
  }, [clearTimer, restore, syncFlags])

  return { undo, redo, canUndo, canRedo }
}
