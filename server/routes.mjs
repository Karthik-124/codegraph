import { Router } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fetchRepository } from './services/repository.mjs';
import { analyzeRepository, validateFiles } from './services/analysis.mjs';
import { createChatStream, validateMessages, visibleChatChunks } from './services/chat.mjs';

export function createApiRouter({ fetchImpl, getGroqClient }) {
  const router = Router();
  router.get('/health', (_request, response) => response.json({ status: 'ok' }));

  router.post('/fetch-repo', async (request, response) => {
    response.json(await fetchRepository(request.body?.repoUrl, fetchImpl));
  });

  router.post('/analyze', async (request, response) => {
    validateFiles(request.body?.files);
    response.json(await analyzeRepository(request.body, getGroqClient()));
  });

  router.post('/chat', async (request, response, next) => {
    validateMessages(request.body?.messages);
    const abort = new AbortController();
    // Disconnecting the browser should stop generating (and paying for) tokens.
    const onClose = () => abort.abort();
    response.on('close', onClose);
    try {
      // Wait for Groq to accept the request before sending 200 headers, so setup
      // failures can still use the same JSON error format as other endpoints.
      const stream = await createChatStream(request.body, getGroqClient(), abort.signal);
      response.set({
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      });
      response.flushHeaders();
      // pipeline handles backpressure so slow clients cannot grow an unbounded
      // response buffer. A mid-stream failure terminates the response.
      await pipeline(Readable.from(visibleChatChunks(stream)), response);
    } catch (error) {
      if (!abort.signal.aborted) next(error);
    } finally {
      response.off('close', onClose);
      abort.abort();
    }
  });

  router.use((_request, response) => response.status(404).json({ error: 'API endpoint not found.' }));
  return router;
}
