import { HttpError } from '../lib/errors.mjs';

const ALLOWED_EXTENSIONS = new Set([
  'js', 'jsx', 'ts', 'tsx', 'py', 'java', 'go', 'c', 'cpp', 'h', 'rs', 'rb', 'php',
]);
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '__pycache__', '.next', 'coverage', 'vendor',
]);
const MAX_FILES = 25;
const MAX_FILE_BYTES = 8 * 1024;

export function parseGithubUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    const [owner, rawRepo] = url.pathname.split('/').filter(Boolean);
    const repo = rawRepo?.replace(/\.git$/, '');
    if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== 'github.com' ||
        url.username || url.password || !/^[\w.-]+$/.test(owner ?? '') ||
        !/^[\w.-]+$/.test(repo ?? '') || [owner, repo].some((part) => /^\.+$/.test(part))) {
      return null;
    }
    return { owner, repo };
  } catch {
    return null;
  }
}

export async function fetchRepository(repoUrl, fetchImpl = fetch) {
  const parsed = parseGithubUrl(repoUrl);
  if (!parsed) throw new HttpError(400, 'A valid public GitHub repository URL is required.');

  const { owner, repo } = parsed;
  const baseUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const headers = { Accept: 'application/vnd.github.v3+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  // Bound upstream waits so a failed GitHub request cannot hang the service.
  const request = (url, options = {}) => fetchImpl(url, {
    ...options, signal: AbortSignal.timeout(30_000),
  });
  const metadataResponse = await request(baseUrl, { headers });
  if (!metadataResponse.ok) {
    throw new HttpError(metadataResponse.status, metadataResponse.status === 404
      ? "Repository not found. Make sure it's public."
      : 'GitHub API error. Try again in a moment.');
  }
  const metadata = await metadataResponse.json();
  if (metadata.private) throw new HttpError(404, 'Only public repositories are supported.');

  const files = [];
  async function walkTree(treePath = '') {
    if (files.length >= MAX_FILES) return;
    const path = treePath.split('/').map(encodeURIComponent).join('/');
    const response = await request(`${baseUrl}/contents/${path}`, { headers });
    if (!response.ok) {
      throw new HttpError(response.status, 'GitHub could not read the repository files. Try again.');
    }
    const items = await response.json();
    if (!Array.isArray(items)) return;

    // Sequential traversal limits request concurrency and stops once enough
    // source files have been collected for the AI prompt.
    for (const item of items) {
      if (files.length >= MAX_FILES) break;
      if (item.type === 'dir' && !SKIP_DIRS.has(item.name)) {
        await walkTree(item.path);
      } else if (item.type === 'file' && item.download_url &&
          ALLOWED_EXTENSIONS.has(item.name.split('.').pop().toLowerCase()) &&
          item.size <= MAX_FILE_BYTES) {
        // Authentication goes only to api.github.com, never a download URL.
        const fileResponse = await request(item.download_url);
        if (!fileResponse.ok) continue;
        const content = await fileResponse.text();
        if (Buffer.byteLength(content, 'utf8') <= MAX_FILE_BYTES) {
          files.push({ path: item.path, content });
        }
      }
    }
  }
  await walkTree();

  return {
    owner, repo, description: metadata.description,
    stars: metadata.stargazers_count, language: metadata.language, files,
  };
}
