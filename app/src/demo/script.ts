/**
 * The demo's script, "Saturday game night" (design_agent §4.10): five lines,
 * each at a local time from afternoon through dusk into night. The lines are
 * the author's; changing one means new recordings.
 */

export type DemoLanguage = 'en' | 'zh';

export interface ScriptLine {
  text: string;
  /** Local time of day, `HH:MM`. */
  time: string;
}

export const DEMO_SCRIPT: Record<DemoLanguage, ScriptLine[]> = {
  en: [
    { time: '15:00', text: 'Friends are coming over Saturday for board games. Oh, Jay is allergic to peanuts.' },
    { time: '16:30', text: 'Make me a snack list, budget 300.' },
    { time: '18:00', text: 'And a scoreboard. Whoever wins gets their own victory tune.' },
    { time: '18:40', text: "It's getting dark. Turn the place into a game night, and light some lamps." },
    { time: '20:00', text: 'Perfect, thank you!' },
  ],
  zh: [
    { time: '15:00', text: '周六朋友来家里玩桌游。对了，阿杰花生过敏。' },
    { time: '16:30', text: '帮我列个零食清单，预算 300 块。' },
    { time: '18:00', text: '再做个积分榜，谁赢了要有专属胜利音乐。' },
    { time: '18:40', text: '天快黑了，把家里布置成桌游夜，点上灯。' },
    { time: '20:00', text: '完美，谢谢你！' },
  ],
};

/** What she knows of the user in the demo: they have met before. */
export const DEMO_KNOWN = `They go by Sam. You have lived in their phone for a few weeks and you get on well; you have long since introduced yourself.`;

/** The demo's language for a locale: Chinese plays Chinese, every other language English. */
export const demoLanguage = (locale: string): DemoLanguage => (locale.toLowerCase().startsWith('zh') ? 'zh' : 'en');

/** The instant of a local `HH:MM` on a local `YYYY-MM-DD`, in this device's time zone. */
export function localInstant(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, min).getTime();
}

/** A line's time read as if it were UTC: the same number in every time zone, for her ids. */
export function wallTime(date: string, time: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, h, min);
}
