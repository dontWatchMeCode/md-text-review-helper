import react from '@vitejs/plugin-react'
import { existsSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const COMMENT_STATUSES = new Set(['open', 'resolved', 'ignored'])

function reviewIndexPlugin(): Plugin {
  let root = process.cwd()

  async function generateReviewIndexes() {
    const reviewsDir = path.join(root, 'public', 'reviews')

    await mkdir(reviewsDir, { recursive: true })

    const reviewFolders = await getReviewFolders(reviewsDir)

    await writeJson(path.join(reviewsDir, 'index.json'), {
      reviews: reviewFolders.map((folder) => ({
        id: folder,
        title: folder,
      })),
    })

    await Promise.all(
      reviewFolders.map(async (folder) => {
        const folderDir = path.join(reviewsDir, folder)
        const comments = await getCommentFiles(folderDir)

        await writeJson(path.join(folderDir, 'index.json'), {
          id: folder,
          title: folder,
          markdown: 'index.md',
          comments,
        })
      }),
    )
  }

  return {
    name: 'md-feedback-review-indexes',
    buildStart: generateReviewIndexes,
    configResolved(config) {
      root = config.root
    },
    configureServer(server) {
      const reviewsDir = path.join(root, 'public', 'reviews')
      let timeout: ReturnType<typeof setTimeout> | undefined

      const scheduleGenerate = () => {
        clearTimeout(timeout)
        timeout = setTimeout(() => {
          generateReviewIndexes().catch((error: unknown) => {
            server.config.logger.error(
              `Failed to generate review indexes: ${formatError(error)}`,
            )
          })
        }, 100)
      }

      server.watcher.add(reviewsDir)
      server.watcher.on('add', (file) => watchReviewFile(file, scheduleGenerate))
      server.watcher.on('change', (file) => watchReviewFile(file, scheduleGenerate))
      server.watcher.on('unlink', (file) => watchReviewFile(file, scheduleGenerate))
      server.watcher.on('addDir', (file) => watchReviewFile(file, scheduleGenerate))
      server.watcher.on('unlinkDir', (file) => watchReviewFile(file, scheduleGenerate))
      server.middlewares.use('/api/comments/status', (request, response, next) => {
        if (request.method !== 'PATCH') {
          next()
          return
        }

        void handleStatusPatch(request, response, reviewsDir)
      })
      scheduleGenerate()
    },
  }
}

async function getReviewFolders(reviewsDir: string) {
  const entries = await readdir(reviewsDir, { withFileTypes: true })
  const folders: string[] = []

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) {
      continue
    }

    const markdownPath = path.join(reviewsDir, entry.name, 'index.md')

    if (existsSync(markdownPath)) {
      folders.push(entry.name)
    }
  }

  return folders.sort((a, b) => a.localeCompare(b))
}

async function getCommentFiles(folderDir: string) {
  const entries = await readdir(folderDir, { withFileTypes: true })
  const files: string[] = []

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('comment.json')) {
      continue
    }

    files.push(entry.name)
  }

  return files.sort((a, b) => a.localeCompare(b))
}

async function writeJson(filePath: string, value: unknown) {
  const previous = existsSync(filePath) ? await stat(filePath) : null
  const content = `${JSON.stringify(value, null, 2)}\n`

  await writeFile(filePath, content)

  if (previous) {
    return
  }
}

function watchReviewFile(file: string, onChange: () => void) {
  if (!file.includes(`${path.sep}public${path.sep}reviews${path.sep}`)) {
    return
  }

  if (path.basename(file) === 'index.json') {
    return
  }

  onChange()
}

function formatError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

async function handleStatusPatch(
  request: IncomingMessage,
  response: ServerResponse,
  reviewsDir: string,
) {
  try {
    const payload = JSON.parse(await readRequestBody(request)) as unknown

    if (!isRecord(payload)) {
      sendJson(response, 400, { error: 'Expected JSON object.' })
      return
    }

    const reviewId = getString(payload.reviewId)
    const commentFile = getString(payload.commentFile)
    const status = getString(payload.status)

    if (!reviewId || !isSafePathPart(reviewId)) {
      sendJson(response, 400, { error: 'Invalid reviewId.' })
      return
    }

    if (!commentFile || !isSafePathPart(commentFile) || !commentFile.endsWith('comment.json')) {
      sendJson(response, 400, { error: 'Invalid commentFile.' })
      return
    }

    if (!status || !COMMENT_STATUSES.has(status)) {
      sendJson(response, 400, { error: 'Invalid status.' })
      return
    }

    const filePath = path.join(reviewsDir, reviewId, commentFile)
    const commentJson = JSON.parse(await readFile(filePath, 'utf8')) as unknown
    const updated = updateCommentStatusPayload(commentJson, status)

    await writeFile(filePath, `${JSON.stringify(updated, null, 2)}\n`)
    sendJson(response, 200, { ok: true })
  } catch (error) {
    sendJson(response, 500, { error: formatError(error) })
  }
}

function updateCommentStatusPayload(payload: unknown, status: string) {
  if (isRecord(payload) && isRecord(payload.comment)) {
    return {
      ...payload,
      comment: {
        ...payload.comment,
        status,
      },
    }
  }

  if (isRecord(payload)) {
    return {
      ...payload,
      status,
    }
  }

  throw new Error('Comment file must contain an object.')
}

function readRequestBody(request: IncomingMessage) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []

    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function sendJson(response: ServerResponse, statusCode: number, payload: unknown) {
  response.statusCode = statusCode
  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify(payload))
}

function getString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSafePathPart(value: string) {
  return value.length > 0 && value !== '.' && value !== '..' && !/[\\/]/.test(value)
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [reviewIndexPlugin(), react()],
})
