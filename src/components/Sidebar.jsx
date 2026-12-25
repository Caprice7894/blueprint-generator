import { GENERATED_ARTIFACTS } from '../blueprint/constants'
import {
  BoltIcon,
  BoxIcon,
  CheckIcon,
  ChevronIcon,
  DatabaseIcon,
  DownloadIcon,
  FolderIcon,
  FolderPlusIcon,
  LinkIcon,
  PlusIcon,
  ResetIcon,
  RouteIcon,
  SparklesIcon,
} from './icons'

export default function Sidebar({
  nodeCount,
  modelCount,
  controllerCount,
  groups = [],
  activeGroup = null,
  selectedCount = 0,
  canGroupSelection = false,
  onAddModel,
  onAddController,
  onLoadTemplate,
  onClear,
  onEnterGroup,
  onGroupSelection,
}) {
  return (
    <aside className="sidebar">
      <div className="sidebar__scroll">
        <section className="sidebar__section">
          <h3 className="sidebar__label">Build</h3>
          <div className="palette">
            <button type="button" className="palette-btn" onClick={onAddModel}>
              <span className="palette-btn__icon palette-btn__icon--model">
                <BoxIcon size={16} />
              </span>
              <span className="palette-btn__copy">
                <strong>Model</strong>
                <small>Eloquent + migration</small>
              </span>
              <PlusIcon size={14} className="palette-btn__plus" />
            </button>
            <button type="button" className="palette-btn" onClick={onAddController}>
              <span className="palette-btn__icon palette-btn__icon--controller">
                <BoltIcon size={16} />
              </span>
              <span className="palette-btn__copy">
                <strong>Controller</strong>
                <small>Resource + statements</small>
              </span>
              <PlusIcon size={14} className="palette-btn__plus" />
            </button>
          </div>
        </section>

        <section className="sidebar__section">
          <h3 className="sidebar__label">
            <FolderIcon size={12} />
            Groups
          </h3>

          {groups.length === 0 ? (
            <p className="empty-note">
              Shift+drag on the canvas to select nodes, then group them into a
              focused workspace.
            </p>
          ) : (
            <div className="group-list">
              {groups.map((group) => (
                <button
                  key={group.name}
                  type="button"
                  className={`group-row${group.name === activeGroup ? ' is-active' : ''}`}
                  onClick={() => onEnterGroup(group.name)}
                  title={`Open ${group.name}`}
                >
                  <span className="group-row__icon">
                    <FolderIcon size={13} />
                  </span>
                  <span className="group-row__name">{group.name}</span>
                  <span className="group-row__meta">{group.nodeIds.length}</span>
                  <ChevronIcon size={12} className="group-row__chevron" />
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            className="btn btn--ghost btn--sm btn--full group-selection-btn"
            onClick={onGroupSelection}
            disabled={!canGroupSelection}
            title={
              activeGroup
                ? 'Leave the group before grouping another selection'
                : 'Select two or more nodes with Shift+drag first'
            }
          >
            <FolderPlusIcon size={13} />
            Group selection{selectedCount ? ` (${selectedCount})` : ''}
          </button>
        </section>

        <section className="sidebar__section">
          <h3 className="sidebar__label">
            <SparklesIcon size={12} />
            Templates
          </h3>
          <div className="template-list">
            <button type="button" className="template-btn" onClick={() => onLoadTemplate('blog')}>
              <DatabaseIcon size={14} />
              <span>
                <strong>Blog CRUD</strong>
                <small>Posts, comments, policy</small>
              </span>
            </button>
            <button type="button" className="template-btn" onClick={() => onLoadTemplate('api')}>
              <RouteIcon size={14} />
              <span>
                <strong>Inventory API</strong>
                <small>Api/Product resource</small>
              </span>
            </button>
            <button type="button" className="template-btn" onClick={() => onLoadTemplate('blank')}>
              <ResetIcon size={14} />
              <span>
                <strong>Blank canvas</strong>
                <small>Start from scratch</small>
              </span>
            </button>
          </div>
        </section>

        <section className="sidebar__section">
          <h3 className="sidebar__label">
            <DownloadIcon size={12} />
            Blueprint builds
          </h3>
          <ul className="artifact-list">
            {GENERATED_ARTIFACTS.map((artifact) => (
              <li key={artifact}>
                <CheckIcon size={11} />
                {artifact}
              </li>
            ))}
          </ul>
        </section>

        <section className="sidebar__section">
          <h3 className="sidebar__label">
            <LinkIcon size={12} />
            Canvas tips
          </h3>
          <ul className="tip-list">
            <li>
              Drag a model&apos;s right handle into another model to add a <code>belongsTo</code>.
            </li>
            <li>
              Shift+drag to select several nodes, then use <strong>Group selection</strong>.
            </li>
            <li>Drag a group&apos;s header to move all its nodes together.</li>
            <li>
              Double-click a grouped node to focus its group; press <kbd>Esc</kbd> to go back.
            </li>
            <li>
              <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> redoes.
            </li>
            <li>
              <kbd>Delete</kbd> removes the selected node or relationship.
            </li>
          </ul>
        </section>

        <section className="sidebar__section sidebar__section--danger">
          <button type="button" className="btn btn--ghost btn--sm btn--full" onClick={onClear}>
            <ResetIcon size={13} />
            Clear canvas
          </button>
        </section>
      </div>

      <div className="sidebar__footer">
        <div className="sidebar__stats">
          <span>
            <strong>{modelCount}</strong> models
          </span>
          <span>
            <strong>{controllerCount}</strong> controllers
          </span>
          <span>
            <strong>{nodeCount}</strong> nodes
          </span>
        </div>
        <p className="sidebar__autosave">
          <span className="status-dot" />
          Autosaved locally
        </p>
      </div>
    </aside>
  )
}
