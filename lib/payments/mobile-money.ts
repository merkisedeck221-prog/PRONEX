/** Règles PURES du mobile money (sans dépendance serveur) : utilisables dans le navigateur et testées. */

/**
 * Numéro mobile money béninois → format international « +229XXXXXXXXXX ».
 * Depuis 2021 : 10 chiffres commençant par 01 (le 0 fait partie du numéro).
 * Accepte « 01 97 50 50 50 », « 0197505050 », « 2290197505050 », « +229 01 97 … ».
 * null si le numéro n'est pas un numéro béninois valide.
 */
export function normalizeBeninPhone(input: string): string | null {
  return normalizeMobileMoneyPhone("BJ", input);
}

/**
 * Numérotation mobile des pays où PRONEX encaisse. Le numéro local est composé
 * tel qu'au pays (le 0 initial de la Côte d'Ivoire et du Bénin fait partie du
 * numéro, règle SasPay) ; SasPay reçoit toujours « +<indicatif><numéro local> ».
 */
export const MOBILE_MONEY_PHONE_RULES = {
  BJ: { dial: "229", local: /^01\d{8}$/, example: "01 97 00 00 00", hint: "10 chiffres commençant par 01" },
  BF: { dial: "226", local: /^[5-7]\d{7}$/, example: "70 12 34 56", hint: "8 chiffres" },
  CI: { dial: "225", local: /^0[157]\d{8}$/, example: "07 07 12 34 56", hint: "10 chiffres commençant par 01, 05 ou 07" },
  ML: { dial: "223", local: /^[5-9]\d{7}$/, example: "76 12 34 56", hint: "8 chiffres" },
  NE: { dial: "227", local: /^[89]\d{7}$/, example: "96 12 34 56", hint: "8 chiffres" },
  SN: { dial: "221", local: /^7\d{8}$/, example: "77 123 45 67", hint: "9 chiffres commençant par 7" },
  TG: { dial: "228", local: /^[79]\d{7}$/, example: "90 12 34 56", hint: "8 chiffres" },
} as const satisfies Record<string, { dial: string; local: RegExp; example: string; hint: string }>;

export type MobileMoneyPhoneCountry = keyof typeof MOBILE_MONEY_PHONE_RULES;

/**
 * Numéro mobile money d'un pays → « +<indicatif><numéro local> ».
 * Accepte l'écriture locale, internationale avec ou sans « + » (ou « 00 »),
 * avec espaces, points, tirets. null si le numéro n'est pas valide pour ce pays.
 */
export function normalizeMobileMoneyPhone(country: MobileMoneyPhoneCountry, input: string): string | null {
  const rule = MOBILE_MONEY_PHONE_RULES[country];
  const digits = input.replace(/[\s.\-()]/g, "").replace(/^00/, "+");
  let local: string | null = null;
  if (digits.startsWith(`+${rule.dial}`)) local = digits.slice(rule.dial.length + 1);
  else if (digits.startsWith(rule.dial) && !rule.local.test(digits)) local = digits.slice(rule.dial.length);
  else if (/^\d+$/.test(digits)) local = digits;
  return local && rule.local.test(local) ? `+${rule.dial}${local}` : null;
}

/** Code de paiement Orange Money (pré-paiement) : 4 à 8 chiffres. */
export function normalizePaymentCode(input: string): string | null {
  const code = input.replace(/\s/g, "");
  return /^\d{4,8}$/.test(code) ? code : null;
}
