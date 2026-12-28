/**
 * The one thing a web page can't do for itself: read the global tree-height files, which only
 * allow direct requests. This passes small pieces of them through. It keeps no logs.
 * Everything else on the site is a plain file and never reaches this code.
 */
const FILES = 'https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3/chm/';
/** The app reads about 64 KB at a time. The files run to hundreds of megabytes, so nobody gets a whole one. */
const MOST = 8 * 1024 * 1024;
const KEEP = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];

const refuse = (status: number, message: string) => new Response(message, { status });

export async function handle(request: Request, get: typeof fetch = fetch): Promise<Response> {
  const tile = /^\/canopy\/([0-3]{10})\.tif$/.exec(new URL(request.url).pathname)?.[1];
  if (!tile) return refuse(404, 'Not found');
  if (request.method !== 'GET') return refuse(405, 'Only GET is allowed');
  const range = request.headers.get('range') ?? '';
  const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(range) ?? [];
  if (!to || +to < +from || +to - +from >= MOST) return refuse(416, 'Ask for a small part of the file');

  const res = await get(`${FILES}${tile}.tif`, { headers: { range } });
  // Open sea has no file, and the store answers 403 or 404 for those.
  if (res.status !== 206) {
    await res.body?.cancel();
    return refuse(res.status === 403 || res.status === 404 ? 404 : 502, 'No tree heights here');
  }
  const headers = new Headers({ 'cache-control': 'public, max-age=604800' });
  for (const k of KEEP) { const v = res.headers.get(k); if (v) headers.set(k, v); }
  return new Response(res.body, { status: 206, headers });
}

export default { fetch: (request: Request) => handle(request) };
