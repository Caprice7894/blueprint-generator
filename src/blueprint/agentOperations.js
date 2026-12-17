// Domain operations exposed to AI agents. Every mutation is group-scoped and
// uses the same node shapes as the visual editor so draft.yaml stays valid.

import {
  API_ACTIONS,
  CONTROLLER_KINDS,
  RELATIONSHIP_TYPES,
  STATEMENT_SPECS,
  WEB_ACTIONS,
} from './constants'
import {
  assignGroup,
  clearGroup,
  classPathOfNode,
  detachFromGroup,
  effectiveGroupClass,
  findGroup,
  groupIdFor,
  groupIdOf,
  groupNameOf,
  groupsFromNodes,
  isValidGroupClass,
  modelYamlName,
  normalizeGroupClass,
  normalizeGroupName,
  parseNamespacedName,
} from './groups'
import {
  createColumn,
  createControllerData,
  createCustomAction,
  createModelData,
  createRelationship,
  createStatement,
  renameReference,
  uid,
  buildActionState,
} from './utils'

export class AgentToolError extends Error {
  constructor(message, code = 'tool_error') {
    super(message)
    this.name = 'AgentToolError'
    this.code = code
  }
}

function fail(message, code = 'rejected') {
  throw new AgentToolError(message, code)
}

function cloneNodes(nodes) {
  return (nodes || []).map((node) => ({
    ...node,
    data: {
      ...node.data,
      ...(Array.isArray(node.data?.columns)
        ? { columns: node.data.columns.map((column) => ({ ...column })) }
        : {}),
      ...(Array.isArray(node.data?.relationships)
        ? { relationships: node.data.relationships.map((relationship) => ({ ...relationship })) }
        : {}),
    },
  }))
}

function boundGroupOrFail(nodes, boundGroupId) {
  const group = findGroup(nodes, boundGroupId)
  if (!group) fail('No group is open. Call open_group first.', 'no_open_group')
  return group
}

function requireGroupMember(node, group) {
  if (!node) fail('That node does not exist.')
  if (
    groupNameOf(node) !== group.name &&
    (!group.id || groupIdOf(node) !== group.id)
  ) {
    fail(
      `Node "${node.data?.name || node.id}" is not in the open group "${group.name}". Edits outside the open group are rejected.`,
      'out_of_scope',
    )
  }
  return node
}

function groupMember(nodes, nodeId, group) {
  const node = nodes.find((item) => item.id === nodeId)
  return requireGroupMember(node, group)
}

function groupContext(group) {
  return {
    id: group.id,
    name: group.name,
    classPath: group.classPath || '',
    effectiveClass: effectiveGroupClass(group),
    modelCount: group.modelCount,
    controllerCount: group.controllerCount,
    nodeIds: group.nodeIds,
  }
}

function nodeSummary(node) {
  return {
    id: node.id,
    type: node.type,
    name: node.data?.name || '',
    yamlName: node.type === 'model' ? modelYamlName(node) : String(node.data?.name || ''),
    classPath: classPathOfNode(node),
    group: groupNameOf(node) || null,
    ...(node.type === 'model'
      ? {
          columns: (node.data.columns || []).map((column) => ({
            name: column.name,
            type: column.type,
            attributes: column.attributes || '',
            nullable: Boolean(column.nullable),
            unique: Boolean(column.unique),
            default: column.default ?? '',
          })),
          relationships: (node.data.relationships || []).map((relationship) => ({
            id: relationship.id,
            type: relationship.type,
            target: relationship.target,
          })),
          primaryKey: node.data.primaryKey,
          timestamps: node.data.timestamps !== false,
          softDeletes: Boolean(node.data.softDeletes),
          seeder: Boolean(node.data.seeder),
          meta: node.data.meta || {},
        }
      : {
          kind: node.data.kind,
          modelId: node.data.modelId || null,
          policies: Boolean(node.data.policies),
          parent: node.data.parent || '',
          store: node.data.store || '',
          extends: node.data.extends || '',
          traits: node.data.traits || '',
          implements: node.data.implements || '',
          actions: node.data.actions || {},
          customActions: node.data.customActions || [],
          invokeStatements: node.data.invokeStatements || [],
          meta: {
            policies: Boolean(node.data.policies),
            parent: node.data.parent || '',
            store: node.data.store || '',
            extends: node.data.extends || '',
            traits: node.data.traits || '',
            implements: node.data.implements || '',
          },
        }),
  }
}

function suggestPosition(nodes, groupName) {
  const members = (nodes || []).filter((node) => groupNameOf(node) === groupName)
  if (!members.length) return { x: 80, y: 80 }
  const maxX = Math.max(...members.map((node) => node.position?.x || 0))
  const minY = Math.min(...members.map((node) => node.position?.y || 0))
  return { x: maxX + 330, y: minY }
}

const COLUMN_FIELDS = [
  'name',
  'type',
  'attributes',
  'nullable',
  'unique',
  'index',
  'unsigned',
  'primary',
  'useCurrent',
  'default',
  'comment',
  'extras',
]

function normalizeColumnInput(input, existing = null) {
  if (!input || typeof input !== 'object') fail('Each column must be an object.')
  const name = String(input.name ?? existing?.name ?? '').trim()
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    fail(`Column name "${name}" is not a valid identifier.`)
  }
  const merged = { ...(existing || {}) }
  for (const field of COLUMN_FIELDS) {
    if (input[field] !== undefined) merged[field] = input[field]
  }
  return createColumn({
    ...merged,
    ...(existing?.id ? { id: existing.id } : {}),
    name,
    type: String(merged.type || 'string').trim() || 'string',
    attributes: String(merged.attributes || '').trim(),
    default: merged.default == null ? '' : String(merged.default),
    nullable: Boolean(merged.nullable),
    unique: Boolean(merged.unique),
    index: Boolean(merged.index),
    unsigned: Boolean(merged.unsigned),
    primary: Boolean(merged.primary),
    useCurrent: Boolean(merged.useCurrent),
  })
}

function normalizeColumns(input, existing = []) {
  if (!Array.isArray(input)) fail('columns must be an array.')
  const byName = new Map(existing.map((column) => [column.name, column]))
  const byId = new Map(existing.map((column) => [column.id, column]))
  const seen = new Set()
  return input.map((item) => {
    const previous = byId.get(item?.id) || byName.get(String(item?.name ?? '').trim())
    const column = normalizeColumnInput(item, previous)
    if (seen.has(column.name)) fail(`Duplicate column "${column.name}".`)
    seen.add(column.name)
    return column
  })
}

function normalizeRelationshipInput(input, existing = null) {
  if (!input || typeof input !== 'object') fail('Each relationship must be an object.')
  const type = String(input.type ?? existing?.type ?? 'belongsTo').trim()
  if (!RELATIONSHIP_TYPES.some((item) => item.value === type)) {
    fail(`Unknown relationship type "${type}".`)
  }
  const target = String(input.target ?? existing?.target ?? '').trim()
  if (!target) fail('Relationship target cannot be empty.')
  return createRelationship({
    ...(existing || {}),
    ...(existing?.id ? { id: existing.id } : {}),
    type,
    target,
  })
}

function normalizeRelationships(input, existing = []) {
  if (!Array.isArray(input)) fail('relationships must be an array.')
  const byId = new Map(existing.map((relationship) => [relationship.id, relationship]))
  return input.map((item, index) =>
    normalizeRelationshipInput(item, byId.get(item?.id) || existing[index]),
  )
}

function normalizeMeta(input, existing = {}) {
  if (input == null) return existing || {}
  if (typeof input !== 'object' || Array.isArray(input)) fail('meta must be an object.')
  const next = { ...(existing || {}) }
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue
    if (key === 'pivot') next.pivot = Boolean(value)
    else if (['traits', 'implements'].includes(key) && Array.isArray(value)) {
      next[key] = value.map(String).join(', ')
    } else next[key] = String(value ?? '')
  }
  return next
}

function modelPayload(base, group) {
  return {
    ...base,
    group: group.name,
    groupClass: group.classPath || '',
    groupId: group.id,
  }
}

function normalizeStatements(input, existing = []) {
  if (input == null) return existing
  if (!Array.isArray(input)) fail('statements must be an array.')
  const byId = new Map((existing || []).map((statement) => [statement.id, statement]))
  return input.map((item) => {
    if (!item || typeof item !== 'object') fail('Each statement must be an object.')
    const type = String(item.type || '').trim()
    if (!STATEMENT_SPECS[type]) fail(`Unknown statement type "${type}".`)
    const previous = byId.get(item.id) || {}
    return createStatement({
      ...previous,
      ...(previous.id ? { id: previous.id } : {}),
      type,
      value: String(item.value ?? previous.value ?? ''),
      to: String(item.to ?? previous.to ?? ''),
      with: String(item.with ?? previous.with ?? ''),
      secondary: String(item.secondary ?? previous.secondary ?? ''),
    })
  })
}

function normalizeCustomActions(input, existing = []) {
  if (input == null) return existing
  if (!Array.isArray(input)) fail('customActions must be an array.')
  const byId = new Map((existing || []).map((action) => [action.id, action]))
  return input.map((item) => {
    if (!item || typeof item !== 'object') fail('Each custom action must be an object.')
    const previous = byId.get(item.id) || {}
    const name = String(item.name ?? previous.name ?? '').trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      fail(`Custom action name "${name}" is not valid.`)
    }
    return createCustomAction({
      ...previous,
      ...(previous.id ? { id: previous.id } : {}),
      name,
      statements: normalizeStatements(item.statements, previous.statements || []),
    })
  })
}

function normalizeActions(input, existing = {}, kind = 'web') {
  if (input == null) return buildActionState(kind, existing)
  if (typeof input !== 'object' || Array.isArray(input)) fail('actions must be an object.')
  const available = kind === 'api' ? API_ACTIONS : WEB_ACTIONS
  const next = buildActionState(kind, existing)
  for (const [action, value] of Object.entries(input)) {
    if (!available.includes(action)) fail(`Unknown resource action "${action}".`)
    if (!value || typeof value !== 'object') fail(`Action "${action}" must be an object.`)
    const previous = next[action] || { enabled: true, statements: [] }
    next[action] = {
      enabled: value.enabled === undefined ? previous.enabled : Boolean(value.enabled),
      statements: normalizeStatements(value.statements, previous.statements || []),
    }
  }
  return next
}

function controllerPayload(base, group) {
  return {
    ...base,
    group: group.name,
    groupClass: group.classPath || '',
    groupId: group.id,
  }
}

function ensureUniqueModelName(nodes, name, groupClass, ignoreId = null) {
  const candidate = groupClass ? `${groupClass}/${name}` : name
  for (const node of nodes) {
    if (node.type !== 'model' || node.id === ignoreId) continue
    if (modelYamlName(node) === candidate) {
      fail(`A model named "${candidate}" already exists.`)
    }
  }
}

function referencesOutsideGroup(nodes, group, oldName) {
  return (nodes || []).filter((node) => {
    if (node.type !== 'model') return false
    if (groupNameOf(node) === group.name) return false
    return (node.data.relationships || []).some(
      (relationship) =>
        parseNamespacedName(relationship.target).name === oldName,
    )
  })
}

/**
 * Execute one domain tool against a workspace snapshot.
 * Returns `{ nodes, projectName, result }`; mutations are pure.
 */
export function executeWorkspaceTool({ tool, args = {}, nodes, projectName, boundGroupId }) {
  const currentNodes = nodes || []

  if (tool === 'list_groups') {
    return {
      nodes: currentNodes,
      projectName,
      result: {
        groups: groupsFromNodes(currentNodes).map((group) => ({
          id: group.id,
          name: group.name,
          classPath: group.classPath || '',
          effectiveClass: effectiveGroupClass(group),
          modelCount: group.modelCount,
          controllerCount: group.controllerCount,
          nodeCount: group.nodeIds.length,
        })),
      },
    }
  }

  if (tool === 'list_ungrouped_nodes') {
    const type = args.type === 'model' || args.type === 'controller' ? args.type : null
    return {
      nodes: currentNodes,
      projectName,
      result: {
        nodes: currentNodes
          .filter((node) => !groupNameOf(node) && (!type || node.type === type))
          .map(nodeSummary),
      },
    }
  }

  if (tool === 'create_group') {
    const name = normalizeGroupName(args.name)
    if (!name) fail('Group name cannot be empty.')
    if (groupsFromNodes(currentNodes).some((group) => group.name.toLowerCase() === name.toLowerCase())) {
      fail(`A group named "${name}" already exists.`)
    }
    if (!Array.isArray(args.nodeIds) || !args.nodeIds.length) {
      fail('Select at least one ungrouped node to create a group.')
    }
    const nodeIds = [...new Set(args.nodeIds.map((id) => String(id)))]
    const selected = nodeIds.map((id) => currentNodes.find((node) => node.id === id))
    if (selected.some((node) => !node)) fail('One or more selected nodes do not exist.')
    if (selected.some((node) => groupNameOf(node))) {
      fail('A new group can only be created from ungrouped nodes.', 'out_of_scope')
    }

    const classPath = normalizeGroupClass(args.classPath)
    if (!isValidGroupClass(classPath)) {
      fail(`Class name "${args.classPath}" is not a valid PHP namespace.`)
    }
    const next = assignGroup(currentNodes, nodeIds, name, { classPath })
    const group = findGroup(next, name)
    return {
      nodes: next,
      projectName,
      result: {
        group: groupContext(group),
        nodes: selected.map((node) => nodeSummary(next.find((item) => item.id === node.id))),
      },
      bindGroupId: group.id,
      nextBoundGroupId: group.id,
    }
  }

  if (tool === 'open_group') {
    const group = findGroup(currentNodes, args.group)
    if (!group) fail(`Group "${args.group}" was not found.`)
    return {
      nodes: currentNodes,
      projectName,
      result: {
        group: groupContext(group),
        nodes: group.nodeIds
          .map((id) => currentNodes.find((node) => node.id === id))
          .filter(Boolean)
          .map(nodeSummary),
      },
      bindGroupId: group.id,
    }
  }

  if (tool === 'get_group') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    return {
      nodes: currentNodes,
      projectName,
      result: {
        group: groupContext(group),
        nodes: group.nodeIds
          .map((id) => currentNodes.find((node) => node.id === id))
          .filter(Boolean)
          .map(nodeSummary),
      },
    }
  }

  if (tool === 'get_node') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    const node = groupMember(currentNodes, args.nodeId, group)
    return { nodes: currentNodes, projectName, result: { node: nodeSummary(node) } }
  }

  if (tool === 'rename_group') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    const nextName =
      args.name === undefined ? group.name : normalizeGroupName(args.name)
    if (!nextName) fail('Group name cannot be empty.')
    if (
      nextName !== group.name &&
      groupsFromNodes(currentNodes).some(
        (item) =>
          item.name.toLowerCase() === nextName.toLowerCase() && item.name !== group.name,
      )
    ) {
      fail(`A group named "${nextName}" already exists.`)
    }
    let nextClass = group.classPath || ''
    if (args.classPath !== undefined) {
      nextClass = normalizeGroupClass(args.classPath)
      if (!isValidGroupClass(nextClass)) {
        fail(`Class name "${args.classPath}" is not a valid PHP namespace.`)
      }
    }

    const next = currentNodes.map((node) => {
      if (groupNameOf(node) !== group.name) return node
      return {
        ...node,
        data: {
          ...node.data,
          group: nextName,
          groupClass: nextClass,
          groupId: group.id.startsWith('legacy:')
            ? groupIdFor(currentNodes, group.name, true) || group.id
            : group.id,
        },
      }
    })
    const updated = findGroup(next, group.id.startsWith('legacy:') ? nextName : group.id)
    const resolved = updated || findGroup(next, nextName)
    return {
      nodes: next,
      projectName,
      result: { group: groupContext(resolved) },
      nextBoundGroupId: resolved.id,
    }
  }

  if (tool === 'attach_node') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    const node = currentNodes.find((item) => item.id === args.nodeId)
    if (!node) fail('That node does not exist.')
    const nodeGroup = groupNameOf(node)
    if (nodeGroup && nodeGroup !== group.name && groupIdOf(node) !== group.id) {
      fail(
        `Node "${node.data?.name || node.id}" belongs to group "${nodeGroup}". Detach it there first; one AI session can only modify one group.`,
        'out_of_scope',
      )
    }
    const next = assignGroup(currentNodes, [node.id], group.name, {
      id: group.id,
      classPath: group.classPath || '',
    })
    return {
      nodes: next,
      projectName,
      result: { attached: nodeSummary(next.find((item) => item.id === node.id)) },
    }
  }

  if (tool === 'attach_nodes') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    if (!Array.isArray(args.nodeIds) || !args.nodeIds.length) {
      fail('Provide at least one node id to attach.')
    }
    const nodeIds = [...new Set(args.nodeIds.map((id) => String(id)))]
    const selected = nodeIds.map((id) => currentNodes.find((node) => node.id === id))
    if (selected.some((node) => !node)) fail('One or more selected nodes do not exist.')
    const outsideGroup = selected.find(
      (node) => groupNameOf(node) && groupIdOf(node) !== group.id,
    )
    if (outsideGroup) {
      fail(
        `Node "${outsideGroup.data?.name || outsideGroup.id}" belongs to another group. Detach it there first.`,
        'out_of_scope',
      )
    }
    const next = assignGroup(currentNodes, nodeIds, group.name, {
      id: group.id,
      classPath: group.classPath || '',
    })
    return {
      nodes: next,
      projectName,
      result: {
        attached: nodeIds.map((id) => nodeSummary(next.find((node) => node.id === id))),
      },
    }
  }

  if (tool === 'detach_node') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    groupMember(currentNodes, args.nodeId, group)
    const next = detachFromGroup(currentNodes, args.nodeId)
    return {
      nodes: next,
      projectName,
      result: { detached: nodeSummary(next.find((item) => item.id === args.nodeId)) },
    }
  }

  if (tool === 'create_model') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    const name = String(args.name ?? '').trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      fail(`Model name "${name}" is not a valid class name.`)
    }
    ensureUniqueModelName(currentNodes, name, effectiveGroupClass(group))
    const columns = args.columns === undefined ? [] : normalizeColumns(args.columns)
    const relationships =
      args.relationships === undefined ? [] : normalizeRelationships(args.relationships)
    const data = createModelData(
      modelPayload(
        {
          name,
          primaryKey: args.primaryKey || 'default',
          timestamps: args.timestamps !== false,
          softDeletes: Boolean(args.softDeletes),
          seeder: Boolean(args.seeder),
          columns,
          relationships,
          meta: normalizeMeta(args.meta),
        },
        group,
      ),
    )
    const node = {
      id: uid('model'),
      type: 'model',
      position: suggestPosition(currentNodes, group.name),
      data,
    }
    return {
      nodes: [...currentNodes, node],
      projectName,
      result: { model: nodeSummary(node), group: groupContext(findGroup([...currentNodes, node], group.id)) },
    }
  }

  if (tool === 'update_model') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    const node = groupMember(currentNodes, args.nodeId, group)
    if (node.type !== 'model') fail('That node is not a model.')
    const oldName = String(node.data.name || '').trim()
    let name = oldName
    if (args.name !== undefined) {
      name = String(args.name).trim()
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        fail(`Model name "${name}" is not a valid class name.`)
      }
    }
    if (name !== oldName) {
      ensureUniqueModelName(currentNodes, name, effectiveGroupClass(group), node.id)
      const external = referencesOutsideGroup(currentNodes, group, oldName)
      if (external.length) {
        fail(
          `Cannot rename "${oldName}" because ${external
            .map((item) => `"${item.data.name}"`)
            .join(', ')} outside this group references it. Rename it manually or detach those models first.`,
        )
      }
    }

    const data = { ...node.data }
    if (name !== oldName) data.name = name
    if (args.primaryKey !== undefined) data.primaryKey = String(args.primaryKey)
    if (args.timestamps !== undefined) data.timestamps = Boolean(args.timestamps)
    if (args.softDeletes !== undefined) data.softDeletes = Boolean(args.softDeletes)
    if (args.seeder !== undefined) data.seeder = Boolean(args.seeder)
    if (args.columns !== undefined) data.columns = normalizeColumns(args.columns, data.columns || [])
    if (args.relationships !== undefined) {
      data.relationships = normalizeRelationships(args.relationships, data.relationships || [])
    }
    if (args.meta !== undefined) data.meta = normalizeMeta(args.meta, data.meta || {})
    if (!data.meta) data.meta = normalizeMeta({}, {})

    let next = currentNodes.map((item) => {
      if (item.id === node.id) return { ...item, data }
      if (
        name !== oldName &&
        groupNameOf(item) === group.name &&
        item.type === 'model' &&
        Array.isArray(item.data.relationships)
      ) {
        return {
          ...item,
          data: {
            ...item.data,
            relationships: item.data.relationships.map((relationship) => ({
              ...relationship,
              target: renameReference(relationship.target, oldName, name),
            })),
          },
        }
      }
      return item
    })
    next = next.map((item) => {
      if (item.id !== node.id) return item
      return { ...item, data: { ...item.data } }
    })
    return {
      nodes: next,
      projectName,
      result: { model: nodeSummary(next.find((item) => item.id === node.id)) },
    }
  }

  if (tool === 'create_controller') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    const name = String(args.name ?? '').trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*(?:[/\\][A-Za-z_][A-Za-z0-9_]*)*$/.test(name)) {
      fail(`Controller name "${name}" is not a valid class/namespace name.`)
    }
    if (
      currentNodes.some(
        (item) => item.type === 'controller' && String(item.data.name || '').trim() === name,
      )
    ) {
      fail(`A controller named "${name}" already exists.`)
    }
    const kind = String(args.kind || 'web')
    if (!CONTROLLER_KINDS.some((item) => item.value === kind)) {
      fail(`Unknown controller kind "${kind}".`)
    }
    let modelId = args.modelId || null
    if (modelId) {
      const linked = groupMember(currentNodes, modelId, group)
      if (linked.type !== 'model') fail('Controller modelId must point to a model.')
    } else if (args.linkModelName) {
      const target = currentNodes.find(
        (item) =>
          item.type === 'model' &&
          String(item.data.name || '').toLowerCase() ===
            String(args.linkModelName).toLowerCase() &&
          groupNameOf(item) === group.name,
      )
      modelId = target?.id || null
    }
    const data = createControllerData(
      controllerPayload(
        {
          name,
          kind,
          modelId,
          policies: Boolean(args.policies),
          parent: String(args.parent || ''),
          store: String(args.store || ''),
          extends: String(args.extends || ''),
          traits: String(args.traits || ''),
          implements: String(args.implements || ''),
          actions: normalizeActions(args.actions, {}, kind),
          customActions: normalizeCustomActions(args.customActions || []),
          invokeStatements: normalizeStatements(args.invokeStatements || []),
        },
        group,
      ),
    )
    const node = {
      id: uid('controller'),
      type: 'controller',
      position: suggestPosition(currentNodes, group.name),
      data,
    }
    return {
      nodes: [...currentNodes, node],
      projectName,
      result: { controller: nodeSummary(node) },
    }
  }

  if (tool === 'update_controller') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    const node = groupMember(currentNodes, args.nodeId, group)
    if (node.type !== 'controller') fail('That node is not a controller.')
    const data = { ...node.data }
    if (args.name !== undefined) {
      const name = String(args.name).trim()
      if (!/^[A-Za-z_][A-Za-z0-9_]*(?:[/\\][A-Za-z_][A-Za-z0-9_]*)*$/.test(name)) {
        fail(`Controller name "${name}" is not a valid class/namespace name.`)
      }
      if (
        currentNodes.some(
          (item) =>
            item.id !== node.id &&
            item.type === 'controller' &&
            String(item.data.name || '').trim() === name,
        )
      ) {
        fail(`A controller named "${name}" already exists.`)
      }
      data.name = name
    }
    if (args.kind !== undefined) {
      const kind = String(args.kind)
      if (!CONTROLLER_KINDS.some((item) => item.value === kind)) {
        fail(`Unknown controller kind "${kind}".`)
      }
      data.kind = kind
      data.actions = buildActionState(kind, data.actions)
    }
    if (args.modelId !== undefined) {
      if (args.modelId === null || args.modelId === '') {
        data.modelId = null
      } else {
        const linked = groupMember(currentNodes, args.modelId, group)
        if (linked.type !== 'model') fail('Controller modelId must point to a model.')
        data.modelId = args.modelId
      }
    }
    if (args.linkModelName !== undefined) {
      const wanted = String(args.linkModelName || '').trim().toLowerCase()
      const target = wanted
        ? currentNodes.find(
            (item) =>
              item.type === 'model' &&
              groupNameOf(item) === group.name &&
              String(item.data.name || '').toLowerCase() === wanted,
          )
        : null
      if (wanted && !target) {
        fail(`No model named "${args.linkModelName}" exists in the open group.`)
      }
      data.modelId = target?.id || null
    }
    for (const field of ['policies']) {
      if (args[field] !== undefined) data[field] = Boolean(args[field])
    }
    for (const field of ['parent', 'store', 'extends', 'traits', 'implements']) {
      if (args[field] !== undefined) data[field] = String(args[field] ?? '')
    }
    if (args.actions !== undefined) {
      data.actions = normalizeActions(args.actions, data.actions || {}, data.kind)
    }
    if (args.customActions !== undefined) {
      data.customActions = normalizeCustomActions(args.customActions, data.customActions || [])
    }
    if (args.invokeStatements !== undefined) {
      data.invokeStatements = normalizeStatements(args.invokeStatements, data.invokeStatements || [])
    }
    const next = currentNodes.map((item) => (item.id === node.id ? { ...item, data } : item))
    return {
      nodes: next,
      projectName,
      result: { controller: nodeSummary(next.find((item) => item.id === node.id)) },
    }
  }

  if (tool === 'delete_node') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    const node = groupMember(currentNodes, args.nodeId, group)
    if (node.type === 'model') {
      const external = referencesOutsideGroup(currentNodes, group, node.data.name)
      const linked = currentNodes.filter(
        (item) =>
          item.type === 'controller' &&
          item.data.modelId === node.id &&
          groupNameOf(item) !== group.name &&
          groupIdOf(item) !== group.id,
      )
      if (external.length || linked.length) {
        const names = [...external, ...linked]
          .map((item) => `"${item.data.name || item.id}"`)
          .join(', ')
        fail(
          `Cannot delete "${node.data.name}" because ${names} outside this group still reference it. Detach or update those nodes first.`,
          'out_of_scope',
        )
      }
    }
    const remaining = currentNodes.filter((item) => item.id !== node.id)
    const next = remaining.map((item) => {
      const isMember = item.data?.group === group.name || item.data?.groupId === group.id
      if (!isMember) return item
      if (node.type === 'model' && item.type === 'controller' && item.data.modelId === node.id) {
        return { ...item, data: { ...item.data, modelId: null } }
      }
      if (node.type === 'model' && item.type === 'model' && Array.isArray(item.data.relationships)) {
        return {
          ...item,
          data: {
            ...item.data,
            relationships: item.data.relationships.filter(
              (relationship) =>
                parseNamespacedName(relationship.target).name !== node.data.name,
            ),
          },
        }
      }
      return item
    })
    return {
      nodes: next,
      projectName,
      result: { deletedNodeId: node.id, name: node.data.name },
    }
  }

  if (tool === 'delete_group') {
    const group = boundGroupOrFail(currentNodes, boundGroupId)
    const next = clearGroup(currentNodes, group.name)
    return {
      nodes: next,
      projectName,
      result: { deletedGroup: groupContext(group), nodesKept: group.nodeIds.length },
      unbindGroup: true,
    }
  }

  fail(`Unknown workspace tool "${tool}".`)
}

export { cloneNodes, nodeSummary, groupContext }
