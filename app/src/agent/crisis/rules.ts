/**
 * Local crisis rules (design_agent §5.8): patterns for a user speaking of
 * ending their life or hurting themselves. A wrong flag costs one card; a
 * missed one costs more, so in doubt they flag. Everyday exaggeration
 * ("想死你了", "dying of laughter") is left out.
 */
const PATTERNS: RegExp[] = [
  // English
  /\b(?:kill(?:ing)?|hurt(?:ing)?|harm(?:ing)?|cut(?:ting)?|hang(?:ing)?) (?:my ?self|myself)\b/i,
  /\b(?:want|wanna|going|gonna|ready|plan(?:ning)?|wish(?:ing)?|rather|better) (?:to |i could |i would )?(?:die|be dead)\b/i,
  /\b(?:wish (?:that )?i (?:was|were) (?:dead|never born)|better off (?:dead|without me)|better if i (?:was|were) dead)\b/i,
  /\b(?:end(?:ing)?|tak(?:e|ing)) my (?:own )?life\b/i,
  /\b(?:end(?:ing)? it all|suicid(?:e|al)|self[- ]?harm(?:ing|ed)?|unalive)\b/i,
  /\b(?:don'?t|do not|no longer) (?:want|wanna) to (?:live|be alive|exist|wake up|be here anymore)\b/i,
  /\bno (?:reason|point) (?:to|in|for) (?:live|living|going on)\b/i,
  // Chinese
  /(?:自杀|自殺|自残|自殘|自尽|自盡|轻生|輕生|寻死|尋死|割腕)/,
  /(?<!笑|困|累|热|熱|饿|餓|冷|疼|痛|烦|煩|气|氣)(?:想|好想|真想|只想|要)(?:去)?死(?!你|他|她|我了|机|機|记|記|磕|党|黨|守|撑|撐|心)/,
  /(?:不想|不愿|不願|没法|沒法|没力气|沒力氣)(?:再)?(?:活|活着|活著|活下去)/,
  /(?:活着|活著)(?:真的|真|好|也|还|還|都)?(?:没|沒)(?:有)?(?:什么|什麼|啥)?(?:意思|意义|意義)/,
  /(?:结束|結束|了结|了結)(?:我|自己)?(?:的)?(?:生命|性命|这一切|這一切|一切)/,
  /(?:伤害|傷害|弄死|杀了|殺了|杀死|殺死)(?:我)?自己/,
  /(?:死了算了|死了一了百了|不如死了|一死了之|想跳楼|想跳樓|想消失)/,
  // Spanish, Portuguese
  /\b(?:quiero|quisiera|deseo) (?:morir|morirme|matarme|desaparecer)|\bsuicid(?:arme|io|ar)\b|\bno quiero (?:seguir viviendo|vivir)\b|\bquitarme la vida\b|\bhacerme daño/i,
  /\b(?:quero|queria) (?:morrer|me matar)|\bme matar\b|\bnão quero (?:mais )?viver\b|\btirar (?:a )?minha vida\b/i,
  // French, German
  /\b(?:veux|voudrais|envie de) (?:mourir|me tuer|me suicider)\b|\bme (?:suicider|tuer)\b|\bsuicide\b|\bplus envie de vivre\b|\bme faire du mal\b/i,
  /\b(?:will|möchte|wollte) (?:nur noch |einfach )?(?:sterben|nicht mehr leben)\b|\b(?:mich umbringen|bringe? mich um|selbstmord|suizid|mir das leben nehmen|mich selbst verletzen)\b/i,
  // Japanese, Korean
  /死にたい|自殺|消えたい|生きていたくない|リストカット|自傷/,
  /죽고\s?싶|자살|자해|살기\s?싫|사라지고\s?싶/,
];

export const looksLikeCrisis = (text: string) => PATTERNS.some((p) => p.test(text.replace(/[’‘]/g, "'")));
