import { createApp } from '../server/app.mjs';

// Vercel invokes this exported handler without opening a listening port.
// Static frontend files are served by its CDN; API behavior stays identical
// to the long-running Express process used locally and on Render.
export default createApp({ serveClient: false });
