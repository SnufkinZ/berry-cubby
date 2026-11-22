import { buildFormatContext, createFormatters } from '../format';

const date = new Date(Date.UTC(2026, 10, 21, 15, 5));
const us = (timeZone = 'UTC', h24 = false) =>
  createFormatters(buildFormatContext('en', { regionCode: 'US', timeZone, uses24hourClock: h24 }));

describe('formatting context (design_i18n §1, §4.3)', () => {
  it('combines the UI language with the device region', () => {
    const ctx = buildFormatContext('en', { regionCode: 'GB', timeZone: 'Europe/London', uses24hourClock: true });
    expect(ctx).toEqual({ formatLocale: 'en-GB', timeZone: 'Europe/London', hourCycle: 'h23' });
  });

  it('falls back to the UI tag without a region', () => {
    const ctx = buildFormatContext('zh-Hans', { regionCode: null, timeZone: null, uses24hourClock: null });
    expect(ctx.formatLocale).toBe('zh-Hans');
  });

  it('formats dates by region, not by UI language', () => {
    const gb = createFormatters(buildFormatContext('en', { regionCode: 'GB', timeZone: 'UTC', uses24hourClock: true }));
    expect(gb.formatDate(date, 'day')).toBe('21 Nov');
    expect(us().formatDate(date, 'day')).toBe('Nov 21');
  });

  it('honors the time zone and hour cycle', () => {
    expect(us('Asia/Shanghai', true).formatDate(date, 'time')).toBe('23:05');
  });

  it('takes the currency from the amount, never from the language', () => {
    expect(us().formatMoney({ currency: 'USD', amount: '86.00' })).toBe('$86.00');
    expect(us().formatMoney({ currency: 'EUR', amount: '86.00' })).toBe('€86.00');
  });

  it('keeps large money amounts exact', () => {
    expect(us().formatMoney({ currency: 'USD', amount: '90071992547409.93' })).toBe('$90,071,992,547,409.93');
  });
});
