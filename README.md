<h1 align="center">AIrtefact</h1>

<p align="center">
  <strong>Self-hosted publishing and review for the HTML pages your AI agents make</strong>
</p>

<p align="center">
  <b>English</b> · <a href="README.fr.md">Français</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/node-%E2%89%A522-brightgreen.svg" alt="Node >= 22"></a>
  <a href="docs/mcp.md"><img src="https://img.shields.io/badge/MCP-server-E2552D.svg" alt="Built-in MCP server"></a>
  <a href="https://github.com/anvilnine/artifacts"><img src="https://img.shields.io/badge/fork%20of-anvilnine%2Fartifacts-555.svg" alt="Fork of anvilnine/artifacts"></a>
</p>

<p align="center">
  <img src="docs/images/airtefact-viewer.jpg" alt="AIrtefact: the artifact list on the left, an artifact in the middle with two pinned comments, the comment threads on the right" width="900"><br>
  <sub>The list on the left, the artifact in the middle, pinned review comments on the right.</sub>
</p>

---

An agent writes an HTML page and publishes it with one MCP call. You open it in the dashboard,
click any element of the page and pin a note on it. The agent reads the open notes over MCP,
publishes a fixed version, replies and resolves. Everything runs in one container on your own
server, private by default.

AIrtefact works with any MCP client: Claude Code, the Claude apps (as a custom connector), Codex,
Cursor, or your own scripts over the REST API.

## A fork of anvilnine/artifacts

AIrtefact is built on [**anvilnine/artifacts**](https://github.com/anvilnine/artifacts) by
[Anvil Nine](https://anvilnine.com), a self-hosted, Claude-style artifact host released under the
MIT license. Publishing, the MCP server, scoped API keys, private links, storage backends, the CLI
and most of what is listed under [From upstream](#from-upstream) come from that project. Many
thanks to its authors.

This fork adds what a review workflow needs: comments the agent can act on, a dashboard where the
artifact is shown in place, folders and tags you can see, screen-size previews, a data store for
artifacts and a ZIP export. The changes are listed below.

## What AIrtefact adds

- **Pinned review comments.** Press **Comment**, click an element of the page, write a note. A
  numbered pin stays on that element, threads live in a side panel, and the agent reads them with
  `list_comments`, then answers with `reply_comment` and `resolve_comment`. Comments are stored
  next to the artifact and follow it when it is renamed.
- **Artifacts shown in the dashboard.** The list sits in a left panel you can resize (the width is
  remembered), and the selected artifact fills the rest of the screen. **Full page** folds the list
  away. The selection is in the URL, so a reload or a shared dashboard link opens the same artifact.
  Closing an artifact brings back a home page with a drop zone, quick actions and recent artifacts.
- **Screen sizes.** Preview an artifact at Mobile 375×812, Tablet 768×1024, Laptop 1280×800 or
  Desktop 1440×900, portrait or landscape. The page is laid out at that real size (its media
  queries apply) and scaled down to fit. Pins and comment clicks stay accurate.
- **Folders and tags.** Projects show as collapsible folders with a count. A tag bar lists every tag
  and filters the list in one click.
- **A data store for artifacts.** A private artifact's page can keep JSON documents on the server
  (collections, filters, sorting) instead of `localStorage`, so a checklist or a poll shows the same
  state on every device. One SQLite file under `/data`. Agents read it back with
  `get_artifact_data`. See [Data store](#data-store).
- **Download as .zip.** Every artifact except a redirect downloads with all its files, exactly as
  it was published.
- **Ready for Coolify and reverse proxies.** A Docker `HEALTHCHECK` that works without curl, a
  `DASHBOARD_URL` setting for the two-host setup, and a quieter interface (flat background, compact
  rows, no glow on hover).

<p align="center">
  <img src="docs/images/airtefact-mobile.jpg" alt="The same artifact previewed at Mobile size, 375 by 812" width="900"><br>
  <sub>The same artifact at Mobile size: its own responsive rules apply, the pins follow.</sub>
</p>

## From upstream

Everything [anvilnine/artifacts](https://github.com/anvilnine/artifacts) does is still here:

- **Content types:** HTML, a single React component (JSX/TSX, no build step), Markdown, BPMN 2.0
  diagrams, PDF, zipped static sites, redirects, and APK/AAB/IPA builds with an install page.
- **Publishing from anywhere:** drag and drop in the dashboard, the [CLI](docs/cli.md), the
  [REST API](docs/api.md) and the built-in [MCP server](docs/mcp.md).
- **Access control:** admin and member accounts, scoped and revocable API keys (`read`, `publish`, `full`),
  private artifacts opened through signed capability links you can rotate, password-protected
  artifacts, unguessable slugs and `noindex` everywhere.
- **Storage backends:** plain files (default), S3-compatible buckets, a git remote, Postgres or
  SQLite.
- **The rest:** expiry dates, QR codes, link previews, an optional viewer frame, branding,
  [embedding](docs/embedding.md) and CI preview deploys.

## How the review loop works

```
 agent ── publish_artifact ──▶ AIrtefact ──▶ you open it in the dashboard
   ▲                                                  │
   │                                     Comment → click an element → note
   │                                                  │
   └── list_comments → update_artifact → resolve_comment ◀┘
```

## Quick start

### Run it locally

Artifacts must be served from a host of their own (see [Security](#security)). Locally,
`app.dev.localhost` and `art.dev.localhost` both point to your machine and count as one site, which
is what the review view needs.

```bash
git clone https://github.com/GregoryBabonaux/airtefact && cd airtefact
cp .env.docker.example .env.docker   # set ARTIFACTS_API_KEY and the admin password
docker compose -f docker-compose.local.yml up -d --build
```

Open <http://app.dev.localhost:3000> and sign in with the admin account from `.env.docker`.

### Publish something

```bash
curl -s -X POST http://localhost:3000/api/artifacts \
  -H "Authorization: Bearer $ARTIFACTS_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"content": "<h1>hello</h1>", "title": "Hello", "project": "Demo", "tags": ["test"]}'
```

## Deploy

AIrtefact is one container (`Dockerfile`, port 3000) with a volume on `/data`. It needs two host
names that point to it, both subdomains of the same domain:

| Host | Example | Role |
|---|---|---|
| Dashboard | `airtefact.example.com` | `DASHBOARD_URL`: the dashboard, the API and `/mcp` |
| Artifacts | `airtefact-art.example.com` | `BASE_URL`: the published pages and their data |

| Variable | Required | Purpose |
|---|---|---|
| `ARTIFACTS_API_KEY` | yes | Bootstrap admin key (`openssl rand -hex 32`) |
| `ARTIFACTS_ADMIN_USERNAME`, `ARTIFACTS_ADMIN_PASSWORD` | recommended | Seed the admin account on first boot |
| `BASE_URL` | yes | Public origin of the artifacts host |
| `DASHBOARD_URL` | yes, with two hosts | Public origin of the dashboard host |
| `TRUST_PROXY` | behind a proxy | `xff` behind Nginx Proxy Manager or Traefik, `cloudflare` behind a Cloudflare tunnel |
| `DATA_DIR` | no | Data directory, `/data` by default |
| `ARTIFACT_DB_PATH` | no | SQLite file of the data store, `$DATA_DIR/artifact-data.sqlite` by default |

**On Coolify:** create an application from this repository with the Dockerfile build pack, expose
port 3000, add a persistent volume on `/data` and set the variables above. Either give it both
domains in Coolify, or publish a port and route both names to it from your reverse proxy (Nginx
Proxy Manager, Traefik, Caddy). Leave Coolify's own healthcheck off: the image declares one.
Details in [docs/deploy.md](docs/deploy.md).

<p align="center">
  <img src="docs/images/airtefact-home.jpg" alt="The home page: a drop zone, buttons to paste a new artifact or manage API keys, the MCP endpoint and recent artifacts" width="900"><br>
  <sub>The home page, shown when no artifact is open.</sub>
</p>

## Connect your agents

Create an API key in the dashboard (key icon), with the `publish` scope.

**Claude Code**, for all your projects:

```bash
claude mcp add --transport http airtefact https://airtefact.example.com/mcp \
  --header "Authorization: Bearer <your key>" --scope user
```

**Claude apps** (claude.ai, desktop, mobile): add a custom connector with the URL
`https://airtefact.example.com/mcp`, set authentication to **No sign-in**, and add the request
header `Authorization` with the value `Bearer <your key>`. Connectors added there also show up in
Claude Code.

**Other clients:** see [docs/mcp.md](docs/mcp.md).

### MCP tools

| Tool | What it does |
|---|---|
| `publish_artifact`, `update_artifact` | Publish a page, or replace its content |
| `list_artifacts`, `get_artifact_source` | Find artifacts (by tag or folder) and read their source |
| `set_artifact_tags`, `set_artifact_project` | File an artifact in a folder, tag it |
| `set_artifact_visibility`, `set_artifact_expiry`, `set_artifact_frame` | Access, expiry and viewer frame |
| `rename_artifact`, `disable_artifact`, `enable_artifact`, `delete_artifact` | Lifecycle |
| `list_comments`, `reply_comment`, `resolve_comment` | Read and close review comments |
| `get_artifact_data` | Read an artifact's data store |

## Data store

A private or password artifact's page can keep JSON documents on the server. Whoever can open the
artifact can read and write its data; public artifacts have none. From the page:

```js
const db = location.pathname.split('/').slice(0, 3).join('/') + '/_db';

// add a document
await fetch(db + '/tasks', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ data: { label: 'Buy bread', done: false } }),
});

// list the open ones
const { docs } = await (await fetch(db + '/tasks?where=' + encodeURIComponent('{"done":false}'))).json();

// tick one
await fetch(db + '/tasks/' + docs[0].id, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ data: { done: true } }),
});
```

Limits: 64 kB per document, 5 MB and 10,000 documents per artifact. Store one document per item so
two devices never overwrite each other. Full reference in [docs/api.md](docs/api.md).

## Documentation

| I want to... | Read |
|---|---|
| Deploy it (Docker, Coolify, reverse proxy, env vars) | [docs/deploy.md](docs/deploy.md) |
| Set up review comments and the two hosts | [docs/deploy.md#review-comments](docs/deploy.md#review-comments) |
| Use the REST API (artifacts, comments, data store, ZIP) | [docs/api.md](docs/api.md) |
| Hook up Claude Code, Codex or any agent | [docs/mcp.md](docs/mcp.md) |
| Set up login and scoped API keys | [docs/auth.md](docs/auth.md) |
| Publish from the terminal | [docs/cli.md](docs/cli.md) |
| Understand JSX/TSX rendering and zip validation | [docs/formats.md](docs/formats.md) |
| Put an artifact inside another page | [docs/embedding.md](docs/embedding.md) |
| Keep artifacts in S3, git, Postgres or SQLite | [docs/deploy.md#storage-backends](docs/deploy.md#storage-backends) |

## Development

No build step. Node 22 or later.

```bash
npm install
npm run dev          # reads .env
node --test test/*.test.js
```

The end-to-end suite is `bash .github/workflows/smoke.sh <url> <key>`.

## Security

Published HTML runs in the browser, so the model is built to contain it:

- **Two hosts.** Artifacts are served from a host that never sees the dashboard's session cookie.
  The dashboard refuses to frame an artifact served from its own origin.
- **One site.** The two hosts must be subdomains of one domain, so the cookies that open private
  artifacts and turn on the review pins work inside the dashboard's frame.
- **Scoped keys.** Every write needs an API key with the right scope; the dashboard uses its own
  HttpOnly session with a CSRF token.
- **Data store.** Only whoever can open an artifact reaches its data. Writes must be JSON and
  same-origin.
- **Shared origin.** All artifacts share one origin, so a script in one artifact could read another
  artifact you have opened. That is fine while you are the only publisher.

Full threat model in [SECURITY.md](SECURITY.md).

## Credits and license

AIrtefact is a fork of [anvilnine/artifacts](https://github.com/anvilnine/artifacts) by Anvil Nine,
released under the [MIT license](LICENSE) (© 2026 Zonily Jame). The changes in this fork are
released under the same license.

Runtime dependencies, all MIT licensed: [express](https://github.com/expressjs/express),
[marked](https://github.com/markedjs/marked), [bpmn-moddle](https://github.com/bpmn-io/bpmn-moddle),
[nanoid](https://github.com/ai/nanoid), [adm-zip](https://github.com/cthackers/adm-zip),
[zod](https://github.com/colinhacks/zod) and
[@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk). Icons from
[Tabler Icons](https://tabler.io/icons). The SQLite parts use Node's built-in `node:sqlite`.
