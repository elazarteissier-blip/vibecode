export default async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type, x-goog-api-key'
      }
    });
  }

  const url = new URL(request.url);
  const subPath = url.pathname.replace(/^\/api\/gemini/, '');
  const targetUrl = `https://generativelanguage.googleapis.com${subPath}${url.search}`;

  const headers = new Headers();
  const contentType = request.headers.get('content-type');
  if (contentType) headers.set('content-type', contentType);
  const apiKeyHeader = request.headers.get('x-goog-api-key');
  if (apiKeyHeader) headers.set('x-goog-api-key', apiKeyHeader);

  const init = {
    method: request.method,
    headers
  };

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  try {
    const upstream = await fetch(targetUrl, init);
    const responseHeaders = new Headers();
    const resType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';
    responseHeaders.set('content-type', resType);
    responseHeaders.set('cache-control', 'no-store');

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: {
          message: `Edge proxy error: ${err?.message || 'upstream fetch failed'}`
        }
      }),
      {
        status: 502,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      }
    );
  }
};
