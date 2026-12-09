"use client";

import { useSyncExternalStore } from "react";
import { CheckIcon, LayersIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CART_MAX, getCartServerSnapshot, getCartSnapshot, subscribeCart, toggleCartItem, writeCart, type CartItem } from "@/lib/combos/cart";
import { cn } from "@/lib/utils";

/** Ajoute / retire un match du panier du Combiné (aucun appel serveur, aucun débit). */
export function AddToComboButton({ item, compact = false, className }: { item: CartItem; compact?: boolean; className?: string }) {
  const items = useSyncExternalStore(subscribeCart, getCartSnapshot, getCartServerSnapshot);
  const inCart = items.some((i) => i.fixtureId === item.fixtureId);

  const toggle = () => {
    const result = toggleCartItem(getCartSnapshot(), item);
    if (result.full) {
      toast.error(`${CART_MAX} matchs au maximum dans un combiné.`);
      return;
    }
    writeCart(result.items);
    if (result.added) toast.success(`${item.home} - ${item.away} ajouté au combiné.`);
  };

  const label = inCart ? `Retirer ${item.home} - ${item.away} du combiné` : `Ajouter ${item.home} - ${item.away} au combiné`;
  if (compact) {
    return (
      <button
        type="button"
        onClick={toggle}
        aria-pressed={inCart}
        aria-label={label}
        title={inCart ? "Dans le combiné" : "Ajouter au combiné"}
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-colors hover:text-foreground",
          inCart && "border-transparent bg-[#c9f13e] text-[#000] hover:text-[#000]",
          className,
        )}
      >
        {inCart ? <CheckIcon className="size-4" aria-hidden /> : <LayersIcon className="size-4" aria-hidden />}
      </button>
    );
  }
  return (
    <Button type="button" variant={inCart ? "secondary" : "outline"} onClick={toggle} aria-pressed={inCart} aria-label={label} className={className}>
      {inCart ? <CheckIcon aria-hidden /> : <LayersIcon aria-hidden />}
      {inCart ? "Dans le combiné" : "Ajouter au combiné"}
    </Button>
  );
}
