import { Handle, Position, useViewportStore } from '@xyflow/react'
import {
  API_ACTIONS,
  CONTROLLER_KINDS,
  PRIMARY_KEY_OPTIONS,
  WEB_ACTIONS,
} from '../blueprint/constants'
import { columnPreview, controllerModelName, lastSegment } from '../blueprint/utils'
import { BoltIcon, BoxIcon, FolderIcon, LinkIcon } from './icons'

// At overview zoom (for example fitView over a huge canvas) show a small
// summary instead of every column of every model. Once zoomed in enough to
// read a node, render the full field list — only visible nodes are mounted.
const DETAIL_ZOOM = 0.4
const OVERVIEW_COLUMNS = 2

function primaryKeyTag(value) {
  if (value === 'uuid') return 'UUID'
  if (value === 'ulid') return 'ULID'
  if (value === 'none') return 'NO PK'
  if (value === 'increments') return 'INC'
  const option = PRIMARY_KEY_OPTIONS.find((item) => item.value === value)
  return option && value !== 'default' ? option.label : 'ID'
}

function GroupChip({ group }) {
  if (!group) return null
  return (
    <span className="bp-node__chip bp-node__chip--group" title={`Group: ${group}`}>
      <FolderIcon size={10} />
      <span className="bp-node__chip-label">{group}</span>
    </span>
  )
}

export function VisualGroupNode({ data }) {
  return (
    <div className="visual-group-node__content">
      <div className="visual-group-node__header">
        <FolderIcon size={14} />
        <strong>{data.group}</strong>
        {data.classPath && (
          <code className="visual-group-node__class" title="Model namespace">
            {data.classPath}
          </code>
        )}
        <span>
          {data.count} {data.count === 1 ? 'node' : 'nodes'}
        </span>
      </div>
    </div>
  )
}

export function ModelNode({ data, selected }) {
  const columns = data.columns || []
  const relationships = data.relationships || []
  const compact = useViewportStore((state) => state.transform[2] < DETAIL_ZOOM)
  const shownColumns = compact ? columns.slice(0, OVERVIEW_COLUMNS) : columns
  const hiddenCount = columns.length - shownColumns.length

  return (
    <div className={`bp-node model-node${selected ? ' is-selected' : ''}`}>
      <Handle type="target" position={Position.Left} className="bp-handle" />
      <div className="bp-node__head">
        <span className="bp-node__icon bp-node__icon--model">
          <BoxIcon size={15} />
        </span>
        <div className="bp-node__identity">
          <strong>{data.name || 'Untitled model'}</strong>
          <span>Eloquent model</span>
        </div>
        <span className="bp-node__tag">{primaryKeyTag(data.primaryKey)}</span>
      </div>

      <div className="bp-node__body">
        {shownColumns.length === 0 ? (
          <div className="bp-node__empty">No columns yet</div>
        ) : (
          shownColumns.map((column) => (
            <div className="bp-node__column" key={column.id}>
              <span className="bp-node__column-name">{column.name || 'untitled'}</span>
              <code>{columnPreview(column)}</code>
            </div>
          ))
        )}
        {hiddenCount > 0 && <div className="bp-node__more">+{hiddenCount} more fields</div>}
      </div>

      <div className="bp-node__footer">
        <GroupChip group={data.group} />
        <span>
          {columns.length} {columns.length === 1 ? 'field' : 'fields'}
        </span>
        {relationships.length > 0 && (
          <span className="bp-node__chip bp-node__chip--rel">
            <LinkIcon size={10} /> {relationships.length}
          </span>
        )}
        {data.softDeletes && <span className="bp-node__chip">soft deletes</span>}
        {data.timestamps === false && <span className="bp-node__chip">no timestamps</span>}
        {data.seeder && <span className="bp-node__chip bp-node__chip--seeder">seeder</span>}
      </div>

      <Handle type="source" position={Position.Right} className="bp-handle" />
    </div>
  )
}

export function ControllerNode({ data, selected }) {
  const name = data.name || 'Untitled controller'
  const shortName = lastSegment(name) || 'Controller'
  const namespace = name
    .split(/[\\/]/)
    .filter(Boolean)
    .slice(0, -1)
    .join(' / ')
  const kind = CONTROLLER_KINDS.find((item) => item.value === data.kind)
  const actions = data.kind === 'api' ? API_ACTIONS : WEB_ACTIONS
  const enabledCount =
    data.kind === 'web' || data.kind === 'api'
      ? actions.filter((action) => data.actions?.[action]?.enabled !== false).length
      : 0
  const methodCount =
    data.kind === 'custom'
      ? (data.customActions || []).filter((action) => action.name).length
      : enabledCount
  const kindLabel = kind?.label || 'Controller'

  return (
    <div className={`bp-node controller-node${selected ? ' is-selected' : ''}`}>
      <Handle type="target" position={Position.Left} className="bp-handle" />
      <div className="bp-node__head">
        <span className="bp-node__icon bp-node__icon--controller">
          <BoltIcon size={15} />
        </span>
        <div className="bp-node__identity">
          <strong>{shortName}</strong>
          <span>{namespace ? `${namespace} / Controller` : 'Controller'}</span>
        </div>
        <span className="bp-node__tag bp-node__tag--controller">{data.kind}</span>
      </div>

      <div className="bp-node__body">
        <div className="bp-node__meta-row">
          <span className="bp-node__meta-label">Model</span>
          <span>{controllerModelName(name) || '—'}</span>
        </div>
        <div className="bp-node__meta-row">
          <span className="bp-node__meta-label">Mode</span>
          <span>{kindLabel}</span>
        </div>
        <div className="bp-node__meta-row">
          <span className="bp-node__meta-label">Methods</span>
          <span>
            {data.kind === 'invokable'
              ? '__invoke'
              : `${methodCount} ${data.kind === 'custom' ? 'custom' : 'resource'}`}
          </span>
        </div>
      </div>

      <div className="bp-node__footer">
        <GroupChip group={data.group} />
        {data.policies && <span className="bp-node__chip bp-node__chip--policy">policy</span>}
        {data.parent && <span className="bp-node__chip">nested</span>}
        {data.store && <span className="bp-node__chip">store relation</span>}
        <span className="bp-node__chip">resource: {data.kind === 'web' ? 'web' : data.kind}</span>
      </div>

      <Handle type="source" position={Position.Right} className="bp-handle" />
    </div>
  )
}
