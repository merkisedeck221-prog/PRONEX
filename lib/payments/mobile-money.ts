/** Règles PURES du mobile money (sans dépendance serveur) : utilisables dans le navigateur et testées. */

/**
 * Numéro mobile money béninois → format international « +229XXXXXXXXXX ».
 * Depuis 2021 : 10 chiffres commençant par 01 (le 0 fait partie du numéro).
 * Accepte « 01 97 50 50 50 », « 0197505050 », « 2290197505050 », « +229 01 97 … ».
 * null si le numéro n'est pas un numéro béninois valide.
 */
export function normalizeBeninPhone(input: string): string | null {
  const digits = input.replace(/[\s.\-()]/g, "");
  const local = /^\+?229(01\d{8})$/.exec(digits)?.[1] ?? /^(01\d{8})$/.exec(digits)?.[1] ?? null;
  return local ? `+229${local}` : null;
}
