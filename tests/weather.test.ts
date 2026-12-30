import { describe, expect, it } from 'vitest';
import { daily, parseHours, type Forecast, type Hour } from '../src/data/weather';
import { nightAdvice, unitsFor, weatherPanel, weatherWords } from '../src/ui/weather';

const H = 3600e3, start = Date.parse('2026-12-30T12:00Z');
const hour = (k: number, more: Partial<Hour> = {}): Hour => ({ t: start + k * H, span: 1, temp: 5, low: 5, high: 5, dew: 0, wind: 3, from: 225, rain: 0, symbol: 'cloudy', cloud: 0.5, ...more });
const uk = unitsFor('en-GB');

describe('reading the forecast', () => {
  const entry = (time: string, one?: number, six?: number) => ({
    time, data: {
      instant: { details: { air_temperature: 4, dew_point_temperature: 3, wind_speed: 5, wind_from_direction: 90, cloud_area_fraction: 25 } },
      ...(one === undefined ? {} : { next_1_hours: { summary: { symbol_code: 'rain' }, details: { precipitation_amount: one } } }),
      ...(six === undefined ? {} : { next_6_hours: { summary: { symbol_code: 'cloudy' }, details: { precipitation_amount: six, air_temperature_max: 9, air_temperature_min: 1 } } }),
    },
  });
  it('never counts the same rain twice, and drops entries that say nothing about what follows', () => {
    const f: Forecast = { properties: { timeseries: [
      entry('2026-12-30T22:00:00Z', 1, 8), entry('2026-12-30T23:00:00Z', 2, 8), entry('2026-12-31T00:00:00Z', undefined, 6),
      entry('2026-12-31T01:00:00Z', undefined, 6), entry('2026-12-31T06:00:00Z', undefined, 3), entry('2026-12-31T12:00:00Z')] } };
    const h = parseHours(f);
    expect(h.map((x) => [x.span, x.rain])).toEqual([[1, 1], [1, 2], [6, 6], [6, 3]]);
    expect(h[0]).toMatchObject({ low: 4, high: 4, cloud: 0.25 });
    expect(h[2]).toMatchObject({ low: 1, high: 9, symbol: 'cloudy' });
  });
  it('splits days by the clock where you are, and gives the small hours to the night before', () => {
    const hours = Array.from({ length: 72 }, (_, k) => hour(k, { temp: k, low: k, high: k, cloud: k >= 6 && k < 18 ? 1 : 0 }));
    const d = daily(hours, 'Europe/London');
    expect(d.map((x) => x.date)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
    expect(d[0]).toMatchObject({ low: 0, high: 11, night: 1 });
    expect(d[1]).toMatchObject({ low: 12, high: 35, night: 0 });
    expect(daily(hours, 'Pacific/Auckland')[0].date).toBe('2026-12-31');
  });
});

describe('the weather panel', () => {
  it('puts every kind of weather into plain words', () => {
    expect(['clearsky_night', 'fair_day', 'partlycloudy_day', 'lightrainshowers_day', 'heavysnow', 'sleet', 'rainandthunder', 'lightssleetshowersandthunder_day'].map(weatherWords))
      .toEqual(['Clear', 'Mostly clear', 'Partly cloudy', 'Light rain showers', 'Heavy snow', 'Sleet', 'Thunderstorms', 'Thunderstorms']);
  });
  it('uses the units people expect', () => {
    const night = Array.from({ length: 24 }, (_, k) => hour(k, { temp: -0.3, dew: -1, wind: 10 }));
    expect(nightAdvice(night, start, 'Europe/London', uk)).toBe('Tonight: down to 0°, wind up to 22 mph. Frost is likely, so keep your lens warm.');
    expect(nightAdvice(night, start, 'Europe/London', unitsFor('fr-FR'))).toContain('36 km/h');
    expect(nightAdvice(night, start, 'Europe/London', unitsFor('en-US'))).toContain('down to 31°');
  });
  it('starts at the current hour, and says so when the forecast has run out', () => {
    const hours = Array.from({ length: 60 }, (_, k) => hour(k, { temp: k }));
    const html = weatherPanel(hours, 'Europe/London', uk, start + 5.5 * H);
    expect(html).toMatch(/wxnow.*?<b>5°<\/b>.*south-west/s);
    expect(html.match(/<li>/g)).toHaveLength(24);
    expect(weatherPanel(hours, 'Europe/London', uk, start + 99 * H)).toContain('out of date');
  });
});
