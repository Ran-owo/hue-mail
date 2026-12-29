export const languages = { zh: '简体中文', en: 'English', ja: '日本語', fr: 'Français', de: 'Deutsch', ko: '한국어' }
export type Language = keyof typeof languages

const french = new Set('bonjour salut bien merci cordialement madame monsieur cher chère chers votre vos je vous nous suis avez avons voici veuillez pouvez pour avec une un la le les du des ce cette dans au aux sur par et est sont sera de ne pas à que qui il en mon notre reçu article manuscrit réunion demain aujourd hui soumission recherche monde français ça comment allez invitation bonsoir très bientôt possible'.split(' '))
const german = new Set('hallo guten tag morgen abend welt liebe lieber sehr geehrte geehrter danke vielen dank bitte mit freundlichen grüßen grüsse ihr ihre ihren ihrer ich sie wir haben ist sind wurde wird werden das die den dem der des ein eine einen einer zur zum im am und für auf von zu an nicht sich auch uns bei es inhalt einreichung beitrag arbeit artikel erhalten heute besprechung termin einladung nachricht diese dieser können deutsch wie geht'.split(' '))
const english = new Set('hello hi world dear thanks thank your you this is from and the of to for we are have has a an can will that our please see here meeting tomorrow manuscript article received research submission review regards'.split(' '))

// shortcut: 短句和混合语种可能误判。需要覆盖更多语种时换用离线识别模型。
export function detectLanguage(source: string): Language | 'other' | null {
  const text = source.slice(0, 6000).replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+/gi, '')
  const letters = text.match(/\p{L}/gu)?.length ?? 0
  if (!letters) return null
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  const kana = text.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0
  const hangul = text.match(/\p{Script=Hangul}/gu)?.length ?? 0
  if (hangul > letters * .13 && hangul > kana) return 'ko'
  if (han + kana > letters * .14) return kana ? 'ja' : 'zh'
  const words = text.toLowerCase().match(/\p{Script=Latin}+/gu) ?? []
  if (!words.length) return 'other'
  const score = (list: Set<string>) => words.filter(word => list.has(word)).length
  const fr = score(french) + Number(/[àâçéèêëîïôùûœ]/i.test(text))
  const de = score(german) + Number(/[äöüß]/i.test(text))
  const en = score(english)
  if (fr > de && fr >= en) return 'fr'
  if (de > fr && de >= en) return 'de'
  return en || /^[a-z\s0-9.,!?'"-]+$/i.test(text.trim()) ? 'en' : 'other'
}
