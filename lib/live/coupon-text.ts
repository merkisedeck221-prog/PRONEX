/**
 * Texte « Copier le coupon » : clair, prêt à coller (WhatsApp, SMS…), avec les
 * avertissements obligatoires. Fonction PURE.
 */

export type CouponTextLine = {
  home: string;
  away: string;
  scoreHome: number;
  scoreAway: number;
  minute: number | null;
  pickLabel: string;
  probability: number;
  odd: number | null;
  explanation: string;
  stale: boolean;
};

export const COUPON_DISCLAIMER = "18+ · Aucun gain garanti · Jouez de façon responsable.";

export function formatOdd(odd: number): string {
  return odd.toFixed(2).replace(".", ",");
}

export function couponText(lines: readonly CouponTextLine[], generatedAt: Date, timezone: string): string {
  const when = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: timezone }).format(generatedAt);
  const body = lines.map((l, i) => {
    const minute = l.minute === null ? "" : ` (${l.minute}')`;
    const odd = l.odd === null ? "" : ` · cote indicative ${formatOdd(l.odd)}`;
    const stale = l.stale ? "\n   ⚠ Périmée : le match a changé depuis la génération." : "";
    return `${i + 1}. ${l.home} ${l.scoreHome}-${l.scoreAway} ${l.away}${minute}\n   → ${l.pickLabel} · ${l.probability} %${odd}\n   ${l.explanation}${stale}`;
  });
  const combined = lines.every((l) => l.odd !== null) && lines.length > 1
    ? `\nCote combinée indicative : ${formatOdd(lines.reduce((acc, l) => acc * l.odd!, 1))}`
    : "";
  return [`Coupon live PRONEX AI — ${when}`, "", ...body, combined, "", "Probabilités estimées par le modèle PRONEX AI.", COUPON_DISCLAIMER]
    .filter((line, i, all) => !(line === "" && all[i - 1] === ""))
    .join("\n")
    .trim();
}
