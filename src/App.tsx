import { useEffect, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import remarkGfm from 'remark-gfm'
import 'highlight.js/styles/github-dark.css'
import './App.css'

type CommentStatus = 'open' | 'resolved' | 'ignored'
type CommentKind =
  | 'note'
  | 'question'
  | 'issue'
  | 'suggestion'
  | 'warning'
  | 'praise'
  | 'todo'

type Anchor = {
  quote: string
  occurrence: number
  section?: string
  line?: number
}

type FeedbackComment = {
  id: string
  status: CommentStatus
  type: CommentKind
  author: string
  createdAt?: string
  updatedAt?: string
  anchor: Anchor
  body: string
  sourceFile?: string
}

type ResolvedComment = FeedbackComment & {
  broken: boolean
  matchedIndex: number | null
  matchedSection?: string
  reason?: string
}

type Heading = {
  title: string
  level: number
  index: number
}

type ParsedComments = {
  comments: FeedbackComment[]
  errors: string[]
}

type ReviewFolder = {
  id: string
  title: string
}

type ReviewManifest = {
  markdown: string
  comments: string[]
}

const REVIEWS_PATH = '/reviews'
const REVIEW_INDEX_PATH = `${REVIEWS_PATH}/index.json`
const DEFAULT_REVIEW_ID = 'sample'
const POLL_INTERVAL_MS = 5000

const COMMENT_TYPES: CommentKind[] = [
  'note',
  'question',
  'issue',
  'suggestion',
  'warning',
  'praise',
  'todo',
]

const COMMENT_STATUSES: CommentStatus[] = ['open', 'resolved', 'ignored']
const COMMENT_GAP = 8

function App() {
  const [markdown, setMarkdown] = useState('')
  const [comments, setComments] = useState<FeedbackComment[]>([])
  const [indexError, setIndexError] = useState<string | null>(null)
  const [reviewErrors, setReviewErrors] = useState<string[]>([])
  const [selectedCommentId, setSelectedCommentId] = useState(() => getHashCommentId() ?? 'c1')
  const [railLayout, setRailLayout] = useState<{ height: number; offsets: Record<string, number> }>({
    height: 0,
    offsets: {},
  })
  const [scrollDocumentOnSelect, setScrollDocumentOnSelect] = useState(false)
  const [reviewFolders, setReviewFolders] = useState<ReviewFolder[]>([
    { id: DEFAULT_REVIEW_ID, title: DEFAULT_REVIEW_ID },
  ])
  const [selectedReviewId, setSelectedReviewId] = useState(DEFAULT_REVIEW_ID)
  const [showOpenOnly, setShowOpenOnly] = useState(false)

  const resolvedComments = useMemo(
    () => resolveComments(markdown, comments),
    [comments, markdown],
  )

  const matchedComments = useMemo(
    () =>
      resolvedComments
        .filter((comment) => !comment.broken)
        .sort((a, b) => (a.matchedIndex ?? 0) - (b.matchedIndex ?? 0)),
    [resolvedComments],
  )
  const brokenComments = useMemo(
    () => resolvedComments.filter((comment) => comment.broken),
    [resolvedComments],
  )
  const visibleMatchedComments = useMemo(
    () =>
      showOpenOnly
        ? matchedComments.filter((comment) => comment.status === 'open')
        : matchedComments,
    [matchedComments, showOpenOnly],
  )
  const visibleBrokenComments = showOpenOnly ? [] : brokenComments
  const stats = getStats(resolvedComments)
  const displayErrors = [...(indexError ? [indexError] : []), ...reviewErrors]

  useEffect(() => {
    let cancelled = false
    let timeout: number | undefined

    async function loadReviewIndex() {
      try {
        const folders = parseReviewsIndex(await fetchJson(REVIEW_INDEX_PATH))

        if (!cancelled && folders.length > 0) {
          setIndexError(null)
          setReviewFolders(folders)
          setSelectedReviewId((current) =>
            folders.some((folder) => folder.id === current) ? current : folders[0].id,
          )
        }
      } catch (error) {
        if (!cancelled) {
          setIndexError(formatLoadError('Reviews index', REVIEW_INDEX_PATH, error))
        }
      } finally {
        if (!cancelled) {
          timeout = window.setTimeout(loadReviewIndex, POLL_INTERVAL_MS)
        }
      }
    }

    void loadReviewIndex()

    return () => {
      cancelled = true
      window.clearTimeout(timeout)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    let timeout: number | undefined

    async function loadReviewFiles() {
      const errors: string[] = []
      const folderPath = getReviewFolderPath(selectedReviewId)
      const manifestPath = getReviewFilePath(selectedReviewId, 'index.json')
      let manifest: ReviewManifest = { markdown: 'index.md', comments: [] }
      let markdownText = ''
      const nextComments: FeedbackComment[] = []

      try {
        manifest = parseReviewManifest(await fetchJson(manifestPath))
      } catch (error) {
        errors.push(formatLoadError('Review folder index', manifestPath, error))
      }

      try {
        markdownText = await fetchText(`${folderPath}/${manifest.markdown}`)
      } catch (error) {
        errors.push(
          formatLoadError('Markdown file', `${folderPath}/${manifest.markdown}`, error),
        )
      }

      for (const commentFile of manifest.comments) {
        const commentPath = getReviewFilePath(selectedReviewId, commentFile)

        try {
          const parsed = parseCommentFilePayload(await fetchJson(commentPath), commentFile)

          nextComments.push(...parsed.comments)
          errors.push(...parsed.errors)
        } catch (error) {
          errors.push(formatLoadError('Comment file', commentPath, error))
        }
      }

      const dedupedComments = dedupeComments(nextComments, errors)

      if (!cancelled) {
        const hashCommentId = getHashCommentId()
        const selectedId =
          hashCommentId && dedupedComments.some((comment) => comment.id === hashCommentId)
            ? hashCommentId
            : (dedupedComments[0]?.id ?? '')

        setMarkdown(markdownText)
        setComments(dedupedComments)
        setSelectedCommentId(selectedId)
        setReviewErrors(errors)
        timeout = window.setTimeout(loadReviewFiles, POLL_INTERVAL_MS)
      }
    }

    void loadReviewFiles()

    return () => {
      cancelled = true
      window.clearTimeout(timeout)
    }
  }, [selectedReviewId])

  useEffect(() => {
    if (!selectedCommentId) {
      return
    }

    const highlight = findHighlightForComment(selectedCommentId)

    if (highlight && scrollDocumentOnSelect) {
      highlight.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }

    window.history.replaceState(null, '', `#comment-${selectedCommentId}`)
  }, [scrollDocumentOnSelect, selectedCommentId])

  function selectComment(commentId: string, scrollDocument: boolean) {
    setScrollDocumentOnSelect(scrollDocument)
    setSelectedCommentId(commentId)
  }

  useEffect(() => {
    let frame = 0
    let timer = 0

    function measureRail() {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        setRailLayout((current) => {
          const next = getRailLayout(visibleMatchedComments)

          return areRailLayoutsEqual(current, next) ? current : next
        })
      })
    }

    measureRail()
    timer = window.setTimeout(measureRail, 250)
    window.addEventListener('resize', measureRail)

    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      window.removeEventListener('resize', measureRail)
    }
  }, [markdown, selectedCommentId, visibleMatchedComments])

  async function updateCommentStatus(comment: ResolvedComment, status: CommentStatus) {
    if (!comment.sourceFile) {
      setReviewErrors((current) => [
        `Cannot update ${comment.id}: missing source comment file.`,
        ...current,
      ])
      return
    }

    setComments((current) =>
      current.map((item) => (item.id === comment.id ? { ...item, status } : item)),
    )

    const response = await fetch('/api/comments/status', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reviewId: selectedReviewId,
        commentFile: comment.sourceFile,
        status,
      }),
    })

    if (!response.ok) {
      const message = await response.text()

      setReviewErrors((current) => [
        `Failed to update ${comment.id}: ${message || response.statusText}`,
        ...current,
      ])
    }
  }

  return (
    <main className="app-shell">
      <section className="control-panel" aria-label="File loading and review summary">
        <label className="review-select">
          <span>Review folder</span>
          <select
            value={selectedReviewId}
            onChange={(event) => setSelectedReviewId(event.currentTarget.value)}
          >
            {reviewFolders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.title}
              </option>
            ))}
          </select>
        </label>
        <label className="option-card">
          <input
            checked={showOpenOnly}
            type="checkbox"
            onChange={(event) => setShowOpenOnly(event.currentTarget.checked)}
          />
          <span>Only open comments</span>
        </label>
        <Summary stats={stats} />
      </section>

      {displayErrors.length > 0 && (
        <section className="error-panel" aria-label="Comments file errors">
          <strong>Comments file issues</strong>
          {displayErrors.map((error) => (
            <p key={error}>{error}</p>
          ))}
        </section>
      )}

      <section className="workspace">
        <article className="document-card" aria-label="Markdown document preview">
          <MarkdownDocument
            markdown={markdown}
            onSelect={(commentId) => selectComment(commentId, false)}
            selectedCommentId={selectedCommentId}
            resolvedComments={visibleMatchedComments}
          />
        </article>

        <aside className="comment-rail" aria-label="Comments">
          <div className="sidebar-header">
            <div>
              <p className="eyebrow">Comments</p>
              <h2>Review notes</h2>
            </div>
            <span className="readonly-pill">Status editable</span>
          </div>

          <CommentRail
            comments={visibleMatchedComments}
            layout={railLayout}
            onJump={(commentId) => selectComment(commentId, true)}
            selectedCommentId={selectedCommentId}
            onSelect={(commentId) => selectComment(commentId, false)}
            onStatusChange={updateCommentStatus}
          />

          <CommentList
            comments={visibleBrokenComments}
            selectedCommentId={selectedCommentId}
            title="Unmatched comments"
            onSelect={(commentId) => selectComment(commentId, false)}
            onStatusChange={updateCommentStatus}
          />
        </aside>
      </section>
    </main>
  )
}

function Summary({ stats }: { stats: ReturnType<typeof getStats> }) {
  return (
    <div className="summary-card">
      <div>
        <strong>{stats.total}</strong>
        <span>comments</span>
      </div>
      <div>
        <strong>{stats.open}</strong>
        <span>open</span>
      </div>
      <div>
        <strong>{stats.resolved}</strong>
        <span>resolved</span>
      </div>
      <div>
        <strong>{stats.broken}</strong>
        <span>broken</span>
      </div>
    </div>
  )
}

function MarkdownDocument({
  markdown,
  onSelect,
  resolvedComments,
  selectedCommentId,
}: {
  markdown: string
  onSelect: (id: string) => void
  resolvedComments: ResolvedComment[]
  selectedCommentId: string
}) {
  const rehypePlugins = useMemo(
    () => [createCommentHighlightPlugin(resolvedComments, selectedCommentId), rehypeHighlight],
    [resolvedComments, selectedCommentId],
  )

  if (!markdown.trim()) {
    return (
      <div className="empty-document">
        <h2>No Markdown loaded</h2>
        <p>Select a review folder with an index.md file.</p>
      </div>
    )
  }

  return (
    <div
      className="markdown-body"
      onClick={(event) => selectMarkComment(event.target, onSelect)}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Enter' || event.key === ' ') {
          selectMarkComment(event.target, onSelect)
        }
      }}
    >
      <ReactMarkdown
        rehypePlugins={rehypePlugins}
        remarkPlugins={[remarkGfm]}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  )
}

function CommentDetail({
  comment,
  onSelect,
  onStatusChange,
}: {
  comment: ResolvedComment
  onSelect: (id: string) => void
  onStatusChange: (comment: ResolvedComment, status: CommentStatus) => void
}) {
  return (
    <section
      className={`selected-comment status-border-${comment.status}`}
      aria-label="Selected comment"
    >
      <div className="comment-card-topline">
        {!comment.broken && (
          <StatusSelect comment={comment} onStatusChange={onStatusChange} />
        )}
        <TypeBadge type={comment.type} />
        <button className="jump-button" type="button" onClick={() => onSelect(comment.id)}>
          Jump
        </button>
      </div>
      <h3>{comment.id}</h3>
      <p className="comment-meta">
        {comment.author} · {formatDate(comment.createdAt)}
      </p>
      <CommentBody body={comment.body} />
      <div className="anchor-meta">
        <strong>Anchor quote</strong>
        <span>{comment.anchor.quote}</span>
        {comment.broken && <em>{comment.reason}</em>}
      </div>
    </section>
  )
}

function CommentRail({
  comments,
  layout,
  onJump,
  selectedCommentId,
  onSelect,
  onStatusChange,
}: {
  comments: ResolvedComment[]
  layout: { height: number; offsets: Record<string, number> }
  onJump: (id: string) => void
  selectedCommentId: string
  onSelect: (id: string) => void
  onStatusChange: (comment: ResolvedComment, status: CommentStatus) => void
}) {
  const bodyStyle = { minHeight: layout.height } satisfies CSSProperties

  return (
    <div className="comment-rail-body" style={bodyStyle}>
      {comments.map((comment) => {
        const isSelected = selectedCommentId === comment.id
        const itemStyle = { top: layout.offsets[comment.id] ?? 0 } satisfies CSSProperties

        return (
          <div
            className={`rail-comment ${isSelected ? 'is-selected' : ''}`}
            data-rail-comment-id={comment.id}
            id={`comment-${comment.id}`}
            key={comment.id}
            style={itemStyle}
          >
            {isSelected ? (
              <CommentDetail
                comment={comment}
                onSelect={onJump}
                onStatusChange={onStatusChange}
              />
            ) : (
              <button
                className={`rail-comment-title status-border-${comment.status}`}
                type="button"
                onClick={() => onSelect(comment.id)}
              >
                <span>{comment.id}</span>
                <strong>{comment.anchor.quote}</strong>
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

function CommentList({
  comments,
  selectedCommentId,
  title,
  onSelect,
  onStatusChange,
}: {
  comments: ResolvedComment[]
  selectedCommentId: string
  title: string
  onSelect: (id: string) => void
  onStatusChange: (comment: ResolvedComment, status: CommentStatus) => void
}) {
  return (
    <section className="comment-list" aria-label={title}>
      <h3>{title}</h3>
      {comments.length === 0 ? (
        <p className="muted">None.</p>
      ) : (
        comments.map((comment) => {
          const isCollapsed = !comment.broken && comment.status !== 'open'

          if (isCollapsed) {
            return (
              <div
                className={`comment-list-item is-compact ${
                  selectedCommentId === comment.id ? 'is-selected' : ''
                }`}
                id={`comment-${comment.id}`}
                key={comment.id}
                title={comment.anchor.quote}
              >
                <StatusSelect comment={comment} onStatusChange={onStatusChange} />
              </div>
            )
          }

          return (
            <button
              className={`comment-list-item ${
                selectedCommentId === comment.id ? 'is-selected' : ''
              } ${comment.broken ? 'is-broken' : ''}`}
              id={`comment-${comment.id}`}
              key={comment.id}
              type="button"
              onClick={() => onSelect(comment.id)}
            >
              <span className="comment-list-line">
                <StatusBadge comment={comment} />
                <TypeBadge type={comment.type} />
              </span>
              <strong>{comment.anchor.quote}</strong>
              <span>{comment.matchedSection ?? comment.anchor.section ?? 'No section'}</span>
            </button>
          )
        })
      )}
    </section>
  )
}

function StatusSelect({
  comment,
  onStatusChange,
}: {
  comment: ResolvedComment
  onStatusChange: (comment: ResolvedComment, status: CommentStatus) => void
}) {
  return (
    <label className="status-edit">
      <select
        value={comment.status}
        onChange={(event) =>
          onStatusChange(comment, event.currentTarget.value as CommentStatus)
        }
      >
        {COMMENT_STATUSES.map((status) => (
          <option key={status} value={status}>
            {status}
          </option>
        ))}
      </select>
    </label>
  )
}

function CommentBody({ body }: { body: string }) {
  return (
    <div className="comment-body">
      <ReactMarkdown rehypePlugins={[rehypeHighlight]} remarkPlugins={[remarkGfm]}>
        {body}
      </ReactMarkdown>
    </div>
  )
}

function StatusBadge({ comment }: { comment: ResolvedComment }) {
  const label = comment.broken ? 'broken' : comment.status

  return <span className={`status-badge status-${label}`}>{label}</span>
}

function TypeBadge({ type }: { type: CommentKind }) {
  return <span className={`type-badge type-${type}`}>{type}</span>
}

function selectMarkComment(target: EventTarget, onSelect: (id: string) => void) {
  const element = target instanceof Element ? target.closest<HTMLElement>('[data-comment-ids]') : null
  const commentId = element?.dataset.commentIds?.split(' ')[0]

  if (commentId) {
    onSelect(commentId)
  }
}

type HastNode = {
  type?: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function createCommentHighlightPlugin(
  anchors: ResolvedComment[],
  selectedCommentId: string,
) {
  return () => (tree: HastNode) => {
    const seen = new Map<string, number>()

    visitTextParents(tree, (parent) => {
      const nextChildren: HastNode[] = []

      for (const child of parent.children ?? []) {
        if (child.type === 'text' && child.value) {
          nextChildren.push(...highlightTextNode(child.value, anchors, seen, selectedCommentId))
        } else {
          nextChildren.push(child)
        }
      }

      parent.children = nextChildren
    })
  }
}

function visitTextParents(node: HastNode, visitor: (node: HastNode) => void) {
  if (!node.children || shouldSkipHighlighting(node)) {
    return
  }

  if (node.children.some((child) => child.type === 'text')) {
    visitor(node)
  }

  for (const child of node.children) {
    visitTextParents(child, visitor)
  }
}

function shouldSkipHighlighting(node: HastNode) {
  return node.tagName === 'code' || node.tagName === 'pre' || node.tagName === 'mark'
}

function highlightTextNode(
  text: string,
  anchors: ResolvedComment[],
  seen: Map<string, number>,
  selectedCommentId: string,
): HastNode[] {
  if (anchors.length === 0 || text.length === 0) {
    return [{ type: 'text', value: text }]
  }

  const nodes: HastNode[] = []
  let cursor = 0

  while (cursor < text.length) {
    const next = findNextAnchorStart(text, anchors, cursor)

    if (!next) {
      nodes.push({ type: 'text', value: text.slice(cursor) })
      break
    }

    if (next.index > cursor) {
      nodes.push({ type: 'text', value: text.slice(cursor, next.index) })
    }

    const candidates = anchors.filter((comment) =>
      text.startsWith(comment.anchor.quote, next.index),
    )
    const matched = candidates
      .filter((comment) => {
        const count = (seen.get(comment.id) ?? 0) + 1
        seen.set(comment.id, count)

        return count === comment.anchor.occurrence
      })
      .sort((a, b) => b.anchor.quote.length - a.anchor.quote.length)
    const primary = matched[0]
    const length = primary
      ? primary.anchor.quote.length
      : Math.max(...candidates.map((comment) => comment.anchor.quote.length))
    const value = text.slice(next.index, next.index + length)

    if (primary) {
      const ids = matched
        .filter((comment) => comment.anchor.quote.length === length)
        .map((comment) => comment.id)

      nodes.push({
        type: 'element',
        tagName: 'mark',
        properties: {
          className: [
            'comment-mark',
            `type-${primary.type}`,
            ids.includes(selectedCommentId) ? 'is-selected' : '',
          ].filter(Boolean),
          dataCommentIds: ids.join(' '),
          tabIndex: 0,
          title: `Comment ${primary.id}`,
        },
        children: [{ type: 'text', value }],
      })
    } else {
      nodes.push({ type: 'text', value })
    }

    cursor = next.index + length
  }

  return nodes
}

function findNextAnchorStart(
  text: string,
  anchors: ResolvedComment[],
  cursor: number,
): { index: number } | null {
  let bestIndex = -1

  for (const comment of anchors) {
    const index = text.indexOf(comment.anchor.quote, cursor)

    if (index === -1) {
      continue
    }

    if (bestIndex === -1 || index < bestIndex) {
      bestIndex = index
    }
  }

  return bestIndex === -1 ? null : { index: bestIndex }
}

function parseCommentsPayload(payload: unknown): ParsedComments {
  const errors: string[] = []
  const rawComments = getRawComments(payload, errors)
  const ids = new Set<string>()
  const comments: FeedbackComment[] = []

  rawComments.forEach((rawComment, index) => {
    if (!isRecord(rawComment)) {
      errors.push(`Comment ${index + 1} must be an object.`)
      return
    }

    const id = getString(rawComment.id)
    const body = getString(rawComment.body)
    const anchor = parseAnchor(rawComment.anchor, rawComment.target)

    if (!id) {
      errors.push(`Comment ${index + 1} is missing a string id.`)
      return
    }

    if (ids.has(id)) {
      errors.push(`Duplicate comment id: ${id}.`)
      return
    }

    if (!body) {
      errors.push(`Comment ${id} is missing a string body.`)
      return
    }

    if (!anchor.quote) {
      errors.push(`Comment ${id} is missing anchor.quote.`)
      return
    }

    ids.add(id)
    comments.push({
      id,
      status: normalizeStatus(rawComment.status),
      type: normalizeType(rawComment.type, rawComment.severity),
      author: getString(rawComment.author) ?? 'Unknown',
      createdAt: getString(rawComment.createdAt),
      updatedAt: getString(rawComment.updatedAt),
      anchor,
      body,
    })
  })

  return { comments, errors }
}

function getRawComments(payload: unknown, errors: string[]): unknown[] {
  if (Array.isArray(payload)) {
    return payload
  }

  if (isRecord(payload) && Array.isArray(payload.comments)) {
    return payload.comments
  }

  errors.push('Expected a JSON array or an object with a comments array.')

  return []
}

function parseAnchor(anchor: unknown, target: unknown): Anchor {
  const fallbackQuote = getString(target)

  if (!isRecord(anchor)) {
    return {
      quote: fallbackQuote ?? '',
      occurrence: 1,
    }
  }

  return {
    quote: getString(anchor.quote) ?? fallbackQuote ?? '',
    occurrence: getPositiveInteger(anchor.occurrence) ?? 1,
    section: getString(anchor.section),
    line: getPositiveInteger(anchor.line),
  }
}

function resolveComments(markdown: string, comments: FeedbackComment[]): ResolvedComment[] {
  const normalizedMarkdown = normalizeLineEndings(markdown)
  const headings = extractHeadings(normalizedMarkdown)

  return comments.map((comment) => {
    const quote = normalizeLineEndings(comment.anchor.quote)
    const matchedIndex = findOccurrenceIndex(
      normalizedMarkdown,
      quote,
      comment.anchor.occurrence,
    )

    if (matchedIndex === null) {
      return {
        ...comment,
        broken: true,
        matchedIndex,
        reason: `Quote not found in Markdown source: "${comment.anchor.quote}"`,
      }
    }

    return {
      ...comment,
      broken: false,
      matchedIndex,
      matchedSection: comment.anchor.section ?? getHeadingForIndex(headings, matchedIndex),
    }
  })
}

function extractHeadings(markdown: string): Heading[] {
  const headings: Heading[] = []
  let index = 0

  for (const line of markdown.split('\n')) {
    const match = /^(#{1,6})\s+(.+)$/.exec(line)

    if (match) {
      headings.push({
        level: match[1].length,
        title: match[2].replace(/[#*`_]/g, '').trim(),
        index,
      })
    }

    index += line.length + 1
  }

  return headings
}

function getHeadingForIndex(headings: Heading[], index: number) {
  let current: Heading | undefined

  for (const heading of headings) {
    if (heading.index > index) {
      break
    }

    current = heading
  }

  return current ? `${'#'.repeat(current.level)} ${current.title}` : 'Document start'
}

function findOccurrenceIndex(
  markdown: string,
  quote: string,
  occurrence: number,
): number | null {
  let fromIndex = 0
  let index = -1

  for (let count = 0; count < occurrence; count += 1) {
    index = markdown.indexOf(quote, fromIndex)

    if (index === -1) {
      return null
    }

    fromIndex = index + quote.length
  }

  return index
}

function findHighlightForComment(commentId: string): HTMLElement | null {
  const highlights = document.querySelectorAll<HTMLElement>('[data-comment-ids]')

  for (const highlight of highlights) {
    const ids = highlight.dataset.commentIds?.split(' ') ?? []

    if (ids.includes(commentId)) {
      return highlight
    }
  }

  return null
}

function getRailLayout(comments: ResolvedComment[]) {
  const desiredOffsets = getAnchorOffsets()
  const offsets: Record<string, number> = {}
  let bottom = 0

  for (const comment of comments) {
    const element = document.querySelector<HTMLElement>(
      `[data-rail-comment-id="${cssEscape(comment.id)}"]`,
    )
    const height = element?.offsetHeight ?? 42
    const desiredTop = desiredOffsets[comment.id] ?? bottom
    const top = Math.max(desiredTop, bottom === 0 ? 0 : bottom + COMMENT_GAP)

    offsets[comment.id] = top
    bottom = top + height
  }

  return {
    height: bottom,
    offsets,
  }
}

function getAnchorOffsets() {
  const rail = document.querySelector<HTMLElement>('.comment-rail-body')
  const offsets: Record<string, number> = {}

  if (!rail) {
    return offsets
  }

  const railTop = rail.getBoundingClientRect().top + window.scrollY
  const highlights = document.querySelectorAll<HTMLElement>('[data-comment-ids]')

  for (const highlight of highlights) {
    const top = highlight.getBoundingClientRect().top + window.scrollY - railTop
    const ids = highlight.dataset.commentIds?.split(' ') ?? []

    for (const id of ids) {
      offsets[id] = Math.max(0, top)
    }
  }

  return offsets
}

function areRailLayoutsEqual(
  previous: { height: number; offsets: Record<string, number> },
  next: { height: number; offsets: Record<string, number> },
) {
  if (Math.abs(previous.height - next.height) > 1) {
    return false
  }

  const previousKeys = Object.keys(previous.offsets)
  const nextKeys = Object.keys(next.offsets)

  if (previousKeys.length !== nextKeys.length) {
    return false
  }

  return nextKeys.every(
    (key) => Math.abs((previous.offsets[key] ?? -1) - next.offsets[key]) <= 1,
  )
}

function cssEscape(value: string) {
  return window.CSS?.escape ? window.CSS.escape(value) : value.replace(/"/g, '\\"')
}

async function fetchText(path: string) {
  const separator = path.includes('?') ? '&' : '?'
  const response = await fetch(`${path}${separator}v=${Date.now()}`, { cache: 'no-store' })

  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`)
  }

  return response.text()
}

async function fetchJson(path: string): Promise<unknown> {
  const text = await fetchText(path)

  return JSON.parse(text) as unknown
}

function parseReviewsIndex(payload: unknown): ReviewFolder[] {
  const rawReviews = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.reviews)
      ? payload.reviews
      : []

  return rawReviews
    .map((review) => {
      if (typeof review === 'string' && isSafePathPart(review)) {
        return { id: review, title: review }
      }

      if (!isRecord(review)) {
        return null
      }

      const id = getString(review.id)

      if (!id || !isSafePathPart(id)) {
        return null
      }

      return {
        id,
        title: getString(review.title) ?? id,
      }
    })
    .filter((review): review is ReviewFolder => review !== null)
}

function parseReviewManifest(payload: unknown): ReviewManifest {
  const comments = isRecord(payload) && Array.isArray(payload.comments)
    ? payload.comments.filter(
        (file): file is string =>
          typeof file === 'string' && file.endsWith('comment.json') && isSafePathPart(file),
      )
    : []

  return {
    markdown: 'index.md',
    comments,
  }
}

function parseCommentFilePayload(payload: unknown, fileName: string): ParsedComments {
  const commentPayload = isRecord(payload) && isRecord(payload.comment)
    ? payload.comment
    : payload
  const parsed = parseCommentsPayload([commentPayload])

  return {
    comments: parsed.comments.map((comment) => ({ ...comment, sourceFile: fileName })),
    errors: parsed.errors.map((error) => `${fileName}: ${error}`),
  }
}

function dedupeComments(comments: FeedbackComment[], errors: string[]) {
  const ids = new Set<string>()
  const deduped: FeedbackComment[] = []

  for (const comment of comments) {
    if (ids.has(comment.id)) {
      errors.push(`Duplicate comment id across comment files: ${comment.id}.`)
      continue
    }

    ids.add(comment.id)
    deduped.push(comment)
  }

  return deduped
}

function getReviewFolderPath(reviewId: string) {
  return `${REVIEWS_PATH}/${encodeURIComponent(reviewId)}`
}

function getReviewFilePath(reviewId: string, fileName: string) {
  return `${getReviewFolderPath(reviewId)}/${encodeURIComponent(fileName)}`
}

function isSafePathPart(value: string) {
  return value.length > 0 && value !== '.' && value !== '..' && !/[\\/]/.test(value)
}

function formatLoadError(label: string, path: string, error: unknown) {
  const message = error instanceof Error ? error.message : 'Unknown error'

  return `${label} could not be loaded from ${path}: ${message}`
}

function getHashCommentId() {
  const match = /^#comment-(.+)$/.exec(window.location.hash)

  return match?.[1] ?? null
}

function normalizeLineEndings(value: string) {
  return value.replace(/\r\n?/g, '\n')
}

function getStats(comments: ResolvedComment[]) {
  return {
    total: comments.length,
    open: comments.filter((comment) => !comment.broken && comment.status === 'open').length,
    resolved: comments.filter((comment) => !comment.broken && comment.status === 'resolved').length,
    broken: comments.filter((comment) => comment.broken).length,
  }
}

function normalizeStatus(value: unknown): CommentStatus {
  const status = getString(value)?.toLowerCase()

  return COMMENT_STATUSES.includes(status as CommentStatus)
    ? (status as CommentStatus)
    : 'open'
}

function normalizeType(type: unknown, severity: unknown): CommentKind {
  const value = (getString(type) ?? getString(severity))?.toLowerCase()

  return COMMENT_TYPES.includes(value as CommentKind) ? (value as CommentKind) : 'note'
}

function getString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function getPositiveInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? value
    : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatDate(value: string | undefined) {
  if (!value) {
    return 'Undated'
  }

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return value
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

export default App
