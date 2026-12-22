// MCP Streamable HTTP domain layer.
//
// Rust owns the HTTP listener, bearer-token authentication and the bridge to
// this React host. This module defines the MCP tools and routes each tool call
// through the host's atomic, group-scoped workspace operations.

import { AgentToolError } from '../blueprint/agentOperations'
import { BLUEPRINT_FORMAT_GUIDE, documentationFor } from './docs'

export const MCP_PROTOCOL_VERSION = '2025-03-26'

const workspaceStateHint =
  'Call open_group first. Mutations are rejected unless the target belongs to the open group.'

const modelSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Base Eloquent model class name, e.g. Product' },
    columns: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          type: { type: 'string', description: 'Blueprint column type, e.g. string, text, integer, decimal, foreignId' },
          attributes: { type: 'string', description: 'Type attributes, e.g. 255 or 8,2' },
          nullable: { type: 'boolean' },
          unique: { type: 'boolean' },
          index: { type: 'boolean' },
          unsigned: { type: 'boolean' },
          primary: { type: 'boolean' },
          useCurrent: { type: 'boolean' },
          default: { type: 'string' },
          comment: { type: 'string' },
        },
        required: ['name'],
      },
    },
    relationships: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', description: 'belongsTo, hasMany, hasOne, belongsToMany, morphTo, ...' },
          target: { type: 'string' },
        },
        required: ['type', 'target'],
      },
    },
    primaryKey: { type: 'string', enum: ['default', 'none', 'uuid', 'ulid', 'increments'] },
    timestamps: { type: 'boolean' },
    softDeletes: { type: 'boolean' },
    seeder: { type: 'boolean' },
    meta: { type: 'object' },
  },
}

const controllerSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Controller name or namespace, e.g. Api/Product (never group-prefixed)' },
    kind: { type: 'string', enum: ['web', 'api', 'invokable', 'custom'] },
    modelId: { type: 'string', description: 'Canvas node id of a model in the same group' },
    linkModelName: { type: 'string', description: 'Base name of a model in the same group to link' },
    policies: { type: 'boolean' },
    parent: { type: 'string' },
    store: { type: 'string' },
    extends: { type: 'string' },
    traits: { type: 'string' },
    implements: { type: 'string' },
    actions: {
      type: 'object',
      description: 'Resource action overrides, e.g. { "index": { "enabled": true, "statements": [{ "type": "query", "value": "all:products" }] } }',
    },
    customActions: { type: 'array' },
    invokeStatements: { type: 'array' },
  },
}

export const MCP_TOOLS = [
  {
    name: 'get_blueprint_documentation',
    description:
      'Return the Laravel Blueprint draft.yaml format reference. Use format="full" for the complete source-derived Blueprint manual.',
    inputSchema: {
      type: 'object',
      properties: {
        format: { type: 'string', enum: ['summary', 'full'], default: 'summary' },
      },
    },
  },
  {
    name: 'list_groups',
    description:
      'List canvas groups with their ids, display names, model class namespaces and node counts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_ungrouped_nodes',
    description:
      'List models and controllers that are not in any group, so you can select nodes before creating or registering them in a group.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['model', 'controller'], description: 'Optional node type filter.' },
      },
    },
  },
  {
    name: 'create_group',
    description:
      'Create a group from one or more currently ungrouped nodes and bind this AI session to it. Use list_ungrouped_nodes first. Nodes already in another group cannot be moved with this tool.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Visible group name.' },
        classPath: { type: 'string', description: 'Optional Laravel model namespace; empty uses the group name with spaces replaced by underscores.' },
        nodeIds: { type: 'array', items: { type: 'string' }, description: 'IDs selected from list_ungrouped_nodes.' },
      },
      required: ['name', 'nodeIds'],
    },
  },
  {
    name: 'open_group',
    description: `Bind this AI session to one group. Every edit is limited to that group. ${workspaceStateHint}`,
    inputSchema: {
      type: 'object',
      properties: {
        group: { type: 'string', description: 'Group display name or stable group id' },
      },
      required: ['group'],
    },
  },
  {
    name: 'close_group',
    description: 'Release the current group binding and clear this session presence from the canvas.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_group',
    description: 'Return the open group metadata and all nodes (models and controllers) inside it.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_node',
    description: 'Return one model or controller inside the open group.',
    inputSchema: {
      type: 'object',
      properties: { nodeId: { type: 'string' } },
      required: ['nodeId'],
    },
  },
  {
    name: 'rename_group',
    description:
      'Rename the open group display label and/or its model class namespace. Controllers are not prefixed; models use the class path in draft.yaml.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'New display name' },
        classPath: { type: 'string', description: 'New model namespace, e.g. Billing or Billing/Invoices. Empty falls back to the display name with spaces as underscores.' },
      },
    },
  },
  {
    name: 'attach_node',
    description: 'Attach an ungrouped model or controller to the open group. Nodes in another group must be detached there first.',
    inputSchema: {
      type: 'object',
      properties: { nodeId: { type: 'string' } },
      required: ['nodeId'],
    },
  },
  {
    name: 'attach_nodes',
    description:
      'Register several ungrouped nodes in the open group at once. Nodes belonging to a different group must be detached there first.',
    inputSchema: {
      type: 'object',
      properties: {
        nodeIds: { type: 'array', items: { type: 'string' } },
      },
      required: ['nodeIds'],
    },
  },
  {
    name: 'detach_node',
    description: 'Detach a model or controller from the open group without deleting it.',
    inputSchema: {
      type: 'object',
      properties: { nodeId: { type: 'string' } },
      required: ['nodeId'],
    },
  },
  {
    name: 'create_model',
    description: `Create an Eloquent model inside the open group. It automatically receives the group's model namespace.`,
    inputSchema: {
      type: 'object',
      properties: {
        expectedRevision: { type: 'string', description: 'Optional workspace revision from a previous tool result for conflict checks.' },
        ...modelSchema.properties,
      },
      required: ['name'],
    },
  },
  {
    name: 'update_model',
    description: `Edit a model inside the open group (name, columns, relationships, options). Provide only fields to change.`,
    inputSchema: {
      type: 'object',
      properties: {
        expectedRevision: { type: 'string' },
        nodeId: { type: 'string' },
        ...modelSchema.properties,
      },
      required: ['nodeId'],
    },
  },
  {
    name: 'create_controller',
    description: `Create a controller inside the open group. Controllers keep their own namespace (usually Api/...), never the group model prefix.`,
    inputSchema: {
      type: 'object',
      properties: {
        expectedRevision: { type: 'string' },
        ...controllerSchema.properties,
      },
      required: ['name'],
    },
  },
  {
    name: 'update_controller',
    description: 'Edit a controller inside the open group. Controllers are never renamed with the group model namespace.',
    inputSchema: {
      type: 'object',
      properties: {
        expectedRevision: { type: 'string' },
        nodeId: { type: 'string' },
        ...controllerSchema.properties,
      },
      required: ['nodeId'],
    },
  },
  {
    name: 'delete_node',
    description:
      'Delete a node from the open group. Requires explicit host approval in Blueprint Studio; if the host denies it the node is kept.',
    inputSchema: {
      type: 'object',
      properties: {
        expectedRevision: { type: 'string' },
        nodeId: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['nodeId'],
    },
  },
  {
    name: 'delete_group',
    description:
      'Delete (ungroup) the open group while keeping its nodes. Defaults to denied and requires explicit host approval in Blueprint Studio.',
    inputSchema: {
      type: 'object',
      properties: {
        expectedRevision: { type: 'string' },
        reason: { type: 'string' },
      },
    },
  },
]

const TOOL_NAMES = new Set(MCP_TOOLS.map((tool) => tool.name))
const APPROVAL_TOOLS = new Set(['delete_node', 'delete_group'])

function sessionKey(context) {
  return `${context.userId || 'unknown'}:${context.sessionId || 'default'}`
}

const MAX_MCP_SESSIONS = 200

function pruneSessions(sessions) {
  if (sessions.size < MAX_MCP_SESSIONS) return
  const entries = [...sessions.entries()].sort(
    (left, right) => (left[1].lastSeen || 0) - (right[1].lastSeen || 0),
  )
  const removeCount = Math.max(1, sessions.size - MAX_MCP_SESSIONS + 1)
  for (let index = 0; index < removeCount; index += 1) {
    sessions.delete(entries[index][0])
  }
}

function getSession(sessions, context) {
  const key = sessionKey(context)
  let session = sessions.get(key)
  if (!session) {
    pruneSessions(sessions)
    session = {
      boundGroupId: null,
      groupName: null,
      agentName: context.userName || 'AI',
      userId: context.userId || 'unknown',
      userName: context.userName || 'Guest',
      sessionId: context.sessionId || 'default',
      openedAt: Date.now(),
      lastSeen: Date.now(),
    }
    sessions.set(key, session)
  } else {
    session.lastSeen = Date.now()
  }
  return session
}

function toolText(data) {
  return {
    content: [
      {
        type: 'text',
        text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
      },
    ],
  }
}

function toolError(message) {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  }
}

function summarizeResult(tool, result) {
  if (!result) return tool
  if (result.group) {
    return `${tool}: group "${result.group.name}" (${result.group.effectiveClass || 'no namespace'})`
  }
  if (result.model) return `${tool}: model ${result.model.name}`
  if (result.controller) return `${tool}: controller ${result.controller.name}`
  if (result.attached) return `${tool}: ${result.attached.name}`
  if (Array.isArray(result.attached)) return `${tool}: ${result.attached.length} node(s)`
  if (result.detached) return `${tool}: ${result.detached.name}`
  if (result.deletedNodeId) return `${tool}: ${result.name || result.deletedNodeId}`
  if (result.deletedGroup) return `${tool}: ${result.deletedGroup.name}`
  if (Array.isArray(result.groups)) return `${tool}: ${result.groups.length} group(s)`
  return `${tool}: ok`
}

async function callTool({ name, args, context, sessions, applyWorkspace, requestApproval, onPresence, onJournal }) {
  const session = getSession(sessions, context)
  const journalBase = {
    id: `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    at: Date.now(),
    userId: context.userId || 'unknown',
    userName: context.userName || 'Guest',
    agentName: session.agentName,
    sessionId: context.sessionId || 'default',
    tool: name,
    args,
  }

  const emitPresence = (status, extra = {}) => {
    if (!onPresence) return
    onPresence({
      userId: context.userId || 'unknown',
      userName: context.userName || 'Guest',
      sessionId: context.sessionId || 'default',
      tool: name,
      status,
      ...(session.boundGroupId
        ? { groupId: session.boundGroupId, groupName: session.groupName }
        : {}),
      ...extra,
    })
  }

  const finish = (ok, summary, extra = {}) => {
    if (onJournal) onJournal({ ...journalBase, ok, summary })
    return ok ? extra.result : toolError(summary)
  }

  try {
    if (!TOOL_NAMES.has(name)) {
      return finish(false, `Unknown tool "${name}".`)
    }

    if (name === 'get_blueprint_documentation') {
      const format = args.format === 'full' ? 'full' : 'summary'
      return finish(true, 'Returned Blueprint documentation', {
        result: toolText(documentationFor(format)),
      })
    }

    if (name === 'open_group' || name === 'create_group') {
      if (name === 'create_group' && session.boundGroupId) {
        return finish(false, 'Close the current group first, then create a group from ungrouped nodes.')
      }
      emitPresence('working', { groupName: session.groupName })
      const outcome = await applyWorkspace({
        tool: name,
        args,
        boundGroupId: session.boundGroupId,
        expectedRevision: args.expectedRevision,
      })
      session.boundGroupId = outcome.bindGroupId
      session.groupName = outcome.result.group.name
      emitPresence('idle', {
        groupId: session.boundGroupId,
        groupName: session.groupName,
        summary: `Opened group ${session.groupName}`,
      })
      return finish(true, `Opened group "${session.groupName}"`, {
        result: toolText({ revision: outcome.revision, ...outcome.result }),
      })
    }

    if (name === 'close_group') {
      session.boundGroupId = null
      session.groupName = null
      if (onPresence) {
        onPresence({
          userId: context.userId || 'unknown',
          userName: context.userName || 'Guest',
          sessionId: context.sessionId || 'default',
          status: 'offline',
          tool: name,
        })
      }
      return finish(true, 'Closed group binding', {
        result: toolText({ closed: true }),
      })
    }

    if (name === 'list_groups') {
      const outcome = await applyWorkspace({
        tool: 'list_groups',
        args,
        boundGroupId: session.boundGroupId,
      })
      return finish(true, summarizeResult(name, outcome.result), {
        result: toolText({ revision: outcome.revision, ...outcome.result }),
      })
    }

    if (name === 'list_ungrouped_nodes') {
      const outcome = await applyWorkspace({
        tool: 'list_ungrouped_nodes',
        args,
        boundGroupId: session.boundGroupId,
      })
      return finish(true, `${outcome.result.nodes.length} ungrouped node(s)`, {
        result: toolText({ revision: outcome.revision, ...outcome.result }),
      })
    }

    if (!session.boundGroupId) {
      return finish(false, 'No group is open. Call open_group first; AI edits are limited to one group at a time.')
    }

    if (APPROVAL_TOOLS.has(name)) {
      emitPresence('working')
      const target =
        name === 'delete_node'
          ? `node ${args.nodeId}`
          : `group "${session.groupName}"`
      const approved = requestApproval
        ? await requestApproval({
            id: journalBase.id,
            tool: name,
            userId: context.userId || 'unknown',
            userName: context.userName || 'Guest',
            agentName: session.agentName,
            groupName: session.groupName,
            target,
            reason: String(args.reason || ''),
            args,
          })
        : false
      if (!approved) {
        emitPresence('idle', { summary: `Denied ${name}` })
        return finish(false, `Host denied permission to ${name} on ${target}.`)
      }
    }

    emitPresence('working')
    const outcome = await applyWorkspace({
      tool: name,
      args,
      boundGroupId: session.boundGroupId,
      expectedRevision: args.expectedRevision,
    })

    if (outcome.unbindGroup) {
      session.boundGroupId = null
      session.groupName = null
      if (onPresence) {
        onPresence({
          userId: context.userId || 'unknown',
          userName: context.userName || 'Guest',
          sessionId: context.sessionId || 'default',
          status: 'offline',
          tool: name,
        })
      }
    } else {
      if (outcome.nextBoundGroupId) session.boundGroupId = outcome.nextBoundGroupId
      if (outcome.result?.group?.name) session.groupName = outcome.result.group.name
    }

    const summary = summarizeResult(name, outcome.result)
    emitPresence('idle', { summary })
    return finish(true, summary, {
      result: toolText({ revision: outcome.revision, ...outcome.result }),
    })
  } catch (error) {
    const message =
      error instanceof AgentToolError
        ? error.message
        : error?.message || 'The tool call failed.'
    emitPresence('idle', { summary: message })
    return finish(false, message)
  }
}

async function handleSingleRpc(rpc, deps) {
  if (!rpc || typeof rpc !== 'object') {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    }
  }

  const { id, method, params } = rpc
  const isNotification = id === undefined || id === null

  if (method === 'notifications/initialized' || method === 'initialized') return null

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'blueprint-studio', version: '0.1.0' },
        instructions:
          'Blueprint Studio MCP server. AI editing is scoped to one canvas group at a time. ' +
          'Use list_ungrouped_nodes and create_group to register ungrouped nodes, or list_groups and open_group to work in an existing group. ' +
          'Use attach_nodes to add ungrouped nodes to the open group. ' +
          'Then use the model/controller tools. ' +
          'Call get_blueprint_documentation to learn the generated draft.yaml format. ' +
          'Never write raw YAML: the Studio owns and validates draft.yaml. ' +
          `\n\n${BLUEPRINT_FORMAT_GUIDE}`,
      },
    }
  }

  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } }
  }

  if (method === 'tools/call') {
    const name = String(params?.name || '')
    const args =
      params?.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {}
    const result = await callTool({ name, args, ...deps })
    return { jsonrpc: '2.0', id, result }
  }

  if (isNotification) return null
  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method || '(missing)'}` },
  }
}

/**
 * Handle a JSON-RPC MCP message. Returns a response object or null for
 * notifications. Dependency callbacks are supplied by the React host.
 */
export async function handleMcpMessage({ body, context, sessions, ...deps }) {
  let parsed
  try {
    parsed = typeof body === 'string' ? JSON.parse(body) : body
  } catch {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    }
  }

  if (Array.isArray(parsed)) {
    const responses = []
    for (const item of parsed) {
      const response = await handleSingleRpc(item, {
        context,
        sessions,
        ...deps,
      })
      if (response) responses.push(response)
    }
    if (!responses.length) return null
    return responses
  }

  return handleSingleRpc(parsed, { context, sessions, ...deps })
}
