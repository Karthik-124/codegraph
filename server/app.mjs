import './config.mjs';
import express from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createApiRouter } from './routes.mjs';
import { getGroqClient } from './lib/groq.mjs';
import { HttpError } from './lib/errors.mjs';

export const clientDirectory = fileURLToPath(new URL('../dist/', import.meta.url));

// A factory keeps opening a network port separate from defining the app. Tests
// inject upstream clients; Vercel invokes the same app as a serverless function.
export function createApp(options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', createApiRouter({
    fetchImpl: options.fetchImpl ?? fetch,
    getGroqClient: options.getGroqClient ?? getGroqClient,
  }));

  const directory = options.clientDirectory ?? clientDirectory;
  if (options.serveClient !== false && existsSync(path.join(directory, 'index.html'))) {
    app.use(express.static(directory, { index: false }));
    // Both URLs load the SPA; React Router decides which page to render. This
    // makes refreshing a bookmarked /graph?repo=... URL work on Render.
    app.get(['/', '/graph', '/graph/'], (_request, response) => {
      response.sendFile(path.join(directory, 'index.html'));
    });
  }

  // Express 5 forwards rejected async promises to this middleware. Keep upstream
  // details and secrets out of HTTP errors. The fourth argument marks an error
  // handler even when a particular response does not need to call next().
  app.use((error, _request, response, next) => {
    if (response.headersSent) return next(error);
    if (error.type === 'entity.parse.failed') {
      return response.status(400).json({ error: 'Request body must be valid JSON.' });
    }
    if (error.type === 'entity.too.large') {
      return response.status(413).json({ error: 'Request body is too large.' });
    }
    if (error instanceof HttpError) {
      return response.status(error.status).json({ error: error.message });
    }
    const status = error.status === 429 ? 429 : 502;
    const message = status === 429
      ? 'AI rate limit reached. Wait a moment or try a smaller repository.'
      : 'An upstream service failed. Please try again in a moment.';
    console.error('[api]', error.name, 'status:', error.status ?? 'unknown');
    response.status(status).json({ error: message });
  });
  return app;
}
