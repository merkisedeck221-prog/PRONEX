import type { Metadata } from "next";
import Link from "next/link";
import { CircleCheckIcon, CircleSlashIcon, CircleXIcon, LoaderCircleIcon } from "lucide-react";
import { notFound } from "next/navigation";
import { TestPaymentBanner } from "@/components/payments/test-payment-banner";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeNextPath } from "@/lib/auth/redirect";
import { requireUser } from "@/lib/auth/session";
import { getWalletBalance } from "@/lib/credits/queries";
import { getOwnTopup } from "@/lib/payments/queries";
import { reconcilePendingTopup } from "@/lib/payments/reconcile";
import { topupIdSchema } from "@/lib/payments/schemas";
import { getMySubscriptions } from "@/lib/subscriptions/queries";
import { PLAN_LABELS, isPlanCode, isSubscriptionPlan, orderLabel } from "@/lib/subscriptions/levels";
import { formatDateTime, resolveTimezone } from "@/lib/utils/dates";
import { formatCredits } from "@/lib/utils/format";
import { AutoRefresh } from "./auto-refresh";

export const metadata: Metadata = { title: "Résultat du paiement · PRONEX IA", robots: { index: false } };

const TITLES = {
  succeeded: "Recharge réussie",
  failed: "Paiement échoué",
  cancelled: "Paiement annulé",
  pending: "Paiement en attente",
} as const;

const STATUS_ICONS = {
  succeeded: { icon: CircleCheckIcon, className: "bg-success/15 text-success" },
  failed: { icon: CircleXIcon, className: "bg-destructive/15 text-red-400" },
  cancelled: { icon: CircleSlashIcon, className: "bg-white/10 text-muted-foreground" },
  pending: { icon: LoaderCircleIcon, className: "bg-pronex-violet/15 text-violet-200 [&_svg]:animate-spin" },
} as const;

function StatusIcon({ status }: { status: keyof typeof STATUS_ICONS }) {
  const { icon: Icon, className } = STATUS_ICONS[status];
  return (
    <span className={`mx-auto mb-2 flex size-14 items-center justify-center rounded-full ${className}`}>
      <Icon className="size-7" aria-hidden />
    </span>
  );
}

export default async function TopupResultPage({ searchParams }: PageProps<"/recharger/resultat">) {
  const user = await requireUser();
  const query = await searchParams;
  const id = topupIdSchema.safeParse(Array.isArray(query.topup) ? query.topup[0] : query.topup);
  if (!id.success) notFound();

  // Recharge en attente : relecture active chez le fournisseur (sa référence enregistrée,
  // jamais une donnée du navigateur), puis lecture de l'état à jour.
  const pending = await getOwnTopup(user.id, id.data);
  if (!pending) notFound();
  await reconcilePendingTopup(pending);
  const [topup, balance, mine] = await Promise.all([getOwnTopup(user.id, id.data), getWalletBalance(user.id), getMySubscriptions(user.id)]);
  if (!topup) notFound();
  const isSubscription = topup.kind === "subscription";
  const isPack = isSubscription && !isSubscriptionPlan(topup.plan_code);
  const planName = isPlanCode(topup.plan_code) ? PLAN_LABELS[topup.plan_code] : "";
  const timezone = resolveTimezone(user.profile.timezone);
  const activated = [mine.current, ...mine.upcoming, ...mine.packs].find((s) => s && s.plan_code === topup.plan_code) ?? null;
  // Recharge libre : les crédits sont ceux de la commande (calculés en base), pas ceux du pack.
  const isFree = isPack && topup.credits > 0;

  const next = safeNextPath(query.next, "/portefeuille");

  return (
    <main className="mx-auto w-full max-w-md flex-1 space-y-6 px-4 py-8">
      {topup.provider === "mock" ? <TestPaymentBanner /> : null}
      <Card>
        <CardHeader className="items-center text-center">
          <StatusIcon status={topup.status} />
          <CardDescription>{isSubscription ? orderLabel(topup) : `Pack ${topup.pack?.name ?? ""}`}</CardDescription>
          <CardTitle>
            <h1 className="text-2xl font-bold">
              {isSubscription && topup.status === "succeeded" ? (isPack ? "Pack activé" : "Abonnement activé") : TITLES[topup.status]}
            </h1>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {topup.status === "succeeded" ? (
            isFree ? (
              <p>{formatCredits(topup.credits)} ajoutés, valables 30 jours, au niveau du pack {planName}.</p>
            ) : isPack ? (
              <p>
                Votre pack {planName} est actif
                {activated && activated.quota_total !== null
                  ? ` : ${activated.quota_total} crédits valables jusqu'au ${formatDateTime(activated.ends_at, timezone)}`
                  : ""}
                .
              </p>
            ) : isSubscription ? (
              <p>
                Votre abonnement {planName} est actif
                {activated ? ` du ${formatDateTime(activated.starts_at, timezone)} au ${formatDateTime(activated.ends_at, timezone)}` : ""}.
              </p>
            ) : (
              <p>{formatCredits(topup.credits)} ont été ajoutés à votre compte.</p>
            )
          ) : topup.status === "failed" ? (
            <p>Le paiement n&apos;a pas abouti. {isSubscription ? (isPack ? "Aucun pack n'a été activé." : "Aucun abonnement n'a été activé.") : "Aucun crédit n'a été ajouté."}</p>
          ) : topup.status === "cancelled" ? (
            <p>Vous avez annulé le paiement. {isSubscription ? (isPack ? "Aucun pack n'a été activé." : "Aucun abonnement n'a été activé.") : "Aucun crédit n'a été ajouté."}</p>
          ) : (
            topup.provider === "saspay" ? (
              <>
                <p className="font-medium">
                  Une demande de paiement a été envoyée sur votre téléphone. Validez-la avec votre code secret Mobile Money.
                </p>
                <AutoRefresh intervalMs={4000} maxMs={180_000} />
              </>
            ) : (
              <AutoRefresh />
            )
          )}
          {!isSubscription ? (
            <p>
              Solde actuel : <span className="font-semibold tabular-nums">{formatCredits(balance ?? 0)}</span>
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Link href={next} className={buttonVariants()}>
              {next.startsWith("/matchs/") ? "Retour au match" : "Continuer"}
            </Link>
            {topup.status === "failed" || topup.status === "cancelled" ? (
              <Link href={`/recharger?next=${encodeURIComponent(next)}`} className={buttonVariants({ variant: "outline" })}>
                Réessayer
              </Link>
            ) : null}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
