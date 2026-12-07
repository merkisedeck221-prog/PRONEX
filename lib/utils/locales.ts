/**
 * Pays et fuseaux horaires (inscription, profil, affichage des heures).
 * Valeurs stockées : code ISO 3166-1 alpha-2 pour le pays, identifiant IANA pour le fuseau.
 *
 * Décision du porteur (07/12/2026) : PRONEX s'adresse à tous les pays. Les pays
 * couverts par SasPay (Afrique francophone d'abord, puis anglophone) sont proposés
 * en tête ; tous les autres pays restent accessibles. Ces listes ne décident
 * d'AUCUN droit de paiement : les pays et réseaux payables sont gérés ailleurs.
 */

export const DEFAULT_COUNTRY = "BJ";
export const DEFAULT_TIMEZONE = "Africa/Porto-Novo";

/** Pays couverts par SasPay (francophones, puis anglophones / bilingues), proposés en tête. */
export const PRIORITY_COUNTRY_CODES = [
  // Afrique de l'Ouest francophone (XOF) et Guinée
  "BJ", "BF", "CI", "ML", "NE", "SN", "TG", "GN",
  // Afrique centrale francophone
  "CM", "CG", "GA", "CD",
  // Bilingue / anglophone
  "RW", "GH", "NG", "KE", "UG", "TZ", "ZM", "MW", "SL", "GM", "MZ",
] as const;

/** Tous les pays (ISO 3166-1 alpha-2). */
export const ALL_COUNTRY_CODES = [
  "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT", "AU", "AW", "AX", "AZ",
  "BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ", "BR", "BS", "BT", "BV", "BW", "BY", "BZ",
  "CA", "CC", "CD", "CF", "CG", "CH", "CI", "CK", "CL", "CM", "CN", "CO", "CR", "CU", "CV", "CW", "CX", "CY", "CZ",
  "DE", "DJ", "DK", "DM", "DO", "DZ", "EC", "EE", "EG", "EH", "ER", "ES", "ET",
  "FI", "FJ", "FK", "FM", "FO", "FR", "GA", "GB", "GD", "GE", "GF", "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS", "GT", "GU", "GW", "GY",
  "HK", "HM", "HN", "HR", "HT", "HU", "ID", "IE", "IL", "IM", "IN", "IO", "IQ", "IR", "IS", "IT",
  "JE", "JM", "JO", "JP", "KE", "KG", "KH", "KI", "KM", "KN", "KP", "KR", "KW", "KY", "KZ",
  "LA", "LB", "LC", "LI", "LK", "LR", "LS", "LT", "LU", "LV", "LY",
  "MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK", "ML", "MM", "MN", "MO", "MP", "MQ", "MR", "MS", "MT", "MU", "MV", "MW", "MX", "MY", "MZ",
  "NA", "NC", "NE", "NF", "NG", "NI", "NL", "NO", "NP", "NR", "NU", "NZ", "OM",
  "PA", "PE", "PF", "PG", "PH", "PK", "PL", "PM", "PN", "PR", "PS", "PT", "PW", "PY", "QA",
  "RE", "RO", "RS", "RU", "RW",
  "SA", "SB", "SC", "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM", "SN", "SO", "SR", "SS", "ST", "SV", "SX", "SY", "SZ",
  "TC", "TD", "TF", "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO", "TR", "TT", "TV", "TW", "TZ",
  "UA", "UG", "UM", "US", "UY", "UZ", "VA", "VC", "VE", "VG", "VI", "VN", "VU",
  "WF", "WS", "YE", "YT", "ZA", "ZM", "ZW",
] as const;

/** Conservé pour compatibilité : tous les codes acceptés. */
export const COUNTRY_CODES = ALL_COUNTRY_CODES;
export type CountryCode = (typeof ALL_COUNTRY_CODES)[number];

const COUNTRY_SET = new Set<string>(ALL_COUNTRY_CODES);
export function isCountryCode(value: unknown): value is CountryCode {
  return typeof value === "string" && COUNTRY_SET.has(value);
}

const regionNames = new Intl.DisplayNames(["fr"], { type: "region" });

export function countryLabel(code: string): string {
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
}

const PRIORITY_SET = new Set<string>(PRIORITY_COUNTRY_CODES);

/** Pays couverts par SasPay en tête (Bénin d'abord), puis tous les autres par ordre alphabétique. */
export const COUNTRY_OPTIONS: { value: CountryCode; label: string }[] = [
  ...PRIORITY_COUNTRY_CODES.map((code) => ({ value: code as CountryCode, label: countryLabel(code) })),
  ...ALL_COUNTRY_CODES.filter((code) => !PRIORITY_SET.has(code))
    .map((code) => ({ value: code, label: countryLabel(code) }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr")),
];

/** Fuseau principal de chaque pays prioritaire (la RD Congo en a deux : Kinshasa à l'ouest, Lubumbashi à l'est). */
export const COUNTRY_TIMEZONES: Record<(typeof PRIORITY_COUNTRY_CODES)[number], readonly string[]> = {
  BJ: ["Africa/Porto-Novo"],
  BF: ["Africa/Ouagadougou"],
  CI: ["Africa/Abidjan"],
  ML: ["Africa/Bamako"],
  NE: ["Africa/Niamey"],
  SN: ["Africa/Dakar"],
  TG: ["Africa/Lome"],
  GN: ["Africa/Conakry"],
  CM: ["Africa/Douala"],
  CG: ["Africa/Brazzaville"],
  GA: ["Africa/Libreville"],
  CD: ["Africa/Kinshasa", "Africa/Lubumbashi"],
  RW: ["Africa/Kigali"],
  GH: ["Africa/Accra"],
  NG: ["Africa/Lagos"],
  KE: ["Africa/Nairobi"],
  UG: ["Africa/Kampala"],
  TZ: ["Africa/Dar_es_Salaam"],
  ZM: ["Africa/Lusaka"],
  MW: ["Africa/Blantyre"],
  SL: ["Africa/Freetown"],
  GM: ["Africa/Banjul"],
  MZ: ["Africa/Maputo"],
};

/**
 * Fuseau IANA valide ET compatible avec la contrainte de la base
 * (profiles_timezone_format : lettres, « _ », jusqu'à deux « / »).
 */
export function isValidTimezone(timezone: unknown): timezone is string {
  if (typeof timezone !== "string" || timezone.length < 3 || timezone.length > 64) return false;
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(timezone)) return false;
  try {
    new Intl.DateTimeFormat("fr-FR", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/** Décalage lisible d'un fuseau à une date donnée : « UTC+1 », « UTC », « UTC-5 », « UTC+5:30 ». */
export function utcOffsetLabel(timezone: string, at: Date = new Date()): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "shortOffset" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value;
    if (!part || part === "GMT" || /^GMT[+-]0?0?(:00)?$/.test(part)) return "UTC";
    return part.replace("GMT", "UTC");
  } catch {
    return "";
  }
}

/** Nom lisible d'un fuseau : « Dakar », « Dar es Salaam », « Kinshasa ». */
export function timezoneCity(timezone: string): string {
  return (timezone.split("/").pop() ?? timezone).replace(/_/g, " ");
}

function timezoneOptionLabel(timezone: string, country?: string): string {
  const offset = utcOffsetLabel(timezone);
  const place = country ? `${countryLabel(country)} (${timezoneCity(timezone)})` : timezone.replace(/_/g, " ");
  return offset ? `${place} — ${offset}` : place;
}

/** Tous les fuseaux IANA connus de l'environnement (repli : ceux des pays prioritaires + UTC). */
function allTimezones(): string[] {
  try {
    const intl = Intl as typeof Intl & { supportedValuesOf?: (key: "timeZone") => string[] };
    const list = intl.supportedValuesOf?.("timeZone");
    if (list && list.length > 0) return list;
  } catch {
    /* environnement sans Intl.supportedValuesOf */
  }
  return [...Object.values(COUNTRY_TIMEZONES).flat(), "UTC"];
}

/**
 * Fuseaux proposés : ceux des pays couverts par SasPay en tête, puis tous les
 * autres fuseaux IANA (tout fuseau valide est accepté). Calculés à l'appel (les
 * décalages changent avec l'heure d'été) : à appeler côté SERVEUR et à passer au
 * formulaire, pour que le serveur et le navigateur affichent la même liste.
 */
export function getTimezoneOptions(): { value: string; label: string }[] {
  const seen = new Set<string>();
  const priority: { value: string; label: string }[] = [];
  for (const code of PRIORITY_COUNTRY_CODES) {
    for (const tz of COUNTRY_TIMEZONES[code]) {
      if (seen.has(tz) || !isValidTimezone(tz)) continue;
      seen.add(tz);
      priority.push({ value: tz, label: timezoneOptionLabel(tz, code) });
    }
  }
  const rest = allTimezones()
    .filter((tz) => !seen.has(tz) && isValidTimezone(tz))
    .sort((a, b) => a.localeCompare(b))
    .map((tz) => ({ value: tz, label: timezoneOptionLabel(tz) }));
  if (!seen.has("UTC") && !rest.some((o) => o.value === "UTC")) rest.push({ value: "UTC", label: "UTC" });
  return [...priority, ...rest];
}

/** Libellé d'un fuseau quelconque : « Sénégal (Dakar) — UTC » ou « Europe/Paris — UTC+1 ». */
export function timezoneLabel(timezone: string): string {
  for (const code of PRIORITY_COUNTRY_CODES) {
    if (COUNTRY_TIMEZONES[code].includes(timezone)) return timezoneOptionLabel(timezone, code);
  }
  return timezoneOptionLabel(timezone);
}
