interface Env {
  ASSETS: {
    fetch(request: Request): Promise<Response>;
  };
}

const ADAPTION_UPSTREAM_URL = 'https://api.prod.adaptionlabs.ai/api/v1/responses';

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

      // Stateless BYOK passthrough: user's API key is never logged, stored, or persisted.
      const bodyText = await request.text();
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
