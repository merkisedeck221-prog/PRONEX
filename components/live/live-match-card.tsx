"use client";

import { CheckIcon } from "lucide-react";
import { AddToComboButton } from "@/components/combos/add-to-combo-button";
import { TeamLogo } from "@/components/matches/team-logo";
import { eventMinuteLabel, isGeneratable, minuteLabel, type LiveEventView, type LiveMatchView } from "@/lib/live/types";
import { cn } from "@/lib/utils";
import { LiveBadge } from "./live-badge";

function EventLine({ event }: { event: LiveEventView }) {
  const isCard = event.kind === "red_card";
  const suffix = event.kind === "own_goal" ? " (c.s.c.)" : event.kind === "penalty_goal" ? " (pen.)" : "";
  return (
    <li className={cn("flex items-center gap-1.5 text-xs", event.side === "away" && "flex-row-reverse text-right")}>
      {isCard ? (
        <span aria-label="Carton rouge" className="inline-block h-3 w-2 rounded-[2px] bg-[#EF4444]" />
      ) : (
        <span aria-label="But" className="text-[13px] leading-none">
          ⚽
        </span>
      )}
      <span className="font-medium tabular-nums text-muted-foreground">{eventMinuteLabel(event)}</span>
      <span className="truncate">
        {event.player ?? (isCard ? "Carton rouge" : "But")}
        {suffix}
      </span>
    </li>
  );
}

export function LiveMatchCard({
  match,
  selected,
  onToggle,
  goalFlash,
}: {
  match: LiveMatchView;
  selected: boolean;
  onToggle?: () => void;
  goalFlash: boolean;
}) {
  const generatable = isGeneratable(match);
  const homeEvents = match.events.filter((e) => e.side === "home");
  const awayEvents = match.events.filter((e) => e.side === "away");
  const minute = minuteLabel(match);

  return (
    <article
      className={cn(
        "relative overflow-hidden rounded-[20px] border bg-card p-4 transition-colors",
        selected ? "border-[#042644] ring-2 ring-[#042644]/30 [html.pxdark_&]:border-[#c9f13e] [html.pxdark_&]:ring-[#c9f13e]/30" : "border-border",
      )}
    >
      <header className="mb-3 flex items-center justify-between gap-2">
        <p className="truncate text-xs text-muted-foreground">{match.competition}</p>
        {match.isLive ? (
          <span className="flex shrink-0 items-center gap-2">
            <LiveBadge />
            <span className="text-sm font-bold tabular-nums text-[#EF4444]">{minute}</span>
            {onToggle && generatable ? (
              <AddToComboButton compact item={{ fixtureId: match.fixtureId, home: match.home.name, away: match.away.name, kickoffAt: match.updatedAt }} />
            ) : null}
          </span>
        ) : (
          <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">{minute}</span>
        )}
      </header>

      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
          <TeamLogo name={match.home.name} src={match.home.logo} size={36} />
          <span className="line-clamp-2 text-sm font-semibold">{match.home.name}</span>
        </div>
        <div
          className={cn("rounded-xl px-3 py-1 text-3xl font-extrabold tabular-nums", goalFlash && "live-score-flash")}
          aria-live="polite"
          aria-label={`Score : ${match.home.name} ${match.goalsHome}, ${match.away.name} ${match.goalsAway}`}
        >
          {match.goalsHome}
          <span className="mx-1 text-muted-foreground">-</span>
          {match.goalsAway}
        </div>
        <div className="flex min-w-0 flex-col items-center gap-1.5 text-center">
          <TeamLogo name={match.away.name} src={match.away.logo} size={36} />
          <span className="line-clamp-2 text-sm font-semibold">{match.away.name}</span>
        </div>
      </div>

      {match.events.length > 0 ? (
        <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3">
          <ul className="space-y-1">{homeEvents.map((e, i) => <EventLine key={`h${i}`} event={e} />)}</ul>
          <ul className="space-y-1">{awayEvents.map((e, i) => <EventLine key={`a${i}`} event={e} />)}</ul>
        </div>
      ) : null}

      {onToggle ? (
        <button
          type="button"
          onClick={onToggle}
          disabled={!generatable}
          aria-pressed={selected}
          className={cn(
            "mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-full border text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
            selected
              ? "border-[#042644] bg-[#042644] text-[#fff] [html.pxdark_&]:border-[#c9f13e] [html.pxdark_&]:bg-[#c9f13e] [html.pxdark_&]:text-[#000]"
              : "border-border hover:bg-muted",
          )}
        >
          {selected ? <CheckIcon className="size-4" aria-hidden /> : null}
          {generatable ? (selected ? "Ajouté au coupon" : "Ajouter au coupon") : "Temps réglementaire terminé"}
        </button>
      ) : null}

      {goalFlash ? (
        <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="live-goal-pop rounded-2xl bg-[#c9f13e] px-6 py-2 text-4xl font-black tracking-tight text-[#042644] shadow-xl">
            BUT !
          </span>
        </div>
      ) : null}
    </article>
  );
}
