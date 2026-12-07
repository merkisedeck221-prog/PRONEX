"use client";

import { useActionState, useState } from "react";
import { MOBILE_MONEY_LABELS, MOBILE_MONEY_NETWORKS } from "@/lib/payments/types";
import { startSubscriptionAction, type StartSubscriptionState } from "@/lib/subscriptions/actions";
import { cn } from "@/lib/utils";

/**
 * Achat d'un pack ou de l'abonnement. Seuls le code de l'offre, `next` et, pour le
 * mobile money, le réseau et le numéro sont envoyés : jamais de prix ni de durée
 * (lus en base par start_subscription). Le serveur revalide tout.
 */
export function SubscribeForm({
  planCode,
  next,
  label,
  disabled,
  featured,
  mobileMoney,
  defaultPhone,
}: {
  planCode: string;
  next: string;
  label: string;
  disabled?: boolean;
  featured?: boolean;
  /** Paiement mobile money (SasPay) : demander le réseau et le numéro. */
  mobileMoney?: boolean;
  defaultPhone?: string | null;
}) {
  const [state, action, pending] = useActionState<StartSubscriptionState, FormData>(startSubscriptionAction, null);
  const [open, setOpen] = useState(false);
  const buttonClass = cn(
    "h-11 w-full rounded-full px-4 text-sm font-semibold transition outline-none",
    "focus-visible:ring-3 focus-visible:ring-[#c9f13e]/60 disabled:cursor-not-allowed disabled:opacity-50",
    featured ? "btn-hero bg-[#c9f13e] text-[#000] hover:bg-[#d6f84f]" : "bg-[#042644] text-[#fff] hover:bg-[#042644]/90",
  );

  if (mobileMoney && !open) {
    return (
      <button type="button" disabled={disabled} className={buttonClass} onClick={() => setOpen(true)}>
        {label}
      </button>
    );
  }

  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="planCode" value={planCode} />
      <input type="hidden" name="next" value={next} />
      {mobileMoney ? (
        <fieldset className="space-y-3 rounded-2xl border border-border p-3" disabled={pending}>
          <legend className="px-1 text-sm font-semibold">Paiement Mobile Money</legend>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Réseau mobile money">
            {MOBILE_MONEY_NETWORKS.map((network, i) => (
              <label
                key={network}
                className="flex cursor-pointer items-center justify-center rounded-xl border border-border px-2 py-2.5 text-center text-xs font-semibold has-checked:border-[#042644] has-checked:bg-[#042644] has-checked:text-[#fff]"
              >
                <input type="radio" name="network" value={network} defaultChecked={i === 0} required className="sr-only" />
                {MOBILE_MONEY_LABELS[network]}
              </label>
            ))}
          </div>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Numéro Mobile Money</span>
            <input
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              defaultValue={defaultPhone ?? ""}
              placeholder="01 97 00 00 00"
              className="h-12 w-full rounded-xl border border-border bg-background px-3 text-base"
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Vous recevrez une demande de paiement sur ce téléphone : validez-la avec votre code secret. Les frais Mobile Money
            s&apos;ajoutent au prix.
          </p>
        </fieldset>
      ) : null}
      <button type="submit" disabled={pending || disabled} className={buttonClass}>
        {pending ? (mobileMoney ? "Envoi de la demande…" : "Redirection…") : mobileMoney ? "Payer par Mobile Money" : label}
      </button>
      {state?.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
