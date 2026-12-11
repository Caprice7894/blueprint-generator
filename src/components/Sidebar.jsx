import { GENERATED_ARTIFACTS } from '../blueprint/constants'
import {
  BoltIcon,
  BoxIcon,
  CheckIcon,
  DatabaseIcon,
  DownloadIcon,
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
  onAddModel,
  onAddController,
  onLoadTemplate,
  onClear,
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
              Drag a controller into a model to visually link them.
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
