import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  NodeChangeset,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
} from '@xyflow/react'
import {
  DEFAULT_PROJECT_NAME,
  STORAGE_KEY,
} from './blueprint/constants'
import { canConnect, buildEdges } from './blueprint/flow'
import { collectIssues, generateYaml, summarizeIssues } from './blueprint/generator'
import { saveDraftAs, writeDraftHandle } from './blueprint/fileSystem'
import {
  assignGroup,
  buildGroupFlowNodes,
  clearGroup,
  detachFromGroup,
  groupNodeId,
  groupNameOf,
  groupNameTaken,
  groupsFromNodes,
  isValidGroupClass,
  nodesInGroup,
  normalizeGroupClass,
  normalizeGroupName,
  renameGroup,
  setGroupClass,
  uniqueGroupName,
} from './blueprint/groups'
import { apiTemplate, blankWorkspace, blogTemplate } from './blueprint/templates'
import {
  createColumn,
  createControllerData,
  createModelData,
  createRelationship,
  referenceModelName,
  renameReference,
  uid,
  uniqueName,
} from './blueprint/utils'
import { useWorkspaceHistory } from './blueprint/useWorkspaceHistory'
import Inspector from './components/Inspector'
import ImportDialog from './components/ImportDialog'
import ShareDialog from './components/ShareDialog'
import Sidebar from './components/Sidebar'
import GroupBar from './components/GroupBar'
import YamlPanel from './components/YamlPanel'
import FloatingEdge from './components/FloatingEdge'
import RemoteCursors from './components/RemoteCursors'
import { ControllerNode, ModelNode, VisualGroupNode } from './components/nodes'
import { useCollab } from './collab/useCollab'
import { lanInviteFromLocation } from './collab/lan'
import {
  applyRemoteNodes,
  canonicalWorkspace,
  mergeWorkspace,
  workspaceSignature,
} from './collab/workspace'
import { confirmAction, copyText } from './platform'
import { executeWorkspaceTool } from './blueprint/agentOperations'
import { useMcpHost } from './ai/useMcpHost'
import ConnectAiDialog from './components/ConnectAiDialog'
import AiApprovalDialog from './components/AiApprovalDialog'
import AgentPresenceOverlay from './components/AgentPresenceOverlay'
import { parse as parseYaml } from 'yaml'
import {
  AlertIcon,
  BoltIcon,
  BoxIcon,
  CheckIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  HandIcon,
  InfoIcon,
  LogoIcon,
  PointerIcon,
  RedoIcon,
  SaveIcon,
  ShareIcon,
  SlidersIcon,
  SparklesIcon,
  UndoIcon,
  UploadIcon,
} from './components/icons'
import './App.css'

const nodeTypes = {
  model: ModelNode,
  controller: ControllerNode,
  visualGroup: VisualGroupNode,
}
const edgeTypes = { floating: FloatingEdge }

function loadWorkspace() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed.nodes)) {
        return {
          nodes: parsed.nodes,
          projectName: parsed.projectName || DEFAULT_PROJECT_NAME,
        }
      }
    }
  } catch {
    // Corrupt or unavailable storage — fall back to the demo workspace.
  }
  return blogTemplate()
}

function Studio() {
  const [initial] = useState(loadWorkspace)
  const [nodes, setNodes, onNodesChange] = useNodesState(initial.nodes)
  const [projectName, setProjectName] = useState(initial.projectName)
  const [panelTab, setPanelTab] = useState('inspector')
  const [canvasMode, setCanvasMode] = useState('pointer')
  const [selectedEdgeId, setSelectedEdgeId] = useState(null)
  const [copied, setCopied] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [approvalRequest, setApprovalRequest] = useState(null)
  const [journals, setJournals] = useState({})
  const [activeGroup, setActiveGroup] = useState(null)
  const [inviteCode, setInviteCode] = useState('')
  const [lanInviteCode, setLanInviteCode] = useState('')
  const [fileName, setFileName] = useState('')
  const [fileStatus, setFileStatus] = useState('idle')
  const [fileError, setFileError] = useState('')
  const [savedAt, setSavedAt] = useState(null)
  const canvasRef = useRef(null)
  const workspaceRef = useRef({ nodes, projectName })
  const focusRef = useRef({ group: null, ids: '' })
  const groupDragPositionsRef = useRef(new Map())
  const fileHandleRef = useRef(null)
  const lastSavedYamlRef = useRef('')
  const saveQueueRef = useRef(Promise.resolve())
  const approvalResolverRef = useRef(null)
  const approvalQueueRef = useRef([])
  const approvalRequestRef = useRef(null)
  const journalsRef = useRef({})
  const { screenToFlowPosition, fitView } = useReactFlow()

  const selectedNode = useMemo(() => nodes.find((node) => node.selected) || null, [nodes])
  const groups = useMemo(() => groupsFromNodes(nodes), [nodes])
  const currentGroup = useMemo(
    () =>
      activeGroup && groups.some((group) => group.name === activeGroup)
        ? activeGroup
        : null,
    [activeGroup, groups],
  )
  const activeGroupMeta = useMemo(
    () => groups.find((group) => group.name === currentGroup) || null,
    [currentGroup, groups],
  )
  const visibleNodes = useMemo(
    () => nodesInGroup(nodes, currentGroup),
    [currentGroup, nodes],
  )
  const flowNodes = useMemo(() => buildGroupFlowNodes(visibleNodes), [visibleNodes])
  // Group (subflow) nodes opt into dragging individually, which overrides the
  // global `nodesDraggable` flag. In hand mode they must stay passive so a drag
  // that starts on the group background pans the canvas instead.
  const canvasNodes = useMemo(
    () =>
      canvasMode === 'hand'
        ? flowNodes.map((node) =>
            node.type === 'visualGroup' ? { ...node, draggable: false } : node,
          )
        : flowNodes,
    [canvasMode, flowNodes],
  )
  const edges = useMemo(
    () => buildEdges(visibleNodes, selectedEdgeId),
    [selectedEdgeId, visibleNodes],
  )
  // Generating YAML and linting every model is relatively expensive on large
  // workspaces. Let urgent canvas updates (dragging, typing) render first and
  // catch up the derived text once the user pauses, skipping intermediate frames.
  const deferredNodes = useDeferredValue(nodes)
  const deferredProjectName = useDeferredValue(projectName)
  const yaml = useMemo(
    () => generateYaml(deferredNodes, deferredProjectName),
    [deferredNodes, deferredProjectName],
  )
  const yamlRef = useRef(yaml)
  const issues = useMemo(() => collectIssues(deferredNodes), [deferredNodes])
  const summary = useMemo(() => summarizeIssues(issues), [issues])
  const lineCount = useMemo(() => yaml.trimEnd().split('\n').length, [yaml])
  const modelCount = useMemo(() => nodes.filter((node) => node.type === 'model').length, [nodes])
  const controllerCount = useMemo(
    () => nodes.filter((node) => node.type === 'controller').length,
    [nodes],
  )
  const selectedCount = useMemo(
    () => nodes.filter((node) => node.selected).length,
    [nodes],
  )

  useLayoutEffect(() => {
    workspaceRef.current = { nodes, projectName }
    yamlRef.current = yaml
  }, [nodes, projectName, yaml])

  const applyHistorySnapshot = useCallback(
    (snapshot) => {
      setNodes(snapshot.nodes)
      setProjectName(snapshot.projectName)
      setSelectedEdgeId(null)
    },
    [setNodes],
  )

  const { undo, redo, canUndo, canRedo } = useWorkspaceHistory({
    nodes,
    projectName,
    apply: applyHistorySnapshot,
  })

  const saveBoundFile = useCallback((force = false) => {
    const handle = fileHandleRef.current
    if (!handle) return Promise.resolve(false)

    // The visible YAML uses a deferred value to keep dragging smooth. Generate
    // from the live workspace here so explicit saves and pagehide flushes never
    // write a stale draft.
    const current = workspaceRef.current
    const text = generateYaml(current.nodes, current.projectName)
    yamlRef.current = text
    const run = async () => {
      if (fileHandleRef.current !== handle) return false
      if (!force && text === lastSavedYamlRef.current) return true

      setFileStatus('saving')
      setFileError('')
      try {
        await writeDraftHandle(handle, text)
        lastSavedYamlRef.current = text
        setSavedAt(Date.now())
        setFileStatus('saved')
        return true
      } catch (cause) {
        setFileStatus('error')
        setFileError(cause?.message || 'Could not save the file.')
        return false
      }
    }

    const task = saveQueueRef.current.then(run, run)
    saveQueueRef.current = task.catch(() => {})
    return task
  }, [])

  useEffect(() => {
    if (!fileHandleRef.current) return undefined
    if (yaml === lastSavedYamlRef.current) return undefined
    const timer = window.setTimeout(() => saveBoundFile(), 650)
    return () => window.clearTimeout(timer)
  }, [saveBoundFile, yaml])

  useEffect(() => {
    const flush = () => {
      if (!fileHandleRef.current) return
      saveBoundFile()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', flush)
    }
  }, [saveBoundFile])

  const applyRemoteWorkspace = useCallback(
    (payload) => {
      if (payload.mode === 'replace') {
        setNodes((current) => applyRemoteNodes(current, payload.workspace.nodes))
        setProjectName(payload.workspace.projectName)
        return
      }

      if (payload.mode === 'merge') {
        const merged = mergeWorkspace(workspaceRef.current, payload.base, payload.incoming)
        setNodes((current) => applyRemoteNodes(current, merged.nodes))
        setProjectName(merged.projectName)
      }
    },
    [setNodes],
  )

  const collab = useCollab({
    nodes,
    projectName,
    onRemoteWorkspace: applyRemoteWorkspace,
  })

  const {
    publishAgentPresence: collabPublishPresence,
    sendAiJournal: collabSendAiJournal,
    self: collabSelf,
  } = collab

  const requestAiApproval = useCallback(
    (request) =>
      new Promise((resolve) => {
        approvalQueueRef.current.push({ request, resolve })
        if (approvalResolverRef.current) return
        const next = approvalQueueRef.current.shift()
        approvalRequestRef.current = next
        approvalResolverRef.current = next.resolve
        setApprovalRequest(next.request)
      }),
    [],
  )

  const decideAiApproval = useCallback((allowed) => {
    const resolve = approvalResolverRef.current
    approvalResolverRef.current = null
    approvalRequestRef.current = null
    setApprovalRequest(null)
    resolve?.(allowed)
    const next = approvalQueueRef.current.shift()
    if (next) {
      approvalRequestRef.current = next
      approvalResolverRef.current = next.resolve
      setApprovalRequest(next.request)
    }
  }, [])

  const publishAgentPresence = useCallback(
    (entry) => {
      collabPublishPresence(entry)
    },
    [collabPublishPresence],
  )

  const recordAiJournal = useCallback(
    (entry) => {
      const current = journalsRef.current
      const list = [...(current[entry.userId] || []), entry].slice(-120)
      const next = { ...current, [entry.userId]: list }
      journalsRef.current = next
      setJournals(next)
      if (entry.userId !== collabSelf.id) collabSendAiJournal(entry.userId, list)
    },
    [collabSelf.id, collabSendAiJournal],
  )

  const commitAgentWorkspace = useCallback(
    ({ tool, args = {}, boundGroupId, expectedRevision }) => {
      const current = workspaceRef.current
      const currentRevision = workspaceSignature(
        canonicalWorkspace(current.nodes, current.projectName),
      )
      if (expectedRevision && expectedRevision !== currentRevision) {
        throw new Error(
          'The workspace changed since that revision. Call get_group again and retry.',
        )
      }

      const outcome = executeWorkspaceTool({
        tool,
        args,
        nodes: current.nodes,
        projectName: current.projectName,
        boundGroupId,
      })

      if (outcome.nodes !== current.nodes) {
        let nextYaml
        try {
          nextYaml = generateYaml(outcome.nodes, outcome.projectName)
          parseYaml(nextYaml)
        } catch (cause) {
          throw new Error(`The edit would make draft.yaml invalid: ${cause.message}`, { cause })
        }

        const beforeErrors = collectIssues(current.nodes).filter(
          (issue) => issue.level === 'error',
        ).length
        const nextIssues = collectIssues(outcome.nodes)
        const nextErrors = nextIssues.filter((issue) => issue.level === 'error')
        if (nextErrors.length > beforeErrors) {
          throw new Error(`The edit was rejected: ${nextErrors[0].message}`)
        }

        workspaceRef.current = {
          nodes: outcome.nodes,
          projectName: outcome.projectName,
        }
        yamlRef.current = nextYaml
        setNodes(outcome.nodes)
        setProjectName(outcome.projectName)
        setSelectedEdgeId(null)
      }

      const revision = workspaceSignature(
        canonicalWorkspace(outcome.nodes, outcome.projectName),
      )
      return { ...outcome, revision }
    },
    [setNodes],
  )

  useMcpHost({
    self: collab.self,
    peers: collab.peers,
    applyWorkspace: commitAgentWorkspace,
    requestApproval: requestAiApproval,
    onPresence: publishAgentPresence,
    onJournal: recordAiJournal,
  })

  useEffect(() => {
    const readInvite = () => {
      const lanInvite = lanInviteFromLocation()
      if (lanInvite) {
        setLanInviteCode(lanInvite)
        setShareOpen(true)
      }

      const hash = window.location.hash.replace(/^#/, '')
      if (!hash) return
      const params = new URLSearchParams(hash)
      const code = params.get('join')
      if (!code) return
      setInviteCode(code)
      setShareOpen(true)
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
    readInvite()
    window.addEventListener('hashchange', readInvite)
    return () => window.removeEventListener('hashchange', readInvite)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ nodes, projectName }),
        )
      } catch {
        // Storage may be full or disabled; the app still works in memory.
      }
    }, 350)
    return () => window.clearTimeout(timer)
  }, [nodes, projectName])

  useEffect(() => {
    const flush = () => {
      try {
        const workspace = workspaceRef.current
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            nodes: workspace.nodes,
            projectName: workspace.projectName,
          }),
        )
      } catch {
        // Storage may be full or disabled; the app still works in memory.
      }
    }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [])

  const updateNodeData = useCallback(
    (id, patch) => {
      setNodes((current) =>
        current.map((node) => {
          if (node.id !== id) return node
          const nextData =
            typeof patch === 'function' ? patch(node.data) : { ...node.data, ...patch }
          return { ...node, data: nextData }
        }),
      )
    },
    [setNodes],
  )

  const renameModel = useCallback(
    (id, name) => {
      setNodes((current) => {
        const previousName = current.find((node) => node.id === id)?.data.name
        return current.map((node) => {
          if (node.id === id) {
            return { ...node, data: { ...node.data, name } }
          }
          if (
            node.type === 'model' &&
            previousName &&
            previousName !== name &&
            Array.isArray(node.data.relationships)
          ) {
            return {
              ...node,
              data: {
                ...node.data,
                relationships: node.data.relationships.map((relationship) => ({
                  ...relationship,
                  target: renameReference(relationship.target, previousName, name),
                })),
              },
            }
          }
          return node
        })
      })
    },
    [setNodes],
  )

  const selectNode = useCallback(
    (id) => {
      const target = nodes.find((node) => node.id === id)
      if (target) {
        const group = groupNameOf(target)
        if (group !== (currentGroup || '')) setActiveGroup(group || null)
      }
      setNodes((current) => current.map((node) => ({ ...node, selected: node.id === id })))
      setSelectedEdgeId(null)
      setPanelTab('inspector')
    },
    [currentGroup, nodes, setNodes],
  )

  const enterGroup = useCallback(
    (name) => {
      if (!name) return
      setActiveGroup(name)
      setSelectedEdgeId(null)
      setPanelTab('inspector')
      setNodes((current) =>
        current.map((node) =>
          groupNameOf(node) === name || !node.selected
            ? node
            : { ...node, selected: false },
        ),
      )
    },
    [setNodes],
  )

  const exitGroup = useCallback(() => {
    setActiveGroup(null)
    setSelectedEdgeId(null)
  }, [])

  const groupSelection = useCallback(() => {
    if (currentGroup) return
    const selected = nodes.filter((node) => node.selected)
    if (selected.length < 2) return

    const name = uniqueGroupName(nodes)
    setNodes((current) =>
      assignGroup(current, selected.map((node) => node.id), name),
    )
    setPanelTab('inspector')
  }, [currentGroup, nodes, setNodes])

  const handleNodesChange = useCallback(
    (changes) => {
      const flowNodesById = new Map(flowNodes.map((node) => [node.id, node]))
      const modelNodesById = new Map(nodes.map((node) => [node.id, node]))
      const normalizedChanges = []
      const groupMovements = []

      for (const change of changes) {
        const flowNode = flowNodesById.get(change.id)
        if (flowNode?.type === 'visualGroup') {
          if (change.type === 'position' && change.position) {
            const previousPosition =
              groupDragPositionsRef.current.get(change.id) || flowNode.position
            groupMovements.push({
              name: flowNode.data.group,
              x: change.position.x - previousPosition.x,
              y: change.position.y - previousPosition.y,
            })
            if (change.dragging === false) {
              groupDragPositionsRef.current.delete(change.id)
            } else {
              groupDragPositionsRef.current.set(change.id, change.position)
            }
          }
          continue
        }

        const modelNode = modelNodesById.get(change.id)
        if (!modelNode) continue
        const expectedParentId = groupNameOf(modelNode)
          ? groupNodeId(groupNameOf(modelNode))
          : undefined
        if (change.position && flowNode?.parentId !== expectedParentId) continue
        if (change.position && flowNode?.parentId) {
          const parent = flowNodesById.get(flowNode.parentId)
          if (parent) {
            normalizedChanges.push({
              ...change,
              position: {
                x: change.position.x + parent.position.x,
                y: change.position.y + parent.position.y,
              },
            })
            continue
          }
        }
        normalizedChanges.push(change)
      }

      if (normalizedChanges.length) {
        onNodesChange(new NodeChangeset(normalizedChanges))
      }
      if (!groupMovements.length) return
      setNodes((current) =>
        current.map((node) => {
          const movement = groupMovements.find(
            (item) => item.name === groupNameOf(node),
          )
          if (!movement || (!movement.x && !movement.y)) return node
          return {
            ...node,
            position: {
              x: node.position.x + movement.x,
              y: node.position.y + movement.y,
            },
          }
        }),
      )
    },
    [flowNodes, nodes, onNodesChange, setNodes],
  )

  const renameActiveGroup = useCallback(
    (previous, next) => {
      const name = normalizeGroupName(next)
      if (!name) return null
      if (name === previous) return name
      if (groupNameTaken(nodes, name, previous)) return null

      setNodes((current) => renameGroup(current, previous, name))
      setActiveGroup(name)
      return name
    },
    [nodes, setNodes],
  )

  const setActiveGroupClass = useCallback(
    (name, value) => {
      if (!name) return null
      const normalized = normalizeGroupClass(value)
      if (!isValidGroupClass(normalized)) return null
      setNodes((current) => setGroupClass(current, name, normalized))
      return normalized
    },
    [setNodes],
  )

  const ungroupActive = useCallback(() => {
    if (!currentGroup) return
    setNodes((current) => clearGroup(current, currentGroup))
    setActiveGroup(null)
    setSelectedEdgeId(null)
  }, [currentGroup, setNodes])

  const detachNodeFromGroup = useCallback(
    (id) => {
      setNodes((current) => detachFromGroup(current, id))
      setSelectedEdgeId(null)
    },
    [setNodes],
  )

  useEffect(() => {
    const ids = visibleNodes.map((node) => node.id).sort().join('|')
    const previous = focusRef.current
    const renamed =
      currentGroup &&
      previous.group &&
      previous.group !== currentGroup &&
      ids === previous.ids
    focusRef.current = { group: currentGroup, ids }

    if (previous.group === currentGroup || renamed) return undefined

    const timer = window.setTimeout(() => {
      fitView({ padding: 0.22, duration: 340 })
    }, 70)
    return () => window.clearTimeout(timer)
  }, [currentGroup, fitView, visibleNodes])

  const deleteNode = useCallback(
    async (id) => {
      const target = nodes.find((node) => node.id === id)
      if (!target) return
      const label = target.data?.name || target.type
      if (!(await confirmAction(`Delete ${target.type} "${label}"?`))) return
      setNodes((current) =>
        current
          .filter((node) => node.id !== id)
          .map((node) =>
            node.type === 'controller' && node.data.modelId === id
              ? { ...node, data: { ...node.data, modelId: null } }
              : node,
          ),
      )
      setSelectedEdgeId(null)
    },
    [nodes, setNodes],
  )

  const viewportCenter = useCallback(() => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return { x: 220, y: 160 }
    const center = screenToFlowPosition({
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    })
    return { x: center.x, y: center.y }
  }, [screenToFlowPosition])

  const addModel = useCallback(() => {
    const name = uniqueName('Model', nodes, 'model')
    const center = viewportCenter()
    const nudge = (visibleNodes.length % 4) * 18
    const newNode = {
      id: uid('model'),
      type: 'model',
      position: { x: center.x - 125 + nudge, y: center.y - 95 + nudge },
      selected: true,
      data: createModelData({
        name,
        ...(currentGroup ? { group: currentGroup } : {}),
        columns: [createColumn({ name: 'name', type: 'string', attributes: '255' })],
      }),
    }
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), newNode])
    setSelectedEdgeId(null)
    setPanelTab('inspector')
  }, [currentGroup, nodes, setNodes, viewportCenter, visibleNodes.length])

  const addController = useCallback(() => {
    const selectedModel = selectedNode?.type === 'model' ? selectedNode : null
    const linkedModel =
      selectedModel ||
      visibleNodes.find((node) => node.type === 'model') ||
      null
    const baseName = linkedModel?.data.name || 'Model'
    const name = uniqueName(baseName, nodes, 'controller')
    const center = viewportCenter()
    const position = linkedModel
      ? {
          x: linkedModel.position.x + 330 + (visibleNodes.length % 3) * 18,
          y: linkedModel.position.y + (visibleNodes.length % 4) * 20,
        }
      : { x: center.x - 125, y: center.y - 95 }

    const newNode = {
      id: uid('controller'),
      type: 'controller',
      position,
      selected: true,
      data: createControllerData({
        name,
        kind: 'web',
        modelId: linkedModel?.id || null,
        ...(currentGroup ? { group: currentGroup } : {}),
      }),
    }
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), newNode])
    setSelectedEdgeId(null)
    setPanelTab('inspector')
  }, [
    currentGroup,
    nodes,
    selectedNode,
    setNodes,
    viewportCenter,
    visibleNodes,
  ])

  const loadTemplate = useCallback(
    async (kind) => {
      if (kind === 'blank') {
        if (nodes.length && !(await confirmAction('Clear the canvas and start from scratch?'))) {
          return
        }
        setNodes([])
        setProjectName(blankWorkspace().projectName)
      } else {
        if (
          nodes.length &&
          !(await confirmAction('Replace the current canvas with this template?'))
        ) {
          return
        }
        const template = kind === 'api' ? apiTemplate() : blogTemplate()
        setNodes(template.nodes)
        setProjectName(template.projectName)
      }
      setSelectedEdgeId(null)
      setActiveGroup(null)
      setPanelTab('inspector')
      window.setTimeout(() => fitView({ padding: 0.2, duration: 350 }), 60)
    },
    [fitView, nodes.length, setNodes],
  )

  const clearCanvas = useCallback(async () => {
    if (!nodes.length) return
    if (!(await confirmAction('Clear every model and controller from the canvas?'))) return
    setNodes([])
    setActiveGroup(null)
    setSelectedEdgeId(null)
  }, [nodes.length, setNodes])

  const closeShare = useCallback(() => {
    setShareOpen(false)
    setInviteCode('')
    setLanInviteCode('')
  }, [])

  const applyImport = useCallback(
    async (result, file = null) => {
      if (
        nodes.length &&
        !(await confirmAction('Replace the current canvas with this imported draft?'))
      ) {
        return
      }

      const nextProjectName = result.projectName || projectName
      setNodes(result.nodes)
      if (result.projectName) setProjectName(result.projectName)
      setSelectedEdgeId(null)
      setActiveGroup(null)
      setPanelTab('inspector')
      setImportOpen(false)

      yamlRef.current = generateYaml(result.nodes, nextProjectName)
      if (file?.handle) {
        fileHandleRef.current = file.handle
        // Opening a file should not rewrite it: only real edits are persisted.
        // Clicking the file chip forces a save (which also adds layout metadata).
        lastSavedYamlRef.current = yamlRef.current
        setFileName(file.name || file.handle.name || 'draft.yaml')
        setFileStatus('saved')
        setFileError('')
        setSavedAt(null)
      } else {
        fileHandleRef.current = null
        lastSavedYamlRef.current = ''
        setFileName('')
        setFileStatus('idle')
        setFileError('')
        setSavedAt(null)
      }

      window.setTimeout(() => fitView({ padding: 0.2, duration: 350 }), 80)
    },
    [fitView, nodes.length, projectName, setNodes],
  )

  const handleConnect = useCallback(
    (connection) => {
      const source = nodes.find((node) => node.id === connection.source)
      const target = nodes.find((node) => node.id === connection.target)
      if (!canConnect(source, target)) return

      if (source.type === 'model' && target.type === 'model') {
        const relationships = source.data.relationships || []
        const alreadyLinked = relationships.some(
          (relationship) => referenceModelName(relationship.target) === target.data.name,
        )
        if (alreadyLinked) return
        updateNodeData(source.id, {
          relationships: [
            ...relationships,
            createRelationship({ type: 'belongsTo', target: target.data.name }),
          ],
        })
      } else if (source.type === 'controller' && target.type === 'model') {
        updateNodeData(source.id, { modelId: target.id })
      } else if (source.type === 'model' && target.type === 'controller') {
        updateNodeData(target.id, { modelId: source.id })
      }
    },
    [nodes, updateNodeData],
  )

  const isValidConnection = useCallback(
    (connection) => {
      const source = nodes.find((node) => node.id === connection.source)
      const target = nodes.find((node) => node.id === connection.target)
      return canConnect(source, target)
    },
    [nodes],
  )

  const handleNodesDelete = useCallback(
    (deleted) => {
      const deletedIds = new Set(deleted.map((node) => node.id))
      setNodes((current) =>
        current.map((node) =>
          node.type === 'controller' && deletedIds.has(node.data.modelId)
            ? { ...node, data: { ...node.data, modelId: null } }
            : node,
        ),
      )
      setSelectedEdgeId(null)
    },
    [setNodes],
  )

  const handleEdgesChange = useCallback((changes) => {
    for (const change of changes) {
      if (change.type === 'select') {
        setSelectedEdgeId((current) => {
          if (change.selected) return change.id
          return current === change.id ? null : current
        })
      }
      if (change.type === 'remove') {
        setSelectedEdgeId((current) => (current === change.id ? null : current))
      }
    }
  }, [])

  const handleEdgesDelete = useCallback(
    (deleted) => {
      setNodes((current) =>
        current.map((node) => {
          const relationshipIds = new Set(
            deleted
              .filter(
                (edge) =>
                  edge.data?.kind === 'relationship' && edge.data.modelId === node.id,
              )
              .map((edge) => edge.data.relationshipId),
          )
          const clearsControllerLink = deleted.some(
            (edge) => edge.data?.kind === 'controller' && edge.data.controllerId === node.id,
          )

          if (!relationshipIds.size && !clearsControllerLink) return node

          return {
            ...node,
            data: {
              ...node.data,
              ...(relationshipIds.size
                ? {
                    relationships: (node.data.relationships || []).filter(
                      (relationship) => !relationshipIds.has(relationship.id),
                    ),
                  }
                : {}),
              ...(clearsControllerLink ? { modelId: null } : {}),
            },
          }
        }),
      )
      setSelectedEdgeId(null)
    },
    [setNodes],
  )

  const copyYaml = useCallback(async () => {
    const current = workspaceRef.current
    await copyText(generateYaml(current.nodes, current.projectName))
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }, [])

  const downloadYaml = useCallback(async () => {
    try {
      const current = workspaceRef.current
      await saveDraftAs(generateYaml(current.nodes, current.projectName), 'draft.yaml')
    } catch (cause) {
      console.error('Could not export draft.yaml.', cause)
    }
  }, [])

  useEffect(() => {
    const isEditableTarget = (target) =>
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.altKey) return
      if (isEditableTarget(event.target)) return
      if (importOpen || shareOpen) return

      const modifier = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()

      if (modifier && (key === 'z' || key === 'y')) {
        event.preventDefault()
        if (key === 'y' || event.shiftKey) redo()
        else undo()
        return
      }

      if (!modifier && key === 'h') {
        setCanvasMode('hand')
        return
      }
      if (!modifier && key === 'v') {
        setCanvasMode('pointer')
        return
      }

      if (event.key === 'Escape' && currentGroup) {
        event.preventDefault()
        exitGroup()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [currentGroup, exitGroup, importOpen, redo, shareOpen, undo])

  const statusClass =
    summary.errors > 0 ? 'is-error' : summary.warnings > 0 ? 'is-warn' : 'is-ok'
  const statusLabel =
    summary.errors > 0
      ? `${summary.errors} error${summary.errors === 1 ? '' : 's'}`
      : summary.warnings > 0
        ? `${summary.warnings} warning${summary.warnings === 1 ? '' : 's'}`
        : 'Valid draft'
  const fileStateLabel =
    fileStatus === 'saving' ? 'Saving…' : fileStatus === 'error' ? 'Save failed' : 'Saved'
  const fileTitle =
    fileStatus === 'error'
      ? `${fileError || 'Could not save the file.'} Click to try again.`
      : savedAt
        ? `Saved to ${fileName} at ${new Date(savedAt).toLocaleTimeString()} — click to save now`
        : `Linked to ${fileName} — click to save now`

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand__mark">
            <LogoIcon size={20} />
          </span>
          <div className="brand__copy">
            <strong>Blueprint Studio</strong>
            <span>Laravel draft.yaml generator</span>
          </div>
        </div>

        <label className="project-field">
          <span>Project</span>
          <input
            value={projectName}
            onChange={(event) => setProjectName(event.target.value)}
            placeholder="My Laravel App"
            aria-label="Project name"
          />
        </label>

        <div className="topbar__history">
          <button
            type="button"
            className="icon-btn"
            onClick={undo}
            disabled={!canUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <UndoIcon size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={redo}
            disabled={!canRedo}
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
          >
            <RedoIcon size={15} />
          </button>
        </div>

        <div className="topbar__spacer" />

        <div className="topbar__stats">
          <span>
            <BoxIcon size={12} /> {modelCount}
          </span>
          <span>
            <BoltIcon size={12} /> {controllerCount}
          </span>
        </div>

        <button
          type="button"
          className={`btn btn--ghost topbar__share${collab.connectedCount ? ' is-live' : ''}`}
          onClick={() => setShareOpen(true)}
        >
          <ShareIcon size={14} />
          Share
          {collab.connectedCount > 0 && (
            <span className="topbar__presence">{collab.connectedCount + 1}</span>
          )}
        </button>

        <button
          type="button"
          className={`btn btn--ghost topbar__ai${collab.agents.length ? ' is-live' : ''}`}
          onClick={() => setAiOpen(true)}
          title="Connect Claude or Cursor to edit one group at a time"
        >
          <SparklesIcon size={14} />
          Connect AI
          {collab.agents.length > 0 && (
            <span className="topbar__presence">{collab.agents.length}</span>
          )}
        </button>

        <button
          type="button"
          className="btn btn--ghost topbar__import"
          onClick={() => setImportOpen(true)}
        >
          <UploadIcon size={14} />
          Import
        </button>

        {fileName && (
          <button
            type="button"
            className={`file-chip is-${fileStatus}`}
            onClick={() => saveBoundFile(true)}
            title={fileTitle}
            aria-label={`${fileStateLabel} to ${fileName}. Click to save now.`}
          >
            {fileStatus === 'error' ? <AlertIcon size={13} /> : <SaveIcon size={13} />}
            <span className="file-chip__name">{fileName}</span>
            <span className="file-chip__state">{fileStateLabel}</span>
          </button>
        )}

        <button
          type="button"
          className={`status-chip ${statusClass}`}
          onClick={() => setPanelTab('yaml')}
          title="Open draft.yaml and checks"
        >
          {summary.errors > 0 ? (
            <AlertIcon size={13} />
          ) : summary.warnings > 0 ? (
            <InfoIcon size={13} />
          ) : (
            <CheckIcon size={13} />
          )}
          {statusLabel}
        </button>

        <button type="button" className="btn btn--primary topbar__copy" onClick={copyYaml}>
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
          {copied ? 'Copied' : 'Copy YAML'}
        </button>
        <button
          type="button"
          className="icon-btn topbar__download"
          onClick={downloadYaml}
          title="Download draft.yaml"
          aria-label="Download draft.yaml"
        >
          <DownloadIcon size={16} />
        </button>
      </header>

      <div className="workspace">
        <Sidebar
          nodeCount={nodes.length}
          modelCount={modelCount}
          controllerCount={controllerCount}
          groups={groups}
          activeGroup={currentGroup}
          selectedCount={selectedCount}
          canGroupSelection={!currentGroup && selectedCount >= 2}
          onAddModel={addModel}
          onAddController={addController}
          onLoadTemplate={loadTemplate}
          onClear={clearCanvas}
          onEnterGroup={enterGroup}
          onGroupSelection={groupSelection}
        />

        <main
          className={`canvas${canvasMode === 'hand' ? ' is-hand-mode' : ''}`}
          ref={canvasRef}
          onPointerMove={(event) => {
            if (!collab.role) return
            const point = screenToFlowPosition({
              x: event.clientX,
              y: event.clientY,
            })
            collab.sendCursor(point.x, point.y, true)
          }}
          onPointerLeave={() => {
            if (collab.role) collab.sendCursor(0, 0, false)
          }}
        >
          {nodes.length === 0 && (
            <div className="canvas-empty">
              <span className="canvas-empty__icon">
                <BoxIcon size={26} />
              </span>
              <h2>Your blueprint is empty</h2>
              <p>Add a model and a controller. The draft.yaml updates live as you type.</p>
              <div className="canvas-empty__actions">
                <button type="button" className="btn btn--primary" onClick={addModel}>
                  <BoxIcon size={14} />
                  Add a model
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => loadTemplate('blog')}
                >
                  Use the blog template
                </button>
              </div>
            </div>
          )}

          <ReactFlow
            nodes={canvasNodes}
            edges={edges}
            onNodesChange={handleNodesChange}
            onNodesDelete={handleNodesDelete}
            onEdgesChange={handleEdgesChange}
            onEdgesDelete={handleEdgesDelete}
            onConnect={handleConnect}
            onNodeClick={() => {
              if (canvasMode !== 'pointer') return
              setPanelTab('inspector')
              setSelectedEdgeId(null)
            }}
            onNodeDoubleClick={(_, node) => {
              if (canvasMode !== 'pointer') return
              const group = groupNameOf(node)
              if (group) enterGroup(group)
            }}
            onEdgeClick={(_, edge) => {
              if (canvasMode !== 'pointer') return
              setSelectedEdgeId(edge.id)
            }}
            onPaneClick={() => setSelectedEdgeId(null)}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            isValidConnection={isValidConnection}
            nodesDraggable={canvasMode === 'pointer'}
            nodesConnectable={canvasMode === 'pointer'}
            elementsSelectable={canvasMode === 'pointer'}
            fitView
            fitViewOptions={{ padding: 0.22 }}
            minZoom={0.2}
            maxZoom={1.7}
            snapToGrid
            snapGrid={[16, 16]}
            deleteKeyCode={canvasMode === 'pointer' ? ['Backspace', 'Delete'] : null}
            multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
            defaultEdgeOptions={{ type: 'floating' }}
            onlyRenderVisibleElements
            forceColorMode="dark"
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={22}
              size={1.2}
              color="#25324a"
            />
            <Controls showInteractive={false} position="top-right" />
            <MiniMap
              pannable
              zoomable
              position="bottom-left"
              nodeColor={(node) => (node.type === 'model' ? '#38bdf8' : '#f59e0b')}
              nodeStrokeWidth={2}
              maskColor="rgba(4, 8, 17, 0.72)"
            />
            <RemoteCursors cursors={collab.cursors} />
            <AgentPresenceOverlay agents={collab.agents} nodes={visibleNodes} />
          </ReactFlow>

          <div className="canvas-tools" role="toolbar" aria-label="Canvas tools">
            <button
              type="button"
              className={`canvas-tool${canvasMode === 'pointer' ? ' is-active' : ''}`}
              onClick={() => setCanvasMode('pointer')}
              aria-pressed={canvasMode === 'pointer'}
              title="Pointer — select and move nodes (V)"
              aria-label="Pointer tool: select and move nodes"
            >
              <PointerIcon size={16} />
            </button>
            <button
              type="button"
              className={`canvas-tool${canvasMode === 'hand' ? ' is-active' : ''}`}
              onClick={() => setCanvasMode('hand')}
              aria-pressed={canvasMode === 'hand'}
              title="Hand — pan the canvas without editing (H)"
              aria-label="Hand tool: pan the canvas without editing"
            >
              <HandIcon size={16} />
            </button>
          </div>

          {currentGroup && (
            <GroupBar
              key={`${currentGroup}:${activeGroupMeta?.id || ''}:${activeGroupMeta?.classPath || ''}`}
              group={currentGroup}
              classPath={activeGroupMeta?.classPath || ''}
              effectiveClass={activeGroupMeta?.effectiveClass || ''}
              count={visibleNodes.length}
              onExit={exitGroup}
              onRename={renameActiveGroup}
              onSetClass={setActiveGroupClass}
              onUngroup={ungroupActive}
            />
          )}
        </main>

        <aside className="side-panel">
          <div className="panel-tabs">
            <button
              type="button"
              className={`panel-tab${panelTab === 'inspector' ? ' is-active' : ''}`}
              onClick={() => setPanelTab('inspector')}
            >
              <SlidersIcon size={14} />
              Inspector
            </button>
            <button
              type="button"
              className={`panel-tab${panelTab === 'yaml' ? ' is-active' : ''}`}
              onClick={() => setPanelTab('yaml')}
            >
              <CodeIcon size={14} />
              draft.yaml
              <span className="panel-tab__count">{lineCount}</span>
            </button>
          </div>

          <div className="panel-body">
            {panelTab === 'yaml' ? (
              <YamlPanel
                yaml={yaml}
                issues={issues}
                onSelectNode={selectNode}
                onCopy={copyYaml}
                onDownload={downloadYaml}
                copied={copied}
              />
            ) : (
              <Inspector
                node={selectedNode}
                nodes={nodes}
                issues={issues}
                onUpdateNode={updateNodeData}
                onRenameModel={renameModel}
                onDeleteNode={deleteNode}
                onDetachNode={detachNodeFromGroup}
                onSelectNode={selectNode}
                onAddModel={addModel}
                onAddController={addController}
              />
            )}
          </div>
        </aside>
      </div>

      {importOpen && (
        <ImportDialog onClose={() => setImportOpen(false)} onImport={applyImport} />
      )}

      {shareOpen && (
        <ShareDialog
          open
          onClose={closeShare}
          collab={collab}
          initialCode={inviteCode}
          initialLanCode={lanInviteCode}
          nodeCount={nodes.length}
        />
      )}

      <ConnectAiDialog
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        aiAccess={collab.aiAccess}
        agents={collab.agents}
        journal={
          collab.role === 'guest'
            ? collab.aiJournal
            : journals[collab.self.id] || []
        }
        self={collab.self}
        onOpenShare={() => {
          setAiOpen(false)
          setShareOpen(true)
        }}
      />

      <AiApprovalDialog request={approvalRequest} onDecision={decideAiApproval} />
    </div>
  )
}

export default function App() {
  return (
    <ReactFlowProvider>
      <Studio />
    </ReactFlowProvider>
  )
}
