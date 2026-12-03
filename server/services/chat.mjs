import { HttpError } from '../lib/errors.mjs';
import { MODEL } from '../lib/groq.mjs';
import { createReasoningFilter } from '../lib/reasoning-filter.mjs';

export function validateMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.some((message) =>
    !message || !['user', 'assistant'].includes(message.role) ||
    typeof message.content !== 'string' || !message.content.trim())) {
    throw new HttpError(400, 'messages must contain user or assistant messages with content.');
  }
}

export async function createChatStream({ messages, graphSummary, selectedNode, fileContents }, groq, signal) {
  const context = [
    'You are an expert code assistant helping a developer understand a GitHub codebase.',
    'Be concise, technical, and refer to specific files/functions when relevant.',
  ];
  if (graphSummary) context.push(`\nCodebase summary:\n${graphSummary}`);
  if (selectedNode) {
    context.push(`\nSelected graph node:\n- Label: ${selectedNode.label}\n- Type: ${selectedNode.type}\n- File: ${selectedNode.file}\n- Description: ${selectedNode.description}`);
  }
  if (fileContents) context.push(`\nRelevant code snippets:\n${fileContents}`);

  return groq.chat.completions.create({
    model: MODEL,
    messages: [{ role: 'system', content: context.join('\n') }, ...messages],
    temperature: 0.4,
    max_tokens: 1024,
    stream: true,
  }, { signal });
}

export async function* visibleChatChunks(stream) {
  const filter = createReasoningFilter();
  for await (const chunk of stream) {
    const text = filter.write(chunk.choices[0]?.delta?.content ?? '');
    if (text) yield text;
  }
  const tail = filter.end();
  if (tail) yield tail;
}
