import { LOCALES, matchDeviceLocales } from '../registry';

describe('locale registry', () => {
  it('lists en first with unique tags', () => {
    expect(LOCALES[0].tag).toBe('en');
    expect(new Set(LOCALES.map((l) => l.tag)).size).toBe(LOCALES.length);
  });

  it.each([
    [['en-GB'], 'en'],
    [['zh-CN'], 'zh-Hans'],
    [['zh-Hans-HK'], 'zh-Hans'],
    [['zh'], 'zh-Hans'],
    [['fr-FR', 'zh-CN', 'en-US'], 'zh-Hans'],
    [['fr-FR', 'de-DE'], 'en'],
    [['zh-TW'], 'en'],
  ])('maps device languages %j to %s', (device, tag) => {
    expect(matchDeviceLocales(device).tag).toBe(tag);
  });
});
