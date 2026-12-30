/** Fetches, unpacks and paints cloud maps away from the page itself. */
import { cloudBytes, paintClouds, PX, type Answer, type Ask } from './cloudmap';
import { readGrib } from './grib';

const reply = (a: Answer, move: Transferable[] = []) => (self as unknown as { postMessage(m: Answer, t: Transferable[]): void }).postMessage(a, move);

self.onmessage = async ({ data: { id, file, box } }: MessageEvent<Ask>) => {
  try {
    const index = await fetch(`${file}.index`);
    if (!index.ok) throw new Error(`Cloud map: ${index.status}`);
    const [from, to] = cloudBytes(await index.text());
    const res = await fetch(`${file}.grib2`, { headers: { Range: `bytes=${from}-${to}` } });
    // Anything but a partial reply would be the whole file, which is over 100 MB.
    if (res.status !== 206) { void res.body?.cancel(); throw new Error(`Cloud map: ${res.status}`); }
    const px = paintClouds(readGrib(new Uint8Array(await res.arrayBuffer())), box, PX);
    reply({ id, px }, [px.buffer]);
  } catch (err) { reply({ id, error: String(err) }); }
};
