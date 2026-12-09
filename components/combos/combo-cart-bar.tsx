"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LayersIcon, Loader2Icon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createComboAction } from "@/lib/combos/actions";
import { getCartServerSnapshot, getCartSnapshot, subscribeCart, writeCart } from "@/lib/combos/cart";

/**
 * Panier flottant du Combiné (au-dessus de la barre de navigation mobile).
 * « Créer le combiné » envoie seulement les identifiants des matchs ; aucun débit :
 * le coût exact est affiché et confirmé sur la page du combiné avant la génération.
 */
export function ComboCartBar({ minLegs }: { minLegs: number }) {
  const items = useSyncExternalStore(subscribeCart, getCartSnapshot, getCartServerSnapshot);
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  if (items.length === 0 || pathname.startsWith("/combines/")) return null;
  const missing = Math.max(0, minLegs - items.length);

  const create = () =>
    startTransition(async () => {
      const result = await createComboAction(null, items.map((i) => i.fixtureId));
      if (!result.ok) toast.error(result.message);
      if (!result.comboId) return;
      writeCart([]);
      router.push(`/combines/${result.comboId}`);
    });

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 px-4 lg:bottom-6">
      <div className="pointer-events-auto mx-auto max-w-md rounded-[20px] border border-border bg-card p-3 shadow-lg">
        {open ? (
          <ul className="mb-3 max-h-48 space-y-1.5 overflow-y-auto">
            {items.map((item) => (
              <li key={item.fixtureId} className="flex items-center justify-between gap-2 text-sm">
                <span className="truncate">
                  {item.home} - {item.away}
                </span>
                <button
                  type="button"
                  onClick={() => writeCart(items.filter((i) => i.fixtureId !== item.fixtureId))}
                  aria-label={`Retirer ${item.home} - ${item.away}`}
                  className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#042644] text-[#fff] [html.pxdark_&]:bg-[#c9f13e] [html.pxdark_&]:text-[#000]">
              <LayersIcon className="size-4" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">
                Combiné : {items.length} match{items.length > 1 ? "s" : ""}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {missing > 0 ? `Encore ${missing} match${missing > 1 ? "s" : ""} au minimum` : open ? "Masquer la liste" : "Voir la liste"}
              </span>
            </span>
          </button>
          <Button type="button" variant="hero" disabled={pending || missing > 0} onClick={create}>
            {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
            Créer
          </Button>
        </div>
      </div>
    </div>
  );
}
