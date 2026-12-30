const INLINE_RE =
  /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g

function renderInline(text, keyPrefix) {
  const nodes = []
  let lastIndex = 0
  let match
  let idx = 0

  INLINE_RE.lastIndex = 0
  while ((match = INLINE_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }

    const token = match[0]
    const key = `${keyPrefix}-${idx++}`

    if (token.startsWith('`')) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[0.85em] text-indigo-200"
        >
          {token.slice(1, -1)}
        </code>
      )
    } else if (token.startsWith('**')) {
      nodes.push(
        <strong key={key} className="font-semibold text-white">
          {token.slice(2, -2)}
        </strong>
      )
    } else if (token.startsWith('*')) {
      nodes.push(
        <em key={key} className="italic text-slate-200">
          {token.slice(1, -1)}
        </em>
      )
    } else if (token.startsWith('[')) {
      const sep = token.lastIndexOf('](')
      const label = token.slice(1, sep)
      const href = token.slice(sep + 2, -1)
      nodes.push(
        <a
          key={key}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-indigo-300 underline underline-offset-2 hover:text-indigo-200"
        >
          {label}
        </a>
      )
    }

    lastIndex = match.index + token.length
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

export default function MarkdownText({
  text = '',
  compact = false,
  className = '',
}) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let listType = null
  let listItems = []
  let inCode = false
  let codeLines = []
  let codeLang = ''

  const flushList = (key) => {
    if (!listItems.length) return
    const items = listItems.map((item, i) => (
      <li key={i} className="leading-relaxed">
        {renderInline(item, `${key}-li-${i}`)}
      </li>
    ))
    if (listType === 'ol') {
      blocks.push(
        <ol
          key={key}
          className="list-decimal list-inside space-y-1 text-slate-300"
        >
          {items}
        </ol>
      )
    } else {
      blocks.push(
        <ul key={key} className="list-disc list-inside space-y-1 text-slate-300">
          {items}
        </ul>
      )
    }
    listType = null
    listItems = []
  }

  const flushCode = (key) => {
    if (!codeLines.length && !inCode) return
    blocks.push(
      <pre
        key={key}
        className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/90 p-3 font-mono text-xs text-slate-200"
      >
        {codeLang && (
          <div className="mb-1.5 text-[10px] uppercase tracking-wider text-slate-500">
            {codeLang}
          </div>
        )}
        <code>{codeLines.join('\n')}</code>
      </pre>
    )
    codeLines = []
    codeLang = ''
  }

  lines.forEach((rawLine, index) => {
    const trimmed = rawLine.trim()

    if (trimmed.startsWith('```')) {
      if (inCode) {
        flushCode(`code-${index}`)
        inCode = false
      } else {
        flushList(`list-before-code-${index}`)
        inCode = true
        codeLang = trimmed.slice(3).trim()
      }
      return
    }

    if (inCode) {
      codeLines.push(rawLine)
      return
    }

    if (!trimmed) {
      flushList(`list-${index}`)
      return
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/)
    if (headingMatch) {
      flushList(`list-h-${index}`)
      const level = headingMatch[1].length
      const headingClass = compact
        ? 'font-semibold text-white'
        : level === 1
          ? 'text-base font-semibold text-white pt-1'
          : level === 2
            ? 'text-sm font-semibold text-white pt-0.5'
            : 'text-xs font-semibold uppercase tracking-wide text-indigo-300'
      blocks.push(
        <div key={`h-${index}`} className={headingClass}>
          {renderInline(headingMatch[2], `h-${index}`)}
        </div>
      )
      return
    }

    const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/)
    if (bulletMatch) {
      if (listType !== 'ul') {
        flushList(`list-switch-${index}`)
        listType = 'ul'
      }
      listItems.push(bulletMatch[1])
      return
    }

    const orderedMatch = trimmed.match(/^\d+\.\s+(.+)$/)
    if (orderedMatch) {
      if (listType !== 'ol') {
        flushList(`list-switch-${index}`)
        listType = 'ol'
      }
      listItems.push(orderedMatch[1])
      return
    }

    if (trimmed.startsWith('>')) {
      flushList(`list-q-${index}`)
      blocks.push(
        <blockquote
          key={`q-${index}`}
          className="border-l-2 border-indigo-400/60 pl-3 italic text-slate-300"
        >
          {renderInline(trimmed.slice(1).trim(), `q-${index}`)}
        </blockquote>
      )
      return
    }

    flushList(`list-p-${index}`)
    blocks.push(
      <p key={`p-${index}`} className="leading-relaxed text-slate-300">
        {renderInline(trimmed, `p-${index}`)}
      </p>
    )
  })

  if (inCode) flushCode('code-eof')
  flushList('list-eof')

  return (
    <div
      className={`${compact ? 'space-y-1 text-xs' : 'space-y-2 text-sm'} ${className}`}
    >
      {blocks}
    </div>
  )
}
