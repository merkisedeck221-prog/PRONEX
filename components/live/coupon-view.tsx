"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangleIcon, CopyIcon, Loader2Icon, RefreshCwIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { regenerateLiveLineAction, removeLiveLineAction } from "@/lib/live/actions";
import { couponText, formatOdd } from "@/lib/live/coupon-text";
import { LIVE_MARKET_LABELS, liveSelectionLabel } from "@/lib/live/markets";
import type { LiveCouponLineView } from "@/lib/live/queries";
import { isGeneratable, minuteLabel, type LiveFeed, type LiveMatchView } from "@/lib/live/types";
import { cn } from "@/lib/utils";
import { LiveBadge } from "./live-badge";

const POLL_MS = 15_000;

const RESULT_BADGE: Record<LiveCouponLineView["result"], { label: string; className: string } | null> = {
  pending: null,
  won: { label: "Gagné", className: "bg-[#22C55E]/15 text-[#15803d] [html.pxdark_&]:text-[#4ade80]" },
  lost: { label: "Perdu", className: "bg-[#EF4444]/15 text-[#b91c1c] [html.pxdark_&]:text-[#f87171]" },
  void: { label: "Annulé · crédits rendus", className: "bg-muted text-muted-foreground" },
};

/** Ligne périmée : un but, un but annulé ou un carton rouge est survenu depuis sa génération. */
export function isStale(line: Pick<LiveCouponLineView, "result" | "eventVersionAt">, live: LiveMatchView | undefined): boolean {
  return line.result === "pending" && live !== undefined && live.eventVersion !== line.eventVersionAt;
}

export function CouponView({
  createdAt,
  lines,
  initialMatches,
  timezone,
  unitCostLabel,
}: {
  createdAt: string;
  lines: LiveCouponLineView[];
  initialMatches: LiveMatchView[];
  timezone: string;
  unitCostLabel: string;
}) {
  const router = useRouter();
  const [matches, setMatches] = useState(initialMatches);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const byId = useMemo(() => new Map(matches.map((m) => [m.fixtureId, m])), [matches]);
  const ids = useMemo(() => [...new Set(lines.map((l) => l.fixtureId))], [lines]);
  const anyPending = lines.some((l) => l.result === "pending");

  useEffect(() => {
    if (!anyPending || ids.length === 0) return;
    let stopped = false;
    let lastRefresh = Date.now();
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/live?ids=${ids.join(",")}`, { cache: "no-store" });
        if (!res.ok) return;
        const feed = (await res.json()) as LiveFeed;
        if (stopped) return;
        setMatches(feed.matches);
        // Match terminé : le résultat des lignes arrive avec la résolution (toutes les 15 min).
        if (feed.matches.some((m) => !m.isLive) && Date.now() - lastRefresh > 60_000) {
          lastRefresh = Date.now();
          router.refresh();
        }
      } catch {
        // Réseau momentanément indisponible : nouvelle tentative au prochain passage.
      }
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [anyPending, ids, router]);

  function copy() {
    const text = couponText(
      lines.map((l) => {
        const live = byId.get(l.fixtureId);
        return {
          home: l.home,
          away: l.away,
          scoreHome: live?.goalsHome ?? l.scoreHomeAt,
          scoreAway: live?.goalsAway ?? l.scoreAwayAt,
          minute: live?.isLive ? live.elapsed : l.minuteAt,
          pickLabel: liveSelectionLabel(l.market, l.selection, l.home, l.away),
          probability: l.probability,
          odd: l.odd,
          explanation: l.explanation,
          stale: isStale(l, live),
        };
      }),
      new Date(createdAt),
      timezone,
    );
    navigator.clipboard.writeText(text).then(
      () => toast.success("Coupon copié : prêt à coller."),
      () => toast.error("Copie impossible sur cet appareil."),
    );
  }

  function remove(id: string) {
    setBusy(id);
    startTransition(async () => {
      const r = await removeLiveLineAction(id);
      setBusy(null);
      if (!r.ok) toast.error(r.message ?? "Action impossible.");
      router.refresh();
    });
  }

  function regenerate(id: string) {
    setBusy(id);
    startTransition(async () => {
      const r = await regenerateLiveLineAction(id);
      setBusy(null);
      if (!r.ok) toast.error(r.message);
      else toast.success(r.creditsSpent > 0 ? `Ligne régénérée · ${r.creditsSpent} crédits utilisés` : "Ligne régénérée");
      router.refresh();
    });
  }

  if (lines.length === 0) {
    return <p className="rounded-[20px] bg-card p-6 text-center text-sm text-muted-foreground">Toutes les lignes de ce coupon ont été retirées.</p>;
  }

  const combined = lines.length > 1 && lines.every((l) => l.odd !== null) ? lines.reduce((acc, l) => acc * l.odd!, 1) : null;

  return (
    <div className="space-y-4">
      <ol className="space-y-3">
        {lines.map((line, index) => {
          const live = byId.get(line.fixtureId);
          const stale = isStale(line, live);
          const badge = RESULT_BADGE[line.result];
          const canRegenerate = line.result === "pending" && live !== undefined && isGeneratable(live);
          return (
            <li key={line.id} className={cn("rounded-[20px] border bg-card p-4", stale ? "border-[#F59E0B]" : "border-border")}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Ligne {index + 1}</p>
                  <p className="truncate font-semibold">
                    {line.home} <span className="tabular-nums">{live?.goalsHome ?? line.scoreHomeAt}-{live?.goalsAway ?? line.scoreAwayAt}</span> {line.away}
                  </p>
                </div>
                {live?.isLive ? (
                  <span className="flex shrink-0 items-center gap-1.5">
                    <LiveBadge />
                    <span className="text-sm font-bold tabular-nums text-[#EF4444]">{minuteLabel(live)}</span>
                  </span>
                ) : badge ? (
                  <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold", badge.className)}>{badge.label}</span>
                ) : (
                  <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">Résultat en attente</span>
                )}
              </div>

              {stale ? (
                <p className="mt-3 flex items-center gap-2 rounded-xl bg-[#F59E0B]/15 px-3 py-2 text-xs font-semibold text-[#b45309] [html.pxdark_&]:text-[#fbbf24]">
                  <AlertTriangleIcon className="size-4 shrink-0" aria-hidden />
                  Périmée : un but ou un carton rouge est survenu depuis la génération.
                </p>
              ) : null}

              <div className="mt-3 rounded-2xl bg-muted/60 p-3">
                <p className="text-xs text-muted-foreground">{LIVE_MARKET_LABELS[line.market]}</p>
                <p className="font-bold">{liveSelectionLabel(line.market, line.selection, line.home, line.away)}</p>
                <div className="mt-2 flex items-center gap-3">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-border" aria-hidden>
                    <div className="h-full rounded-full bg-[#042644] [html.pxdark_&]:bg-[#c9f13e]" style={{ width: `${line.probability}%` }} />
                  </div>
                  <span className="text-sm font-bold tabular-nums">{line.probability} %</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Généré à {line.minuteAt === null ? "la mi-temps" : `la ${line.minuteAt}e minute`} sur {line.scoreHomeAt}-{line.scoreAwayAt}
                  {line.odd !== null ? ` · cote indicative ${formatOdd(line.odd)}` : " · cote indisponible"}
                </p>
              </div>
              <p className="mt-3 text-sm">{line.explanation}</p>

              {line.result === "pending" ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => remove(line.id)} disabled={busy !== null}>
                    {busy === line.id ? <Loader2Icon className="animate-spin" aria-hidden /> : <Trash2Icon aria-hidden />}
                    Retirer
                  </Button>
                  {canRegenerate ? (
                    <Button type="button" variant="outline" size="sm" onClick={() => regenerate(line.id)} disabled={busy !== null}>
                      {busy === line.id ? <Loader2Icon className="animate-spin" aria-hidden /> : <RefreshCwIcon aria-hidden />}
                      Régénérer ({unitCostLabel})
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      {combined !== null ? (
        <p className="text-right text-sm">
          Cote combinée indicative : <span className="font-bold tabular-nums">{formatOdd(combined)}</span>
        </p>
      ) : null}

      <Button type="button" variant="hero" size="lg" className="w-full" onClick={copy}>
        <CopyIcon aria-hidden />
        Copier le coupon
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        Probabilités estimées par le modèle PRONEX AI à partir du direct. Cotes indicatives, susceptibles d&apos;avoir changé.
        18+ · Aucun gain garanti · Pronex n&apos;encaisse aucune mise : chacun parie ailleurs, s&apos;il le souhaite.
      </p>
    </div>
  );
}
