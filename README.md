# Markdown Feedback Preview

Readonly preview tool for review folders.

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

1. Create a `*.comment.json` file in the review folder.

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

2. Folder indexes are auto-generated — do not edit manually.
3. The app picks up new files within 5 seconds.
4. Run `npm run validate` to verify.
