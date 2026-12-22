import { AlertIcon, CheckIcon, XIcon } from './icons'

export default function AiApprovalDialog({ request, onDecision }) {
  if (!request) return null
  const deletingGroup = request.tool === 'delete_group'
  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="ai-approval"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="ai-approval-title"
      >
        <div className="ai-approval__head">
          <span className="ai-approval__icon">
            <AlertIcon size={17} />
          </span>
          <div>
            <h2 id="ai-approval-title">AI permission request</h2>
            <p>
              <strong>{request.userName || 'A collaborator'}</strong>
              {request.agentName && request.agentName !== request.userName
                ? ` (${request.agentName})`
                : ''}{' '}
              wants to {deletingGroup ? 'delete a group' : 'delete a node'}.
            </p>
          </div>
        </div>
        <dl className="ai-approval__details">
          <div>
            <dt>Group</dt>
            <dd>{request.groupName || '—'}</dd>
          </div>
          <div>
            <dt>Target</dt>
            <dd>{request.target}</dd>
          </div>
          {request.reason && (
            <div>
              <dt>Reason</dt>
              <dd>{request.reason}</dd>
            </div>
          )}
        </dl>
        <p className="ai-approval__hint">
          {deletingGroup
            ? 'The group label is removed; its models and controllers stay on the canvas.'
            : 'Deleting a model also clears controller links and relationships that point to it.'}{' '}
          Denying keeps the workspace unchanged.
        </p>
        <div className="ai-approval__actions">
          <button
            type="button"
            className="btn btn--ghost btn--danger"
            onClick={() => onDecision(false)}
          >
            <XIcon size={13} />
            Deny
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => onDecision(true)}
          >
            <CheckIcon size={13} />
            Allow once
          </button>
        </div>
      </div>
    </div>
  )
}
