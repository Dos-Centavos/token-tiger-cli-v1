---
name: token-tiger-cli
description: >-
  Documents the token-tiger-cli-v1 Node.js CLI (program name token-tiger): login,
  create-user, info, check-balance, create-token, create-bulk-tokens,
  append-bulk-tokens, show-bulk-batch, show-bulk-jobs, create-collection,
  create-sharable-collection, show-collections, show-collection-tokens, and
  export-token. Covers global --json mode, POSIX exit codes, auto-thumbnails,
  token policies (maxCopies, allowResale, nsfw/explicit), credit pre-flight and
  reservation checks, stdin manifests (-m -), environment variables, session file
  at user-data/user.json, API endpoints, polling, and typical workflows. Use when
  running, explaining, or automating this CLI; debugging Token Tiger API
  integration; Tus uploads, single or bulk NFT minting, exporting tokens, credit
  checks; or when the user mentions token-tiger, Token Tiger, or this
  repository's CLI commands.
---

# Token Tiger CLI

This skill applies to the **token-tiger-cli-v1** repository: a Node.js ESM CLI using Commander, Axios, sharp, and tus-js-client. Entry point: `token-tiger-cli.js`. Runtime: **Node.js 20 or newer**.

## Prerequisites

- Install dependencies: `npm install` from the repository root.
- Optional: copy `.env.example` to `.env` and adjust values.
- Run the CLI: `node token-tiger-cli.js` plus a subcommand (see below). Use `node token-tiger-cli.js help` for built-in help.

## Global Options, JSON Output & Exit Codes

- **Global `--json` flag:** Pass `--json` before or after any subcommand (e.g., `node token-tiger-cli.js check-balance --json` or `node token-tiger-cli.js --json check-balance`).
  - Suppresses all human progress logs and ASCII tables from `stdout`.
  - Emits **exactly one** machine-readable JSON object to `stdout`:
    - Success: `{ "ok": true, "command": "<name>", "data": { ... } }`
    - Failure: `{ "ok": false, "command": "<name>", "error": { "code": "ERR_...", "message": "...", "status": null | <httpStatus>, "details": ... } }`
  - Sensitive server fields (`mnemonic`, `wif`, `password`, `emailVerificationCode`) are stripped/excluded from output.
- **POSIX exit codes:** Commands exit `0` on success and `1` on any failure, validation error (including Commander parse errors), credit deficit, policy conflict, or `show-bulk-batch --watch --timeout` expiration.
- **Standardized error codes (`src/lib/errors.js`):**
  - `ERR_VALIDATION`, `ERR_POLICY_CONFLICT`, `ERR_AUTH`, `ERR_INSUFFICIENT_CREDITS`, `ERR_FILE_NOT_FOUND`, `ERR_THUMBNAIL`, `ERR_TIMEOUT`, `ERR_API`, `ERR_NETWORK`, `ERR_UNKNOWN`.

## Environment variables

Loaded through `config/index.js` via dotenv.

| Variable | Default | Role |
|----------|---------|------|
| TOKEN_TIGER_API_BASE_URL | http://localhost:5001 | Base URL for all HTTP calls |
| TOKEN_TIGER_INBOX_GALLERY | empty | Gallery id for the optional create-token inbox step; **not used by bulk commands** |
| TOKEN_TIGER_DEFAULT_THUMBNAIL | empty | Fallback thumbnail image path for non-image assets when no explicit thumbnail is provided |
| TOKEN_TIGER_EXPLORER_URL | https://token.fullstack.cash/?tokenid= | Base URL prefix for SLP block explorer links |
| TOKEN_TIGER_TOKEN | empty | Defined in config as defaultToken; not consumed by command modules today |
| TOKEN_TIGER_LOG_LEVEL | info | Defined in config as logLevel; not consumed by command modules today |

Notes:

- `.env.example` documents `TOKEN_TIGER_INBOX_GALLERY`, `TOKEN_TIGER_DEFAULT_THUMBNAIL`, and `TOKEN_TIGER_EXPLORER_URL`.
- Bulk gallery membership is controlled by each job's `addToGallery` flag. The pearson-api worker finds the inbox gallery itself by matching `description` against `/inbox/i`; the CLI does not send a gallery id.

## Session file

- Location: `user-data/user.json` (paths resolved in `src/lib/paths.js`).
- Created or updated by **login** and **create-user**.
- Read by most commands including **info**, **check-balance**, **create-token**, **create-bulk-tokens**, **append-bulk-tokens**, **show-bulk-batch**, **show-bulk-jobs**, **create-collection**, **create-sharable-collection**, **show-collections**, **show-collection-tokens**, and **export-token**.
- Holds JWT, user record (including email and id fields), and project arrays. Treat as sensitive; `login` and `create-user` print the session JWT to stdout (and include `token` in `--json` output).

## Auto-Thumbnails (`src/lib/thumbnail-resolver.js`)

Thumbnails are optional on `create-token`, `create-bulk-tokens`, and `append-bulk-tokens`. Resolution precedence:

1. **Explicit thumbnail** (`-t / --thumbnail` or `items[].thumbnail`) — must exist on disk.
2. **Raster image auto-resize** — for `.png`, `.jpg`, `.jpeg`, `.webp`, and `.gif`, the CLI generates a temporary `512×512` PNG via `sharp` (`fit: 'inside'`, `withoutEnlargement: true`, EXIF `.rotate()`, frame 0 for animated GIFs) and deletes the temp directory in a `finally` block after upload. Corrupt images fail fast with `ERR_THUMBNAIL`.
3. **Configured fallback** — first non-empty of `--default-thumbnail`, `manifest.defaultThumbnail`, or `TOKEN_TIGER_DEFAULT_THUMBNAIL`.
4. **Bundled filetype icon** — 512×512 PNG icons in `assets/thumbnails/` (`pdf.png`, `archive.png`, `video.png`, `audio.png`, `markdown.png`, `document.png`, `default.png`).

On `--dry-run`, no temp files are created; the plan displays `[auto: 512x512 png]` or `[auto: bundled <icon>.png]`.

## Token Policies & Explicit/NSFW Guardrails (`src/lib/token-policy.js`)

- `--max-copies <n>` / `items[].maxCopies`: positive integer `>= 1` persisted to `customData.maxCopies` (omitted leaves it unset).
- `--allow-resale` / `items[].allowResale`: boolean (default `false`) persisted to `customData.allowResale`.
- `--nsfw` / `--explicit` / `items[].nsfw` / `items[].explicit`: marks `customData.nsfw: true`. Conflicting boolean `nsfw` vs `explicit` on the same item fails with `ERR_VALIDATION`.
- **Hard guardrail (`ERR_POLICY_CONFLICT`):**
  - Explicit/NSFW tokens **cannot** be combined with `--public` / `public: true` / `metadata.isPubliclyAvailable: true` or with `--gallery` / `addToGallery: true`.
  - On `create-token`, explicit/NSFW content always skips the inbox gallery even when `TOKEN_TIGER_INBOX_GALLERY` is set.
  - On `append-bulk-tokens`, explicit/NSFW items are rejected with `ERR_POLICY_CONFLICT` because appended rows inherit metadata/gallery settings from the batch's oldest row.

## Commands

Invocation pattern: `node token-tiger-cli.js SUBCOMMAND [options] [--json]`

### login

- POST to `{base}/auth` with email and password.
- Required flags: `-e` or `--email`, `-p` or `--password`.
- Persists session to `user-data/user.json`.
- `--json` data: `{ email, userId, token }`.

### create-user

- POST to `{base}/users` with nested user email and password.
- Same required flags as login.
- Same session persistence pattern as login.
- `--json` data: `{ email, userId, token }`.

### info

- No network calls; reads local session and config.
- Prints a small table: API base URL and login display string (email when logged in).
- `--json` data: `{ apiBaseUrl, loggedIn, email, userId }`.

### check-balance

- GET `{base}/users/{userId}` with Bearer JWT.
- Requires prior login or create-user so JWT and user id exist in session.
- Optional: `--detailed` — also calls `GET {base}/macro/payload/bulk/user/{userId}` in parallel to report in-flight bulk reservations (`reservedCredits = queuedItems + processingItems`, without double-subtracting from `availableCredits`, plus `effectiveTotalCredits = availableCredits + reservedCredits` and `activeBatches`).
- `--json` data:
  - Default: `{ availableCredits }`
  - `--detailed`: `{ availableCredits, reservedCredits, queuedItems, processingItems, effectiveTotalCredits, activeBatches }`

### create-token

- Full flow: credit pre-flight check (1 credit), resolve NFT collection, resolve/auto-generate thumbnail, collision-safe Tus upload of main asset and thumbnail to `{base}/files`, POST metadata for thumbnail then asset to `{base}/macro/metadata/`, POST `{base}/token/tokenize-payload/`, optionally POST `{base}/gallery/nft/add`.
- Required: `-n` or `--name` (title), `-f` or `--file` (main asset path).
- Optional:
  - `-t` or `--thumbnail <path>` (optional; auto-generated/resolved when omitted)
  - `--default-thumbnail <path>` (fallback thumbnail for non-image assets)
  - `-c` or `--collection <id>` (if omitted, uses last NFT collection or creates one)
  - `-u` or `--url <string>`; `-d` or `--description <string>`; `-a` or `--address <string>`
  - `-p` or `--public` (public metadata)
  - `--nsfw` / `--explicit` (marks sensitive content; cannot combine with `--public`; disables inbox gallery)
  - `--max-copies <n>` (positive integer); `--allow-resale`
  - `--skip-gallery`; `--skip-balance-check`
- `--json` data: `{ txid, collectionId, collectionLabel, payloadId, thumbnailPayloadId, thumbnailSource, policies: { maxCopies, allowResale, nsfw, public, addedToGallery } }`.

### create-bulk-tokens

- Queues a batch of up to **10** NFT jobs. The request returns immediately; minting is asynchronous on the API.
- Required: `-m` or `--manifest <path>` (JSON manifest file path, or `-` to read JSON from stdin).
- Optional:
  - `-c` or `--collection <id>` (overrides `manifest.collection`; if omitted, uses last NFT collection or creates one)
  - `-a` or `--address <string>` (default destination for items without one)
  - `--default-thumbnail <path>` (fallback thumbnail for non-image assets)
  - `--gallery` (sets `addToGallery` true for every item)
  - `--nsfw` / `--explicit` (batch default; cannot combine with `--gallery` or `public: true`)
  - `--max-copies <n>` (batch default positive integer); `--allow-resale` (batch default)
  - `--skip-balance-check` (skip pre-flight credit check)
  - `--dry-run` (validate, estimate credits & thumbnail plan without uploading or queueing)
- Flow: load session, load and validate manifest (file or stdin), enforce policy rules, pre-flight check credits (`items.length * 1`) before any uploads, resolve collection, resolve/generate thumbnails (cleaned up in `finally`), collision-safe Tus upload every asset & thumbnail to `{base}/files`, POST `{base}/macro/payload/bulk`.
- Uploaded filenames are sanitized and prefixed with `${timestamp}-${randHex}-` (`src/lib/tus-upload.js`) so concurrent uploads with identical basenames or spaces do not collide on `pearson-api/files/`.
- `--json` data:
  - Dry run: `{ dryRun: true, collectionId, collectionLabel, itemCount, estimatedCredits, availableCredits, remainingCredits, sufficientCredits, items }`
  - Live: `{ dryRun: false, batchId, collectionId, collectionLabel, itemCount, estimatedCredits, status }`

Manifest shape:

```json
{
  "collection": "64f0c2a1b2c3d4e5f6071829",
  "defaultThumbnail": "./assets/brand-fallback.png",
  "items": [
    {
      "file": "./art/one.png",
      "thumbnail": "./art/one-thumb.png",
      "title": "One",
      "address": "simpleledger:...",
      "public": false,
      "addToGallery": false,
      "url": "https://tokentiger.com",
      "description": "About this token",
      "nsfw": false,
      "explicit": false,
      "maxCopies": 10,
      "allowResale": true
    }
  ]
}
```

Manifest rules (`src/lib/bulk-manifest.js`):

- Root must be a JSON object with a non-empty `items` array of at most 10 entries.
- `collection` and `defaultThumbnail` are optional strings.
- Per item: only `file` is required (must exist on disk). `thumbnail` is optional (resolved/auto-generated if omitted; must exist if provided).
- `title` is optional; defaults to the asset's basename without extension, then `Untitled`.
- `address` (or `destAddr`) is optional and becomes `destAddr`.
- `public`, `addToGallery`, `nsfw`, `explicit`, and `allowResale` are booleans when present.
- `maxCopies` is a positive integer `>= 1` when present.
- `metadata` and `customData` are optional objects overriding generated defaults (`metadata.meta` and `customData.userData` merge shallowly).
- Unknown fields are ignored.

### append-bulk-tokens

- Appends jobs to an existing batch.
- Required: `-b` or `--batch <id>`, `-m` or `--manifest <path>` (file path or `-` for stdin).
- Optional: `--default-thumbnail <path>`, `--skip-balance-check`, `--dry-run`.
- Flow: load session, validate manifest (rejecting explicit/NSFW items with `ERR_POLICY_CONFLICT` and warning on ignored policy overrides), GET `{base}/macro/payload/bulk/{batchId}` to verify ownership and capacity (`existing + new <= 10`), pre-flight credit check, resolve/generate thumbnails (cleaned up in `finally`), collision-safe Tus uploads, POST `{base}/macro/payload/bulk/{batchId}/items`.
- Only `originalFileName`, `thumbnailFileName`, and `title` are sent. The API takes `projectId`, `metadata`, `customData`, `addToGallery`, and `destAddr` from the oldest row in the batch (`buildAppendedItem`).
- A batch is appendable while at least one row is `queued`, `processing`, or `completed`; a batch whose rows are all `failed` is rejected by the API. Failed rows still count toward the 10-item limit.
- `--json` data:
  - Dry run: `{ dryRun: true, batchId, existingCount, appendCount, totalAfterAppend, estimatedCredits, availableCredits, remainingCredits, sufficientCredits, items }`
  - Live: `{ dryRun: false, batchId, appendedCount, estimatedCredits, status }`

### show-bulk-batch

- GET `{base}/macro/payload/bulk/{batchId}` with Bearer JWT; only the batch owner can read it.
- Required: `-b` or `--batch <id>`.
- Optional: `--watch` (poll until every item is `completed` or `failed`); `--interval <seconds>` (default 15); `--timeout <seconds>` (default 0 = no timeout; exits `1` and emits `ERR_TIMEOUT` with batch snapshot in `error.details` in `--json` mode when exceeded).
- `--json` data: `{ batchId, counts: { queued, processing, completed, failed }, terminal, timedOut, items: [{ title, status, payloadId, txid, error }] }`.

### show-bulk-jobs

- GET `{base}/macro/payload/bulk/user/{userId}` with Bearer JWT.
- Optional: `--status <queued|processing|completed|failed>`, `--project <collection id>`.
- `--json` data: `{ batches: [{ batchId, projectId, queued, processing, completed, failed, itemCount }], items: [{ batchId, title, status, payloadId, txid, error }] }`.

### create-collection

- Creates a new collection owned by the logged-in user.
- Required flags: `-n` or `--name` (collection label).
- Optional flags: `-t` or `--tokens-type` (`1` for standard SLP / Type-1 NFT collections; `65` for Type-65 NFT Group + Child NFT collections).
- Requires prior login or create-user so JWT and user id exist in session.
- Updates the session file with the new project/collection id.
- `--json` data: `{ collectionId, label, tokensType }`.

### create-sharable-collection

- Creates a sharable NFT collection (a public-id based collection intended for sharing).
- Required flags: `-n` or `--name` (collection label).
- Optional flags: `--public` (collection is publicly discoverable).
- Updates the session file with sharable collection information returned by the API.
- `--json` data: `{ publicId, label, bchAddress, isPublic }` (excludes `wif`).

### show-collections

- Lists owned collections (projects) and sharable collections associated with the user.
- `--json` data: `{ collections: [{ id, label, tokensType }], sharableCollections: [{ publicId, label, bchAddress, isPublic, hidden }] }` (excludes `wif`).

### show-collection-tokens

- Lists tokens for either a collection id (24-hex Mongo ObjectId) or a sharable public id (digits).
- Required flags: `-i` or `--id <string>`.
- `--json` data: `{ kind: "collection" | "sharable", id, tokens: [{ tokenId, qty, label }] }`.

### export-token

- Exports a token from a collection (or sharable collection) to a destination address.
- Required flags:
  - `-c` or `--collection <id>` (24-hex collection id or numeric sharable public id)
  - `-t` or `--token-id <string>` (token id to send)
  - `-a` or `--address <string>` (destination `simpleledger:` or `bitcoincash:` address)
- `--json` data: `{ kind, collectionId, tokenId, address, txid }`.

## Bulk job lifecycle

| Status | Meaning |
|--------|---------|
| queued | Accepted; waiting for the API worker |
| processing | Claimed by one worker tick |
| completed | Thumbnail metadata, payload metadata, and token mint finished (and gallery add, if requested) |
| failed | An error occurred; `error` holds the message and one reserved credit is refunded |

Bulk behavior comes from pearson-api:

- Enqueue deducts 1 credit per item immediately from `user.credit.available` and writes one MongoDB document per job under a shared `batchId`.
- The worker claims one queued row per 15-second tick and mints with `skipCreditCharge` because credits were already reserved.
- `addToGallery` is resolved server-side against a gallery whose description matches `inbox`; a missing inbox gallery fails the item after minting.
- There is no cancel or retry endpoint. Failed rows are terminal and refund one credit; resubmit the file as a new job to retry.

## HTTP API surface

Commands use the configured API base URL with no trailing slash on the base path. Authentication uses `Authorization: Bearer` plus the session JWT except where noted.

| Command | Method | Path | Notes |
|---------|--------|------|-------|
| login | POST | `/auth` | JSON body: email, password. Response includes token and user. |
| create-user | POST | `/users` | JSON body: user object with email, password. |
| check-balance | GET | `/users/:userId` | Bearer JWT. Response includes `user.credit.available`. |
| check-balance (`--detailed`) | GET | `/macro/payload/bulk/user/:userId` | Bearer JWT. Computes reserved bulk credits from queued + processing counts. |
| create-collection | POST | `/projects/` | Bearer JWT. JSON body includes `projectLabel` and optionally `tokensType` (1 or 65). |
| create-sharable-collection | POST | `/users/share/nft/create` | Bearer JWT. Creates sharable collection. |
| show-collections | GET | `/projects/` | Bearer JWT. Owned collections. |
| show-collections | GET | `/users/share/nft/collections/` | Bearer JWT. Sharable collections. |
| show-collection-tokens | POST | `/token/project-tokens` | Bearer JWT. Used when id is a 24-hex collection id. |
| show-collection-tokens | GET | `/users/share/nft/tokens/:publicId` | Bearer JWT. Used when id is a sharable public id. |
| export-token | POST | `/token/export/project` | Bearer JWT. Used when collection id is a 24-hex id. |
| export-token | POST | `/token/export/sharable` | Bearer JWT. Used when collection id is a sharable public id. |
| create-token | GET | `/users/:userId` | Pre-flight credit check (skipped with `--skip-balance-check`). |
| create-token | GET | `/projects/` | Lists projects for collection resolution. |
| create-token | POST | `/projects/` | Creates NFT collection when none exist. |
| create-token | Tus | `/files` | Collision-safe resumable upload via tus-js-client. |
| create-token | POST | `/macro/metadata/` | Thumbnail metadata, then asset metadata. |
| create-token | POST | `/token/tokenize-payload/` | Mint step; includes policy fields and optional address. |
| create-token | POST | `/gallery/nft/add` | Optional; requires inbox gallery id from environment (disabled for NSFW/explicit). |
| create-bulk-tokens | GET | `/users/:userId` | Pre-flight credit check (skipped with `--skip-balance-check`). |
| create-bulk-tokens | GET | `/projects/` | Lists projects for collection resolution. |
| create-bulk-tokens | POST | `/projects/` | Creates NFT collection when none exist. |
| create-bulk-tokens | Tus | `/files` | Collision-safe upload per asset and resolved thumbnail. |
| create-bulk-tokens | POST | `/macro/payload/bulk` | Body `{ items }`. Returns `batchId`, `itemCount`, `status`. |
| append-bulk-tokens | GET | `/macro/payload/bulk/:batchId` | Owner-only; existence and capacity checks. |
| append-bulk-tokens | GET | `/users/:userId` | Pre-flight credit check (skipped with `--skip-balance-check`). |
| append-bulk-tokens | Tus | `/files` | Collision-safe upload per asset and resolved thumbnail. |
| append-bulk-tokens | POST | `/macro/payload/bulk/:batchId/items` | Body `{ items }`; only file names and title are used. |
| show-bulk-batch | GET | `/macro/payload/bulk/:batchId` | Owner-only. Body includes `batchId` and `items`. |
| show-bulk-jobs | GET | `/macro/payload/bulk/user/:userId` | JWT user only. Query: `status`, `projectId`. Returns `items` and `batches`. |

## Recommended workflows

1. New account: `create-user`, then `info` or `check-balance --detailed`.
2. Existing account: `login`, then `check-balance --detailed --json` or `create-token`.
3. Single mint with auto-thumbnail & policies: `node token-tiger-cli.js create-token -n "Art #1" -f ./art.png --max-copies 10 --allow-resale --json`.
4. Create a collection explicitly: `create-collection` (or `create-sharable-collection`), then `create-token` with `--collection`.
5. Inspect assets: `show-collections --json`, then `show-collection-tokens -i <id> --json`.
6. Send/export a token: `export-token -c <collectionId> -t <tokenId> -a <address> --json`.
7. Bulk mint from stdin: `jq -n '{ items: [{ file: "./art/a.png", maxCopies: 5, allowResale: true }] }' | node token-tiger-cli.js create-bulk-tokens -m - --dry-run --json`, then remove `--dry-run`, then `show-bulk-batch -b <batchId> --watch --json`.
8. Extend a batch: `append-bulk-tokens -b <batchId> -m ./more.json --json`, then `show-bulk-batch -b <batchId> --watch --json`.
9. Audit jobs: `show-bulk-jobs --json`, optionally filtered by `--status` or `--project`.

## Operational notes

- Run commands from the **repository root** so `user-data/` and module paths resolve correctly.
- All command failures, validation errors, policy conflicts, credit deficits, and watch timeouts exit with code `1`. Pass `--json` for structured machine parsing.
- Credit pre-flight checks run before TUS uploads by default so insufficient balance never leaves orphan files on `pearson-api/files/`. Pass `--skip-balance-check` to bypass.
- Use `--dry-run` first for bulk manifests: it validates paths, policies, thumbnail sources, and credit estimates without uploading or creating temp files.
- Bulk enqueue is fast; minting runs one item per 15-second API timer tick. Poll with `show-bulk-batch --watch`.
- `--gallery` on `create-bulk-tokens` forces gallery membership on for every item (unless explicit/NSFW, which fails with `ERR_POLICY_CONFLICT`).
- `--address` on `create-bulk-tokens` is a default; a non-empty per-item `address` in the manifest wins.
- Appended items cannot choose a different collection, metadata, customData, gallery setting, or destination; those come from the batch's oldest row.

## Troubleshooting

| Symptom | Likely cause |
|---------|----------------|
| `ERR_AUTH` / User data not found / No JWT | Run `login` or `create-user` first, or re-authenticate if JWT expired |
| `ERR_INSUFFICIENT_CREDITS` | `availableCredits < requiredCredits`; top up credits or check `check-balance --detailed` for credits held in active batches |
| `ERR_POLICY_CONFLICT` | Combined `--nsfw`/`--explicit` with `--public` or `--gallery`/`addToGallery`, or attempted to append explicit content to an existing batch |
| `ERR_THUMBNAIL` | Corrupt or unreadable image file during `sharp` auto-thumbnail generation |
| `ERR_FILE_NOT_FOUND` | Local asset, thumbnail, default thumbnail, or manifest path does not exist |
| `ERR_VALIDATION` | Missing/invalid flags, malformed JSON, empty/TTY stdin with `-m -`, invalid `--max-copies`, or >10 batch items |
| `ERR_TIMEOUT` | `show-bulk-batch --watch --timeout` elapsed before all items reached `completed`/`failed` |
| `ERR_NETWORK` | API unreachable (`ECONNREFUSED`, `ETIMEDOUT`, etc.) |
| `ERR_API` | Server rejected request (check `error.status` and `error.details`) |

## Source map

| Concern | Location |
|---------|----------|
| Command registration & exit codes | `token-tiger-cli.js` |
| Command implementations | `src/commands/` |
| Error codes & normalization | `src/lib/errors.js` |
| Human / `--json` output helper | `src/lib/output.js` |
| Auto-thumbnail resolver | `src/lib/thumbnail-resolver.js` |
| Bundled 512×512 PNG filetype icons | `assets/thumbnails/*.png` |
| Token policy validation & guardrails | `src/lib/token-policy.js` |
| Credit balance & reservation helpers | `src/lib/credit-utils.js` |
| Bulk manifest parsing & stdin support | `src/lib/bulk-manifest.js` |
| Collision-safe Tus upload helper | `src/lib/tus-upload.js` |
| Session and filesystem helpers | `src/lib/app-utils.js`, `src/lib/paths.js` |
| Configuration | `config/index.js` |
