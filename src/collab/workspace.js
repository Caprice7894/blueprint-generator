// Pure helpers for syncing a workspace (nodes + project name) over a data channel.

function round(value) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.round(number * 100) / 100 : 0
}

export function canonicalNode(node) {
  return {
    id: node.id,
    type: node.type,
    position: { x: round(node.position?.x), y: round(node.position?.y) },
    data: node.data,
  }
}

export function canonicalWorkspace(nodes, projectName) {
  return {
    projectName: String(projectName || ''),
    nodes: (nodes || []).map(canonicalNode),
  }
}

export function workspaceSignature(workspace) {
  const text = JSON.stringify(workspace)
  // Compact 64-bit-ish fingerprint so snapshots do not retain full JSON copies.
  let first = 0x811c9dc5
  let second = 0x9e3779b9
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    first = Math.imul(first ^ code, 0x01000193)
    second = Math.imul(second ^ code, 0x85ebca6b)
  }
  return `${(first >>> 0).toString(36)}:${(second >>> 0).toString(36)}`
}

function sameNode(left, right) {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function clearOrphanControllerLinks(nodes) {
  const modelIds = new Set(
    nodes.filter((node) => node.type === 'model').map((node) => node.id),
  )
  return nodes.map((node) =>
    node.type === 'controller' && node.data?.modelId && !modelIds.has(node.data.modelId)
      ? { ...node, data: { ...node.data, modelId: null } }
      : node,
  )
}

/** Replace the canvas with an authoritative remote snapshot, keeping local selection. */
export function applyRemoteNodes(currentNodes, remoteNodes) {
  const selected = new Set(
    (currentNodes || []).filter((node) => node.selected).map((node) => node.id),
  )
  const existing = new Map((currentNodes || []).map((node) => [node.id, node]))
  const next = (remoteNodes || []).map((node) => {
    const previous = existing.get(node.id)
    return {
      ...(previous || {}),
      id: node.id,
      type: node.type,
      position: node.position,
      data: node.data,
      selected: selected.has(node.id),
    }
  })
  return clearOrphanControllerLinks(next)
}

/**
 * Host-side merge: compare the guest's snapshot with the state the host last
 * sent to that guest. Only nodes/project fields the guest actually touched are
 * applied, so simultaneous edits to different nodes do not clobber each other.
 */
export function mergeWorkspace(current, base, incoming) {
  const baseNodes = new Map(
    (base?.nodes || []).map((node) => [node.id, canonicalNode(node)]),
  )
  const incomingNodes = new Map(
    (incoming?.nodes || []).map((node) => [node.id, canonicalNode(node)]),
  )
  const currentNodes = new Map(
    (current?.nodes || []).map((node) => [node.id, node]),
  )
  const order = (current?.nodes || []).map((node) => node.id)

  for (const node of incomingNodes.values()) {
    const baseNode = baseNodes.get(node.id)
    if (baseNode && sameNode(node, baseNode)) continue

    const previous = currentNodes.get(node.id)
    if (previous) {
      currentNodes.set(node.id, {
        ...previous,
        type: node.type,
        position: node.position,
        data: node.data,
      })
    } else {
      currentNodes.set(node.id, node)
      order.push(node.id)
    }
  }

  for (const node of baseNodes.values()) {
    if (!incomingNodes.has(node.id)) currentNodes.delete(node.id)
  }

  return {
    nodes: clearOrphanControllerLinks(
      order.filter((id) => currentNodes.has(id)).map((id) => currentNodes.get(id)),
    ),
    projectName:
      incoming?.projectName !== base?.projectName
        ? String(incoming?.projectName ?? current?.projectName ?? '')
        : String(current?.projectName ?? ''),
  }
}

/**
 * Guest-side reconciliation for a snapshot received from the host.
 *
 * `base` is the last host snapshot the guest acknowledged, `local` is the
 * guest's current (possibly ahead) canvas and `incoming` is the new host
 * snapshot. Local edits that the host has not acknowledged yet are merged on
 * top of the host snapshot instead of being overwritten, so typing quickly
 * while a sync round-trip is in flight no longer reverts characters.
 */
export function reconcileGuestWorkspace({ local, base, incoming }) {
  const localWorkspace = canonicalWorkspace(local?.nodes, local?.projectName)
  const incomingWorkspace = canonicalWorkspace(incoming?.nodes, incoming?.projectName)
  const localSignature = workspaceSignature(localWorkspace)
  const incomingSignature = workspaceSignature(incomingWorkspace)

  if (!base) {
    return {
      workspace: incomingWorkspace,
      changed: localSignature !== incomingSignature,
      pendingLocal: false,
    }
  }

  const baseWorkspace = canonicalWorkspace(base.nodes, base.projectName)
  const baseSignature = workspaceSignature(baseWorkspace)

  // The host only echoed the snapshot we already acknowledged: keep any newer
  // local edits (and their pending debounce timer) untouched.
  if (incomingSignature === baseSignature) {
    return {
      workspace: localWorkspace,
      changed: false,
      pendingLocal: localSignature !== incomingSignature,
    }
  }

  // No pending local edits: the host snapshot wins outright.
  if (localSignature === baseSignature) {
    return {
      workspace: incomingWorkspace,
      changed: localSignature !== incomingSignature,
      pendingLocal: false,
    }
  }

  // Both sides changed: apply local changes relative to `base` on top of the
  // host snapshot, so pending local edits win on conflicting nodes.
  const merged = mergeWorkspace(incomingWorkspace, baseWorkspace, localWorkspace)
  const mergedWorkspace = canonicalWorkspace(merged.nodes, merged.projectName)
  const mergedSignature = workspaceSignature(mergedWorkspace)
  return {
    workspace: mergedWorkspace,
    changed: mergedSignature !== localSignature,
    pendingLocal: mergedSignature !== incomingSignature,
  }
}
