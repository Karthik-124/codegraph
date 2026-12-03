// Vite proxies /api in development; Express serves React and the API from the
// same origin in production. Neither environment needs a public API key.
export async function postApi(endpoint, body, signal) {
  const response = await fetch(`/api/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error || `Request failed (${response.status}). Please try again.`);
  }
  // Returning the Response supports both JSON endpoints and streamed chat.
  return response;
}
