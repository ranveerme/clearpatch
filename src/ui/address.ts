/** Address box with suggestions as you type. Works with mouse, touch and keyboard. */
import type { LatLon } from '../geo/local';
import { resolve, suggest, type Place, type Suggestion } from '../data/geocode';
import { esc } from './format';

interface Parts { form: HTMLFormElement; input: HTMLInputElement; list: HTMLElement; error: HTMLElement }

export function addressBox({ form, input, list, error }: Parts, near: () => LatLon, onPick: (p: Place) => void) {
  let items: Suggestion[] = [];
  let active = -1;
  let timer = 0;
  let job: AbortController | null = null;

  const say = (text: string) => { error.textContent = text; error.hidden = !text; };
  const close = () => {
    list.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const draw = () => {
    list.innerHTML = items.map((s, i) => {
      const [first, ...rest] = s.text.split(', ');
      return `<li role="option" id="place-${i}" data-i="${i}" aria-selected="${i === active}"><b>${esc(first)}</b>${rest.length ? `<span>${esc(rest.join(', '))}</span>` : ''}</li>`;
    }).join('');
    list.hidden = !items.length;
    input.setAttribute('aria-expanded', String(!!items.length));
    if (active >= 0) input.setAttribute('aria-activedescendant', `place-${active}`);
  };

  const search = async (): Promise<Suggestion[]> => {
    job?.abort();
    const mine = (job = new AbortController());
    const found = await suggest(input.value, near(), mine.signal);
    if (mine.signal.aborted) return [];
    items = found;
    active = -1;
    return found;
  };

  const pick = async (s: Suggestion) => {
    clearTimeout(timer);
    job?.abort();
    close();
    input.value = s.text;
    say('');
    try {
      const p = await resolve(s);
      if (p) onPick(p); else say('That address could not be placed on the map. Try the street or postcode.');
    } catch { say('Address search is not responding. Try again in a minute, or use your location.'); }
  };

  input.addEventListener('input', () => {
    clearTimeout(timer);
    say('');
    if (input.value.trim().length < 3) { job?.abort(); items = []; return close(); }
    timer = window.setTimeout(() => { search().then(draw, () => { /* the Find button reports problems */ }); }, 220);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return close();
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || list.hidden) return;
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    draw();
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
  // Keeps focus in the box, so the click lands before the list closes.
  list.addEventListener('pointerdown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => {
    const i = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i;
    if (i) void pick(items[+i]);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearTimeout(timer);
    if (active >= 0) return void pick(items[active]);
    try {
      const [first] = await search();
      if (first) await pick(first); else if (!job?.signal.aborted) say('No match. Check the spelling, or try just the street and town.');
    } catch { say('Address search is not responding. Try again in a minute, or use your location.'); }
  });
}
