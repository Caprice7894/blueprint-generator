// Canvas-only grouping. A group is stored on its member nodes, so it travels
// with the workspace (localStorage, collaboration snapshots and the layout
// comment block) without ever reaching the generated Blueprint YAML.
//
// Each grouped node carries:
//   data.group      visible group label
//   data.groupClass optional Laravel model namespace (e.g. "Billing/Invoices")
//   data.groupId    stable identity used when the display label is renamed
//
// Only models receive the namespace prefix in draft.yaml. Controllers keep
// their own names (usually already prefixed with "Api/").

const VALID_CLASS_PATH = /^[A-Za-z_][A-Za-z0-9_]*(?:[/\\][A-Za-z_][A-Za-z0-9_]*)*$/

let groupSequence = 0

function nextGroupId() {
  groupSequence += 1
  return `grp-${Date.now().toString(36)}-${groupSequence}`
}

export function groupNameOf(node) {
  const value = node?.data?.group
  return typeof value === 'string' ? value.trim() : ''
}

export function groupClassOf(node) {
  const value = node?.data?.groupClass
  return typeof value === 'string' ? value.trim() : ''
}

export function groupIdOf(node) {
  const value = node?.data?.groupId
  return typeof value === 'string' ? value.trim() : ''
}

export function normalizeGroupName(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48)
}

/** Normalize a slash-separated PHP namespace; spaces become underscores. */
export function normalizeGroupClass(value) {
  const raw = String(value ?? '').trim().replace(/\\/g, '/')
  if (!raw) return ''
  return raw
    .split('/')
    .map((segment) => segment.trim().replace(/\s+/g, '_'))
    .filter(Boolean)
    .join('/')
}

export function isValidGroupClass(value) {
  const normalized = normalizeGroupClass(value)
  return !normalized || VALID_CLASS_PATH.test(normalized)
}

/** Empty class names fall back to the display name with spaces as underscores. */
export function fallbackGroupClass(displayName) {
  const text = normalizeGroupName(displayName)
  if (!text) return ''
  let candidate = text.replace(/\s+/g, '_').replace(/[^A-Za-z0-9_/]/g, '_')
  if (!/^[A-Za-z_]/.test(candidate)) candidate = `_${candidate}`
  return candidate || 'Group'
}

export function effectiveGroupClass(group) {
  if (!group) return ''
  const explicit = normalizeGroupClass(group.classPath ?? group.groupClass)
  return explicit || fallbackGroupClass(group.name ?? group.group)
}

/** Resolved namespace for a grouped node (empty for ungrouped nodes). */
export function classPathOfNode(node) {
  const name = groupNameOf(node)
  if (!name) return ''
  return effectiveGroupClass({ name, classPath: groupClassOf(node) })
}

export function parseNamespacedName(value) {
  const raw = String(value ?? '').trim().replace(/\\/g, '/')
  const segments = raw.split('/').filter(Boolean)
  if (!segments.length) return { classPath: '', name: '' }
  return {
    classPath: segments.slice(0, -1).join('/'),
    name: segments[segments.length - 1],
  }
}

/** Effective Blueprint model key, including its group namespace when present. */
export function modelYamlName(nodeOrData) {
  const data = nodeOrData?.data ?? nodeOrData
  const name = String(data?.name ?? '').trim()
  if (nodeOrData?.type && nodeOrData.type !== 'model') return name
  const group = normalizeGroupName(data?.group)
  if (!group) return name
  const classPath = effectiveGroupClass({
    name: group,
    classPath: data?.groupClass,
  })
  if (!classPath) return name
  return `${classPath}/${name}`
}

export function controllerYamlName(nodeOrData) {
  const data = nodeOrData?.data ?? nodeOrData
  return String(data?.name ?? '').trim()
}

/** Groups in canvas order, with the nodes that belong to each one. */
export function groupsFromNodes(nodes) {
  const groups = new Map()

  for (const node of nodes || []) {
    const name = groupNameOf(node)
    if (!name) continue

    const id = groupIdOf(node) || `legacy:${name}`
    let group = groups.get(id)
    if (!group) {
      group = {
        id,
        name,
        classPath: groupClassOf(node),
        nodeIds: [],
        modelCount: 0,
        controllerCount: 0,
      }
      groups.set(id, group)
    } else if (!group.classPath) {
      group.classPath = groupClassOf(node)
    }

    group.nodeIds.push(node.id)
    if (node.type === 'model') group.modelCount += 1
    else if (node.type === 'controller') group.controllerCount += 1
  }

  return [...groups.values()].map((group) => ({
    ...group,
    effectiveClass: effectiveGroupClass(group),
  }))
}

export function uniqueGroupName(nodes, base = 'Group') {
  const taken = new Set(groupsFromNodes(nodes).map((group) => group.name.toLowerCase()))
  let index = 1
  while (taken.has(`${base} ${index}`.toLowerCase())) index += 1
  return `${base} ${index}`
}

export function groupNameTaken(nodes, name, previous = null) {
  const wanted = normalizeGroupName(name).toLowerCase()
  if (!wanted) return false
  return groupsFromNodes(nodes).some(
    (group) =>
      group.name !== previous && group.name.toLowerCase() === wanted,
  )
}

export function findGroup(nodes, reference) {
  const wanted = String(reference ?? '').trim()
  if (!wanted) return null
  const groups = groupsFromNodes(nodes)
  return (
    groups.find((group) => group.id === wanted) ||
    groups.find((group) => group.name === wanted) ||
    groups.find((group) => group.name.toLowerCase() === wanted.toLowerCase()) ||
    null
  )
}

export function groupIdFor(nodes, name, create = false) {
  const existing = groupsFromNodes(nodes).find((group) => group.name === name)
  if (existing?.id?.startsWith('grp-')) return existing.id
  const existingReal = existing && !existing.id.startsWith('legacy:')
  if (existingReal) return existing.id
  return create ? nextGroupId() : existing?.id || ''
}

function groupFields(group) {
  return {
    group: group.name,
    groupClass: normalizeGroupClass(group.classPath ?? ''),
    groupId: group.id,
  }
}

/**
 * Assign nodes to a group. When the group already exists its stable id and
 * class path are reused; when `options` supplies one it updates the metadata.
 */
export function assignGroup(nodes, nodeIds, name, options = {}) {
  const displayName = normalizeGroupName(name)
  if (!displayName) return nodes
  const ids = nodeIds instanceof Set ? nodeIds : new Set(nodeIds)
  const existing = groupsFromNodes(nodes).find((group) => group.name === displayName)
  const group = {
    id:
      options.id ||
      existing?.id ||
      groupIdFor(nodes, displayName, true) ||
      nextGroupId(),
    name: displayName,
    classPath:
      options.classPath !== undefined
        ? normalizeGroupClass(options.classPath)
        : existing?.classPath || '',
  }

  return (nodes || []).map((node) => {
    if (ids.has(node.id)) {
      return { ...node, data: { ...node.data, ...groupFields(group) } }
    }
    // Changing the class path affects the whole existing group, not just
    // newly attached nodes.
    if (
      options.classPath !== undefined &&
      groupNameOf(node) === displayName
    ) {
      return { ...node, data: { ...node.data, ...groupFields(group) } }
    }
    return node
  })
}

export function renameGroup(nodes, previous, next) {
  if (!previous || !next || previous === next) return nodes
  const existing = groupsFromNodes(nodes).find((group) => group.name === previous)
  const id = existing?.id || groupIdFor(nodes, previous, true) || nextGroupId()
  const group = {
    id,
    name: normalizeGroupName(next),
    classPath: existing?.classPath || '',
  }
  return (nodes || []).map((node) =>
    groupNameOf(node) === previous
      ? { ...node, data: { ...node.data, ...groupFields(group) } }
      : node,
  )
}

export function setGroupClass(nodes, nameOrId, classPath) {
  const group = findGroup(nodes, nameOrId)
  if (!group) return nodes
  const normalized = normalizeGroupClass(classPath)
  const next = { ...group, classPath: normalized }
  return (nodes || []).map((node) => {
    if (groupNameOf(node) !== group.name) return node
    return { ...node, data: { ...node.data, ...groupFields(next) } }
  })
}

export function detachFromGroup(nodes, nodeId) {
  return (nodes || []).map((node) => {
    if (node.id !== nodeId || !groupNameOf(node)) return node
    const data = { ...node.data }
    delete data.group
    delete data.groupClass
    delete data.groupId
    return { ...node, data }
  })
}

export function clearGroup(nodes, name) {
  if (!name) return nodes
  return (nodes || []).map((node) => {
    if (groupNameOf(node) !== name) return node
    const data = { ...node.data }
    delete data.group
    delete data.groupClass
    delete data.groupId
    return { ...node, data }
  })
}

export function nodesInGroup(nodes, name) {
  if (!name) return nodes || []
  return (nodes || []).filter((node) => groupNameOf(node) === name)
}

const GROUP_NODE_PREFIX = 'visual-group:'
const GROUP_PADDING = { left: 28, right: 28, top: 56, bottom: 28 }
const NODE_FALLBACK_SIZE = {
  model: { width: 254, height: 190 },
  controller: { width: 254, height: 170 },
}

export function groupNodeId(name) {
  return `${GROUP_NODE_PREFIX}${name}`
}

/** Build the parent/child shape React Flow needs without changing saved coordinates. */
export function buildGroupFlowNodes(nodes) {
  const grouped = new Map()
  for (const node of nodes || []) {
    const name = groupNameOf(node)
    if (!name) continue
    const members = grouped.get(name) || []
    members.push(node)
    grouped.set(name, members)
  }

  const parents = new Map()
  for (const [name, members] of grouped) {
    const bounds = members.reduce(
      (result, node) => {
        const fallback = NODE_FALLBACK_SIZE[node.type] || NODE_FALLBACK_SIZE.model
        const width = node.measured?.width || node.width || fallback.width
        const height = node.measured?.height || node.height || fallback.height
        return {
          left: Math.min(result.left, node.position.x),
          top: Math.min(result.top, node.position.y),
          right: Math.max(result.right, node.position.x + width),
          bottom: Math.max(result.bottom, node.position.y + height),
        }
      },
      {
        left: Number.POSITIVE_INFINITY,
        top: Number.POSITIVE_INFINITY,
        right: Number.NEGATIVE_INFINITY,
        bottom: Number.NEGATIVE_INFINITY,
      },
    )
    const position = {
      x: bounds.left - GROUP_PADDING.left,
      y: bounds.top - GROUP_PADDING.top,
    }
    const width = bounds.right - position.x + GROUP_PADDING.right
    const height = bounds.bottom - position.y + GROUP_PADDING.bottom
    const classPath = effectiveGroupClass({
      name,
      classPath: groupClassOf(members[0]),
    })

    parents.set(name, {
      id: groupNodeId(name),
      type: 'visualGroup',
      position,
      data: { group: name, classPath, count: members.length },
      width,
      height,
      measured: { width, height },
      style: { width, height },
      className: 'visual-group-node',
      dragHandle: '.visual-group-node__header',
      draggable: true,
      selectable: false,
      connectable: false,
      deletable: false,
      zIndex: -1,
    })
  }

  return [
    ...parents.values(),
    ...(nodes || []).map((node) => {
      const name = groupNameOf(node)
      const parent = parents.get(name)
      if (!parent) return node
      return {
        ...node,
        parentId: parent.id,
        position: {
          x: node.position.x - parent.position.x,
          y: node.position.y - parent.position.y,
        },
      }
    }),
  ]
}
