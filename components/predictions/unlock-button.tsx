"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRefreshAll } from "@/lib/navigation/use-refresh-all";
import { useState, useTransition } from "react";
import { toast } from "sonner";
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
import { unlockPredictionAction } from "@/lib/credits/actions";
import { formatCredits } from "@/lib/utils/format";

type Props = {
  fixtureId: number;
  /** null = match complet. */
  marketCode: string | null;
  /** Libellé de ce qui est débloqué (« Score exact », « le match complet »). */
  label: string;
  /** Prix AFFICHÉ en crédits (calculé par la base) ; le serveur le recalcule au déblocage. */
  price: number;
  balance: number;
  buttonLabel: string;
  /** Payable par un pack ou l'abonnement Illimité (calculé par la base). */
  included?: boolean;
  /** Crédits de packs disponibles (null = abonnement Illimité). */
  quotaRemaining?: number | null;
  /** Crédits de pack qui seront débités (0 = abonnement Illimité). */
  packCost?: number;
  variant?: "default" | "outline" | "hero";
  /** Classes du bouton déclencheur (mise en forme uniquement). */
  className?: string;
};

const SUBSCRIPTION_CODES = new Set(["NO_SUBSCRIPTION", "PLAN_REQUIRED", "QUOTA_EXHAUSTED", "INSUFFICIENT_BALANCE"]);

export function UnlockButton({
  fixtureId,
  marketCode,
  label,
  price,
  balance,
  buttonLabel,
  included = false,
  quotaRemaining = null,
  packCost = 0,
  variant = "default",
  className,
}: Props) {
  const router = useRouter();
  const refreshAll = useRefreshAll();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<{ message: string; subscribe: boolean } | null>(null);
  const insufficient = !included && balance < price;
  const subscribeHref = `/recharger?next=${encodeURIComponent(`/matchs/${fixtureId}`)}`;

  function confirm() {
    if (pending) return; // double clic
    setError(null);
    startTransition(async () => {
      const result = await unlockPredictionAction(fixtureId, marketCode);
      if (result.ok) {
        toast.success(
          result.via === "subscription"
            ? result.packCreditsSpent > 0
              ? `Débloqué : ${label}. ${result.packCreditsSpent} crédits de pack utilisés${result.quotaRemaining !== null ? ` (${result.quotaRemaining} restant${result.quotaRemaining > 1 ? "s" : ""} dans ce pack)` : ""}.`
              : `Débloqué : ${label}. Inclus dans votre abonnement Illimité.`
            : `Débloqué : ${label}. ${formatCredits(result.creditsSpent)} dépensé${result.creditsSpent > 1 ? "s" : ""}, nouveau solde : ${formatCredits(result.newBalance)}.`,
        );
        setOpen(false);
        refreshAll(); // carte, analyse, quota et solde rechargés partout depuis le serveur
        return;
      }
      if (result.code === "ALREADY_UNLOCKED") {
        toast.info(result.message);
        setOpen(false);
        refreshAll();
        return;
      }
      setError({ message: result.message, subscribe: SUBSCRIPTION_CODES.has(result.code) });
      if (result.code === "MATCH_STARTED" || result.code === "MAINTENANCE" || result.code === "QUOTA_EXHAUSTED") router.refresh();
    });
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <Button variant={variant} size="sm" onClick={() => setOpen(true)} disabled={pending} className={className}>
        {buttonLabel}
      </Button>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Débloquer {label}</AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            {included ? (
              <p className="mt-2 text-sm">
                {packCost === 0 || quotaRemaining === null
                  ? "Inclus dans votre abonnement Illimité : aucun crédit utilisé."
                  : `${packCost} crédits de pack seront utilisés. Il vous restera ${Math.max(0, quotaRemaining - packCost)} crédit${quotaRemaining - packCost > 1 ? "s" : ""} de pack.`}
              </p>
            ) : (
              <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
                <dt>Prix</dt>
                <dd className="text-right font-medium tabular-nums">{formatCredits(price)}</dd>
                <dt>Solde actuel</dt>
                <dd className="text-right tabular-nums">{formatCredits(balance)}</dd>
                <dt>Solde après</dt>
                <dd className="text-right tabular-nums">{insufficient ? "—" : formatCredits(balance - price)}</dd>
              </dl>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {insufficient ? (
          <p className="text-sm text-destructive">Achetez un pack de crédits ou l&apos;abonnement Illimité pour accéder à ce pronostic.</p>
        ) : error ? (
          <p className="text-sm text-destructive" role="alert">
            {error.message}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Annuler</AlertDialogCancel>
          {insufficient || error?.subscribe ? (
            <Link href={subscribeHref} className={buttonVariants()}>
              Voir les offres
            </Link>
          ) : (
            <Button onClick={confirm} disabled={pending}>
              {pending ? "Déblocage…" : included ? (packCost > 0 ? `Utiliser ${packCost} crédits` : "Utiliser mon abonnement") : `Confirmer (${formatCredits(price)})`}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
