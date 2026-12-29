/**
 * Counts visits with Cloudflare Web Analytics: country, kind of browser, and the site that linked here.
 *
 * Its script also reports the largest picture on the page. Here that is often a map tile, whose web address
 * gives away the spot. So it runs in an empty page of its own, where there is no map for it to see.
 */
const TOKEN: string = import.meta.env?.VITE_STATS_TOKEN ?? '';

export function countVisit() {
  // Left out while developing, and for anyone whose browser asks sites not to share their data.
  const optedOut = (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl || navigator.doNotTrack === '1';
  if (!TOKEN || !import.meta.env.PROD || optedOut) return;
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = 'Visit counter';
  frame.src = `${import.meta.env.BASE_URL}visit.html`;
  frame.onload = () => {
    const d = frame.contentDocument;
    if (!d) return;
    // Inside the frame, the linking site would otherwise always look like Clearpatch itself.
    Object.defineProperty(d, 'referrer', { value: document.referrer });
    const s = d.createElement('script');
    s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    s.dataset.cfBeacon = JSON.stringify({ token: TOKEN });
    d.head.append(s);
  };
  document.body.append(frame);
}
