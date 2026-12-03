import { HttpError } from '../lib/errors.mjs';
import { MODEL } from '../lib/groq.mjs';

const MAX_FILES = 20;
const MAX_LINES_PER_FILE = 50;
const SYSTEM_PROMPT = `You are a code analysis engine. Analyse the given source files and return ONLY valid JSON with this exact shape:
{
  "nodes": [
    { "id": "unique_id", "label": "name", "type": "file|function|class|import", "file": "path", "description": "one sentence" }
  ],
  "edges": [
    { "source": "id", "target": "id", "type": "contains|calls|imports|extends" }
  ],
  "summary": "2-3 sentences about what this codebase does"
}
Rules: one node per file (type=file); extract key functions/classes/imports; max 60 nodes total; edge source/target must exist; return ONLY the JSON object, no markdown, no explanation, no thinking.`;

export function validateFiles(files) {
  if (!Array.isArray(files) || files.length === 0 || files.some((file) =>
    !file || typeof file.path !== 'string' || typeof file.content !== 'string')) {
    throw new HttpError(400, 'files must contain source files with a path and content.');
  }
}

export async function analyzeRepository({ files, owner, repo }, groq) {
  // Truncation bounds cost and latency. This is an AI-generated overview of
  // selected source files rather than a complete static analysis.
  const codeBlock = files.slice(0, MAX_FILES).map(({ path, content }) =>
    `// FILE: ${path}\n${content.split('\n').slice(0, MAX_LINES_PER_FILE).join('\n')}`
  ).join('\n\n');

  const completion = await groq.chat.completions.create({
    model: MODEL,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `Repo: ${owner ?? ''}/${repo ?? ''}\n\n${codeBlock}` },
    ],
    temperature: 0.1,
    max_tokens: 2000,
    response_format: { type: 'json_object' },
  });

  const raw = completion.choices[0]?.message?.content ?? '';
  const cleaned = raw
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '')
    .replace(/```(?:json)?/g, '').trim();
  let graph;
  try {
    graph = JSON.parse(cleaned);
  } catch {
    throw new HttpError(502, 'Model returned malformed JSON. Try a smaller repo.');
  }

  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) ||
      typeof graph.summary !== 'string' || graph.nodes.some((node) =>
        !node || typeof node.id !== 'string' || !node.id ||
        typeof node.label !== 'string' ||
        !['file', 'function', 'class', 'import'].includes(node.type))) {
    throw new HttpError(502, 'Unexpected graph response from model. Please try again.');
  }
  const ids = new Set(graph.nodes.map((node) => node.id));
  if (ids.size !== graph.nodes.length) {
    throw new HttpError(502, 'Model returned duplicate graph nodes. Please try again.');
  }
  // Cytoscape cannot render an edge whose endpoint is missing. LLM output is
  // untrusted, so discard those relationships before sending it to React.
  graph.edges = graph.edges.filter((edge) => edge && ids.has(edge.source) && ids.has(edge.target));
  return graph;
}
