"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BellIcon, BellOffIcon, Loader2Icon, RadioIcon, SparklesIcon } from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/layout/empty-state";
import { Button } from "@/components/ui/button";
import { generateLiveCouponAction } from "@/lib/live/actions";
import { detectGoals, snapshotScores } from "@/lib/live/goals";
import { isGeneratable, type LiveFeed, type LiveMatchView } from "@/lib/live/types";
import { LiveMatchCard } from "./live-match-card";

export const LIVE_POLL_MS = 15_000;
const GOAL_FLASH_MS = 2_700;
const MAX_LINES = 10;
const ALERTS_KEY = "pronex-live-alerts";

export type LiveQuote = { ok: true; via: "pack" | "subscription"; unitCost: number } | { ok: false; message: string };

function readAlertsPref(): boolean {
  try {
    return localStorage.getItem(ALERTS_KEY) === "on";
  } catch {
    return false;
  }
}

export function LiveBoard({ initial, quote }: { initial: LiveFeed; quote: LiveQuote }) {
  const router = useRouter();
  const [matches, setMatches] = useState<LiveMatchView[]>(initial.matches);
  const [updatedAt, setUpdatedAt] = useState(initial.serverTime);
  const [offline, setOffline] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [flash, setFlash] = useState<Set<number>>(new Set());
  const [alerts, setAlerts] = useState(false);
  const [pending, startTransition] = useTransition();
  const scores = useRef(snapshotScores(initial.matches));

  // Préférence lue après l'hydratation (le serveur ne connaît ni localStorage ni la permission).
  useEffect(() => {
    const id = setTimeout(() => {
      setAlerts(readAlertsPref() && typeof Notification !== "undefined" && Notification.permission === "granted");
    }, 0);
    return () => clearTimeout(id);
  }, []);

  const announce = useCallback(
    (list: LiveMatchView[]) => {
      const goals = detectGoals(scores.current, list);
      scores.current = snapshotScores(list);
      if (goals.length === 0) return;
      setFlash((prev) => new Set([...prev, ...goals.map((g) => g.fixtureId)]));
      setTimeout(() => {
        setFlash((prev) => {
          const next = new Set(prev);
          goals.forEach((g) => next.delete(g.fixtureId));
          return next;
        });
      }, GOAL_FLASH_MS);
      for (const g of goals) {
        const body = `${g.scorer ? `${g.scorer} (${g.team})` : g.team} · ${g.score}`;
        toast.success(`BUT ! ${body}`);
        if (alerts && typeof Notification !== "undefined" && Notification.permission === "granted") {
          try {
            new Notification("BUT ! · PRONEX Live", { body, icon: "/icon.png", tag: `goal-${g.fixtureId}-${g.score}` });
          } catch {
            // Certains navigateurs mobiles refusent les notifications hors service worker : le toast suffit.
          }
        }
      }
    },
    [alerts],
  );

  useEffect(() => {
    let stopped = false;
    async function poll() {
      if (document.hidden && !alerts) return;
      try {
        const res = await fetch("/api/live", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const feed = (await res.json()) as LiveFeed;
        if (stopped) return;
        announce(feed.matches);
        setMatches(feed.matches);
        setUpdatedAt(feed.serverTime);
        setOffline(false);
        setSelected((sel) => sel.filter((id) => feed.matches.some((m) => m.fixtureId === id && isGeneratable(m))));
      } catch {
        if (!stopped) setOffline(true);
      }
    }
    const timer = setInterval(poll, LIVE_POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [announce, alerts]);

  async function toggleAlerts() {
    if (alerts) {
      setAlerts(false);
      try {
        localStorage.setItem(ALERTS_KEY, "off");
      } catch {}
      return;
    }
    if (typeof Notification === "undefined") {
      toast.info("Votre navigateur ne gère pas les notifications. Les buts restent signalés sur cette page.");
      return;
    }
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (permission !== "granted") {
      toast.info("Notifications refusées par le navigateur. Les buts restent signalés sur cette page.");
      return;
    }
    setAlerts(true);
    try {
      localStorage.setItem(ALERTS_KEY, "on");
    } catch {}
    toast.success("Alertes de but activées tant que la page Live est ouverte.");
  }

  function toggle(id: number) {
    setSelected((sel) => {
      if (sel.includes(id)) return sel.filter((x) => x !== id);
      if (sel.length >= MAX_LINES) {
        toast.info(`${MAX_LINES} matchs au maximum par coupon.`);
        return sel;
      }
      return [...sel, id];
    });
  }

  function generate() {
    startTransition(async () => {
      const result = await generateLiveCouponAction(selected);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(result.creditsSpent > 0 ? `Coupon généré · ${result.creditsSpent} crédits utilisés` : "Coupon généré");
      router.push(`/live/coupons/${result.couponId}`);
    });
  }

  const live = matches.filter((m) => m.isLive);
  const ended = matches.filter((m) => !m.isLive);
  const cost = quote.ok && quote.via === "pack" ? selected.length * quote.unitCost : 0;
  const time = new Date(updatedAt).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <div className="space-y-5 pb-28">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {offline ? "Connexion perdue, nouvelle tentative…" : `Actualisé à ${time} · toutes les 15 s`}
        </span>
        <Button type="button" variant="outline" size="sm" onClick={toggleAlerts}>
          {alerts ? <BellIcon aria-hidden /> : <BellOffIcon aria-hidden />}
          {alerts ? "Alertes de but activées" : "Activer les alertes de but"}
        </Button>
      </div>

      {live.length === 0 ? (
        <EmptyState title="Aucun match en direct pour le moment" icon={RadioIcon}>
          Les matchs des compétitions suivies apparaissent ici dès le coup d&apos;envoi.{" "}
          <Link href="/matchs" className="font-medium underline underline-offset-4">
            Voir le programme
          </Link>
        </EmptyState>
      ) : (
        <section aria-label="Matchs en direct" className="grid gap-4 md:grid-cols-2">
          {live.map((m) => (
            <LiveMatchCard
              key={m.fixtureId}
              match={m}
              selected={selected.includes(m.fixtureId)}
              onToggle={() => toggle(m.fixtureId)}
              goalFlash={flash.has(m.fixtureId)}
            />
          ))}
        </section>
      )}

      {ended.length > 0 ? (
        <section aria-label="Matchs terminés" className="space-y-3">
          <h2 className="text-sm font-semibold text-muted-foreground">Tout juste terminés</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {ended.map((m) => (
              <LiveMatchCard key={m.fixtureId} match={m} selected={false} goalFlash={false} />
            ))}
          </div>
        </section>
      ) : null}

      {selected.length > 0 ? (
        <div className="fixed inset-x-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-40 px-4 lg:bottom-6">
          <div className="mx-auto flex max-w-2xl items-center gap-3 rounded-[20px] bg-[#042644] p-3 text-[#fff] shadow-2xl [html.pxdark_&]:bg-[#16181c] [html.pxdark_&]:ring-1 [html.pxdark_&]:ring-white/10">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold">
                {selected.length} match{selected.length > 1 ? "s" : ""} sélectionné{selected.length > 1 ? "s" : ""}
              </p>
              <p className="truncate text-xs text-[#fff]/70">
                {quote.ok
                  ? quote.via === "subscription"
                    ? "Inclus dans votre abonnement Illimité"
                    : `${cost} crédits · ${quote.unitCost} par ligne`
                  : quote.message}
              </p>
            </div>
            {quote.ok ? (
              <Button type="button" variant="hero" size="lg" onClick={generate} disabled={pending} className="shrink-0">
                {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : <SparklesIcon aria-hidden />}
                {pending ? "Analyse du direct…" : "Générer le coupon"}
              </Button>
            ) : (
              <Link href="/recharger" className="shrink-0 rounded-full bg-[#c9f13e] px-4 py-2.5 text-sm font-semibold text-[#000]">
                Recharger
              </Link>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
