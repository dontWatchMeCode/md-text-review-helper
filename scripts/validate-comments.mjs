import { readdirSync, readFileSync, existsSync, statSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REVIEWS_DIR = join(__dirname, '..', 'public', 'reviews')

const VALID_STATUSES = ['open', 'resolved', 'ignored']
const VALID_TYPES = ['note', 'question', 'issue', 'suggestion', 'warning', 'praise', 'todo']

main()

function main() {
  const folders = getReviewFolders()
  let allErrors = 0

  for (const folder of folders) {
    const errors = validateReviewFolder(folder)
    for (const err of errors) {
      console.error(`  ✖ ${err}`)
    }
    allErrors += errors.length
  }

  if (allErrors === 0) {
    console.log(`✓ All ${countCommentFiles(folders)} comments in ${folders.length} folders valid.`)
    process.exit(0)
  } else {
    console.error(`\n${allErrors} error${allErrors > 1 ? 's' : ''} found.`)
    process.exit(1)
  }
}

function getReviewFolders() {
  return readdirSync(REVIEWS_DIR).filter((entry) => {
    const abs = join(REVIEWS_DIR, entry)
    return statSync(abs).isDirectory() && entry !== '.' && entry !== '..'
  })
}

function countCommentFiles(folders) {
  let count = 0
  for (const folder of folders) {
    const files = readdirSync(join(REVIEWS_DIR, folder))
    count += files.filter((f) => f.endsWith('.comment.json')).length
  }
  return count
}

function validateReviewFolder(folder) {
  const folderPath = join(REVIEWS_DIR, folder)
  const mdPath = join(folderPath, 'index.md')
  const errors = []

  if (!existsSync(mdPath)) {
    errors.push(`${folder}/: missing index.md`)
    return errors
  }

  let markdown = ''
  try {
    markdown = readFileSync(mdPath, 'utf-8')
  } catch {
    errors.push(`${folder}/: cannot read index.md`)
    return errors
  }

  const commentFiles = readdirSync(folderPath)
    .filter((f) => f.endsWith('.comment.json'))
    .sort()

  if (commentFiles.length === 0) {
    errors.push(`${folder}/: no .comment.json files found`)
  }

  const seenIds = new Map()

  for (const file of commentFiles) {
    const filePath = join(folderPath, file)
    const prefix = `${folder}/${file}`

    let data
    try {
      const raw = readFileSync(filePath, 'utf-8')
      data = JSON.parse(raw)
    } catch (err) {
      errors.push(`${prefix}: invalid JSON — ${err.message}`)
      continue
    }

    const comment = data.comment ?? data

    if (!comment || typeof comment !== 'object') {
      errors.push(`${prefix}: must be a JSON object or have a "comment" property`)
      continue
    }

    const id = comment.id
    if (typeof id !== 'string' || !id.trim()) {
      errors.push(`${prefix}: missing or empty "id"`)
    } else {
      if (seenIds.has(id)) {
        errors.push(`${prefix}: duplicate id "${id}" (first in ${seenIds.get(id)})`)
      }
      seenIds.set(id, file)
    }

    if (typeof comment.body !== 'string' || !comment.body.trim()) {
      errors.push(`${prefix}${id ? ` (${id})` : ''}: missing or empty "body"`)
    }

    if (!comment.anchor || typeof comment.anchor !== 'object') {
      errors.push(`${prefix}${id ? ` (${id})` : ''}: missing "anchor" object`)
    } else {
      const quote = comment.anchor.quote
      if (typeof quote !== 'string' || !quote.trim()) {
        errors.push(`${prefix} (${id}): missing or empty "anchor.quote"`)
      } else if (id && !markdown.includes(quote)) {
        errors.push(`${prefix} (${id}): anchor.quote not found in index.md`)
      }

      if (comment.anchor.occurrence !== undefined) {
        const occ = comment.anchor.occurrence
        if (!Number.isInteger(occ) || occ < 1) {
          errors.push(`${prefix} (${id}): "anchor.occurrence" must be a positive integer, got ${JSON.stringify(occ)}`)
        }
      }

      if (comment.anchor.line !== undefined) {
        const line = comment.anchor.line
        if (!Number.isInteger(line) || line < 1) {
          errors.push(`${prefix} (${id}): "anchor.line" must be a positive integer, got ${JSON.stringify(line)}`)
        }
      }
    }

    if (comment.status !== undefined) {
      if (!VALID_STATUSES.includes(comment.status)) {
        errors.push(`${prefix} (${id}): invalid status "${comment.status}". Valid: ${VALID_STATUSES.join(', ')}`)
      }
    }

    if (comment.type && !VALID_TYPES.includes(comment.type)) {
      errors.push(`${prefix} (${id}): invalid type "${comment.type}". Valid: ${VALID_TYPES.join(', ')}`)
    }
  }

  return errors
}
