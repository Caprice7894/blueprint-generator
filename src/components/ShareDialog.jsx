import { useEffect, useMemo, useState } from 'react'
import QRCode from 'react-qr-code'
import {
  AlertIcon,
  CheckIcon,
  CopyIcon,
  LinkIcon,
  ShareIcon,
  UsersIcon,
  WifiIcon,
  XIcon,
} from './icons'

function initials(name = '') {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

function copyFallback(text) {
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  document.execCommand('copy')
  area.remove()
}

export default function ShareDialog({ open, onClose, collab, initialCode = '', nodeCount = 0 }) {
  const {
    self,
    role,
    status,
    error,
    offerCode,
    answerCode,
    peers,
    connectedCount,
    startHost,
    createHostOffer,
    acceptAnswer,
    joinWithOffer,
    leave,
    updateSelf,
    clearError,
  } = collab

  const [joinCode, setJoinCode] = useState(initialCode)
  const [answer, setAnswer] = useState('')
  const [copied, setCopied] = useState('')

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  const inviteLink = useMemo(() => {
    if (!offerCode) return ''
    const base = `${window.location.origin}${window.location.pathname}`
    return `${base}#join=${encodeURIComponent(offerCode)}`
  }, [offerCode])

  if (!open) return null

  const copy = async (text, key) => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      copyFallback(text)
    }
    setCopied(key)
    window.setTimeout(() => setCopied(''), 1600)
  }

  const commitName = (value, input) => {
    const trimmed = value.trim()
    if (!trimmed) {
      input.value = self.name
      return
    }
    if (trimmed !== self.name) updateSelf({ name: trimmed })
  }

  const join = async () => {
    clearError()
    if (
      nodeCount > 0 &&
      !window.confirm(
        "Joining will replace your current canvas with the host's. Continue?",
      )
    ) {
      return
    }
    await joinWithOffer(joinCode)
  }

  const isHost = role === 'host'
  const isGuest = role === 'guest'
  const busy = status === 'creating' || status === 'host-connecting'
  const hostEnded = status === 'disconnected'

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="share-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="share-dialog__head">
          <span className="share-dialog__icon">
            <ShareIcon size={17} />
          </span>
          <div className="share-dialog__title">
            <h2 id="share-title">Collaborate live</h2>
            <p>Direct peer-to-peer canvas sharing. No account, no server.</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            title="Close"
            aria-label="Close share dialog"
          >
            <XIcon size={15} />
          </button>
        </div>

        <div className="share-dialog__body">
          <label className="share-name">
            <span>Your name</span>
            <input
              key={self.name}
              className="text-input"
              defaultValue={self.name}
              maxLength={28}
              onBlur={(event) => commitName(event.target.value, event.currentTarget)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.currentTarget.blur()
                }
              }}
            />
          </label>

          {error && (
            <div className="import-error">
              <AlertIcon size={13} />
              <span>{error}</span>
            </div>
          )}

          {!role && (
            <div className="share-choices">
              <div className="share-choice">
                <div className="share-choice__head">
                  <span className="share-choice__icon is-host">
                    <WifiIcon size={15} />
                  </span>
                  <div>
                    <strong>Host a session</strong>
                    <p>Create an invite code. You keep the source of truth.</p>
                  </div>
                </div>
                <button type="button" className="btn btn--primary btn--full" onClick={startHost}>
                  Start hosting
                </button>
              </div>

              <div className="share-choice">
                <div className="share-choice__head">
                  <span className="share-choice__icon is-guest">
                    <UsersIcon size={15} />
                  </span>
                  <div>
                    <strong>Join a session</strong>
                    <p>Paste the invite code the host sent you.</p>
                  </div>
                </div>
                <textarea
                  className="share-code-input"
                  rows={3}
                  value={joinCode}
                  placeholder="Paste the host's BP1… invite code"
                  onChange={(event) => setJoinCode(event.target.value)}
                />
                <button
                  type="button"
                  className="btn btn--ghost btn--full"
                  disabled={!joinCode.trim() || busy}
                  onClick={join}
                >
                  Create answer code
                </button>
              </div>
            </div>
          )}

          {isHost && (
            <div className="share-session">
              <div className="share-status">
                <span className={`live-dot${connectedCount ? ' is-live' : ''}`} />
                <strong>
                  {connectedCount
                    ? `${connectedCount} collaborator${connectedCount === 1 ? '' : 's'} connected`
                    : 'Hosting · waiting for a collaborator'}
                </strong>
                <span className="share-status__mode">host is source of truth</span>
              </div>

              {peers.length > 1 && (
                <div className="share-people">
                  {peers.map((person) => (
                    <div className="share-person" key={person.id}>
                      <span
                        className="share-person__avatar"
                        style={{ backgroundColor: person.color }}
                      >
                        {initials(person.name)}
                      </span>
                      <span className="share-person__name">
                        {person.name}
                        {person.id === self.id ? ' (you)' : ''}
                      </span>
                      <span className="share-person__role">
                        {person.role === 'host' ? 'Host' : 'Editor'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {offerCode ? (
                <>
                  <section className="share-step">
                    <header>
                      <span className="share-step__number">1</span>
                      <div>
                        <strong>Share this invite</strong>
                        <p>Scan the QR or send the code to the person joining.</p>
                      </div>
                    </header>
                    <div className="share-invite">
                      <div className="share-qr">
                        <QRCode
                          value={inviteLink}
                          size={190}
                          level="L"
                          bgColor="#f8fafc"
                          fgColor="#0b111c"
                        />
                      </div>
                      <div className="share-invite__actions">
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => copy(offerCode, 'offer')}
                        >
                          {copied === 'offer' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                          {copied === 'offer' ? 'Copied' : 'Copy invite code'}
                        </button>
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => copy(inviteLink, 'link')}
                        >
                          {copied === 'link' ? <CheckIcon size={12} /> : <LinkIcon size={12} />}
                          {copied === 'link' ? 'Copied' : 'Copy invite link'}
                        </button>
                        <p className="share-hint">
                          The link opens Blueprint Studio with this invite already loaded.
                        </p>
                      </div>
                    </div>
                    <textarea
                      className="share-code"
                      readOnly
                      rows={3}
                      value={offerCode}
                      aria-label="Invite code"
                      onFocus={(event) => event.target.select()}
                    />
                  </section>

                  <section className="share-step">
                    <header>
                      <span className="share-step__number">2</span>
                      <div>
                        <strong>Paste the guest's answer</strong>
                        <p>The guest gets an answer code after opening your invite.</p>
                      </div>
                    </header>
                    <textarea
                      className="share-code-input"
                      rows={3}
                      value={answer}
                      placeholder="Paste the BP1… answer code"
                      onChange={(event) => setAnswer(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={!answer.trim() || busy}
                      onClick={async () => {
                        await acceptAnswer(answer)
                        setAnswer('')
                      }}
                    >
                      {status === 'host-connecting' ? 'Connecting…' : 'Connect guest'}
                    </button>
                  </section>
                </>
              ) : (
                <div className="share-invite-empty">
                  <p>
                    Invite codes are single-use. Generate one per collaborator and exchange the
                    answer code they send back.
                  </p>
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={busy}
                    onClick={createHostOffer}
                  >
                    {busy ? 'Generating…' : connectedCount ? 'Invite another guest' : 'Create invite code'}
                  </button>
                </div>
              )}

              <div className="share-dialog__foot">
                <button type="button" className="btn btn--ghost btn--danger" onClick={leave}>
                  End session
                </button>
                <button type="button" className="btn btn--ghost" onClick={onClose}>
                  Close
                </button>
              </div>
            </div>
          )}

          {isGuest && (
            <div className="share-session">
              <div className="share-status">
                <span className={`live-dot${status === 'connected' ? ' is-live' : ''}`} />
                <strong>
                  {status === 'connected'
                    ? 'Connected'
                    : status === 'disconnected'
                      ? 'Connection lost'
                      : 'Waiting for the host'}
                </strong>
                <span className="share-status__mode">peer-to-peer</span>
              </div>

              {peers.length > 1 && (
                <div className="share-people">
                  {peers.map((person) => (
                    <div className="share-person" key={person.id}>
                      <span
                        className="share-person__avatar"
                        style={{ backgroundColor: person.color }}
                      >
                        {initials(person.name)}
                      </span>
                      <span className="share-person__name">
                        {person.name}
                        {person.id === self.id ? ' (you)' : ''}
                      </span>
                      <span className="share-person__role">
                        {person.role === 'host' ? 'Host' : 'Editor'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {answerCode && status !== 'disconnected' ? (
                <section className="share-step">
                  <header>
                    <span className="share-step__number">1</span>
                    <div>
                      <strong>Send this answer to the host</strong>
                      <p>Show the QR or copy the code. The host pastes it to connect.</p>
                    </div>
                  </header>
                  <div className="share-invite">
                    <div className="share-qr">
                      <QRCode
                        value={answerCode}
                        size={190}
                        level="L"
                        bgColor="#f8fafc"
                        fgColor="#0b111c"
                      />
                    </div>
                    <div className="share-invite__actions">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => copy(answerCode, 'answer')}
                      >
                        {copied === 'answer' ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
                        {copied === 'answer' ? 'Copied' : 'Copy answer code'}
                      </button>
                      <p className="share-hint">
                        Keep this window open. The canvas syncs as soon as the host accepts.
                      </p>
                    </div>
                  </div>
                  <textarea
                    className="share-code"
                    readOnly
                    rows={3}
                    value={answerCode}
                    aria-label="Answer code"
                    onFocus={(event) => event.target.select()}
                  />
                </section>
              ) : (
                <div className="share-invite-empty">
                  <p>
                    {hostEnded
                      ? 'The host ended the session or the connection dropped.'
                      : 'Waiting for the host to accept your answer code.'}
                  </p>
                  <button
                    type="button"
                    className="btn btn--primary"
                    disabled={busy}
                    onClick={() => {
                      leave()
                      clearError()
                    }}
                  >
                    {busy ? 'Joining…' : 'Join another session'}
                  </button>
                </div>
              )}

              <div className="share-dialog__foot">
                <button type="button" className="btn btn--ghost btn--danger" onClick={leave}>
                  Leave session
                </button>
                <button type="button" className="btn btn--ghost" onClick={onClose}>
                  Close
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="share-dialog__security">
          <WifiIcon size={12} />
          <span>
            WebRTC data channel encrypted in transit (DTLS). The canvas never touches a server.
          </span>
        </div>
      </div>
    </div>
  )
}
