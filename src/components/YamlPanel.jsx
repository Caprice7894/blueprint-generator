import { AlertIcon, CheckIcon, CodeIcon, CopyIcon, DownloadIcon, InfoIcon } from './icons'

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
  const lines = yaml.replace(/\n$/, '').split('\n')
  const errors = issues.filter((issue) => issue.level === 'error')
  const warnings = issues.filter((issue) => issue.level === 'warning')
  const visibleIssues = [...errors, ...warnings]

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

      <div className="yaml-scroll">
        <div className="yaml-code">
          {lines.map((line, index) => highlightLine(line, index + 1))}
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
