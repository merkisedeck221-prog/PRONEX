"use client";

import { useState } from "react";
import { quoteFreeTopup, type FreeTopupTerms } from "@/lib/subscriptions/free-topup";
import { PLAN_LABELS, packCreditsLabel } from "@/lib/subscriptions/levels";
import { formatXof } from "@/lib/utils/format";
import { SubscribeForm } from "./subscribe-form";

const LEVEL_NAMES = { STARTER: "Essentiel", STANDARD: "Intermédiaire", PREMIUM: "Avancé" } as const;

/**
 * Recharge à montant libre. Le calcul affiché (crédits, niveau) n'est qu'un
 * aperçu : seul le montant est envoyé, la base recalcule tout.
 */
export function FreeTopupCard({
  terms,
  next,
  disabled,
  mobileMoney,
  defaultPhone,
  defaultCountry,
}: {
  terms: FreeTopupTerms;
  next: string;
  disabled?: boolean;
  mobileMoney?: boolean;
  defaultPhone?: string | null;
  defaultCountry?: string | null;
}) {
  const [raw, setRaw] = useState(String(terms.min_xof));
  const amount = Number(raw.replace(/\s/g, ""));
  const quote = quoteFreeTopup(amount, terms);
  const message = quote.ok
    ? null
    : quote.code === "AMOUNT_TOO_LOW"
      ? `Minimum : ${formatXof(terms.min_xof)}.`
      : quote.code === "AMOUNT_TOO_HIGH"
        ? `Maximum : ${formatXof(terms.max_xof)}.`
        : "Indiquez un montant en F CFA (nombre entier).";

  return (
    <section aria-labelledby="recharge-libre" className="rounded-[20px] border border-border bg-card p-5 sm:p-6">
      <div className="grid gap-5 md:grid-cols-[1fr_minmax(0,22rem)] md:items-start">
        <div className="space-y-2">
          <h2 id="recharge-libre" className="text-sm font-semibold tracking-[0.2em] uppercase">
            Recharge libre
          </h2>
          <p className="text-sm text-muted-foreground">
            Choisissez votre montant à partir de {formatXof(terms.min_xof)} : {formatXof(terms.xof_per_credit)} = 1 crédit, crédits
            valables 30 jours. Le niveau d&apos;analyse dépend du montant
            {terms.standard_xof ? ` : Intermédiaire dès ${formatXof(terms.standard_xof)}` : ""}
            {terms.premium_xof ? `, Avancé dès ${formatXof(terms.premium_xof)}` : ""}.
          </p>
        </div>
        <div className="space-y-3">
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Montant (F CFA)</span>
            <input
              type="number"
              inputMode="numeric"
              min={terms.min_xof}
              max={terms.max_xof}
              step={1}
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              disabled={disabled}
              aria-describedby="recharge-libre-apercu"
              className="h-12 w-full rounded-xl border border-border bg-background px-3 text-base tabular-nums"
            />
          </label>
          <p id="recharge-libre-apercu" className="text-sm" aria-live="polite">
            {quote.ok ? (
              <>
                <strong className="font-semibold">{packCreditsLabel(quote.credits)}</strong> · niveau {LEVEL_NAMES[quote.planCode]}{" "}
                <span className="text-muted-foreground">(comme le pack {PLAN_LABELS[quote.planCode]})</span>
              </>
            ) : (
              <span className="text-destructive">{message}</span>
            )}
          </p>
          <SubscribeForm
            amountXof={quote.ok ? quote.amountXof : 0}
            next={next}
            label={quote.ok ? `Recharger ${formatXof(quote.amountXof)}` : "Recharger"}
            disabled={disabled || !quote.ok}
            mobileMoney={mobileMoney}
            defaultPhone={defaultPhone}
            defaultCountry={defaultCountry}
          />
        </div>
      </div>
    </section>
  );
}
