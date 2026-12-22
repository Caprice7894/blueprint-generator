import { useEffect, useMemo, useState } from 'react'
import { copyText, isTauri } from '../platform'
import {
  AlertIcon,
  CheckIcon,
  CopyIcon,
  SparklesIcon,
  UsersIcon,
  XIcon,
} from './icons'

function maskToken(token = '') {
  if (!token) return ''
  if (token.length <= 18) return token
  return `${token.slice(0, 10)}…${token.slice(-6)}`
}

function claudeConfig(url, token) {
  return JSON.stringify(
    {
      mcpServers: {
        'blueprint-studio': {
          command: 'blueprint-studio',
          args: ['--mcp-stdio'],
          env: {
            BLUEPRINT_MCP_URL: url,
            BLUEPRINT_MCP_TOKEN: token,
          },
        },
      },
    },
    null,
    2,
  )
}

function cursorConfig(url, token) {
  return JSON.stringify(
    {
      mcpServers: {
        'blueprint-studio': {
          url,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      },
    },
    null,
    2,
  )
}

function timeLabel(value) {
  try {
    return new Date(value).toLocaleTimeString()
  } catch {
    return ''
  }
}

export default function ConnectAiDialog({
  open,
  onClose,
  aiAccess,
  agents = [],
  journal = [],
  self,
  onOpenShare,
}) {
  const [client, setClient] = useState('cursor')
  const [copied, setCopied] = useState('')
  const [showToken, setShowToken] = useState(false)

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  const url = aiAccess?.url || ''
  const token = aiAccess?.token || ''
  const config = useMemo(
    () => (client === 'claude' ? claudeConfig(url, token) : cursorConfig(url, token)),
    [client, token, url],
  )

  if (!open) return null

  const copy = async (text, key) => {
    if (!text) return
    await copyText(text)
    setCopied(key)
    window.setTimeout(() => setCopied(''), 1600)
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="ai-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="share-dialog__head">
          <span className="share-dialog__icon ai-dialog__icon">
            <SparklesIcon size={17} />
          </span>
          <div className="share-dialog__title">
            <h2 id="ai-dialog-title">Connect an AI agent</h2>
            <p>
              Give Claude or Cursor a group-scoped MCP connection. Edits still run
              through this Studio window and its undo history.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} title="Close" aria-label="Close AI dialog">
            <XIcon size={15} />
          </button>
        </div>

        <div className="ai-dialog__body">
          {!aiAccess ? (
            <div className="ai-empty">
              <AlertIcon size={15} />
              <div>
                <strong>Start or join a LAN session first</strong>
                <p>
                  AI access uses the same local-network server as collaboration.
                  {isTauri()
                    ? ' Start LAN hosting, or join the host session to receive your own token.'
                    : ' Ask the host to share the browser link, then open this dialog again.'}
                </p>
                {onOpenShare && (
                  <button type="button" className="btn btn--primary btn--sm" onClick={onOpenShare}>
                    <UsersIcon size={13} />
                    Open Share
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <section className="ai-access">
                <div className="ai-access__row">
                  <span>MCP endpoint</span>
                  <code>{url}</code>
                </div>
                <div className="ai-access__row">
                  <span>Your token</span>
                  <code>{showToken ? token : maskToken(token)}</code>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setShowToken((value) => !value)}
                  >
                    {showToken ? 'Hide' : 'Show'}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => copy(token, 'token')}
                  >
                    {copied === 'token' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                    Copy
                  </button>
                </div>
                <p className="share-hint">
                  This token is derived from your collaboration session and identifies
                  only you. Do not share it with other collaborators.
                </p>
              </section>

              <section className="ai-config">
                <div className="ai-config__tabs">
                  <button
                    type="button"
                    className={`panel-tab${client === 'cursor' ? ' is-active' : ''}`}
                    onClick={() => setClient('cursor')}
                  >
                    Cursor
                  </button>
                  <button
                    type="button"
                    className={`panel-tab${client === 'claude' ? ' is-active' : ''}`}
                    onClick={() => setClient('claude')}
                  >
                    Claude
                  </button>
                </div>
                <p className="share-hint">
                  {client === 'cursor'
                    ? 'Paste this into .cursor/mcp.json (remote Streamable HTTP with an Authorization header).'
                    : 'Paste this into the Claude Desktop MCP configuration. The --mcp-stdio bridge talks to the same local endpoint; replace the command with the full path to the Blueprint Studio binary.'}
                </p>
                <pre className="ai-config__code">{config}</pre>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => copy(config, 'config')}
                >
                  {copied === 'config' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                  {copied === 'config' ? 'Copied' : `Copy ${client === 'claude' ? 'Claude' : 'Cursor'} config`}
                </button>
              </section>
            </>
          )}

          <section className="ai-journal">
            <div className="ai-journal__head">
              <h3>Your AI activity</h3>
              <span>Only visible to {self?.name || 'you'}</span>
            </div>
            {agents.length > 0 && (
              <div className="ai-agents">
                {agents.map((agent) => (
                  <span
                    key={`${agent.userId}:${agent.sessionId}`}
                    className={`ai-agent${agent.status === 'working' ? ' is-working' : ''}`}
                  >
                    <span className="agent-presence__pulse" />
                    {agent.userName || 'Guest'}
                    <small>{agent.groupName || 'group'} · {agent.status === 'working' ? agent.tool : 'connected'}</small>
                  </span>
                ))}
              </div>
            )}
            {journal.length === 0 ? (
              <p className="empty-note">
                No AI tool calls yet. Open a group in the AI client, then edit models
                or controllers inside it.
              </p>
            ) : (
              <div className="ai-journal__list">
                {journal
                  .slice()
                  .reverse()
                  .slice(0, 30)
                  .map((entry) => (
                    <div className="ai-journal__row" key={entry.id}>
                      <span className={`ai-journal__dot${entry.ok ? ' is-ok' : ' is-error'}`} />
                      <div>
                        <strong>{entry.tool}</strong>
                        <p>{entry.summary}</p>
                      </div>
                      <time>{timeLabel(entry.at)}</time>
                    </div>
                  ))}
              </div>
            )}
          </section>
        </div>

        <div className="share-dialog__security">
          <SparklesIcon size={12} />
          <span>
            MCP runs on the LAN host. The AI never receives raw YAML write access;
            every action is validated and scoped to the group it opened.
          </span>
        </div>
      </div>
    </div>
  )
}
