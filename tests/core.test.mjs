import assert from 'node:assert/strict'
import { createServer } from 'vite'

const server = await createServer({
  root: process.cwd(),
  logLevel: 'silent',
  server: { middlewareMode: true },
  appType: 'custom',
})

try {
  const groups = await server.ssrLoadModule('/src/blueprint/groups.js')
  const operations = await server.ssrLoadModule('/src/blueprint/agentOperations.js')
  const importer = await server.ssrLoadModule('/src/blueprint/importer.js')
  const generator = await server.ssrLoadModule('/src/blueprint/generator.js')
  const mcp = await server.ssrLoadModule('/src/ai/mcp.js')
  const collabWorkspace = await server.ssrLoadModule('/src/collab/workspace.js')

  assert.equal(groups.fallbackGroupClass('Billing Invoices'), 'Billing_Invoices')
  assert.equal(
    groups.modelYamlName({
      type: 'model',
      data: { name: 'Subscription', group: 'Client', groupClass: 'Client' },
    }),
    'Client/Subscription',
  )

  let nodes = [
    {
      id: 'model-a',
      type: 'model',
      position: { x: 10, y: 20 },
      data: { name: 'User', columns: [], relationships: [] },
    },
    {
      id: 'controller-a',
      type: 'controller',
      position: { x: 320, y: 20 },
      data: { name: 'Api/User', kind: 'api', actions: {}, customActions: [] },
    },
  ]
  const ungrouped = operations.executeWorkspaceTool({
    tool: 'list_ungrouped_nodes',
    nodes,
    projectName: 'Store',
  })
  assert.equal(ungrouped.result.nodes.length, 2)
  const createdGroup = operations.executeWorkspaceTool({
    tool: 'create_group',
    args: { name: 'Billing', classPath: 'Billing', nodeIds: ['model-a'] },
    nodes,
    projectName: 'Store',
  })
  nodes = createdGroup.nodes
  assert.equal(nodes[0].data.groupId, createdGroup.bindGroupId)
  assert.equal(groups.groupNameOf(nodes.find((node) => node.id === 'controller-a')), '')

  const opened = operations.executeWorkspaceTool({
    tool: 'open_group',
    args: { group: createdGroup.bindGroupId },
    nodes,
    projectName: 'Store',
  })
  const attached = operations.executeWorkspaceTool({
    tool: 'attach_nodes',
    args: { nodeIds: ['controller-a'] },
    nodes: opened.nodes,
    projectName: 'Store',
    boundGroupId: opened.bindGroupId,
  })
  nodes = attached.nodes
  assert.equal(groups.groupNameOf(nodes.find((node) => node.id === 'controller-a')), 'Billing')
  const created = operations.executeWorkspaceTool({
    tool: 'create_model',
    args: { name: 'Invoice', columns: [{ name: 'amount', type: 'decimal', attributes: '8,2' }] },
    nodes: opened.nodes,
    projectName: 'Store',
    boundGroupId: opened.bindGroupId,
  })
  const invoice = created.nodes.find((node) => node.data.name === 'Invoice')
  assert.equal(groups.modelYamlName(invoice), 'Billing/Invoice')

  const detached = operations.executeWorkspaceTool({
    tool: 'detach_node',
    args: { nodeId: invoice.id },
    nodes: created.nodes,
    projectName: 'Store',
    boundGroupId: opened.bindGroupId,
  })
  assert.equal(groups.groupNameOf(detached.nodes.find((node) => node.id === invoice.id)), '')

  const imported = importer.importDraft(`models:
  Client/Subscription:
    timestamps: true
controllers:
  Api/Subscription:
    resource: api
`)
  assert.equal(imported.nodes.length, 2)
  const importedModel = imported.nodes.find((node) => node.type === 'model')
  assert.equal(importedModel.data.name, 'Subscription')
  assert.equal(importedModel.data.group, 'Client')
  assert.equal(importedModel.data.groupClass, 'Client')
  assert.equal(generator.generateYaml(imported.nodes, 'Example').includes('Client/Subscription:'), true)
  assert(mcp.MCP_TOOLS.some((tool) => tool.name === 'list_ungrouped_nodes'))
  assert(mcp.MCP_TOOLS.some((tool) => tool.name === 'create_group'))
  assert(mcp.MCP_TOOLS.some((tool) => tool.name === 'attach_nodes'))

  let mcpWorkspace = {
    nodes: [
      {
        id: 'legacy-model',
        type: 'model',
        position: { x: 0, y: 0 },
        data: { name: 'Legacy', columns: [], relationships: [] },
      },
    ],
    projectName: 'Store',
  }
  const mcpCall = (name, args, sessions = new Map()) =>
    mcp.handleMcpMessage({
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
      context: { userId: 'test-user', sessionId: 'test-session', userName: 'Test' },
      sessions,
      applyWorkspace: (input) => {
        const outcome = operations.executeWorkspaceTool({ ...input, ...mcpWorkspace })
        mcpWorkspace = { nodes: outcome.nodes, projectName: outcome.projectName }
        return { ...outcome, revision: 'test-revision' }
      },
    })
  const mcpSessions = new Map()
  const listed = await mcpCall('list_ungrouped_nodes', {}, mcpSessions)
  assert.equal(JSON.parse(listed.result.content[0].text).nodes[0].name, 'Legacy')
  const groupResult = await mcpCall(
    'create_group',
    { name: 'Legacy Models', nodeIds: ['legacy-model'] },
    mcpSessions,
  )
  assert.equal(JSON.parse(groupResult.result.content[0].text).group.name, 'Legacy Models')

  assert.throws(
    () =>
      operations.executeWorkspaceTool({
        tool: 'update_model',
        args: { nodeId: 'missing', name: 'Outside' },
        nodes: created.nodes,
        projectName: 'Store',
        boundGroupId: opened.bindGroupId,
      }),
    /does not exist|not in the open group/,
  )

  // Guest sync must keep local typing that has not been acknowledged yet.
  const modelNode = (name) => ({
    id: 'model-a',
    type: 'model',
    position: { x: 0, y: 0 },
    data: { name, columns: [], relationships: [] },
  })
  const guestBase = { nodes: [modelNode('Post')], projectName: 'Blog' }
  const guestLocal = { nodes: [modelNode('PostTyping')], projectName: 'Blog' }
  const hostEcho = { nodes: [modelNode('Post')], projectName: 'Blog' }
  const echoed = collabWorkspace.reconcileGuestWorkspace({
    local: guestLocal,
    base: guestBase,
    incoming: hostEcho,
  })
  assert.equal(echoed.changed, false)
  assert.equal(echoed.pendingLocal, true)
  assert.equal(echoed.workspace.nodes[0].data.name, 'PostTyping')

  const hostChanged = collabWorkspace.reconcileGuestWorkspace({
    local: guestLocal,
    base: guestBase,
    incoming: {
      nodes: [modelNode('Post'), { ...modelNode('User'), id: 'model-b' }],
      projectName: 'Blog',
    },
  })
  assert.equal(hostChanged.changed, true)
  assert.equal(hostChanged.workspace.nodes[0].data.name, 'PostTyping')
  assert.equal(hostChanged.workspace.nodes[1].id, 'model-b')

  console.log('core helper tests passed')
} finally {
  await server.close()
}
