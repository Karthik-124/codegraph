import dotenv from 'dotenv';

// Load local secrets without overriding variables supplied by Render or Vercel.
// These files are ignored by Git and never enter the browser bundle.
dotenv.config({ path: ['.env.local', '.env'], quiet: true });
