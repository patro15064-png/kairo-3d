interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
}

const ADAPTION_UPSTREAM_URL = 'https://api.prod.adaptionlabs.ai/api/v1/responses';

// The relay forwards to a paid upstream, so keep it same-origin, bounded, and rate limited.
// Module scope persists per isolate, which throttles a single hot isolate.
const MAX_RELAY_BODY_BYTES = 128 * 1024;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const RATE_LIMIT_MAX_TRACKED_CALLERS = 512;

const relayHits = new Map<string, { count: number; resetAt: number }>();

function takeRelayToken(callerId: string, now: number): boolean {
  const entry = relayHits.get(callerId);
  if (!entry || now >= entry.resetAt) {
    if (relayHits.size >= RATE_LIMIT_MAX_TRACKED_CALLERS) {
      for (const [key, value] of relayHits) {
        if (now >= value.resetAt) relayHits.delete(key);
      }
      if (relayHits.size >= RATE_LIMIT_MAX_TRACKED_CALLERS) relayHits.clear();
    }
    relayHits.set(callerId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX_REQUESTS) return false;
  entry.count += 1;
  return true;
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

    return env.ASSETS.fetch(request);
  },
};
