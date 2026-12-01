"use client";

import { useActionState } from "react";
import { startSubscriptionAction, type StartSubscriptionState } from "@/lib/subscriptions/actions";
import { cn } from "@/lib/utils";

/**
 * Bouton d'abonnement à une formule. Seuls le code de la formule et `next` sont
 * envoyés : jamais de prix ni de durée (lus en base par start_subscription).
 */
export function SubscribeForm({
  planCode,
  next,
  label,
  disabled,
  featured,
}: {
  planCode: string;
  next: string;
  label: string;
  disabled?: boolean;
  featured?: boolean;
}) {
  const [state, action, pending] = useActionState<StartSubscriptionState, FormData>(startSubscriptionAction, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="planCode" value={planCode} />
      <input type="hidden" name="next" value={next} />
      <button
        type="submit"
        disabled={pending || disabled}
        className={cn(
          "h-11 w-full rounded-full px-4 text-sm font-semibold transition outline-none",
          "focus-visible:ring-3 focus-visible:ring-[#c9f13e]/60 disabled:cursor-not-allowed disabled:opacity-50",
          featured ? "btn-hero bg-[#c9f13e] text-[#000] hover:bg-[#d6f84f]" : "bg-[#042644] text-[#fff] hover:bg-[#042644]/90",
        )}
      >
        {pending ? "Redirection…" : label}
      </button>
      {state?.error ? (
        <p className="text-sm text-destructive" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
