# Markdown Feedback Preview

Read-only preview for Markdown documents with review comments stored as JSON.

## Run locally

```bash
npm install
npm run dev
```

## Validate

```bash
npm run validate
```

Checks every `*.comment.json` under `public/reviews/` for valid JSON, required fields, enum values, anchor quote presence in `index.md`, and duplicate IDs.

## Read-only Markdown

`index.md` is the reviewed document and must **never** be edited. Comments reference it via `anchor.quote` — changing the text breaks those anchors.

## Review Folder Format

```
public/reviews/<folder>/index.md
public/reviews/<folder>/01-my-comment.comment.json
```

- `index.md` — the reviewed document (immutable).
- `*comment.json` — one comment per file.

### Add a comment

Create a `*.comment.json` file in the review folder:

```json
{
  "id": "unique-id",
  "status": "open",
  "type": "issue",
  "author": "Your Name",
  "anchor": {
    "quote": "exact text from index.md",
    "occurrence": 1
  },
  "body": "Your feedback in Markdown."
}
```

Required: `id`, `anchor.quote`, `body`. Status defaults to `open`. Types: `note`, `question`, `issue`, `suggestion`, `warning`, `praise`, `todo`. Statuses: `open`, `resolved`, `ignored`.

Run `npm run validate` to check the file.

- Folder indexes are generated automatically.
- The app picks up new files within 5 seconds.
