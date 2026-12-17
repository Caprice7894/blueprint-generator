import { useEffect, useMemo, useState } from 'react'
import QRCode from 'react-qr-code'
import {
  confirmAction,
  copyText,
  isTauri,
  supportsWebRTC,
  WEBRTC_UNAVAILABLE_MESSAGE,
} from '../platform'
import { LAN_HTTPS_MESSAGE, lanJoinSupported } from '../collab/lan'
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

export default function ShareDialog({
  open,
  onClose,
  collab,
  initialCode = '',
  initialLanCode = '',
  nodeCount = 0,
}) {
  const {
    self,
    role,
    status,
    error,
    offerCode,
    answerCode,
    peers,
    connectedCount,
    transport,
    lanHost,
    startHost,
    startHostOnLan,
    createHostOffer,
    acceptAnswer,
    joinWithOffer,
    joinOnLan,
    leave,
    updateSelf,
    clearError,
  } = collab

  const [joinCode, setJoinCode] = useState(initialLanCode)
  const [webrtcCode, setWebrtcCode] = useState(initialCode)
  const [answer, setAnswer] = useState('')
  const [copied, setCopied] = useState('')
  const lanMode = isTauri()
  const webrtcSupported = supportsWebRTC()
  const lanJoin = lanJoinSupported()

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
    // Desktop builds have no public origin to link to, so the QR/code carries
    // the invite itself and collaborators exchange it manually.
    if (isTauri()) return offerCode
    const base = `${window.location.origin}${window.location.pathname}`
    return `${base}#join=${encodeURIComponent(offerCode)}`
  }, [offerCode])

  if (!open) return null

  const copy = async (text, key) => {
    if (!text) return
    await copyText(text)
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

  const confirmReplace = async () => {
    clearError()
    if (
      nodeCount > 0 &&
      !(await confirmAction("Joining will replace your current canvas with the host's. Continue?"))
    ) {
      return false
    }
    return true
  }

  const joinLan = async () => {
    if (await confirmReplace()) await joinOnLan(joinCode)
  }

  const joinWebrtc = async () => {
    if (await confirmReplace()) await joinWithOffer(webrtcCode)
  }

  const isHost = role === 'host'
  const isGuest = role === 'guest'
  const busy = status === 'creating' || status === 'host-connecting'
  const hostEnded = status === 'disconnected'
  const lanUrls = lanHost?.urls || []
  const browserUrls = lanHost?.browserUrls || []
  const browserReady = lanHost?.browserReady !== false
  const browserInvite = browserUrls[0] || ''
  const lanInvite = lanUrls[0] || ''
  const shareInvite = browserInvite || lanInvite
  const alternateInvites = [
    ...browserUrls.slice(1).map((url) => ({ url, kind: 'browser' })),
    ...lanUrls.slice(1).map((url) => ({ url, kind: 'app' })),
  ]
  const lanTransport = transport === 'lan'
  const guestStatus =
    status === 'connected'
      ? 'Connected'
      : status === 'disconnected'
        ? 'Connection lost'
        : status === 'error'
          ? 'Could not connect'
          : lanTransport
            ? 'Connecting to the host'
            : 'Waiting for the host'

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
            <p>Share the canvas over your network or with a direct peer connection.</p>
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

          {!lanMode && !webrtcSupported && (
            <div className="share-notice" role="status">
              <AlertIcon size={13} />
              <span>{WEBRTC_UNAVAILABLE_MESSAGE}</span>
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
                    <p>
                      {lanMode
                        ? 'Open a WebSocket relay and serve the app to browser guests on this machine. You keep the source of truth.'
                        : 'Browser hosting uses WebRTC invite codes.'}
                    </p>
                  </div>
                </div>

                {lanMode ? (
                  <>
                    <button
                      type="button"
                      className="btn btn--primary btn--full"
                      disabled={busy}
                      onClick={startHostOnLan}
                    >
                      Start LAN hosting
                    </button>
                    {webrtcSupported && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--full"
                        disabled={busy}
                        onClick={startHost}
                      >
                        Use WebRTC instead
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn--primary btn--full"
                      disabled={!webrtcSupported || busy}
                      onClick={startHost}
                    >
                      Start hosting
                    </button>
                    <p className="share-hint">
                      LAN hosting runs in the desktop app. From a browser you can still join a
                      LAN session below.
                    </p>
                  </>
                )}
              </div>

              <div className="share-choice">
                <div className="share-choice__head">
                  <span className="share-choice__icon is-guest">
                    <UsersIcon size={15} />
                  </span>
                  <div>
                    <strong>Join a LAN session</strong>
                    <p>Paste the address or open the browser link the host shared.</p>
                  </div>
                </div>
                <textarea
                  className="share-code-input"
                  rows={2}
                  value={joinCode}
                  placeholder="ws://192.168.1.20:41234/?token=…"
                  onChange={(event) => setJoinCode(event.target.value)}
                />
                <button
                  type="button"
                  className="btn btn--ghost btn--full"
                  disabled={!lanJoin || !joinCode.trim() || busy}
                  onClick={joinLan}
                >
                  {busy ? 'Connecting…' : 'Join LAN session'}
                </button>
                {!lanJoin && <p className="share-hint">{LAN_HTTPS_MESSAGE}</p>}
                {lanJoin && !initialLanCode && (
                  <p className="share-hint">
                    The host&apos;s <code>http://</code> link opens this app with the address
                    already filled in.
                  </p>
                )}

                {webrtcSupported && (
                  <>
                    <div className="share-divider">
                      <span>or use a WebRTC invite</span>
                    </div>
                    <textarea
                      className="share-code-input"
                      rows={2}
                      value={webrtcCode}
                      placeholder="Paste the host's BP1… invite code"
                      onChange={(event) => setWebrtcCode(event.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn--ghost btn--full"
                      disabled={!webrtcCode.trim() || busy}
                      onClick={joinWebrtc}
                    >
                      {busy ? 'Working…' : 'Create answer code'}
                    </button>
                  </>
                )}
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
                    : status === 'creating'
                      ? 'Starting the session…'
                      : status === 'error'
                        ? 'The session could not start'
                        : lanTransport
                          ? 'Hosting on your network · waiting for a collaborator'
                          : 'Hosting · waiting for a collaborator'}
                </strong>
                <span className="share-status__mode">
                  {lanTransport ? 'local network' : 'host is source of truth'}
                </span>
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

              {lanTransport ? (
                shareInvite ? (
                  <section className="share-step">
                    <header>
                      <span className="share-step__number">1</span>
                      <div>
                        <strong>{browserInvite ? 'Share this link' : 'Share this address'}</strong>
                        <p>
                          {browserReady
                            ? 'Browser guests open it without installing anything. Desktop app guests can paste the WebSocket address below.'
                            : 'Share this WebSocket address with guests using the desktop app. Browser hosting needs the built frontend.'}
                        </p>
                      </div>
                    </header>
                    {!browserReady && (
                      <div className="share-notice" role="status">
                        <AlertIcon size={13} />
                        <span>
                          Run <code>npm run build</code>, then stop and start hosting again so
                          browser guests can load the app.
                        </span>
                      </div>
                    )}
                    <div className="share-invite">
                      {browserInvite && (
                        <div className="share-qr">
                          <QRCode
                            value={browserInvite}
                            size={190}
                            level="L"
                            bgColor="#f8fafc"
                            fgColor="#0b111c"
                          />
                        </div>
                      )}
                      <div className="share-invite__actions">
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => copy(shareInvite, 'share-invite')}
                        >
                          {copied === 'share-invite' ? (
                            <CheckIcon size={12} />
                          ) : (
                            <CopyIcon size={12} />
                          )}
                          {copied === 'share-invite'
                            ? 'Copied'
                            : browserInvite
                              ? 'Copy browser link'
                              : 'Copy LAN address'}
                        </button>
                        <p className="share-hint">
                          {browserInvite
                            ? 'Open the link in a browser on the same network (or VPN). This machine serves the app and relays the session.'
                            : browserReady
                              ? 'Anyone on the same network (or VPN) can join with this address.'
                              : 'Desktop app guests can join with this address. Browser guests need a build of the frontend.'}
                        </p>
                      </div>
                    </div>
                    <textarea
                      className="share-code"
                      readOnly
                      rows={3}
                      value={shareInvite}
                      aria-label="Session address"
                      onFocus={(event) => event.target.select()}
                    />
                    {lanInvite && browserInvite && (
                      <div className="share-alt">
                        <span>Desktop app guests</span>
                        <button
                          type="button"
                          className="share-alt__item"
                          onClick={() => copy(lanInvite, 'app-invite')}
                        >
                          <code>{lanInvite}</code>
                          {copied === 'app-invite' ? (
                            <CheckIcon size={11} />
                          ) : (
                            <CopyIcon size={11} />
                          )}
                        </button>
                      </div>
                    )}
                    {alternateInvites.length > 0 && (
                      <div className="share-alt">
                        <span>Other addresses (try these if the first one fails)</span>
                        {alternateInvites.map(({ url, kind }) => (
                          <button
                            key={url}
                            type="button"
                            className="share-alt__item"
                            title={kind === 'browser' ? 'Browser link' : 'Desktop app address'}
                            onClick={() => copy(url, url)}
                          >
                            <code>
                              {kind === 'browser' ? 'Web · ' : 'App · '}
                              {url}
                            </code>
                            {copied === url ? <CheckIcon size={11} /> : <CopyIcon size={11} />}
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                ) : (
                  <div className="share-invite-empty">
                    <p>
                      {status === 'error'
                        ? 'The LAN server could not be started.'
                        : 'Preparing the LAN address…'}
                    </p>
                    {status === 'error' && (
                      <button
                        type="button"
                        className="btn btn--primary"
                        onClick={startHostOnLan}
                      >
                        Try again
                      </button>
                    )}
                  </div>
                )
              ) : offerCode ? (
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
                        {!lanMode && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => copy(inviteLink, 'link')}
                          >
                            {copied === 'link' ? <CheckIcon size={12} /> : <LinkIcon size={12} />}
                            {copied === 'link' ? 'Copied' : 'Copy invite link'}
                          </button>
                        )}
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
                <strong>{guestStatus}</strong>
                <span className="share-status__mode">
                  {lanTransport ? 'local network' : 'peer-to-peer'}
                </span>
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

              {lanTransport ? (
                <div className="share-invite-empty">
                  <p>
                    {status === 'connected'
                      ? 'You are connected to the host over the local network.'
                      : status === 'error'
                        ? 'Could not reach that host. Check the address, the firewall on the host machine, and that you are on the same network.'
                        : hostEnded
                          ? 'The host ended the session or the connection dropped.'
                          : 'Connecting to the host over the local network…'}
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
              ) : answerCode && status !== 'disconnected' ? (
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
            {lanTransport
              ? 'LAN session served by this app over HTTP and WebSocket. Traffic stays on your network; end the session when you are done.'
              : 'WebRTC data channel encrypted in transit (DTLS). The canvas never touches a server.'}
          </span>
        </div>
      </div>
    </div>
  )
}
