"use client";

import { Loader2Icon, RefreshCwIcon, ShieldCheckIcon, XIcon } from "lucide-react";
import { TeamLogo } from "@/components/matches/team-logo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { isPrematchComboMarket, PREMATCH_COMBO_MARKET_CODES, PREMATCH_COMBO_MARKET_LABELS } from "@/lib/combos/markets";
import { RISK_LABELS, type LegPhase, type VersionLegRow } from "@/lib/combos/view";
import { LIVE_MARKET_LABELS, type LiveMarket } from "@/lib/live/markets";
import { cn } from "@/lib/utils";
import type { LegRunState } from "./use-combo-generation";

export interface WorkspaceLeg {
  fixtureId: number;
  forcedMarket: string | null;
  home: string;
  away: string;
  homeLogo: string | null;
  awayLogo: string | null;
  competition: string;
  competitionId: number;
  kickoffAt: string;
  kickoffLabel: string;
  phase: LegPhase;
  live: { elapsed: number | null; goalsHome: number; goalsAway: number } | null;
  finalScore: { home: number; away: number } | null;
}

const PHASE: Record<LegPhase, { label: string; className: string }> = {
  prematch: { label: "Avant-match", className: "bg-muted text-muted-foreground" },
  live: { label: "En direct", className: "bg-[#EF4444]/15 text-[#b91c1c] [html.pxdark_&]:text-[#f87171]" },
  finished: { label: "Terminé · exclu", className: "bg-muted text-muted-foreground" },
  locked: { label: "Verrouillé · exclu", className: "bg-muted text-muted-foreground" },
};

const RESULT: Record<string, { label: string; className: string } | undefined> = {
  won: { label: "Gagné", className: "bg-[#22C55E]/15 text-[#15803d] [html.pxdark_&]:text-[#4ade80]" },
  lost: { label: "Perdu", className: "bg-[#EF4444]/15 text-[#b91c1c] [html.pxdark_&]:text-[#f87171]" },
  void: { label: "Annulé", className: "bg-muted text-muted-foreground" },
};

export function marketName(market: string | null, mode: string): string {
  if (!market) return "";
  if (mode === "live" && market in LIVE_MARKET_LABELS) return LIVE_MARKET_LABELS[market as LiveMarket];
  return isPrematchComboMarket(market) ? PREMATCH_COMBO_MARKET_LABELS[market] : market;
}

function alternativeOf(value: unknown): { label: string; probability: number } | null {
  if (!value || typeof value !== "object") return null;
  const a = value as Record<string, unknown>;
  if (typeof a.probability !== "number") return null;
  const label = typeof a.selection_label === "string" ? a.selection_label : typeof a.selection === "string" ? a.selection : null;
  return label ? { label, probability: a.probability } : null;
}

export function ComboLegCard({
  leg,
  row,
  run,
  busy,
  editable,
  onRegenerate,
  onRemove,
  onMarket,
}: {
  leg: WorkspaceLeg;
  row: VersionLegRow | undefined;
  run: LegRunState | undefined;
  busy: boolean;
  editable: boolean;
  onRegenerate: () => void;
  onRemove: () => void;
  onMarket: (market: string | null) => void;
}) {
  const generatable = leg.phase === "prematch" || leg.phase === "live";
  const running = run?.state === "waiting" || run?.state === "running";
  const succeeded = row?.status === "succeeded" ? row : undefined;
  const alternative = succeeded ? alternativeOf(succeeded.alternative) : null;
  const result = succeeded ? RESULT[succeeded.result] : undefined;

  return (
    <li className={cn("rounded-[20px] border border-border bg-card p-4", !generatable && !succeeded && "opacity-70")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="truncate text-xs text-muted-foreground">
            {leg.competition} · {leg.kickoffLabel}
          </p>
          {[
            { name: leg.home, logo: leg.homeLogo, goals: leg.live?.goalsHome ?? leg.finalScore?.home },
            { name: leg.away, logo: leg.awayLogo, goals: leg.live?.goalsAway ?? leg.finalScore?.away },
          ].map((team) => (
            <div key={team.name} className="flex items-center gap-2">
              <TeamLogo name={team.name} src={team.logo} size={20} />
              <span className="truncate text-sm font-medium">{team.name}</span>
              {team.goals !== undefined && team.goals !== null ? <span className="ml-auto pl-2 text-sm font-semibold tabular-nums">{team.goals}</span> : null}
            </div>
          ))}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", PHASE[leg.phase].className)}>
            {leg.phase === "live" && leg.live?.elapsed ? `${PHASE.live.label} · ${leg.live.elapsed}'` : PHASE[leg.phase].label}
          </span>
          {result ? <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", result.className)}>{result.label}</span> : null}
        </div>
      </div>

      <div className="mt-3" aria-live="polite">
        {running ? (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              {run?.state === "running" ? "Analyse en cours…" : "En attente…"}
            </p>
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-full" />
          </div>
        ) : run?.state === "failed" || run?.state === "excluded" ? (
          <p className="text-sm text-muted-foreground">
            {run.message}
            {run.refunded > 0 ? ` ${run.refunded} crédit${run.refunded > 1 ? "s" : ""} rendu${run.refunded > 1 ? "s" : ""}.` : ""}
          </p>
        ) : succeeded ? (
          <div className="space-y-2">
            <div className="rounded-2xl bg-muted/60 p-3">
              <p className="text-xs text-muted-foreground">{marketName(succeeded.market, succeeded.mode)}</p>
              <p className="font-semibold">{succeeded.selection_label ?? succeeded.selection}</p>
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                Probabilité {succeeded.probability} % · confiance {succeeded.confidence} %
                {succeeded.risk && succeeded.risk in RISK_LABELS ? ` · risque ${RISK_LABELS[succeeded.risk as keyof typeof RISK_LABELS]}` : ""}
                {succeeded.mode === "live" ? " · analyse en direct" : ""}
              </p>
            </div>
            {succeeded.reasoning ? <p className="text-sm leading-relaxed">{succeeded.reasoning}</p> : null}
            {alternative ? (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                Plus prudent : {alternative.label} ({alternative.probability} %)
              </p>
            ) : null}
          </div>
        ) : row && row.status !== "succeeded" ? (
          <p className="text-sm text-muted-foreground">Dernière tentative sans résultat : non facturée.</p>
        ) : (
          <p className="text-sm text-muted-foreground">{generatable ? "Pas encore analysé." : "Ce match ne peut plus être analysé : il sera exclu, sans frais."}</p>
        )}
      </div>

      {editable ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Marché pour {leg.home} - {leg.away}</span>
            <select
              value={leg.forcedMarket ?? ""}
              disabled={busy}
              onChange={(event) => onMarket(event.target.value || null)}
              className="h-9 w-full rounded-xl border border-border bg-muted px-2 text-sm"
            >
              <option value="">Marché : choix de l&apos;IA</option>
              {PREMATCH_COMBO_MARKET_CODES.map((code) => (
                <option key={code} value={code}>
                  {PREMATCH_COMBO_MARKET_LABELS[code]}
                </option>
              ))}
            </select>
          </label>
          {succeeded && generatable ? (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onRegenerate}>
              <RefreshCwIcon aria-hidden />
              Régénérer
            </Button>
          ) : null}
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onRemove} aria-label={`Retirer ${leg.home} - ${leg.away}`}>
            <XIcon aria-hidden />
          </Button>
        </div>
      ) : null}
    </li>
  );
}
