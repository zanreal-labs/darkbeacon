/**
 * The site's Cloudflare Worker: serves the static build (dist/, the ASSETS binding) and does the two
 * things plain static files cannot:
 *
 * - /ingest/*: the PostHog proxy (scripts/analytics.ts sends to /ingest), so no third-party request
 *   leaves the page and ad blockers that block posthog.com do not skew the numbers. Static
 *   bundles go to eu-assets.i.posthog.com, everything else to eu.i.posthog.com.
 * - Response headers: content types for install.sh, the Markdown twins and llms.txt, a canonical
 *   Link on each twin, long caching for hashed and media files, and the two security headers.
 *
 * Clean URLs (/sponsor from sponsor.html) and the 404 page come from the assets settings in
 * wrangler.jsonc (html_handling, not_found_handling), not from code here.
 */

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const SITE = 'https://darkbeacon.space';

/** Where an /ingest path goes at PostHog (EU). */
export const ingestTarget = (pathname: string, search: string): string | undefined => {
  if (pathname !== '/ingest' && !pathname.startsWith('/ingest/')) return undefined;
  const rest = pathname.slice('/ingest'.length) || '/';
  const host = rest.startsWith('/static/') || rest.startsWith('/array/') ? 'eu-assets.i.posthog.com' : 'eu.i.posthog.com';
  return `https://${host}${rest}${search}`;
};

/** The headers a path gets on top of what the asset server sends (the rules vercel.json had, in order). */
export const headersFor = (pathname: string): Record<string, string> => {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  };
  if (pathname === '/install.sh') {
    headers['Content-Type'] = 'text/plain; charset=utf-8';
    headers['Cache-Control'] = 'public, max-age=300';
  } else if (pathname.startsWith('/_astro/')) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  } else if (pathname.startsWith('/media/') || pathname.startsWith('/shots/')) {
    headers['Cache-Control'] = 'public, max-age=604800';
  } else if (pathname.endsWith('.md')) {
    headers['Content-Type'] = 'text/markdown; charset=utf-8';
    headers['Access-Control-Allow-Origin'] = '*';
    const page = pathname.slice(1, -'.md'.length);
    if (page === 'index') headers.Link = `<${SITE}/>; rel="canonical"`;
    else if (/^[^/.]+$/.test(page)) headers.Link = `<${SITE}/${page}>; rel="canonical"`;
  } else if (pathname === '/llms.txt' || pathname === '/llms-full.txt') {
    headers['Content-Type'] = 'text/plain; charset=utf-8';
    headers['Access-Control-Allow-Origin'] = '*';
  }
  return headers;
};

const proxyIngest = (request: Request, target: string): Promise<Response> => {
  const headers = new Headers(request.headers);
  headers.delete('cookie');
  headers.set('host', new URL(target).host);
  // PostHog reads the visitor's address from X-Forwarded-For (geo and the cookieless hash).
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) headers.set('x-forwarded-for', ip);
  return fetch(target, {
    method: request.method,
    headers,
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
    redirect: 'manual',
  });
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const target = ingestTarget(url.pathname, url.search);
    if (target) return proxyIngest(request, target);

    const response = await env.ASSETS.fetch(request);
    // Redirects (e.g. /sponsor.html -> /sponsor) pass through untouched.
    if (response.status >= 300 && response.status < 400) return response;
    const out = new Response(response.body, response);
    for (const [name, value] of Object.entries(headersFor(url.pathname))) {
      // A 404 under /_astro/ must not be cached for a year.
      if (name === 'Cache-Control' && !response.ok) continue;
      out.headers.set(name, value);
    }
    return out;
  },
};
