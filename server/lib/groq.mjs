import Groq from 'groq-sdk';
import { HttpError } from './errors.mjs';

let client;

// Delay SDK creation until an AI endpoint is called. The home page and health
// check still work when a deployment has not received its API key yet.
export function getGroqClient() {
  if (!process.env.GROQ_API_KEY) {
    throw new HttpError(503, 'AI is not configured. Set GROQ_API_KEY on the server.');
  }
  client ??= new Groq({ apiKey: process.env.GROQ_API_KEY, timeout: 60_000, maxRetries: 1 });
  return client;
}

export const MODEL = 'openai/gpt-oss-120b';
