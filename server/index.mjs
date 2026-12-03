import { createApp } from './app.mjs';

// Render assigns PORT and requires binding to 0.0.0.0. During development Vite
// proxies /api requests to this process on port 3001.
const port = Number(process.env.PORT || 3001);
const server = createApp().listen(port, '0.0.0.0', () => {
  console.log(`CodeGraph listening on port ${port}`);
});

// Allow in-flight requests to finish when Render replaces a deployment.
function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
