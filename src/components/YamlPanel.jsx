import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertIcon, CheckIcon, CodeIcon, CopyIcon, DownloadIcon, InfoIcon } from './icons'

// Fixed row height lets the YAML viewer window its lines. Huge drafts can have
// tens of thousands of lines; mounting every line as DOM nodes spikes memory.
const LINE_HEIGHT = 19
const OVERSCAN = 12

function highlightLine(line, number) {
  const indent = line.match(/^\s*/)?.[0] || ''
  const content = line.slice(indent.length)
  const trimmed = content.trimStart()

  let body
  if (trimmed.startsWith('#')) {
    body = <span className="yaml-comment">{content}</span>
  } else {
    const colon = content.indexOf(':')
    if (colon === -1) {
      body = <span className="yaml-flag">{content}</span>
    } else {
      body = (
        <>
          <span className="yaml-key">{content.slice(0, colon)}</span>
          <span className="yaml-punc">:</span>
          <span className="yaml-value">{content.slice(colon + 1)}</span>
        </>
      )
    }
  }

  return (
    <div className="code-line" key={number}>
      <span className="code-line__number">{number}</span>
      <span className="code-line__content">
        {indent}
        {body}
      </span>
    </div>
  )
}

export default function YamlPanel({
  yaml,
  issues,
  onSelectNode,
  onCopy,
  onDownload,
  copied,
}) {
  const lines = useMemo(() => yaml.replace(/\n$/, '').split('\n'), [yaml])
  const errors = issues.filter((issue) => issue.level === 'error')
  const warnings = issues.filter((issue) => issue.level === 'warning')
  const visibleIssues = [...errors, ...warnings]
  const scrollRef = useRef(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(600)

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return undefined
    const update = () => setViewportHeight(element.clientHeight || 600)
    update()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update)
      return () => window.removeEventListener('resize', update)
    }
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const maxScroll = Math.max(0, lines.length * LINE_HEIGHT - viewportHeight)
  const clampedScroll = Math.min(scrollTop, maxScroll)
  const start = Math.max(0, Math.floor(clampedScroll / LINE_HEIGHT) - OVERSCAN)
  const end = Math.min(
    lines.length,
    Math.ceil((clampedScroll + viewportHeight) / LINE_HEIGHT) + OVERSCAN,
  )
  const visibleLines = lines.slice(start, end)

  return (
    <div className="yaml-panel">
      <div className="yaml-toolbar">
        <span className="file-chip">
          <CodeIcon size={13} />
          draft.yaml
        </span>
        <span className="yaml-toolbar__meta">{lines.length} lines</span>
        <div className="yaml-toolbar__spacer" />
        <button type="button" className="btn btn--ghost btn--sm" onClick={onDownload}>
          <DownloadIcon size={13} />
          Download
        </button>
        <button type="button" className="btn btn--primary btn--sm" onClick={onCopy}>
          {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      {visibleIssues.length > 0 && (
        <div className="issue-panel">
          <div className="issue-panel__head">
            <span className={`check-pill${errors.length ? ' is-error' : ' is-warn'}`}>
              {errors.length} errors
            </span>
            <span className={`check-pill${warnings.length ? ' is-warn' : ''}`}>
              {warnings.length} warnings
            </span>
            <span className="issue-panel__hint">Click an issue to jump to its node.</span>
          </div>
          <div className="issue-list">
            {visibleIssues.slice(0, 8).map((issue) => (
              <button
                key={issue.id}
                type="button"
                className={`issue issue--${issue.level}`}
                onClick={() => issue.nodeId && onSelectNode(issue.nodeId)}
              >
                {issue.level === 'error' ? <AlertIcon size={12} /> : <InfoIcon size={12} />}
                <span>{issue.message}</span>
              </button>
            ))}
            {visibleIssues.length > 8 && (
              <p className="issue-panel__more">+{visibleIssues.length - 8} more issues</p>
            )}
          </div>
        </div>
      )}

      <div
        className="yaml-scroll"
        ref={scrollRef}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <div className="yaml-code">
          {start > 0 && (
            <div
              aria-hidden="true"
              style={{ height: start * LINE_HEIGHT, flex: 'none' }}
            />
          )}
          {visibleLines.map((line, index) => highlightLine(line, start + index + 1))}
          {end < lines.length && (
            <div
              aria-hidden="true"
              style={{ height: (lines.length - end) * LINE_HEIGHT, flex: 'none' }}
            />
          )}
        </div>
      </div>

      <div className="yaml-footer">
        <span className="yaml-footer__dot" />
        Copy this into your Laravel project and run{' '}
        <code>php artisan blueprint:build draft.yaml</code>
      </div>
    </div>
  )
}
