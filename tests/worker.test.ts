import { expect, it } from 'vitest';
import { handle } from '../worker/index';

const TILE = 'https://site.example/canopy/0313131130.tif';
const ask = (url: string, range?: string, method = 'GET') => new Request(url, { method, headers: range ? { range } : {} });
const store = (status: number, seen: string[] = []) => (async (url: string, init: RequestInit) => {
  seen.push(`${url} ${new Headers(init.headers).get('range')}`);
  return new Response('part', { status, headers: { 'content-range': 'bytes 0-3/900', 'x-amz-request-id': 'secret', 'set-cookie': 'a=b' } });
}) as unknown as typeof fetch;

it('passes a small piece of a tree-height file through', async () => {
  const seen: string[] = [];
  const res = await handle(ask(TILE, 'bytes=0-65535'), store(206, seen));
  expect(res.status).toBe(206);
  expect(await res.text()).toBe('part');
  expect(seen).toEqual(['https://dataforgood-fb-data.s3.amazonaws.com/forests/v2/global/dinov3_global_chm_v2_ml3/chm/0313131130.tif bytes=0-65535']);
  expect(res.headers.get('content-range')).toBe('bytes 0-3/900');
  expect(res.headers.get('set-cookie')).toBeNull();
  expect(res.headers.get('x-amz-request-id')).toBeNull();
});
it('refuses anything else without contacting the store', async () => {
  const seen: string[] = [];
  const status = async (r: Request) => (await handle(r, store(206, seen))).status;
  expect(await status(ask('https://site.example/other', 'bytes=0-9'))).toBe(404);
  expect(await status(ask('https://site.example/canopy/..%2F..%2Fsecret.tif', 'bytes=0-9'))).toBe(404);
  expect(await status(ask(TILE, 'bytes=0-9', 'POST'))).toBe(405);
  for (const range of [undefined, 'bytes=0-', 'bytes=-500', 'bytes=9-1', 'bytes=0-99999999', 'bytes=0-9,20-29']) expect(await status(ask(TILE, range))).toBe(416);
  expect(seen).toEqual([]);
});
it('says plainly when a place has no file, and when the store is broken', async () => {
  expect((await handle(ask(TILE, 'bytes=0-9'), store(404))).status).toBe(404);
  expect((await handle(ask(TILE, 'bytes=0-9'), store(500))).status).toBe(502);
  // A store that ignores the range would send the whole file.
  expect((await handle(ask(TILE, 'bytes=0-9'), store(200))).status).toBe(502);
});
