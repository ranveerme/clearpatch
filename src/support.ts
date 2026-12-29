/**
 * Everything that can earn money lives here. Fill in your own details, or leave them empty.
 */
import { fieldOfView, framing, type Rig, type Target } from './sky/planner';

/** Your donation page, such as https://ko-fi.com/yourname. The button stays hidden while this is empty. */
export const DONATE_URL: string = 'https://ko-fi.com/clearpatch';

/**
 * How your affiliate scheme wants its links written. `{url}` is swapped for the shop page.
 * For example 'https://www.awin1.com/cread.php?awinmid=1&awinaffid=2&ued={url}'.
 * Shop links stay hidden while this is empty. Some communities, such as AstroBin's project group,
 * do not allow tools with affiliate links, so check before you share the site there.
 */
export const AFFILIATE_LINK = '';

const SHOP = 'https://www.astroshop.eu/';

export const PRODUCTS = {
  tracker: { page: 'mounts-accessories/mounts/camera-mounts/15_55_10_50', text: 'Star trackers' },
  refractor: { page: 'telescopes/10/a,Teleskope.Optik.Typ=Refractor', text: 'Refractor telescopes' },
  reflector: { page: 'telescopes/10/a,Teleskope.Optik.Typ=Reflector', text: 'Reflector telescopes' },
  camera: { page: 'astrophotography/cameras/astronomical-cameras/15_35_10_10', text: 'Astronomy cameras' },
} as const;

/** A template that takes the address inside a query needs it encoded. One that starts with it does not. */
export function affiliate(url: string, template: string): string {
  if (!template) return url;
  return template.replace('{url}', template.startsWith('{url}') ? url : encodeURIComponent(url));
}

export function shopLink(id: keyof typeof PRODUCTS, text: string = PRODUCTS[id].text): string {
  const url = affiliate(SHOP + PRODUCTS[id].page, AFFILIATE_LINK).replace(/&/g, '&amp;');
  return `<a href="${url}" target="_blank" rel="sponsored noopener">${text}</a>`;
}

/** Shoppers must be able to tell a paid link before they click it, so every group of links starts with this. */
export const SHOP_LABEL = 'Ad';
export const SHOP_NOTE = 'Clearpatch earns a commission if you buy from Astroshop through these links. The shop has its own privacy rules.';

/** A focal length that shows the target at a good size, or null when yours already does. */
export function betterFocal(t: Pick<Target, 'maj'>, rig: Rig): number | null {
  if (framing(t, rig) >= 0.75) return null;
  // Fill about half of the short side. Beyond 2000 mm most gardens and mounts can't use the extra reach.
  const half = (t.maj / 60) * (Math.PI / 180);
  const ideal = Math.min(2000, Math.min(rig.sensorW, rig.sensorH) / 2 / Math.tan(half));
  const f = Math.round(ideal / 50) * 50 || 50;
  return Math.abs(f - rig.focal) / rig.focal < 0.25 ? null : f;
}

export function gearTip(t: Pick<Target, 'maj'>, rig: Rig, shop = !!AFFILIATE_LINK): string {
  const f = betterFocal(t, rig);
  if (!f) return '';
  const { w, h } = fieldOfView(rig);
  const wide = Math.min(w, h) * 60 < t.maj;
  const kind = f < 200 ? 'tracker' : f <= 700 ? 'refractor' : 'reflector';
  const what = { tracker: 'camera lens on a star tracker', refractor: 'small refractor', reflector: 'reflector' }[kind];
  return `<p class="gear">${wide ? 'This is too big for your frame' : 'This looks small in your frame'}. About ${f} mm would suit it better, such as a ${what}.${shop ? ` <span class="shop"><b>${SHOP_LABEL}</b> ${shopLink(kind)}</span>` : ''}</p>`;
}
