const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const ALLOWED_FILES = new Set([
  'index.html',
  'styles.css',
  'app.js',
  'manifest.json',
  'sw.js',
  'icon.svg',
  'icon-192.png',
  'icon-512.png'
]);

async function handleGeminiProxy(request, url) {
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
    const resHeaders = new Headers();
    resHeaders.set(
      'content-type',
      upstream.headers.get('content-type') || 'application/json; charset=utf-8'
    );
    resHeaders.set('cache-control', 'no-store');

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: resHeaders
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: { message: `Proxy error: ${err?.message || 'upstream failed'}` }
      }),
      {
        status: 502,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      }
    );
  }
}

Deno.serve(async (request) => {
  const url = new URL(request.url);

  if (url.pathname.startsWith('/api/gemini/')) {
    return handleGeminiProxy(request, url);
  }

  const fileName = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
  if (!ALLOWED_FILES.has(fileName)) {
    return new Response('Not Found', { status: 404 });
  }

  try {
    const fileUrl = new URL(`./${fileName}`, import.meta.url);
    const data = await Deno.readFile(fileUrl);
    const ext = fileName.slice(fileName.lastIndexOf('.'));
    const headers = new Headers({
      'content-type': MIME_TYPES[ext] || 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer'
    });

    if (fileName === 'sw.js') {
      headers.set('cache-control', 'no-cache, no-store, must-revalidate');
    } else if (fileName === 'index.html' || fileName === 'app.js' || fileName === 'styles.css') {
      headers.set('cache-control', 'no-cache');
    } else {
      headers.set('cache-control', 'public, max-age=3600');
    }

    return new Response(data, { status: 200, headers });
  } catch {
    return new Response('Not Found', { status: 404 });
  }
});
