import type { Metadata } from "next";
import { CheckIcon, SparklesIcon } from "lucide-react";
import { TestPaymentBanner } from "@/components/payments/test-payment-banner";
import { safeNextPath } from "@/lib/auth/redirect";
import { requireUser } from "@/lib/auth/session";
import { getWalletBalance } from "@/lib/credits/queries";
import { getPaymentProvider, isProviderUsableBy } from "@/lib/payments";
import { isMaintenanceMode } from "@/lib/payments/queries";
import { AI_LEVEL_LABELS, CATEGORY_LABELS, PLAN_FEATURES, PLAN_LABELS, packCreditsLabel } from "@/lib/subscriptions/levels";
import { getFreeTopupTerms, getMySubscriptions, listActivePlans } from "@/lib/subscriptions/queries";
import { cn } from "@/lib/utils";
import { formatDateTime, resolveTimezone } from "@/lib/utils/dates";
import { formatCredits, formatXof } from "@/lib/utils/format";
import { FreeTopupCard } from "./free-topup-card";
import { SubscribeForm } from "./subscribe-form";

export const metadata: Metadata = { title: "Packs et abonnement · PRONEX IA" };

function currentProvider() {
  try {
    return getPaymentProvider();
  } catch {
    return null;
  }
}

/**
 * Offres PRONEX IA (décision du porteur du 01/12/2026) : 3 packs de crédits à
 * niveau (6 crédits par pronostic, crédits valables 30 jours) et l'abonnement
 * mensuel Illimité. Prix, crédits, niveaux et catégories LUS EN BASE ; les
 * droits sont appliqués par la base au moment du déblocage.
 */
export default async function AbonnementsPage({ searchParams }: PageProps<"/recharger">) {
  const user = await requireUser();
  const next = safeNextPath((await searchParams).next, "/recharger");
  const [plans, mine, balance, maintenance, freeTerms] = await Promise.all([
    listActivePlans(),
    getMySubscriptions(user.id),
    getWalletBalance(user.id),
    isMaintenanceMode(),
    getFreeTopupTerms(),
  ]);
  const timezone = resolveTimezone(user.profile.timezone);
  const configured = currentProvider();
  // Audit C1 : en production, le paiement simulé n'est proposé qu'aux administrateurs.
  const provider = configured && isProviderUsableBy(configured, user.profile.role) ? configured : null;
  const comingSoon = configured !== null && provider === null;
  const current = mine.current;

  return (
    <main className="w-full flex-1">
      <div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-10">
        <header className="space-y-2">
          <p className="text-xs font-semibold tracking-[0.3em] text-muted-foreground uppercase">PRONEX IA</p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Packs et abonnement</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Un pack donne des crédits valables 30 jours : chaque pronostic débloqué utilise 6 crédits. Plus le pack est élevé, plus
            l&apos;analyse est approfondie. L&apos;abonnement Illimité donne tout pendant 30 jours, sans consommer de crédits.
            L&apos;IA ne garantit jamais un résultat et signale toujours les données manquantes.
          </p>
        </header>

        {current || mine.packs.length > 0 ? (
          <section aria-labelledby="mes-credits" className="rounded-[20px] bg-[#042644] p-5 text-[#fff] sm:p-6">
            <h2 id="mes-credits" className="flex items-center gap-2 text-sm tracking-[0.2em] text-[#fff]/70 uppercase">
              <SparklesIcon className="size-4 text-[#c9f13e]" aria-hidden />
              Mes packs et abonnement
            </h2>
            {current ? (
              <p className="mt-2 text-2xl font-semibold">
                Abonnement {PLAN_LABELS[current.plan_code]} · jusqu&apos;au {formatDateTime(current.ends_at, timezone)}
              </p>
            ) : (
              <p className="mt-2 text-2xl font-semibold">
                {mine.packCredits} crédit{mine.packCredits > 1 ? "s" : ""} de pack · {Math.floor(mine.packCredits / 6)} pronostic
                {Math.floor(mine.packCredits / 6) > 1 ? "s" : ""}
              </p>
            )}
            {mine.packs.length > 0 ? (
              <ul className="mt-3 space-y-1 text-sm text-[#fff]/85">
                {mine.packs.map((pack) => (
                  <li key={pack.id}>
                    Pack {PLAN_LABELS[pack.plan_code]} (niveau {AI_LEVEL_LABELS[pack.ai_level]}) :{" "}
                    {packCreditsLabel(Math.max(0, (pack.quota_total ?? 0) - pack.quota_used))} · expire le{" "}
                    {formatDateTime(pack.ends_at, timezone)}
                  </li>
                ))}
              </ul>
            ) : null}
            {mine.upcoming.length > 0 ? (
              <p className="mt-3 text-sm text-[#fff]/70">
                Ensuite : {mine.upcoming.map((s) => `${PLAN_LABELS[s.plan_code]} à partir du ${formatDateTime(s.starts_at, timezone)}`).join(" ; ")}.
              </p>
            ) : null}
          </section>
        ) : null}

        {provider?.isTest ? <TestPaymentBanner /> : null}
        {maintenance ? (
          <p className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm" role="alert">
            Les achats sont momentanément suspendus pour maintenance. Réessayez plus tard.
          </p>
        ) : null}
        {comingSoon ? (
          <p className="rounded-xl border border-border bg-card p-4 text-sm" role="status">
            <strong className="font-semibold">Paiement bientôt disponible.</strong> Le paiement par Mobile Money ouvrira très
            prochainement. Les offres ci-dessous vous présentent les tarifs.
          </p>
        ) : !provider ? (
          <p className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm" role="alert">
            Le paiement est momentanément indisponible.
          </p>
        ) : null}

        {plans.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-muted-foreground">
            Aucune offre n&apos;est disponible pour le moment.
          </p>
        ) : (
          <ul className="pronex-stagger grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {plans.map((plan) => {
              const featured = plan.code === "PREMIUM";
              return (
                <li key={plan.code} className={cn("pronex-lift relative rounded-[20px] p-[2px]", featured ? "bg-[#c9f13e]" : "bg-border")}>
                  <article className="flex h-full flex-col gap-4 rounded-[18px] bg-card p-6">
                    <div className="flex min-h-7 items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold tracking-[0.2em] uppercase">
                        {plan.kind === "pack" ? "Pack " : ""}
                        {PLAN_LABELS[plan.code]}
                      </h2>
                      {featured ? (
                        <span className="rounded-full bg-[#c9f13e] px-3 py-1 text-xs font-semibold text-[#000]">Recommandé</span>
                      ) : null}
                    </div>
                    <div>
                      <p className="text-3xl font-bold tabular-nums">{formatXof(plan.price_xof)}</p>
                      <p className="text-sm text-muted-foreground">
                        {plan.kind === "pack"
                          ? `crédits valables ${plan.duration_days} jours · niveau ${AI_LEVEL_LABELS[plan.ai_level]}`
                          : `abonnement de ${plan.duration_days} jours · niveau ${AI_LEVEL_LABELS[plan.ai_level]}`}
                      </p>
                    </div>
                    <p className="text-sm font-medium">
                      {plan.monthly_quota === null ? "Pronostics illimités, sans crédits" : packCreditsLabel(plan.monthly_quota)}
                      <span className="block text-xs font-normal text-muted-foreground">
                        Catégories : {plan.categories.map((c) => CATEGORY_LABELS[c]).join(", ")}
                      </span>
                    </p>
                    <ul className="space-y-2 text-sm text-muted-foreground">
                      {PLAN_FEATURES[plan.code].map((feature) => (
                        <li key={feature} className="flex gap-2">
                          <CheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                          {feature}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-auto">
                      <SubscribeForm
                        planCode={plan.code}
                        next={next}
                        label={plan.kind === "pack" ? `Acheter le pack ${PLAN_LABELS[plan.code]}` : `S'abonner à ${PLAN_LABELS[plan.code]}`}
                        disabled={maintenance || !provider}
                        featured={featured}
                        mobileMoney={provider?.name === "saspay"}
                        defaultPhone={user.profile.phone}
                        defaultCountry={user.profile.country}
                      />
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        )}

        {freeTerms?.enabled ? (
          <FreeTopupCard
            terms={freeTerms}
            next={next}
            disabled={maintenance || !provider}
            mobileMoney={provider?.name === "saspay"}
            defaultPhone={user.profile.phone}
            defaultCountry={user.profile.country}
          />
        ) : null}

        <div className="space-y-1 text-xs text-muted-foreground">
          <p>
            Packs : 6 crédits par pronostic, crédits valables 30 jours après l&apos;achat (les crédits non utilisés expirent). Plusieurs
            packs peuvent être actifs : les crédits qui expirent le plus tôt sont utilisés d&apos;abord.
          </p>
          <p>
            Abonnement Illimité : 30 jours, sans renouvellement automatique. Si vous en avez déjà un, le nouveau commence à sa date de fin.
          </p>
          <p>Paiement uniquement par Mobile Money (MTN MoMo, Moov Money, Celtiis Cash) via SasPay, confirmé avant toute activation ; les frais Mobile Money sont à la charge du client. Les crédits d&apos;un pronostic de match annulé sont rendus.</p>
          {balance !== null && balance > 0 ? (
            <p>Vos {formatCredits(balance)} déjà acquis restent utilisables pour débloquer des pronostics.</p>
          ) : null}
        </div>
      </div>
    </main>
  );
}
