interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
  AI: {
    run(model: string, input: unknown): Promise<unknown>;
  };
}

const ADAPTION_UPSTREAM_URL = 'https://api.prod.adaptionlabs.ai/api/v1/responses';

// Hosted fallback model for visitors who have not configured a key. Served by Cloudflare's
// own inference pool, so it needs no token from the visitor and no machine from the author.
const CLOUD_MODEL = '@cf/qwen/qwen2.5-coder-32b-instruct';
const MAX_EXTRACT_BODY_BYTES = 24 * 1024;
const MAX_EXTRACT_CHARS = 12000;

// The relay forwards to a paid upstream, so keep it same-origin, bounded, and rate limited.
// Module scope persists per isolate, which throttles a single hot isolate.
const MAX_RELAY_BODY_BYTES = 128 * 1024;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const RATE_LIMIT_MAX_TRACKED_CALLERS = 512;

// Hosted inference is metered against the account's daily neuron allowance, so it gets a
// tighter budget than the BYOK relay, which spends the caller's own quota.
const EXTRACT_RATE_LIMIT_MAX_REQUESTS = 10;

const relayHits = new Map<string, { count: number; resetAt: number }>();
const extractHits = new Map<string, { count: number; resetAt: number }>();

function takeToken(
  store: Map<string, { count: number; resetAt: number }>,
  callerId: string,
  now: number,
  maxRequests: number
): boolean {
  const entry = store.get(callerId);
  if (!entry || now >= entry.resetAt) {
    if (store.size >= RATE_LIMIT_MAX_TRACKED_CALLERS) {
      for (const [key, value] of store) {
        if (now >= value.resetAt) store.delete(key);
      }
      if (store.size >= RATE_LIMIT_MAX_TRACKED_CALLERS) store.clear();
    }
    store.set(callerId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

function takeRelayToken(callerId: string, now: number): boolean {
  return takeToken(relayHits, callerId, now, RATE_LIMIT_MAX_REQUESTS);
}

function takeExtractToken(callerId: string, now: number): boolean {
  return takeToken(extractHits, callerId, now, EXTRACT_RATE_LIMIT_MAX_REQUESTS);
}

// Workers AI returns classic text-generation payloads as { response }, but chat models come
// back in the OpenAI shape, so both have to be handled or the reply looks empty.
function extractModelText(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const payload = result as Record<string, unknown>;

  if (typeof payload.response === 'string' && payload.response.trim()) {
    return payload.response;
  }

  const choices = payload.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | null;
    const message = first?.message as Record<string, unknown> | undefined;
    if (message && typeof message.content === 'string' && message.content.trim()) {
      return message.content;
    }
  }

  return '';
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/adaption') {
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': url.origin,
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type, Authorization',
            'Access-Control-Max-Age': '86400',
          },
        });
      }

      if (request.method !== 'POST') {
        return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
      }

      const authHeader = request.headers.get('Authorization');
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return Response.json({ error: 'Missing Authorization Bearer header' }, { status: 401 });
      }

      // Reject other sites using this Worker as a free proxy to Adaption.
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin) {
        return Response.json(
          { error: 'Cross-origin relay calls are not allowed' },
          { status: 403 }
        );
      }

      const callerId = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!takeRelayToken(callerId, Date.now())) {
        return Response.json(
          { error: 'Too many relay requests. Retry shortly.' },
          { status: 429, headers: { 'Retry-After': '60' } }
        );
      }

      const declaredLength = Number(request.headers.get('Content-Length') || '0');
      if (Number.isFinite(declaredLength) && declaredLength > MAX_RELAY_BODY_BYTES) {
        return Response.json({ error: 'Relay request body too large' }, { status: 413 });
      }

      // Stateless BYOK passthrough: user's API key is never logged, stored, or persisted.
      const bodyText = await request.text();
      if (bodyText.length > MAX_RELAY_BODY_BYTES) {
        return Response.json({ error: 'Relay request body too large' }, { status: 413 });
      }
      const upstream = await fetch(ADAPTION_UPSTREAM_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': request.headers.get('User-Agent') || 'Mozilla/5.0',
          Authorization: authHeader,
        },
        body: bodyText,
      });

      return new Response(upstream.body, {
        status: upstream.status,
        headers: {
          'Content-Type': upstream.headers.get('Content-Type') || 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (url.pathname === '/api/extract') {
      if (request.method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': url.origin,
            'Access-Control-Allow-Methods': 'POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Access-Control-Max-Age': '86400',
          },
        });
      }

      if (request.method !== 'POST') {
        return Response.json({ error: 'Method Not Allowed' }, { status: 405 });
      }

      // Same-origin only, so the hosted model cannot be farmed as a free LLM endpoint.
      const origin = request.headers.get('Origin');
      if (origin && origin !== url.origin) {
        return Response.json(
          { error: 'Cross-origin extraction is not allowed' },
          { status: 403 }
        );
      }

      const callerId = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!takeExtractToken(callerId, Date.now())) {
        return Response.json(
          { error: 'Too many hosted extractions. Retry shortly.' },
          { status: 429, headers: { 'Retry-After': '60' } }
        );
      }

      const bodyText = await request.text();
      if (bodyText.length > MAX_EXTRACT_BODY_BYTES) {
        return Response.json({ error: 'Extraction request body too large' }, { status: 413 });
      }

      let messages: Array<{ role: string; content: string }>;
      try {
        const parsed = JSON.parse(bodyText) as { messages?: unknown };
        if (!Array.isArray(parsed.messages)) throw new Error('messages must be an array');
        messages = parsed.messages.slice(0, 3).map((entry: unknown) => {
          const item = entry as Record<string, unknown>;
          const role = String(item.role ?? '');
          if (role !== 'system' && role !== 'user' && role !== 'assistant') {
            throw new Error('Unsupported role');
          }
          return { role, content: String(item.content ?? '') };
        });
      } catch {
        return Response.json({ error: 'Invalid extraction payload' }, { status: 400 });
      }

      const totalChars = messages.reduce((sum, message) => sum + message.content.length, 0);
      if (totalChars === 0 || totalChars > MAX_EXTRACT_CHARS) {
        return Response.json(
          { error: `Extraction input must be 1-${MAX_EXTRACT_CHARS} characters` },
          { status: 413 }
        );
      }

      try {
        const result = (await env.AI.run(CLOUD_MODEL, {
          messages,
          temperature: 0.1,
          max_tokens: 1800,
        })) as { response?: string } | null;
        const text = extractModelText(result);
        if (!text.trim()) {
          return Response.json({ error: 'Hosted model returned no text' }, { status: 502 });
        }
        return Response.json({ text, model: CLOUD_MODEL });
      } catch {
        return Response.json({ error: 'Hosted model unavailable' }, { status: 502 });
      }
    }

    return env.ASSETS.fetch(request);
  },
};
