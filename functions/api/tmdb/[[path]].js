const TMDB_API = 'https://api.themoviedb.org/3';
const ALLOWED_QUERY_PARAMS = new Set(['language', 'query', 'include_adult', 'page', 'append_to_response', 'watch_region', 'with_watch_providers', 'sort_by']);

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'x-cabeflix-proxy': '1',
      ...extraHeaders,
    },
  });
}

function allowedEndpoint(segments) {
  if (segments.length === 1 && segments[0] === 'configuration') return true;
  if (segments.length === 3 && segments[0] === 'trending'
      && ['movie', 'tv', 'all'].includes(segments[1]) && ['day', 'week'].includes(segments[2])) return true;
  if (segments.length === 3 && ['movie', 'tv'].includes(segments[0])
      && segments[1] === 'watch' && segments[2] === 'providers') return true;
  if (segments.length === 2 && segments[0] === 'watch' && segments[1] === 'providers') return true;
  if (segments.length === 2 && segments[0] === 'discover' && ['movie', 'tv'].includes(segments[1])) return true;
  if (segments.length === 2 && segments[0] === 'search' && segments[1] === 'multi') return true;
  if (segments.length === 3 && segments[0] === 'genre'
      && ['movie', 'tv'].includes(segments[1]) && segments[2] === 'list') return true;
  if (segments.length === 2 && ['movie', 'tv'].includes(segments[0]) && /^\d+$/.test(segments[1])) return true;
  return segments.length === 3 && ['movie', 'tv'].includes(segments[0])
    && /^\d+$/.test(segments[1]) && segments[2] === 'recommendations';
}

function publicEndpoint(segments) {
  if (segments.length === 3 && segments[0] === 'trending'
      && ['movie', 'tv', 'all'].includes(segments[1]) && ['day', 'week'].includes(segments[2])) return true;
  if (segments.length === 3 && ['movie', 'tv'].includes(segments[0])
      && segments[1] === 'watch' && segments[2] === 'providers') return true;
  if (segments.length === 2 && segments[0] === 'discover' && ['movie', 'tv'].includes(segments[1])) return true;
  return false;
}

async function isSignedIn(request, env) {
  const authorization = request.headers.get('Authorization') || '';
  if (!authorization.startsWith('Bearer ') || authorization.length > 4096) return false;
  const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, '')}/auth/v1/user`, {
    headers: {
      apikey: env.SUPABASE_PUBLISHABLE_KEY,
      Authorization: authorization,
    },
  });
  return response.ok;
}

export async function onRequest(context) {
  const { request, env, params } = context;
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET' });

  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'origin_not_allowed' }, 403);
  if (!env.TMDB_ACCESS_TOKEN || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    return json({ error: 'proxy_not_configured' }, 503);
  }

  const rawSegments = Array.isArray(params.path) ? params.path : [params.path].filter(Boolean);
  const segments = rawSegments.map(value => String(value));
  if (segments.some(value => !/^[a-zA-Z0-9_-]+$/.test(value)) || !allowedEndpoint(segments)) {
    return json({ error: 'endpoint_not_allowed' }, 404);
  }

  try {
    if (!publicEndpoint(segments) && !await isSignedIn(request, env)) return json({ error: 'sign_in_required' }, 401);
  } catch {
    return json({ error: 'auth_service_unavailable' }, 502);
  }

  const incoming = new URL(request.url);
  const upstream = new URL(`${TMDB_API}/${segments.join('/')}`);
  for (const [key, value] of incoming.searchParams) {
    if (ALLOWED_QUERY_PARAMS.has(key)) upstream.searchParams.append(key, value);
  }
  if (!upstream.searchParams.has('language')) upstream.searchParams.set('language', 'es-CL');

  try {
    const response = await fetch(upstream, {
      headers: {
        accept: 'application/json',
        Authorization: `Bearer ${env.TMDB_ACCESS_TOKEN}`,
      },
    });
    return new Response(response.body, {
      status: response.status,
      headers: {
        'content-type': response.headers.get('content-type') || 'application/json; charset=utf-8',
        'cache-control': publicEndpoint(segments) ? 'public, max-age=300, s-maxage=900' : 'private, no-store',
        'x-content-type-options': 'nosniff',
        'x-cabeflix-proxy': '1',
      },
    });
  } catch {
    return json({ error: 'tmdb_unavailable' }, 502);
  }
}
