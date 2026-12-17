import {
  useCallback,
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
import { writeDraftHandle } from './blueprint/fileSystem'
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
import Inspector from './components/Inspector'
import ImportDialog from './components/ImportDialog'
import ShareDialog from './components/ShareDialog'
import Sidebar from './components/Sidebar'
import YamlPanel from './components/YamlPanel'
import FloatingEdge from './components/FloatingEdge'
import RemoteCursors from './components/RemoteCursors'
import { ControllerNode, ModelNode } from './components/nodes'
import { useCollab } from './collab/useCollab'
import { applyRemoteNodes, mergeWorkspace } from './collab/workspace'
import {
  AlertIcon,
  BoltIcon,
  BoxIcon,
  CheckIcon,
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  InfoIcon,
  LogoIcon,
  SaveIcon,
  ShareIcon,
  SlidersIcon,
  UploadIcon,
} from './components/icons'
import './App.css'

const nodeTypes = { model: ModelNode, controller: ControllerNode }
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
  const [selectedEdgeId, setSelectedEdgeId] = useState(null)
  const [copied, setCopied] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [inviteCode, setInviteCode] = useState('')
  const [fileName, setFileName] = useState('')
  const [fileStatus, setFileStatus] = useState('idle')
  const [fileError, setFileError] = useState('')
  const [savedAt, setSavedAt] = useState(null)
  const canvasRef = useRef(null)
  const workspaceRef = useRef({ nodes, projectName })
  const fileHandleRef = useRef(null)
  const lastSavedYamlRef = useRef('')
  const saveQueueRef = useRef(Promise.resolve())
  const { screenToFlowPosition, fitView } = useReactFlow()

  const selectedNode = useMemo(() => nodes.find((node) => node.selected) || null, [nodes])
  const edges = useMemo(() => buildEdges(nodes, selectedEdgeId), [nodes, selectedEdgeId])
  const yaml = useMemo(() => generateYaml(nodes, projectName), [nodes, projectName])
  const yamlRef = useRef(yaml)
  const issues = useMemo(() => collectIssues(nodes), [nodes])
  const summary = useMemo(() => summarizeIssues(issues), [issues])
  const lineCount = useMemo(() => yaml.trimEnd().split('\n').length, [yaml])
  const modelCount = useMemo(() => nodes.filter((node) => node.type === 'model').length, [nodes])
  const controllerCount = useMemo(
    () => nodes.filter((node) => node.type === 'controller').length,
    [nodes],
  )

  useLayoutEffect(() => {
    workspaceRef.current = { nodes, projectName }
    yamlRef.current = yaml
  }, [nodes, projectName, yaml])

  const saveBoundFile = useCallback((force = false) => {
    const handle = fileHandleRef.current
    if (!handle) return Promise.resolve(false)

    const text = yamlRef.current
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
      if (yamlRef.current === lastSavedYamlRef.current) return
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

  useEffect(() => {
    const readInvite = () => {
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
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ nodes, projectName }),
      )
    } catch {
      // Storage may be full or disabled; the app still works in memory.
    }
  }, [nodes, projectName])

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
      setNodes((current) => current.map((node) => ({ ...node, selected: node.id === id })))
      setSelectedEdgeId(null)
      setPanelTab('inspector')
    },
    [setNodes],
  )

  const deleteNode = useCallback(
    (id) => {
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
    [setNodes],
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
    const nudge = (nodes.length % 4) * 18
    const newNode = {
      id: uid('model'),
      type: 'model',
      position: { x: center.x - 125 + nudge, y: center.y - 95 + nudge },
      selected: true,
      data: createModelData({
        name,
        columns: [createColumn({ name: 'name', type: 'string', attributes: '255' })],
      }),
    }
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), newNode])
    setSelectedEdgeId(null)
    setPanelTab('inspector')
  }, [nodes, setNodes, viewportCenter])

  const addController = useCallback(() => {
    const selectedModel = selectedNode?.type === 'model' ? selectedNode : null
    const linkedModel = selectedModel || nodes.find((node) => node.type === 'model') || null
    const baseName = linkedModel?.data.name || 'Model'
    const name = uniqueName(baseName, nodes, 'controller')
    const center = viewportCenter()
    const position = linkedModel
      ? {
          x: linkedModel.position.x + 330 + (nodes.length % 3) * 18,
          y: linkedModel.position.y + (nodes.length % 4) * 20,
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
      }),
    }
    setNodes((current) => [...current.map((node) => ({ ...node, selected: false })), newNode])
    setSelectedEdgeId(null)
    setPanelTab('inspector')
  }, [nodes, selectedNode, setNodes, viewportCenter])

  const loadTemplate = useCallback(
    (kind) => {
      if (kind === 'blank') {
        if (nodes.length && !window.confirm('Clear the canvas and start from scratch?')) return
        setNodes([])
        setProjectName(blankWorkspace().projectName)
      } else {
        if (nodes.length && !window.confirm('Replace the current canvas with this template?')) {
          return
        }
        const template = kind === 'api' ? apiTemplate() : blogTemplate()
        setNodes(template.nodes)
        setProjectName(template.projectName)
      }
      setSelectedEdgeId(null)
      setPanelTab('inspector')
      window.setTimeout(() => fitView({ padding: 0.2, duration: 350 }), 60)
    },
    [fitView, nodes.length, setNodes],
  )

  const clearCanvas = useCallback(() => {
    if (!nodes.length) return
    if (!window.confirm('Clear every model and controller from the canvas?')) return
    setNodes([])
    setSelectedEdgeId(null)
  }, [nodes.length, setNodes])

  const closeShare = useCallback(() => {
    setShareOpen(false)
    setInviteCode('')
  }, [])

  const applyImport = useCallback(
    (result, file = null) => {
      if (
        nodes.length &&
        !window.confirm('Replace the current canvas with this imported draft?')
      ) {
        return
      }

      const nextProjectName = result.projectName || projectName
      setNodes(result.nodes)
      if (result.projectName) setProjectName(result.projectName)
      setSelectedEdgeId(null)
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
    try {
      await navigator.clipboard.writeText(yaml)
    } catch {
      const area = document.createElement('textarea')
      area.value = yaml
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }, [yaml])

  const downloadYaml = useCallback(() => {
    const blob = new Blob([yaml], { type: 'text/yaml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'draft.yaml'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }, [yaml])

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
          onAddModel={addModel}
          onAddController={addController}
          onLoadTemplate={loadTemplate}
          onClear={clearCanvas}
        />

        <main
          className="canvas"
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
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onNodesDelete={handleNodesDelete}
            onEdgesChange={handleEdgesChange}
            onEdgesDelete={handleEdgesDelete}
            onConnect={handleConnect}
            onNodeClick={() => {
              setPanelTab('inspector')
              setSelectedEdgeId(null)
            }}
            onEdgeClick={(_, edge) => setSelectedEdgeId(edge.id)}
            onPaneClick={() => setSelectedEdgeId(null)}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            isValidConnection={isValidConnection}
            fitView
            fitViewOptions={{ padding: 0.22 }}
            minZoom={0.2}
            maxZoom={1.7}
            snapToGrid
            snapGrid={[16, 16]}
            deleteKeyCode={['Backspace', 'Delete']}
            defaultEdgeOptions={{ type: 'floating' }}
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
          </ReactFlow>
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
          nodeCount={nodes.length}
        />
      )}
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
