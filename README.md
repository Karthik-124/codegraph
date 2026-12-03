# CodeGraph — Visual Codebase Explorer

Paste a public GitHub repository URL, explore an interactive graph of selected
source files, and ask questions about the code with streamed AI responses.

**[Live demo on Render](https://codegraph-e3ae.onrender.com)**

## Stack

- **React 19** handles the UI, state, and component lifecycle.
- **React Router** handles `/` and `/graph?repo=...` in the browser.
- **Vite** runs the frontend development server and builds static assets.
- **Express 5** provides the API and serves the production React build.
- **Cytoscape.js** renders the graph, search highlights, and PNG exports.
- **Groq** runs `openai/gpt-oss-120b` for graph generation and streaming chat.
- **GitHub Contents API** supplies repository metadata and source files.

## Run locally

Use Node.js 24 (`.nvmrc` and `package.json` declare the supported major version).

```bash
nvm use
npm ci
cp .env.example .env.local
```

Set `GROQ_API_KEY` in `.env.local`. `GITHUB_TOKEN` is optional and increases the
GitHub API allowance. Keep both on the server; never use a `VITE_` prefix for secrets.

```bash
npm run dev
```

Open **http://localhost:5173**. This command starts Vite on port 5173 and Express
on port 3001. Vite proxies `/api` to Express, so frontend requests stay relative.
Leave `PORT` at 3001 for this development setup.

To run the production setup locally:

```bash
npm run build
npm start
```

Open **http://localhost:3001**. Express now serves both `dist/` and `/api`.

## Request flow

```text
React form → /graph?repo=...
  → POST /api/fetch-repo → GitHub → source files and metadata
  → POST /api/analyze   → Groq   → graph JSON
  → Cytoscape renders nodes and edges
  → POST /api/chat      → Groq   → streamed text in the chat panel
```

Selecting a file opens its source. Selecting any node supplies additional chat
context. Search highlights nodes; PNG export downloads the graph at 2× resolution.

## Project structure

```text
src/
  main.jsx                 # React root and browser routing provider
  App.jsx                  # Routes and lazy-loaded graph page
  pages/                   # Landing page and repository analysis pipeline
  components/              # Graph, source viewer, chat, canvas, node details
  lib/api.js               # Shared POST helper and HTTP error handling
  styles/globals.css       # Shared styling and design tokens
server/
  index.mjs                # Local/Render listener and graceful shutdown
  app.mjs                  # Express middleware, API, static files, errors
  routes.mjs               # HTTP routes and streamed response handling
  services/                # GitHub fetching, AI analysis, AI chat context
  lib/                     # Groq client, HTTP errors, reasoning tag filter
api/index.js               # Vercel adapter for the same Express API
tests/                     # HTTP regression and streaming tests
render.yaml                # Render service configuration
vercel.json                # Vite build, API rewrites, and /graph deep links
```

## API

| Method | Endpoint | Input | Output |
| --- | --- | --- | --- |
| GET | `/api/health` | None | `{ "status": "ok" }` |
| POST | `/api/fetch-repo` | `{ repoUrl }` | Metadata and `{ path, content }` files |
| POST | `/api/analyze` | `{ files, owner, repo }` | `{ nodes, edges, summary }` |
| POST | `/api/chat` | `{ messages, graphSummary, selectedNode, fileContents }` | Streamed UTF-8 text |

Failed requests return a JSON `{ error }` response with an appropriate HTTP status.
A failure after a chat stream has started ends the stream; the browser reports
that the response could not finish.

## Checks

```bash
npm run lint -- --max-warnings 0
npm test
npm run build
```

GitHub Actions runs these checks on pushes and pull requests. Tests use fake
GitHub and Groq responses, so they need no API keys or paid requests.

## Deploy on Render

The checked-in `render.yaml` describes one **free Node web service** in Singapore:

- Build: `npm ci --include=dev && npm run build`
- Start: `npm start`
- Health check: `/api/health`
- Environment: `NODE_VERSION=24.14.0`, `NODE_ENV=production`, `GROQ_API_KEY`, optional `GITHUB_TOKEN`

Connect this repository as a Blueprint, or use the same settings for a Web Service.
Render supplies `PORT`; Express binds to `0.0.0.0`. A static-only deployment cannot
run the API. Free services can sleep when idle, so the first request may take longer.

## Existing Vercel deployment

`vercel.json` switches the project to the Vite preset and `dist` output. The
`api/index.js` function runs the same Express API, while Vercel serves static assets.
The `/graph` rewrite supports direct links and refreshes. Keep the existing
`GROQ_API_KEY` and optional `GITHUB_TOKEN` in Vercel's server environment variables.

## Limits

- Public repositories only.
- Fetches up to **25 source files**, at most **8 KB per file**.
- Analysis includes the first **20 fetched files** and **50 lines per file**.
- Chat includes the graph summary and up to **60 lines of the selected file**.
- AI-generated relationships and answers can be incomplete or incorrect. This
  project does not use an AST parser or guarantee exhaustive call relationships.
- Large repositories, provider rate limits, and model availability affect results.
- There is no persistent database: graph data and chat history live in React state.
- Public AI endpoints currently have no per-user quota or authentication layer.
  Those are useful next steps before supporting substantial public traffic.

Built by **Polishetty Karthik** — [GitHub](https://github.com/Karthik-124).
