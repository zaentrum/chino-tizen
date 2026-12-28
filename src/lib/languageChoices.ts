// The languages settings offer for the audio and the subtitles (16.4.1): the
// audio "Original", then every language; the subtitles "off", then the
// server's subtitle languages in its order, or every language where the server
// names none. Where every language is offered the person's own come first -
// the one set, then the TV's - and all the others follow in alphabetical
// order. Each by the name the player's menus give it. A language set before
// that the list lacks stays in it, so the list says what is set. As Android
// TV's LanguageChoices.kt.
//
// A list is worked out once, as it opens: the language just picked must not
// move to the top under the focus.
//
// Pure: languageChoices.test.ts runs it under node --test.

import { languageChoiceName, wireLanguage } from './accountSettings.ts';
import { normalizeLanguage } from './subtitles.ts';
import { OFF, ORIGINAL } from './settingsWords.ts';

/** One entry of a list: the value the setting takes (undefined for Original
 *  and off) and the name shown. */
export interface Choice {
  value: string | undefined;
  name: string;
}

// ISO 639-1, by its English names, with the three the player knows beyond it.
// The TVs have no Intl.DisplayNames to ask.
const CODES =
  'aa:Afar ab:Abkhazian ae:Avestan af:Afrikaans ak:Akan am:Amharic an:Aragonese ar:Arabic as:Assamese av:Avaric ' +
  'ay:Aymara az:Azerbaijani ba:Bashkir be:Belarusian bg:Bulgarian bi:Bislama bm:Bambara bn:Bengali bo:Tibetan ' +
  'br:Breton bs:Bosnian ca:Catalan ce:Chechen ch:Chamorro co:Corsican cr:Cree cs:Czech cu:Church_Slavic cv:Chuvash ' +
  'cy:Welsh da:Danish de:German dv:Divehi dz:Dzongkha ee:Ewe el:Greek en:English eo:Esperanto es:Spanish et:Estonian ' +
  'eu:Basque fa:Persian ff:Fulah fi:Finnish fj:Fijian fo:Faroese fr:French fy:Western_Frisian ga:Irish ' +
  'gd:Scottish_Gaelic gl:Galician gn:Guarani gu:Gujarati gv:Manx ha:Hausa he:Hebrew hi:Hindi ho:Hiri_Motu ' +
  'hr:Croatian ht:Haitian_Creole hu:Hungarian hy:Armenian hz:Herero ia:Interlingua id:Indonesian ie:Interlingue ' +
  'ig:Igbo ii:Sichuan_Yi ik:Inupiaq io:Ido is:Icelandic it:Italian iu:Inuktitut ja:Japanese jv:Javanese ' +
  'ka:Georgian kg:Kongo ki:Kikuyu kj:Kuanyama kk:Kazakh kl:Kalaallisut km:Khmer kn:Kannada ko:Korean kr:Kanuri ' +
  'ks:Kashmiri ku:Kurdish kv:Komi kw:Cornish ky:Kyrgyz la:Latin lb:Luxembourgish lg:Ganda li:Limburgish ' +
  'ln:Lingala lo:Lao lt:Lithuanian lu:Luba-Katanga lv:Latvian mg:Malagasy mh:Marshallese mi:Maori mk:Macedonian ' +
  'ml:Malayalam mn:Mongolian mr:Marathi ms:Malay mt:Maltese my:Burmese na:Nauru nb:Norwegian_Bokmål ' +
  'nd:North_Ndebele ne:Nepali ng:Ndonga nl:Dutch nn:Norwegian_Nynorsk no:Norwegian nr:South_Ndebele nv:Navajo ' +
  'ny:Nyanja oc:Occitan oj:Ojibwa om:Oromo or:Odia os:Ossetic pa:Punjabi pi:Pali pl:Polish ps:Pashto pt:Portuguese ' +
  'qu:Quechua rm:Romansh rn:Rundi ro:Romanian ru:Russian rw:Kinyarwanda sa:Sanskrit sc:Sardinian sd:Sindhi ' +
  'se:Northern_Sami sg:Sango si:Sinhala sk:Slovak sl:Slovenian sm:Samoan sn:Shona so:Somali sq:Albanian ' +
  'sr:Serbian ss:Swati st:Southern_Sotho su:Sundanese sv:Swedish sw:Swahili ta:Tamil te:Telugu tg:Tajik th:Thai ' +
  'ti:Tigrinya tk:Turkmen tl:Tagalog tn:Tswana to:Tongan tr:Turkish ts:Tsonga tt:Tatar tw:Twi ty:Tahitian ' +
  'ug:Uyghur uk:Ukrainian ur:Urdu uz:Uzbek ve:Venda vi:Vietnamese vo:Volapük wa:Walloon wo:Wolof xh:Xhosa ' +
  'yi:Yiddish yo:Yoruba za:Zhuang zh:Chinese zu:Zulu fil:Filipino gsw:Swiss_German yue:Cantonese';

const NAMES: Record<string, string> = {};
for (const entry of CODES.split(' ')) {
  const colon = entry.indexOf(':');
  NAMES[entry.slice(0, colon)] = entry.slice(colon + 1).replace(/_/g, ' ');
}

/** A language's name: the player's where it has one, else the table's. */
export function nameOf(tag: string): string {
  const name = languageChoiceName(tag);
  const primary = tag.split('-')[0].toLowerCase();
  const known = NAMES[primary];
  // The player names a code it doesn't know by the code itself, ahead of
  // what a script or a region adds in brackets.
  const base = name.split(' (')[0];
  return known && base.toLowerCase() === primary ? known + name.slice(base.length) : name;
}

/** A tag in the one spelling the lists compare ("ger" is "de", "zh-hans" is
 *  "zh-Hans"); "" for what names no language. */
function tagOf(value: string | null | undefined): string {
  if (!value) return '';
  return wireLanguage(value, 'audio_language') ?? '';
}

function chosen(value: string | undefined): string {
  const tag = tagOf(value);
  return tag === 'original' ? '' : tag;
}

/** Every language the lists can name, each name once, in alphabetical order.
 *  (A newer engine's own names call two codes by one: Akan is Twi too.) */
function everyLanguage(): Choice[] {
  const seen: Record<string, boolean> = {};
  return Object.keys(NAMES)
    .map((code) => ({ value: code, name: nameOf(code) }))
    .filter((c) => (seen[c.name] ? false : (seen[c.name] = true)))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** The person's own first - the one set, the TV's - then all the others. */
function ownFirst(set: string, tv: string | null | undefined): Choice[] {
  const device = normalizeLanguage(tv);
  const own: string[] = [];
  if (set) own.push(set);
  if (device && NAMES[device] && own.indexOf(device) < 0) own.push(device);
  const first: Choice[] = own.map((code) => ({ value: code, name: nameOf(code) }));
  return first.concat(everyLanguage().filter((c) => own.indexOf(c.value as string) < 0));
}

/** The audio's list: Original, then every language. */
export function audioChoices(set: string | undefined, tv: string | null | undefined): Choice[] {
  return [{ value: undefined, name: ORIGINAL } as Choice].concat(ownFirst(chosen(set), tv));
}

/** The subtitles' list: off, then the server's languages (`server`, its
 *  order), or every language where it names none (null, or an empty list). */
export function subtitleChoices(
  set: string | undefined,
  server: readonly string[] | null,
  tv: string | null | undefined,
): Choice[] {
  const off: Choice = { value: undefined, name: OFF };
  const now = chosen(set);
  const named: string[] = [];
  for (const code of server ?? []) {
    const tag = chosen(code);
    if (tag && named.indexOf(tag) < 0) named.push(tag);
  }
  if (named.length === 0) return [off].concat(ownFirst(now, tv));
  if (now && named.indexOf(now) < 0) named.push(now);
  return [off].concat(named.map((code) => ({ value: code, name: nameOf(code) })));
}

/** The place in `list` of the entry the setting `set` stands for; the first
 *  entry's (Original, off) where it is none of them. */
export function chosenIndex(list: readonly Choice[], set: string | undefined): number {
  const tag = chosen(set);
  if (!tag) return 0;
  for (let i = 0; i < list.length; i++) if (list[i].value === tag) return i;
  return 0;
}

/** What a select shows the setting is set to. */
export function setName(set: string | undefined, none: string): string {
  const tag = chosen(set);
  return tag ? nameOf(tag) : none;
}
