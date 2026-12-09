"use client";

import Link from "next/link";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import type { ComboOffer, QuoteResult } from "@/lib/combos/schemas";

/**
 * Confirmation AVANT tout débit : coût exact (remise comprise), mode de paiement,
 * solde avant / après, matchs exclus et non facturés. Si le paiement est impossible,
 * la base indique l'offre adaptée (acheter un pack, passer au niveau supérieur).
 */

const OFFER_LABELS: Record<ComboOffer, string> = {
  pay_with_credits: "Acheter un pack de crédits",
  buy_pack: "Acheter un pack",
  upgrade: "Voir les offres",
};

const EXCLUSION: Record<string, string> = {
  FINISHED: "terminé",
  LOCKED: "commencé ou verrouillé",
  HIDDEN: "indisponible",
};

const credits = (n: number) => `${n} crédit${n > 1 ? "s" : ""}`;

export function ComboConfirmDialog({
  open,
  onOpenChange,
  quote,
  labels,
  title,
  pending,
  onConfirm,
  backHref,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  quote: QuoteResult | null;
  labels: Map<number, string>;
  title: string;
  pending: boolean;
  onConfirm: (credits: number) => void;
  backHref: string;
}) {
  const offerHref = `/recharger?next=${encodeURIComponent(backHref)}`;
  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            {!quote ? (
              <p className="mt-2 text-sm">Calcul du coût…</p>
            ) : quote.ok ? (
              <div className="mt-2 space-y-3 text-sm">
                <ul className="space-y-1">
                  {quote.quote.legs.map((leg) => (
                    <li key={leg.fixture_id} className="flex justify-between gap-3">
                      <span className="min-w-0 truncate">
                        {labels.get(leg.fixture_id) ?? `Match ${leg.fixture_id}`}
                        {leg.status === "excluded" ? (
                          <span className="text-muted-foreground"> · {EXCLUSION[leg.reason ?? ""] ?? "exclu"}, non facturé</span>
                        ) : leg.mode === "live" ? (
                          <span className="font-semibold text-[#dc2626]"> · en direct</span>
                        ) : leg.is_regen ? (
                          <span className="text-muted-foreground"> · régénération</span>
                        ) : null}
                      </span>
                      <span className="shrink-0 tabular-nums">{leg.status === "excluded" ? "—" : leg.via === "subscription" ? "inclus" : credits(leg.credits ?? 0)}</span>
                    </li>
                  ))}
                </ul>
                <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t border-border pt-2">
                  {quote.quote.discount_pct > 0 ? (
                    <>
                      <dt>Sous-total</dt>
                      <dd className="text-right tabular-nums">{credits(quote.quote.subtotal)}</dd>
                      <dt>Remise combiné</dt>
                      <dd className="text-right tabular-nums">−{quote.quote.discount_pct} %</dd>
                    </>
                  ) : null}
                  <dt className="font-semibold">À payer</dt>
                  <dd className="text-right font-semibold tabular-nums">{quote.quote.credits === 0 ? "Inclus" : credits(quote.quote.credits)}</dd>
                  {quote.quote.credits > 0 ? (
                    <>
                      <dt>Crédits de pack</dt>
                      <dd className="text-right tabular-nums">
                        {quote.quote.balance.pack_credits} → {quote.quote.balance.pack_credits - quote.quote.credits}
                      </dd>
                    </>
                  ) : null}
                  {quote.quote.balance.subscription?.legs_left != null ? (
                    <>
                      <dt>Matchs Illimité restants aujourd&apos;hui</dt>
                      <dd className="text-right tabular-nums">{quote.quote.balance.subscription.legs_left}</dd>
                    </>
                  ) : null}
                </dl>
                <p className="text-xs text-muted-foreground">
                  Un match dont l&apos;analyse échoue ou qui commence pendant la génération n&apos;est pas facturé : ses crédits sont rendus.
                </p>
              </div>
            ) : (
              <div className="mt-2 space-y-2 text-sm">
                <p role="alert" className="text-destructive">
                  {quote.message}
                </p>
                {quote.balance ? (
                  <p className="text-muted-foreground">
                    Crédits de pack disponibles : {quote.balance.pack_credits}
                    {typeof quote.total === "number" ? ` · coût : ${credits(quote.total)}` : ""}
                  </p>
                ) : null}
              </div>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Annuler</AlertDialogCancel>
          {quote && !quote.ok && quote.offer ? (
            <Link href={offerHref} className={buttonVariants()}>
              {OFFER_LABELS[quote.offer]}
            </Link>
          ) : quote?.ok ? (
            <Button variant="hero" disabled={pending} onClick={() => onConfirm(quote.quote.credits)}>
              {pending ? "Lancement…" : quote.quote.credits === 0 ? "Confirmer (inclus)" : `Confirmer (${credits(quote.quote.credits)})`}
            </Button>
          ) : null}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
