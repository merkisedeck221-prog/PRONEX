"use client";

import { useActionState, useState } from "react";
import { NetworkLogo } from "@/components/payments/network-logo";
import { MOBILE_MONEY_PHONE_RULES } from "@/lib/payments/mobile-money";
import {
  MOBILE_MONEY_COUNTRIES,
  MOBILE_MONEY_COUNTRY_NAMES,
  MOBILE_MONEY_NETWORK_INFO,
  networksOfCountry,
  type MobileMoneyCountry,
  type MobileMoneyNetwork,
} from "@/lib/payments/types";
import { startFreeTopupAction, startSubscriptionAction, type StartSubscriptionState } from "@/lib/subscriptions/actions";
import { cn } from "@/lib/utils";

/**
 * Achat d'un pack ou de l'abonnement. Seuls le code de l'offre, `next` et, pour le
 * mobile money, le réseau, le numéro et (Orange CI / BF) le code de paiement sont
 * envoyés. Le pays ne sert qu'à filtrer les réseaux : le serveur le déduit du réseau : jamais de prix ni de durée
 * (lus en base par start_subscription). Le serveur revalide tout.
 */
export function SubscribeForm({
  planCode,
  amountXof,
  next,
  label,
  disabled,
  featured,
  mobileMoney,
  defaultPhone,
  defaultCountry,
}: {
  /** Pack ou abonnement choisi (sinon : recharge libre avec `amountXof`). */
  planCode?: string;
  /** Recharge libre : montant saisi (le serveur recalcule crédits et niveau). */
  amountXof?: number;
  next: string;
  label: string;
  disabled?: boolean;
  featured?: boolean;
  /** Paiement mobile money (SasPay) : demander le réseau et le numéro. */
  mobileMoney?: boolean;
  defaultPhone?: string | null;
  /** Pays du profil : présélectionné s'il fait partie des pays où PRONEX encaisse. */
  defaultCountry?: string | null;
}) {
  const [state, action, pending] = useActionState<StartSubscriptionState, FormData>(
    amountXof === undefined ? startSubscriptionAction : startFreeTopupAction,
    null,
  );
  const [open, setOpen] = useState(false);
  const initialCountry: MobileMoneyCountry = (MOBILE_MONEY_COUNTRIES as readonly string[]).includes(defaultCountry ?? "")
    ? (defaultCountry as MobileMoneyCountry)
    : "BJ";
  const [country, setCountry] = useState<MobileMoneyCountry>(initialCountry);
  const networks = networksOfCountry(country);
  const [network, setNetwork] = useState<MobileMoneyNetwork>(networks[0]);
  const selected = networks.includes(network) ? network : networks[0];
  const preOtp = MOBILE_MONEY_NETWORK_INFO[selected].preOtp;
  const phoneRule = MOBILE_MONEY_PHONE_RULES[country];
  // Le numéro du profil n'est proposé que s'il porte l'indicatif du pays choisi (ou s'il est local au Bénin).
  const profilePhone = defaultPhone?.replace(/[\s.\-()]/g, "") ?? "";
  const phoneDefault =
    profilePhone.startsWith(`+${phoneRule.dial}`) || (country === "BJ" && !profilePhone.startsWith("+")) ? (defaultPhone ?? "") : "";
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
      {amountXof === undefined ? <input type="hidden" name="planCode" value={planCode} /> : <input type="hidden" name="amountXof" value={amountXof} />}
      <input type="hidden" name="next" value={next} />
      {mobileMoney ? (
        <fieldset className="space-y-3 rounded-2xl border border-border p-3" disabled={pending}>
          <legend className="px-1 text-sm font-semibold">Paiement Mobile Money</legend>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Pays</span>
            <select
              value={country}
              onChange={(e) => {
                const next = e.target.value as MobileMoneyCountry;
                setCountry(next);
                setNetwork(networksOfCountry(next)[0]);
              }}
              className="h-12 w-full rounded-xl border border-border bg-background px-3 text-base"
            >
              {MOBILE_MONEY_COUNTRIES.map((code) => (
                <option key={code} value={code}>
                  {MOBILE_MONEY_COUNTRY_NAMES[code]}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Réseau mobile money">
            {networks.map((code) => (
              <label
                key={code}
                className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-border px-2 py-2.5 text-center text-xs font-semibold transition has-checked:border-[#042644] has-checked:bg-[#042644]/5 has-focus-visible:ring-3 has-focus-visible:ring-[#c9f13e]/60"
              >
                <input
                  type="radio"
                  name="network"
                  value={code}
                  checked={selected === code}
                  onChange={() => setNetwork(code)}
                  required
                  className="sr-only"
                />
                <NetworkLogo network={code} />
                {MOBILE_MONEY_NETWORK_INFO[code].label}
              </label>
            ))}
          </div>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Numéro Mobile Money</span>
            <input
              key={country}
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              defaultValue={phoneDefault}
              placeholder={phoneRule.example}
              className="h-12 w-full rounded-xl border border-border bg-background px-3 text-base"
            />
            <span className="block text-xs text-muted-foreground">
              +{phoneRule.dial} · {phoneRule.hint}
            </span>
          </label>
          {preOtp ? (
            <label className="block space-y-1 text-sm">
              <span className="font-medium">Code de paiement Orange Money</span>
              <input
                key={selected}
                name="otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                maxLength={8}
                className="h-12 w-full rounded-xl border border-border bg-background px-3 text-base"
              />
              <span className="block text-xs text-muted-foreground">{preOtp.instructions}</span>
            </label>
          ) : null}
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
