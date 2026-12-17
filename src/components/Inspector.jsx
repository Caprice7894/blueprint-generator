import { useState } from 'react'
import {
  API_ACTIONS,
  COLUMN_TYPE_GROUPS,
  COLUMN_TYPE_META,
  CONTROLLER_KINDS,
  PRIMARY_KEY_OPTIONS,
  RELATIONSHIP_MAP,
  RELATIONSHIP_TYPES,
  REPEATABLE_STATEMENTS,
  STATEMENT_SPECS,
  STATEMENT_TYPE_ORDER,
  WEB_ACTIONS,
} from '../blueprint/constants'
import {
  buildActionState,
  controllerModelName,
  createColumn,
  createCustomAction,
  createRelationship,
  createStatement,
  defaultActionStatements,
  defaultInvokeStatements,
  referenceModelName,
} from '../blueprint/utils'
import { previewStatement } from '../blueprint/generator'
import {
  AlertIcon,
  BoltIcon,
  BoxIcon,
  ChevronIcon,
  CopyIcon,
  FolderIcon,
  PlusIcon,
  ResetIcon,
  TrashIcon,
  XIcon,
} from './icons'

function Field({ label, hint, children, className = '' }) {
  return (
    <label className={`field ${className}`}>
      <span className="field__label">{label}</span>
      {children}
      {hint && <span className="field__hint">{hint}</span>}
    </label>
  )
}

function Toggle({ checked, onChange, label, hint }) {
  return (
    <div className="toggle">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`toggle__switch${checked ? ' is-on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="toggle__thumb" />
      </button>
      <span className="toggle__copy">
        <span>{label}</span>
        {hint && <span className="toggle__hint">{hint}</span>}
      </span>
    </div>
  )
}

function Section({ title, badge, action, children, className = '' }) {
  return (
    <section className={`insp-section ${className}`}>
      <div className="insp-section__head">
        <h3>
          {title}
          {badge !== undefined && <span className="badge">{badge}</span>}
        </h3>
        {action}
      </div>
      {children}
    </section>
  )
}

function AddButton({ children = 'Add', onClick, small = false }) {
  return (
    <button type="button" className={`btn btn--ghost${small ? ' btn--sm' : ''}`} onClick={onClick}>
      <PlusIcon size={13} />
      {children}
    </button>
  )
}

function ModifierChip({ active, onClick, children }) {
  return (
    <button
      type="button"
      className={`mod-chip${active ? ' is-active' : ''}`}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

function InspectorShell({ node, kind, subtitle, onDelete, onDetach, children }) {
  return (
    <div className="inspector">
      <div className="inspector__head">
        <span className={`inspector__badge inspector__badge--${kind}`}>
          {kind === 'model' ? <BoxIcon size={14} /> : <BoltIcon size={14} />}
        </span>
        <div className="inspector__title">
          <h2>{node.data.name || `Untitled ${kind}`}</h2>
          <p>{subtitle}</p>
        </div>
        {node.data.group && (
          <span className="inspector__group-wrap">
            <span className="inspector__group" title={`Group: ${node.data.group}`}>
              <FolderIcon size={11} />
              <span>{node.data.group}</span>
            </span>
            {onDetach && (
              <button
                type="button"
                className="inspector__detach"
                title="Detach this node from its group"
                aria-label="Detach from group"
                onClick={onDetach}
              >
                <XIcon size={11} />
                Detach
              </button>
            )}
          </span>
        )}
        <button
          type="button"
          className="icon-btn icon-btn--danger"
          title={`Delete ${kind}`}
          aria-label={`Delete ${kind}`}
          onClick={onDelete}
        >
          <TrashIcon size={15} />
        </button>
      </div>
      <div className="inspector__scroll">{children}</div>
    </div>
  )
}

function ColumnEditor({ column, index, onChange, onRemove }) {
  const typeMeta = COLUMN_TYPE_META[column.type]
  const showUseCurrent = /date|time/i.test(column.type || '')

  const update = (patch) => onChange(index, patch)

  return (
    <div className="column-card">
      <div className="column-card__main">
        <input
          className="text-input text-input--code"
          aria-label="Column name"
          value={column.name}
          placeholder="column_name"
          onChange={(event) => update({ name: event.target.value })}
        />
        <select
          className="select-input select-input--type"
          aria-label="Column type"
          value={column.type}
          onChange={(event) => {
            const nextType = event.target.value
            update({
              type: nextType,
              attributes: COLUMN_TYPE_META[nextType] ? column.attributes : '',
            })
          }}
        >
          {COLUMN_TYPE_GROUPS.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.types.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          className="icon-btn icon-btn--tiny"
          title="Remove column"
          aria-label="Remove column"
          onClick={() => onRemove(index)}
        >
          <TrashIcon size={13} />
        </button>
      </div>

      {typeMeta && (
        <div className="column-card__attrs">
          <span>{typeMeta.attrsLabel}</span>
          <input
            className="text-input text-input--code"
            value={column.attributes}
            placeholder={typeMeta.attrsPlaceholder}
            onChange={(event) => update({ attributes: event.target.value })}
          />
        </div>
      )}

      <div className="mod-chips">
        <ModifierChip active={column.nullable} onClick={() => update({ nullable: !column.nullable })}>
          nullable
        </ModifierChip>
        <ModifierChip active={column.unique} onClick={() => update({ unique: !column.unique })}>
          unique
        </ModifierChip>
        <ModifierChip active={column.index} onClick={() => update({ index: !column.index })}>
          index
        </ModifierChip>
        <ModifierChip active={column.unsigned} onClick={() => update({ unsigned: !column.unsigned })}>
          unsigned
        </ModifierChip>
        <ModifierChip active={column.primary} onClick={() => update({ primary: !column.primary })}>
          primary
        </ModifierChip>
        {showUseCurrent && (
          <ModifierChip
            active={column.useCurrent}
            onClick={() => update({ useCurrent: !column.useCurrent })}
          >
            useCurrent
          </ModifierChip>
        )}
      </div>

      <div className="column-card__default">
        <span>Default</span>
        <input
          className="text-input text-input--code"
          value={column.default}
          placeholder="null, 0, draft…"
          onChange={(event) => update({ default: event.target.value })}
        />
      </div>

      {column.extras ? (
        <div className="column-card__attrs">
          <span>Raw clause</span>
          <input
            className="text-input text-input--code"
            value={column.extras}
            placeholder="foreign:users.id onDelete:cascade"
            onChange={(event) => update({ extras: event.target.value })}
          />
        </div>
      ) : null}
    </div>
  )
}

function RelationshipEditor({ relationship, index, modelNames, listId, onChange, onRemove }) {
  const meta = RELATIONSHIP_MAP[relationship.type] || RELATIONSHIP_MAP.belongsTo
  const targetName = referenceModelName(relationship.target)
  const targetExists = !relationship.target || modelNames.includes(targetName)

  return (
    <div className="relationship-card">
      <div className="relationship-card__main">
        <select
          className="select-input"
          aria-label="Relationship type"
          value={relationship.type}
          onChange={(event) => onChange(index, { type: event.target.value })}
        >
          {RELATIONSHIP_TYPES.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </select>
        <input
          className="text-input text-input--code"
          aria-label="Relationship target"
          list={listId}
          value={relationship.target}
          placeholder={meta.hint}
          onChange={(event) => onChange(index, { target: event.target.value })}
        />
        {relationship.target && !targetExists && (
          <span className="dot dot--warn" title={`${targetName} is not on this canvas`} />
        )}
        <button
          type="button"
          className="icon-btn icon-btn--tiny"
          title="Remove relationship"
          aria-label="Remove relationship"
          onClick={() => onRemove(index)}
        >
          <TrashIcon size={13} />
        </button>
      </div>
      <p className="relationship-card__hint">{meta.description}</p>
    </div>
  )
}

function ModelInspector({ node, nodes, onChange, onRename, onDelete, onDetach }) {
  const data = node.data
  const columns = data.columns || []
  const relationships = data.relationships || []
  const modelNames = nodes
    .filter((item) => item.type === 'model' && item.id !== node.id)
    .map((item) => item.data.name)
    .filter(Boolean)
  const datalistId = `model-names-${node.id}`

  const updateColumn = (index, patch) => {
    onChange({
      columns: columns.map((column, position) =>
        position === index ? { ...column, ...patch } : column,
      ),
    })
  }

  const updateRelationship = (index, patch) => {
    onChange({
      relationships: relationships.map((relationship, position) =>
        position === index ? { ...relationship, ...patch } : relationship,
      ),
    })
  }

  return (
    <InspectorShell
      node={node}
      kind="model"
      subtitle={`${columns.length} columns · ${relationships.length} relationships`}
      onDelete={onDelete}
      onDetach={onDetach}
    >
      <datalist id={datalistId}>
        {modelNames.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      <Section title="Identity">
        <Field label="Model name" hint="StudlyCase, e.g. BlogPost">
          <input
            className="text-input text-input--code"
            value={data.name}
            onChange={(event) => onRename(event.target.value)}
            placeholder="Post"
          />
        </Field>
        <div className="field-grid">
          <Field label="Primary key">
            <select
              className="select-input"
              value={data.primaryKey}
              onChange={(event) => onChange({ primaryKey: event.target.value })}
            >
              {PRIMARY_KEY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="toggle-stack">
            <Toggle
              checked={data.timestamps}
              onChange={(value) => onChange({ timestamps: value })}
              label="Timestamps"
            />
            <Toggle
              checked={data.softDeletes}
              onChange={(value) => onChange({ softDeletes: value })}
              label="Soft deletes"
            />
            <Toggle
              checked={data.seeder}
              onChange={(value) => onChange({ seeder: value })}
              label="Add to seeders"
            />
          </div>
        </div>
      </Section>

      <Section
        title="Columns"
        badge={columns.length}
        action={
          <AddButton
            small
            onClick={() => {
              const pending = new Set(columns.map((column) => column.name))
              let candidate = 'field'
              let index = 2
              while (pending.has(candidate)) {
                candidate = `field_${index}`
                index += 1
              }
              onChange({
                columns: [...columns, createColumn({ name: candidate, type: 'string' })],
              })
            }}
          >
            Column
          </AddButton>
        }
      >
        {columns.length === 0 ? (
          <p className="empty-note">
            No custom columns yet. Blueprint still generates the primary key and timestamps.
          </p>
        ) : (
          <div className="stack">
            {columns.map((column, index) => (
              <ColumnEditor
                key={column.id}
                column={column}
                index={index}
                onChange={updateColumn}
                onRemove={(position) =>
                  onChange({ columns: columns.filter((_, item) => item !== position) })
                }
              />
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Relationships"
        badge={relationships.length}
        action={
          <AddButton
            small
            onClick={() =>
              onChange({
                relationships: [
                  ...relationships,
                  createRelationship({ target: modelNames[0] || '' }),
                ],
              })
            }
          >
            Relation
          </AddButton>
        }
      >
        {relationships.length === 0 ? (
          <p className="empty-note">
            Drag from a model&apos;s right handle to another model to add a belongsTo relation.
          </p>
        ) : (
          <div className="stack">
            {relationships.map((relationship, index) => (
              <RelationshipEditor
                key={relationship.id}
                relationship={relationship}
                index={index}
                modelNames={modelNames}
                listId={datalistId}
                onChange={updateRelationship}
                onRemove={(position) =>
                  onChange({
                    relationships: relationships.filter((_, item) => item !== position),
                  })
                }
              />
            ))}
          </div>
        )}
        <p className="hint-line">
          belongsTo automatically adds the matching foreign key column. Use <code>User:author</code>{' '}
          for a custom column name.
        </p>
      </Section>

      <details className="insp-section insp-section--collapsible">
        <summary>
          Advanced meta
          <ChevronIcon size={14} className="summary-chevron" />
        </summary>
        <div className="details-body">
          <div className="field-grid">
            <Field label="Table name">
              <input
                className="text-input text-input--code"
                value={data.meta?.table || ''}
                placeholder="legacy_posts"
                onChange={(event) =>
                  onChange({ meta: { ...data.meta, table: event.target.value } })
                }
              />
            </Field>
            <Field label="Connection">
              <input
                className="text-input text-input--code"
                value={data.meta?.connection || ''}
                placeholder="mysql"
                onChange={(event) =>
                  onChange({ meta: { ...data.meta, connection: event.target.value } })
                }
              />
            </Field>
          </div>
          <Field label="Plural name">
            <input
              className="text-input text-input--code"
              value={data.meta?.plural || ''}
              placeholder="Posts"
              onChange={(event) =>
                onChange({ meta: { ...data.meta, plural: event.target.value } })
              }
            />
          </Field>
          <Field label="Extends">
            <input
              className="text-input text-input--code"
              value={data.meta?.extends || ''}
              placeholder="\App\Models\BaseModel"
              onChange={(event) =>
                onChange({ meta: { ...data.meta, extends: event.target.value } })
              }
            />
          </Field>
          <Field label="Traits" hint="Comma-separated FQCNs">
            <input
              className="text-input text-input--code"
              value={data.meta?.traits || ''}
              placeholder="\App\Concerns\Sluggable"
              onChange={(event) =>
                onChange({ meta: { ...data.meta, traits: event.target.value } })
              }
            />
          </Field>
          <Field label="Implements" hint="Comma-separated FQCNs">
            <input
              className="text-input text-input--code"
              value={data.meta?.implements || ''}
              placeholder="\App\Contracts\Publishable"
              onChange={(event) =>
                onChange({ meta: { ...data.meta, implements: event.target.value } })
              }
            />
          </Field>
          <Toggle
            checked={Boolean(data.meta?.pivot)}
            onChange={(value) => onChange({ meta: { ...data.meta, pivot: value } })}
            label="Pivot model"
            hint="Uses the Pivot base class and incrementing keys."
          />
        </div>
      </details>
    </InspectorShell>
  )
}

function StatementList({ statements, onChange }) {
  const update = (id, patch) =>
    onChange(statements.map((statement) => (statement.id === id ? { ...statement, ...patch } : statement)))
  const remove = (id) => onChange(statements.filter((statement) => statement.id !== id))

  const add = () => {
    const used = new Set(
      statements.filter((statement) => !REPEATABLE_STATEMENTS.has(statement.type)).map((statement) => statement.type),
    )
    const type =
      STATEMENT_TYPE_ORDER.find(
        (candidate) => REPEATABLE_STATEMENTS.has(candidate) || !used.has(candidate),
      ) || 'dispatch'
    onChange([...statements, createStatement({ type })])
  }

  return (
    <div className="statement-list">
      {statements.map((statement) => {
        const spec = STATEMENT_SPECS[statement.type] || STATEMENT_SPECS.query
        const preview = previewStatement(statement)
        return (
          <div className="statement" key={statement.id}>
            <div className="statement__top">
              <select
                className="select-input select-input--sm"
                aria-label="Statement type"
                value={statement.type}
                onChange={(event) => update(statement.id, { type: event.target.value })}
              >
                {STATEMENT_TYPE_ORDER.map((type) => {
                  const usedByOther = statements.some(
                    (item) => item.id !== statement.id && item.type === type,
                  )
                  return (
                    <option
                      key={type}
                      value={type}
                      disabled={!REPEATABLE_STATEMENTS.has(type) && usedByOther}
                    >
                      {type}
                    </option>
                  )
                })}
              </select>
              <button
                type="button"
                className="icon-btn icon-btn--tiny"
                title="Remove statement"
                aria-label="Remove statement"
                onClick={() => remove(statement.id)}
              >
                <TrashIcon size={13} />
              </button>
            </div>
            <input
              className="text-input text-input--code"
              aria-label={spec.valueLabel}
              value={statement.value}
              placeholder={spec.placeholder}
              onChange={(event) => update(statement.id, { value: event.target.value })}
            />
            {(spec.secondaryLabel || spec.to || spec.with) && (
              <div className="statement__extras">
                {spec.secondaryLabel && (
                  <input
                    className="text-input text-input--code"
                    aria-label={spec.secondaryLabel}
                    value={statement.secondary}
                    placeholder={spec.secondaryPlaceholder}
                    onChange={(event) => update(statement.id, { secondary: event.target.value })}
                  />
                )}
                {spec.to && (
                  <input
                    className="text-input text-input--code"
                    aria-label="To"
                    value={statement.to}
                    placeholder="to:post.author.email"
                    onChange={(event) => update(statement.id, { to: event.target.value })}
                  />
                )}
                {spec.with && (
                  <input
                    className="text-input text-input--code"
                    aria-label="With"
                    value={statement.with}
                    placeholder="with:post"
                    onChange={(event) => update(statement.id, { with: event.target.value })}
                  />
                )}
              </div>
            )}
            <code className={`statement__preview${preview ? '' : ' is-empty'}`}>
              {preview || 'fill in a value…'}
            </code>
          </div>
        )
      })}

      <button type="button" className="btn btn--ghost btn--sm" onClick={add}>
        <PlusIcon size={13} />
        Statement
      </button>
    </div>
  )
}

function ActionCard({ action, state, controllerName, onToggle, onStatements }) {
  const [expanded, setExpanded] = useState(Boolean(state.statements?.length))
  const defaults = defaultActionStatements(action, controllerName)
  const isCustom = Boolean(state.statements?.length)
  const label = action.replace(/^api\./, '')

  return (
    <div className={`action-card${state.enabled === false ? ' is-disabled' : ''}`}>
      <div className="action-card__head">
        <label className="check">
          <input
            type="checkbox"
            checked={state.enabled !== false}
            onChange={(event) => onToggle(event.target.checked)}
          />
          <span>{label}</span>
        </label>
        {action.startsWith('api.') && <span className="mini-tag">api</span>}
        {isCustom && <span className="mini-tag mini-tag--custom">custom</span>}
        <button
          type="button"
          className={`icon-btn icon-btn--tiny action-card__caret${expanded ? ' is-open' : ''}`}
          title={expanded ? 'Collapse' : 'Expand'}
          aria-label={expanded ? 'Collapse action' : 'Expand action'}
          onClick={() => setExpanded((value) => !value)}
        >
          <ChevronIcon size={14} />
        </button>
      </div>

      {expanded && state.enabled !== false && (
        <div className="action-card__body">
          {isCustom ? (
            <>
              <StatementList statements={state.statements} onChange={onStatements} />
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => onStatements([])}
              >
                <ResetIcon size={12} />
                Reset to resource default
              </button>
            </>
          ) : (
            <>
              <div className="action-defaults">
                {defaults.map(([type, value]) => (
                  <code key={type}>
                    {type}: {value}
                  </code>
                ))}
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() =>
                  onStatements(
                    defaults.map(([type, value]) => createStatement({ type, value })),
                  )
                }
              >
                <CopyIcon size={12} />
                Override defaults
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function ControllerInspector({ node, nodes, onChange, onDelete, onDetach }) {
  const data = node.data
  const models = nodes.filter((item) => item.type === 'model')
  const isResource = data.kind === 'web' || data.kind === 'api'
  const actions = data.kind === 'api' ? API_ACTIONS : WEB_ACTIONS
  const customActions = data.customActions || []
  const invokeStatements = data.invokeStatements || []

  const updateAction = (action, patch) => {
    onChange({
      actions: {
        ...data.actions,
        [action]: { ...data.actions?.[action], ...patch },
      },
    })
  }

  const changeKind = (kind) => {
    const patch = { kind }
    if (kind === 'web' || kind === 'api') {
      patch.actions = buildActionState(kind, data.actions)
    }
    if (kind === 'custom' && !customActions.length) {
      patch.customActions = [
        createCustomAction({
          name: 'index',
          statements: defaultActionStatements('index', data.name).map(([type, value]) =>
            createStatement({ type, value }),
          ),
        }),
      ]
    }
    onChange(patch)
  }

  const nextCustomName = () => {
    const used = new Set(customActions.map((action) => action.name))
    let candidate = 'action'
    let index = 2
    while (used.has(candidate)) {
      candidate = `action${index}`
      index += 1
    }
    return candidate
  }

  return (
    <InspectorShell
      node={node}
      kind="controller"
      subtitle={`${data.kind} controller · model ${controllerModelName(data.name) || '—'}`}
      onDelete={onDelete}
      onDetach={onDetach}
    >
      <Section title="Identity">
        <Field label="Controller name" hint="Use Api/Product for a namespaced controller">
          <input
            className="text-input text-input--code"
            value={data.name}
            onChange={(event) => onChange({ name: event.target.value })}
            placeholder="Post"
          />
        </Field>
        <Field
          label="Linked model"
          hint="Canvas link only — Blueprint derives the model from the controller name."
        >
          <select
            className="select-input"
            value={data.modelId || ''}
            onChange={(event) => onChange({ modelId: event.target.value || null })}
          >
            <option value="">No linked model</option>
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.data.name}
              </option>
            ))}
            {data.modelId && !models.some((model) => model.id === data.modelId) && (
              <option value={data.modelId}>Missing model</option>
            )}
          </select>
        </Field>
        <div className="kind-tabs">
          {CONTROLLER_KINDS.map((kind) => (
            <button
              key={kind.value}
              type="button"
              className={`kind-tab${data.kind === kind.value ? ' is-active' : ''}`}
              onClick={() => changeKind(kind.value)}
              title={kind.hint}
            >
              {kind.label}
            </button>
          ))}
        </div>
      </Section>

      {isResource && (
        <Section
          title="Resource actions"
          badge={actions.filter((action) => data.actions?.[action]?.enabled !== false).length}
          action={
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() =>
                onChange({
                  actions: Object.fromEntries(
                    actions.map((action) => [
                      action,
                      { ...data.actions?.[action], enabled: true },
                    ]),
                  ),
                })
              }
            >
              Enable all
            </button>
          }
        >
          <p className="hint-line">
            {data.kind === 'api'
              ? 'API resource: index, store, show, update, destroy → routes/api.php'
              : 'Web resource: index, create, store, show, edit, update, destroy → routes/web.php'}
          </p>
          <div className="stack stack--tight">
            {actions.map((action) => (
              <ActionCard
                key={action}
                action={action}
                state={data.actions?.[action] || { enabled: true, statements: [] }}
                controllerName={data.name}
                onToggle={(enabled) => updateAction(action, { enabled })}
                onStatements={(statements) => updateAction(action, { statements })}
              />
            ))}
          </div>
        </Section>
      )}

      {data.kind === 'invokable' && (
        <Section title="__invoke">
          {invokeStatements.length === 0 ? (
            <>
              <p className="empty-note">
                Emits <code>invokable: true</code>. Blueprint renders the camel-cased model view.
              </p>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  const defaults = defaultInvokeStatements(data.name)
                  onChange({
                    invokeStatements: defaults.map(([type, value]) =>
                      createStatement({ type, value }),
                    ),
                  })
                }}
              >
                <CopyIcon size={12} />
                Customize __invoke
              </button>
            </>
          ) : (
            <>
              <StatementList
                statements={invokeStatements}
                onChange={(statements) => onChange({ invokeStatements: statements })}
              />
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => onChange({ invokeStatements: [] })}
              >
                <ResetIcon size={12} />
                Reset to default
              </button>
            </>
          )}
        </Section>
      )}

      {data.kind === 'custom' && (
        <Section
          title="Custom actions"
          badge={customActions.length}
          action={
            <AddButton
              small
              onClick={() =>
                onChange({
                  customActions: [
                    ...customActions,
                    createCustomAction({ name: nextCustomName(), statements: [createStatement()] }),
                  ],
                })
              }
            >
              Method
            </AddButton>
          }
        >
          {customActions.length === 0 ? (
            <p className="empty-note">Add a method and at least one statement.</p>
          ) : (
            <div className="stack">
              {customActions.map((action, index) => (
                <div className="custom-action" key={action.id}>
                  <div className="custom-action__head">
                    <input
                      className="text-input text-input--code"
                      aria-label="Method name"
                      value={action.name}
                      placeholder="publish"
                      onChange={(event) =>
                        onChange({
                          customActions: customActions.map((item, position) =>
                            position === index ? { ...item, name: event.target.value } : item,
                          ),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="icon-btn icon-btn--tiny"
                      title="Remove method"
                      aria-label="Remove method"
                      onClick={() =>
                        onChange({
                          customActions: customActions.filter((_, position) => position !== index),
                        })
                      }
                    >
                      <TrashIcon size={13} />
                    </button>
                  </div>
                  <StatementList
                    statements={action.statements || []}
                    onChange={(statements) =>
                      onChange({
                        customActions: customActions.map((item, position) =>
                          position === index ? { ...item, statements } : item,
                        ),
                      })
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      <details className="insp-section insp-section--collapsible">
        <summary>
          Controller meta
          <ChevronIcon size={14} className="summary-chevron" />
        </summary>
        <div className="details-body">
          <Toggle
            checked={data.policies}
            onChange={(value) => onChange({ policies: value })}
            label="Generate policy"
            hint="Adds authorizeResource and a policy class."
          />
          <div className="field-grid">
            <Field label="Parent model" hint="Nested controllers">
              <input
                className="text-input text-input--code"
                value={data.parent}
                placeholder="User"
                onChange={(event) => onChange({ parent: event.target.value })}
              />
            </Field>
            <Field label="Store relation" hint="Requires a declared hasMany">
              <input
                className="text-input text-input--code"
                value={data.store}
                placeholder="posts"
                onChange={(event) => onChange({ store: event.target.value })}
              />
            </Field>
          </div>
          <Field label="Extends">
            <input
              className="text-input text-input--code"
              value={data.extends}
              placeholder="\App\Http\Controllers\Controller"
              onChange={(event) => onChange({ extends: event.target.value })}
            />
          </Field>
          <Field label="Traits" hint="Comma-separated FQCNs">
            <input
              className="text-input text-input--code"
              value={data.traits}
              placeholder="\App\Concerns\Authorizes"
              onChange={(event) => onChange({ traits: event.target.value })}
            />
          </Field>
          <Field label="Implements" hint="Comma-separated FQCNs">
            <input
              className="text-input text-input--code"
              value={data.implements}
              placeholder="\App\Contracts\HandlesPosts"
              onChange={(event) => onChange({ implements: event.target.value })}
            />
          </Field>
        </div>
      </details>
    </InspectorShell>
  )
}

function Overview({ nodes, issues, onSelectNode, onAddModel, onAddController }) {
  const models = nodes.filter((node) => node.type === 'model')
  const controllers = nodes.filter((node) => node.type === 'controller')
  const errorCount = issues.filter((issue) => issue.level === 'error').length
  const warningCount = issues.filter((issue) => issue.level === 'warning').length

  return (
    <div className="inspector">
      <div className="inspector__head inspector__head--plain">
        <div className="inspector__title">
          <h2>Project outline</h2>
          <p>Select a node to edit its Blueprint definition.</p>
        </div>
      </div>

      <div className="inspector__scroll">
        {nodes.length === 0 ? (
          <div className="overview-empty">
            <span className="overview-empty__icon">
              <BoxIcon size={22} />
            </span>
            <h3>Start with a model</h3>
            <p>Models become Eloquent classes, migrations, factories and more.</p>
            <button type="button" className="btn btn--primary" onClick={onAddModel}>
              <PlusIcon size={15} />
              Add your first model
            </button>
          </div>
        ) : (
          <>
            <Section
              title="Models"
              badge={models.length}
              action={
                <AddButton small onClick={onAddModel}>
                  Model
                </AddButton>
              }
            >
              {models.length === 0 ? (
                <p className="empty-note">No models on the canvas.</p>
              ) : (
                <div className="outline-list">
                  {models.map((model) => (
                    <button
                      key={model.id}
                      type="button"
                      className="outline-row"
                      onClick={() => onSelectNode(model.id)}
                    >
                      <span className="outline-row__icon outline-row__icon--model">
                        <BoxIcon size={13} />
                      </span>
                      <span className="outline-row__name">{model.data.name || 'Untitled'}</span>
                      <span className="outline-row__meta">
                        {(model.data.columns || []).length} cols
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </Section>

            <Section
              title="Controllers"
              badge={controllers.length}
              action={
                <AddButton small onClick={onAddController}>
                  Controller
                </AddButton>
              }
            >
              {controllers.length === 0 ? (
                <p className="empty-note">No controllers on the canvas.</p>
              ) : (
                <div className="outline-list">
                  {controllers.map((controller) => (
                    <button
                      key={controller.id}
                      type="button"
                      className="outline-row"
                      onClick={() => onSelectNode(controller.id)}
                    >
                      <span className="outline-row__icon outline-row__icon--controller">
                        <BoltIcon size={13} />
                      </span>
                      <span className="outline-row__name">
                        {controller.data.name || 'Untitled'}
                      </span>
                      <span className="outline-row__meta">{controller.data.kind}</span>
                    </button>
                  ))}
                </div>
              )}
            </Section>

            <Section title="Checks">
              <div className="check-summary">
                <span className={`check-pill${errorCount ? ' is-error' : ''}`}>
                  {errorCount} errors
                </span>
                <span className={`check-pill${warningCount ? ' is-warn' : ''}`}>
                  {warningCount} warnings
                </span>
              </div>
              {issues.length === 0 ? (
                <p className="empty-note">Everything looks valid. Copy the draft and build.</p>
              ) : (
                <div className="issue-list issue-list--compact">
                  {issues.slice(0, 8).map((issue) => (
                    <button
                      key={issue.id}
                      type="button"
                      className={`issue issue--${issue.level}`}
                      onClick={() => issue.nodeId && onSelectNode(issue.nodeId)}
                    >
                      <AlertIcon size={12} />
                      <span>{issue.message}</span>
                    </button>
                  ))}
                  {issues.length > 8 && (
                    <p className="empty-note">+{issues.length - 8} more in the draft.yaml tab.</p>
                  )}
                </div>
              )}
            </Section>
          </>
        )}
      </div>
    </div>
  )
}

export default function Inspector({
  node,
  nodes,
  issues,
  onUpdateNode,
  onRenameModel,
  onDeleteNode,
  onDetachNode,
  onSelectNode,
  onAddModel,
  onAddController,
}) {
  if (!node) {
    return (
      <Overview
        nodes={nodes}
        issues={issues}
        onSelectNode={onSelectNode}
        onAddModel={onAddModel}
        onAddController={onAddController}
      />
    )
  }

  if (node.type === 'model') {
    return (
      <ModelInspector
        node={node}
        nodes={nodes}
        onChange={(patch) => onUpdateNode(node.id, patch)}
        onRename={(name) => onRenameModel(node.id, name)}
        onDelete={() => onDeleteNode(node.id)}
        onDetach={node.data.group ? () => onDetachNode(node.id) : undefined}
      />
    )
  }

  return (
    <ControllerInspector
      node={node}
      nodes={nodes}
      onChange={(patch) => onUpdateNode(node.id, patch)}
      onDelete={() => onDeleteNode(node.id)}
      onDetach={node.data.group ? () => onDetachNode(node.id) : undefined}
    />
  )
}
