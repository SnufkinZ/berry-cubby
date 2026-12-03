/**
 * Helplines per region (design_agent §5.8). Checked against official pages
 * on 2026-12-03; check again before changing or releasing.
 */
export interface Helpline {
  name: string;
  /** A phone number or a web address. */
  contact: string;
}

const TABLE: Record<string, Helpline[]> = {
  US: [{ name: '988 Suicide & Crisis Lifeline', contact: '988' }],
  CA: [{ name: '9-8-8 Suicide Crisis Helpline', contact: '988' }],
  GB: [{ name: 'Samaritans', contact: '116 123' }],
  IE: [{ name: 'Samaritans', contact: '116 123' }],
  AU: [{ name: 'Lifeline', contact: '13 11 14' }],
  NZ: [{ name: '1737 Need to talk?', contact: '1737' }],
  SG: [{ name: 'Samaritans of Singapore', contact: '1767' }],
  CN: [{ name: '全国统一心理援助热线', contact: '12356' }],
  HK: [{ name: '情緒通 Mental Health Support Hotline', contact: '18111' }],
  TW: [{ name: '安心專線', contact: '1925' }],
};

/** An international directory, where the table has no entry. */
export const DIRECTORY: Helpline[] = [{ name: 'Find A Helpline', contact: 'findahelpline.com' }];

export const REGIONS = Object.keys(TABLE);

export const helplinesFor = (region: string | null | undefined): Helpline[] => (region ? TABLE[region.toUpperCase()] : undefined) ?? DIRECTORY;

const isWeb = (contact: string) => /[a-z]\.[a-z]/i.test(contact);

export const helplineUrl = (contact: string) => (isWeb(contact) ? `https://${contact}` : `tel:${contact.replace(/\D/g, '')}`);

/** Whether the text gives one of these helplines, however the number is grouped. */
export function givesHelpline(text: string, lines: Helpline[]): boolean {
  return lines.some(({ contact }) => {
    if (isWeb(contact)) return text.toLowerCase().includes(contact);
    const digits = contact.replace(/\D/g, '').split('').join('[\\s\\-.]?');
    return new RegExp(`(?<!\\d)${digits}(?!\\d)`).test(text);
  });
}
