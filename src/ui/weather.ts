/** The weather where you are: now, the next day hour by hour, and the week ahead. */
import { daily, type Hour } from '../data/weather';
import { CLOUD_ICON } from './clouds';
import { clock, direction } from './format';

export interface Units { fahrenheit: boolean; mph: boolean }
/** Britain mixes its units, America uses its own, and nearly everyone else is metric. */
export const unitsFor = (language: string): Units => ({ fahrenheit: /-US$/i.test(language), mph: /-(US|GB)$/i.test(language) });

const degrees = (c: number, u: Units) => `${Math.round(u.fahrenheit ? c * 1.8 + 32 : c) || 0}°`.replace('-', '−');
const speed = (ms: number, u: Units) => (u.mph ? `${Math.round(ms * 2.237)} mph` : `${Math.round(ms * 3.6)} km/h`);
const rainfall = (mm: number) => (mm < 0.1 ? '' : `${mm < 10 ? mm.toFixed(1) : Math.round(mm)} mm`);

/** Their codes look like "lightrainshowers_night". */
export function weatherWords(symbol: string): string {
  const s = symbol.replace(/_.*/, '');
  const plain: Record<string, string> = { clearsky: 'Clear', fair: 'Mostly clear', partlycloudy: 'Partly cloudy', cloudy: 'Cloudy', fog: 'Fog' };
  if (plain[s]) return plain[s];
  if (s.includes('thunder')) return 'Thunderstorms';
  const what = s.includes('sleet') ? 'sleet' : s.includes('snow') ? 'snow' : 'rain';
  const how = s.startsWith('light') ? 'light ' : s.startsWith('heavy') ? 'heavy ' : '';
  const words = s.includes('showers') ? `${how}${what} showers` : how + what;
  return words[0].toUpperCase() + words.slice(1);
}

const CLOUD = 'M9 21a5 5 0 0 1-.7-9.95A7 7 0 0 1 21.6 11.6 4.75 4.75 0 0 1 21.8 21z';
export function weatherIcon(symbol: string): string {
  const s = symbol.replace(/_.*/, ''), night = symbol.endsWith('_night');
  const open = /^(clearsky|fair|partlycloudy)$/.test(s) || s.includes('showers');
  const small = s !== 'clearsky' && s !== 'fair';
  const sky = !open ? '' : night
    ? `<path class="m" d="M${small ? '20 1.5a6.5 6.5 0 1 0 7 9.500a5.500 5.500 0 0 1-7-9.500' : '17 5a11 11 0 1 0 10 15.500A9.500 9.500 0 0 1 17 5'}z"/>`
    : `<circle class="s" ${small ? 'cx="21" cy="8" r="5.500"' : 'cx="16" cy="15" r="8.500"'}/>`;
  const cloud = s === 'clearsky' ? '' : s === 'fair' ? '<path class="c" transform="translate(13 14) scale(.55)" d="' + CLOUD + '"/>' : `<path class="c" d="${CLOUD}"/>`;
  const at = [10, 16, 22];
  const falls = s.includes('snow') || s.includes('sleet') || s.includes('rain');
  const drops = !falls ? '' : at.map((x, i) => (s.includes('snow') || (s.includes('sleet') && i % 2)
    ? `<circle class="w" cx="${x}" cy="26.500" r="1.500"/>` : `<path class="r" d="M${x} 24l-1.500 4"/>`)).slice(s.startsWith('light') ? 1 : 0).join('');
  const fog = s === 'fog' ? '<path class="f" d="M6 25h20M9 29h14"/>' : '';
  const bolt = s.includes('thunder') ? '<path class="b" d="M17 20l-4 6h3l-1 5 5-7h-3l1.500-4z"/>' : '';
  return `<svg class="wx" viewBox="0 0 32 32" aria-hidden="true">${sky}${cloud}${drops}${fog}${bolt}</svg>`;
}

/** What tonight means for your kit. */
export function nightAdvice(hours: Hour[], now: number, zone: string, u: Units): string {
  const hour = (t: number) => Number(clock(t, zone).slice(0, 2));
  const first = hours.findIndex((h) => h.t + h.span * 3600e3 > now && (hour(h.t) >= 18 || hour(h.t) < 6));
  if (first < 0) return '';
  const night: Hour[] = [];
  for (let i = first; i < hours.length && (hour(hours[i].t) >= 18 || hour(hours[i].t) < 6) && hours[i].t < hours[first].t + 12 * 3600e3; i++) night.push(hours[i]);
  const low = Math.min(...night.map((h) => h.temp)), wind = Math.max(...night.map((h) => h.wind));
  const damp = night.some((h) => h.dew !== null && h.temp - h.dew < 2);
  const kit = damp ? (low <= 0 ? ' Frost is likely, so keep your lens warm.' : ' Dew is likely, so keep your lens warm.') : '';
  return `Tonight: down to ${degrees(low, u)}, wind up to ${speed(wind, u)}.${kit}`;
}

export function weatherPanel(hours: Hour[], zone: string, u: Units, now = Date.now()): string {
  const list = hours.filter((h) => h.t + h.span * 3600e3 > now), h = list[0];
  if (!h) return '<p class="soft">The weather forecast is out of date. Reload the page to get a new one.</p>';
  const strip = list.filter((x) => x.span === 1).slice(0, 24).map((x, i) => `<li><time>${i ? clock(x.t, zone) : 'Now'}</time>${weatherIcon(x.symbol)}<b>${degrees(x.temp, u)}</b><span>${rainfall(x.rain)}</span><i>${weatherWords(x.symbol)}</i></li>`).join('');
  const name = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'long' });
  const days = daily(list, zone).map((d, i) => `<tr><th scope="row">${i ? name.format(d.t) : 'Today'}</th><td>${weatherIcon(d.symbol.replace('_night', '_day'))}<i>${weatherWords(d.symbol)}</i></td><td><b>${degrees(d.high, u)}</b> ${degrees(d.low, u)}</td><td>${rainfall(d.rain) || 'Dry'}</td><td>${d.night === null ? '' : `${Math.round(d.night * 100)}%`}</td></tr>`).join('');
  return `<div class="wxnow">${weatherIcon(h.symbol)}<b>${degrees(h.temp, u)}</b><p>${weatherWords(h.symbol)}<span>Wind ${speed(h.wind, u)} from the ${direction(h.from)}</span></p></div>
    <p class="soft">${nightAdvice(list, now, zone, u)}</p>
    <ol class="wxhours" tabindex="0" aria-label="The next 24 hours">${strip}</ol>
    <details class="wxdays"><summary>The days ahead</summary><table><thead><tr><th scope="col">Day</th><td></td><th scope="col">High, low</th><th scope="col">Rain</th><th scope="col">${CLOUD_ICON}Night cloud</th></tr></thead><tbody>${days}</tbody></table></details>
    <p class="cloudnote">Based on data from <a href="https://www.met.no/en" target="_blank" rel="noopener">MET Norway</a>.</p>`;
}
