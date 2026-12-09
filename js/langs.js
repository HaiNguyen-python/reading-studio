// Languages the reader can translate into. Codes match the reading-ai Edge Function (plan.ts TARGETS) and,
// for the free quick translation, MyMemory's language codes.
export const LANGS = [
  ['vi', 'Vietnamese', 'Tiếng Việt'],
  ['en', 'English', 'English'],
  ['zh-CN', 'Chinese (Simplified)', '简体中文'],
  ['zh-TW', 'Chinese (Traditional)', '繁體中文'],
  ['ja', 'Japanese', '日本語'],
  ['ko', 'Korean', '한국어'],
  ['th', 'Thai', 'ไทย'],
  ['id', 'Indonesian', 'Bahasa Indonesia'],
  ['ms', 'Malay', 'Bahasa Melayu'],
  ['tl', 'Filipino', 'Filipino'],
  ['hi', 'Hindi', 'हिन्दी'],
  ['bn', 'Bengali', 'বাংলা'],
  ['ur', 'Urdu', 'اردو'],
  ['ar', 'Arabic', 'العربية'],
  ['fa', 'Persian', 'فارسی'],
  ['tr', 'Turkish', 'Türkçe'],
  ['ru', 'Russian', 'Русский'],
  ['uk', 'Ukrainian', 'Українська'],
  ['pl', 'Polish', 'Polski'],
  ['cs', 'Czech', 'Čeština'],
  ['de', 'German', 'Deutsch'],
  ['fr', 'French', 'Français'],
  ['es', 'Spanish', 'Español'],
  ['pt', 'Portuguese', 'Português'],
  ['it', 'Italian', 'Italiano'],
  ['nl', 'Dutch', 'Nederlands'],
  ['sv', 'Swedish', 'Svenska'],
  ['fi', 'Finnish', 'Suomi'],
  ['no', 'Norwegian', 'Norsk'],
  ['da', 'Danish', 'Dansk'],
  ['et', 'Estonian', 'Eesti'],
  ['el', 'Greek', 'Ελληνικά'],
  ['he', 'Hebrew', 'עברית'],
  ['hu', 'Hungarian', 'Magyar'],
  ['ro', 'Romanian', 'Română'],
  ['sw', 'Swahili', 'Kiswahili'],
];
const BY = Object.fromEntries(LANGS.map((l) => [l[0], l]));
export const langName = (code) => (BY[code] || BY.vi)[1];
export const langNative = (code) => (BY[code] || BY.vi)[2];
/** Short label for buttons, e.g. "VI", "ZH". */
export const langShort = (code) => String(BY[code] ? code : 'vi').split('-')[0].toUpperCase();
export const RTL = new Set(['ar', 'fa', 'he', 'ur']);
export const dirAttr = (code) => (RTL.has(code) ? ' dir="rtl"' : '');
export const langOptions = (selected) => LANGS.map(([c, n, nat]) => `<option value="${c}" ${c === selected ? 'selected' : ''}>${n}${nat !== n ? ` · ${nat}` : ''}</option>`).join('');
