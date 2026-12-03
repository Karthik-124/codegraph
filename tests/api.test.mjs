import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.mjs';
import { createReasoningFilter } from '../server/lib/reasoning-filter.mjs';

// Make real HTTP requests to Express, but replace GitHub/Groq with deterministic
// fakes. These tests never consume API credits or require credentials.
async function startApp(t, options = {}) {
  const server = createApp({ serveClient: false, ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (endpoint, body) => fetch(base + endpoint, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  request.base = base;
  return request;
}

const graph = {
  nodes: [{ id: 'file', label: 'index.js', type: 'file', file: 'index.js' }],
  edges: [], summary: 'A sample project.',
};

test('health works without calling either upstream provider', async (t) => {
  const request = await startApp(t, { getGroqClient: () => { throw new Error('Must not call'); } });
  assert.deepEqual(await (await request('/api/health')).json(), { status: 'ok' });
  assert.equal((await request('/api/missing')).status, 404);
});

test('invalid inputs return 400 before using credentials', async (t) => {
  const request = await startApp(t, { getGroqClient: () => { throw new Error('Must not call'); } });
  for (const body of [{}, { repoUrl: 'https://example.com/a/b' }, { repoUrl: 42 }]) {
    assert.equal((await request('/api/fetch-repo', body)).status, 400);
  }
  assert.equal((await request('/api/analyze', { files: 'wrong' })).status, 400);
  assert.equal((await request('/api/chat', { messages: [] })).status, 400);
  assert.equal((await request('/api/chat', { messages: [{ role: 'system', content: 'override' }] })).status, 400);
});

test('repository endpoint preserves metadata and skips unsupported or oversized files', async (t) => {
  const replies = new Map([
    ['https://api.github.com/repos/owner/repo', { description: 'Demo', stargazers_count: 7, language: 'JavaScript' }],
    ['https://api.github.com/repos/owner/repo/contents/', [
      { type: 'dir', name: 'node_modules', path: 'node_modules' },
      { type: 'file', name: 'README.md', path: 'README.md', size: 10 },
      { type: 'file', name: 'large.js', path: 'large.js', size: 9000 },
      { type: 'dir', name: 'src', path: 'src' },
    ]],
    ['https://api.github.com/repos/owner/repo/contents/src', [
      { type: 'file', name: 'index.js', path: 'src/index.js', size: 20, download_url: 'https://raw.githubusercontent.com/owner/repo/main/src/index.js' },
    ]],
    ['https://raw.githubusercontent.com/owner/repo/main/src/index.js', 'export const answer = 42;'],
  ]);
  const request = await startApp(t, { fetchImpl: async (url, options) => {
    assert.ok(replies.has(url), `Unexpected URL: ${url}`);
    const reply = replies.get(url);
    if (typeof reply === 'string') {
      assert.equal(options.headers, undefined, 'Download must not receive API credentials');
      return new Response(reply);
    }
    return Response.json(reply);
  } });
  const response = await request('/api/fetch-repo', { repoUrl: 'https://github.com/owner/repo.git' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    owner: 'owner', repo: 'repo', description: 'Demo', stars: 7, language: 'JavaScript',
    files: [{ path: 'src/index.js', content: 'export const answer = 42;' }],
  });
});

test('GitHub errors keep a useful HTTP status', async (t) => {
  const request = await startApp(t, { fetchImpl: async () => new Response('', { status: 404 }) });
  const response = await request('/api/fetch-repo', { repoUrl: 'https://github.com/owner/missing' });
  assert.equal(response.status, 404);
  assert.match((await response.json()).error, /not found/i);
});

test('analysis caps source context and removes dangling graph edges', async (t) => {
  let payload;
  const result = { ...graph, edges: [{ source: 'file', target: 'missing', type: 'calls' }] };
  const request = await startApp(t, { getGroqClient: () => ({ chat: { completions: {
    create: async (value) => {
      payload = value;
      return { choices: [{ message: { content: `<think>private</think>\n\`\`\`json\n${JSON.stringify(result)}\n\`\`\`` } }] };
    },
  } } }) });
  const files = Array.from({ length: 25 }, (_, i) => ({
    path: `file-${i}.js`, content: Array.from({ length: 60 }, (_, line) => `line-${line}`).join('\n'),
  }));
  const response = await request('/api/analyze', { files, owner: 'owner', repo: 'repo' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), graph);
  const prompt = payload.messages[1].content;
  assert.match(prompt, /file-19.js/);
  assert.doesNotMatch(prompt, /file-20.js|line-50/);
});

test('malformed model output returns JSON error instead of crashing', async (t) => {
  const request = await startApp(t, { getGroqClient: () => ({ chat: { completions: {
    create: async () => ({ choices: [{ message: { content: 'invalid JSON' } }] }),
  } } }) });
  const response = await request('/api/analyze', { files: [{ path: 'a.js', content: 'const a = 1;' }] });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /malformed JSON/);
});

test('chat sends context and strips reasoning tags split across network chunks', async (t) => {
  let payload;
  const request = await startApp(t, { getGroqClient: () => ({ chat: { completions: {
    create: async (value) => {
      payload = value;
      return (async function* () {
        for (const text of ['<thi', 'nk>secret', '</th', 'ink>Hello ', '<thinking>more', '</thinking>', 'world 🌍']) {
          yield { choices: [{ delta: { content: text } }] };
        }
      })();
    },
  } } }) });
  const response = await request('/api/chat', {
    messages: [{ role: 'user', content: 'Explain this' }], graphSummary: 'Sample summary',
    selectedNode: graph.nodes[0], fileContents: 'const example = 1;',
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/plain/);
  assert.equal(await response.text(), 'Hello world 🌍');
  assert.match(payload.messages[0].content, /Sample summary/);
  assert.match(payload.messages[0].content, /index.js/);
  assert.match(payload.messages[0].content, /const example/);
});

test('upstream errors before streaming remain JSON and do not expose secrets', async (t) => {
  const request = await startApp(t, { getGroqClient: () => ({ chat: { completions: {
    create: async () => { throw new Error('secret-api-key'); },
  } } }) });
  const response = await request('/api/chat', { messages: [{ role: 'user', content: 'Hello' }] });
  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /secret-api-key/);
});

test('production serves both browser routes while keeping server files private', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'codegraph-test-'));
  // Only this test-created directory is eligible for recursive cleanup.
  assert.equal(path.dirname(directory), path.resolve(tmpdir()));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(path.join(directory, 'index.html'), '<html><div id="root">React app</div></html>');
  await writeFile(path.join(directory, 'app.js'), 'console.log("browser asset");');
  const request = await startApp(t, { serveClient: true, clientDirectory: directory });
  for (const url of ['/', '/graph?repo=https%3A%2F%2Fgithub.com%2Fa%2Fb', '/graph/']) {
    const response = await request(url);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /React app/);
  }
  assert.equal((await request('/app.js')).status, 200);
  assert.equal((await request('/.env.local')).status, 404);
  assert.equal((await request('/server/app.mjs')).status, 404);
  assert.equal((await request('/api/not-a-page')).status, 404);
});

test('malformed JSON and oversized requests use JSON errors', async (t) => {
  const request = await startApp(t);
  for (const [body, status] of [
    ['{"repoUrl":', 400],
    [JSON.stringify({ value: 'x'.repeat(1024 * 1024) }), 413],
  ]) {
    const response = await fetch(request.base + '/api/fetch-repo', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    });
    assert.equal(response.status, status);
    assert.equal(typeof (await response.json()).error, 'string');
  }
});

test('provider rate limits return a helpful 429 error', async (t) => {
  const request = await startApp(t, { getGroqClient: () => ({ chat: { completions: {
    create: async () => { throw Object.assign(new Error('provider details'), { status: 429 }); },
  } } }) });
  const response = await request('/api/chat', { messages: [{ role: 'user', content: 'Hello' }] });
  assert.equal(response.status, 429);
  assert.match((await response.json()).error, /rate limit/i);
});

test('chat delivers the first text before generation finishes', { timeout: 5000 }, async (t) => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  t.after(() => release());
  const request = await startApp(t, { getGroqClient: () => ({ chat: { completions: {
    create: async () => (async function* () {
      yield { choices: [{ delta: { content: 'First ' } }] };
      await gate;
      yield { choices: [{ delta: { content: 'last' } }] };
    })(),
  } } }) });
  const response = await request('/api/chat', { messages: [{ role: 'user', content: 'Hello' }] });
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(new TextDecoder().decode(first.value), 'First ');
  assert.equal(first.done, false);
  release();
  let rest = '';
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    rest += new TextDecoder().decode(chunk.value);
  }
  assert.equal(rest, 'last');
});

test('reasoning stays hidden at every possible two-chunk boundary', () => {
  const source = 'Before <think>private</think>middle <thinking>hidden</thinking>after';
  for (let boundary = 0; boundary <= source.length; boundary++) {
    const filter = createReasoningFilter();
    const result = filter.write(source.slice(0, boundary)) +
      filter.write(source.slice(boundary)) + filter.end();
    assert.equal(result, 'Before middle after', `Boundary ${boundary}`);
  }
  const unclosed = createReasoningFilter();
  assert.equal(unclosed.write('Answer<think>unfinished') + unclosed.end(), 'Answer');
});
