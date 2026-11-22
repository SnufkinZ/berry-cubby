/**
 * The formatting context and formatting functions (docs/ui/design_i18n.md §4.3).
 * The formatting context is separate from the UI language: the UI tag plus the
 * device region, time zone and hour cycle.
 */
import type { LocaleTag } from './registry';

export interface FormatContext {
  /** UI language + device region, e.g. 'en-GB'; falls back to the UI tag. */
  formatLocale: string;
  timeZone: string;
  hourCycle: 'h12' | 'h23';
}

/**
 * The amount the formatter needs from the platform's Money type
 * (design_building_system Appendix A): its ISO 4217 currency and an exact
 * decimal string. The currency always comes from the value.
 */
export interface MoneyAmount {
  readonly currency: string;
  readonly amount: string;
}

export interface DeviceRegion {
  regionCode: string | null;
  timeZone: string | null;
  uses24hourClock: boolean | null;
}

function isSupported(locale: string): boolean {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf([locale]).length > 0;
  } catch {
    return false;
  }
}

export function buildFormatContext(uiTag: LocaleTag, device: DeviceRegion): FormatContext {
  let formatLocale = uiTag;
  if (device.regionCode) {
    const candidate = `${uiTag}-${device.regionCode}`;
    if (isSupported(candidate)) formatLocale = candidate;
  }
  return {
    formatLocale,
    timeZone: device.timeZone ?? 'UTC',
    hourCycle: device.uses24hourClock === false ? 'h12' : device.uses24hourClock === true ? 'h23' : defaultHourCycle(formatLocale),
  };
}

function defaultHourCycle(locale: string): 'h12' | 'h23' {
  const hc = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hourCycle;
  return hc === 'h11' || hc === 'h12' ? 'h12' : 'h23';
}

export type DateStyle = 'day' | 'weekday-day' | 'time';

export interface Formatters {
  formatDate(d: Date, style: DateStyle): string;
  formatNumber(n: number): string;
  formatMoney(m: MoneyAmount): string;
  formatList(items: string[]): string;
}

export function createFormatters(ctx: FormatContext): Formatters {
  const { formatLocale: loc, timeZone } = ctx;
  const dateOptions: Record<DateStyle, Intl.DateTimeFormatOptions> = {
    day: { month: 'short', day: 'numeric', timeZone },
    'weekday-day': { weekday: 'long', month: 'short', day: 'numeric', timeZone },
    time: { hour: 'numeric', minute: '2-digit', hourCycle: ctx.hourCycle, timeZone },
  };
  return {
    formatDate: (d, style) => new Intl.DateTimeFormat(loc, dateOptions[style]).format(d),
    formatNumber: (n) => new Intl.NumberFormat(loc).format(n),
    // A decimal string keeps the amount exact (Intl accepts string input).
    formatMoney: (m) =>
      new Intl.NumberFormat(loc, { style: 'currency', currency: m.currency }).format(
        m.amount as unknown as number,
      ),
    formatList: (items) => new Intl.ListFormat(loc, { type: 'conjunction' }).format(items),
  };
}
