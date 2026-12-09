import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { ComboWorkspace, type WorkspaceVersion } from "@/components/combos/combo-workspace";
import type { WorkspaceLeg } from "@/components/combos/combo-leg-card";
import { PageHeader } from "@/components/layout/page-header";
import { requireUser } from "@/lib/auth/session";
import { getComboSettings, getMyCombo } from "@/lib/combos/queries";
import { legPhase, type VersionLegRow } from "@/lib/combos/view";
import { formatDateTime, resolveTimezone } from "@/lib/utils/dates";

export const metadata: Metadata = { title: "Combiné · PRONEX" };

type FixtureJoin = {
  competition_id: number;
  kickoff_at: string;
  status_short: string;
  ft_home: number | null;
  ft_away: number | null;
  competition: { name: string } | null;
  home: { name: string; logo_url: string | null } | null;
  away: { name: string; logo_url: string | null } | null;
};

export default async function ComboPage({ params }: PageProps<"/combines/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) notFound();
  const [data, settings] = await Promise.all([getMyCombo(user.id, id), getComboSettings()]);
  if (!data) notFound();
  const timezone = resolveTimezone(user.profile.timezone);
  const now = new Date().getTime();
  const liveById = new Map(data.live.map((l) => [l.fixture_id, l]));

  const legs: WorkspaceLeg[] = data.combo.combo_legs.flatMap((leg) => {
    const f = leg.fixture as unknown as FixtureJoin | null;
    if (!f) return [];
    const live = liveById.get(leg.fixture_id) ?? null;
    const phase = legPhase({ statusShort: f.status_short, kickoffAt: f.kickoff_at }, live ? { isLive: live.is_live, statusShort: live.status_short } : null, now);
    return [
      {
        fixtureId: leg.fixture_id,
        forcedMarket: leg.forced_market,
        home: f.home?.name ?? "Domicile",
        away: f.away?.name ?? "Extérieur",
        homeLogo: f.home?.logo_url ?? null,
        awayLogo: f.away?.logo_url ?? null,
        competition: f.competition?.name ?? "",
        competitionId: f.competition_id,
        kickoffAt: f.kickoff_at,
        kickoffLabel: formatDateTime(f.kickoff_at, timezone),
        phase,
        live: phase === "live" && live ? { elapsed: live.elapsed, goalsHome: live.goals_home, goalsAway: live.goals_away } : null,
        finalScore: f.ft_home !== null && f.ft_away !== null ? { home: f.ft_home, away: f.ft_away } : null,
      },
    ];
  });

  const versions: WorkspaceVersion[] = data.versions.map((v) => {
    const summary = v.summary as { text?: unknown } | null;
    return {
      id: v.id,
      versionNo: v.version_no,
      kind: v.kind,
      status: v.status,
      creditsCharged: v.credits_charged,
      creditsRefunded: v.credits_refunded,
      createdLabel: formatDateTime(v.created_at, timezone),
      latencyMs: v.latency_ms,
      summaryText: typeof summary?.text === "string" ? summary.text : null,
    };
  });

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-6 sm:py-8">
      <Link href="/combines" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon className="size-4" aria-hidden />
        Mes combinés
      </Link>
      <PageHeader title={data.combo.title} description={data.combo.status === "archived" ? "Combiné archivé : consultation seulement." : undefined} />
      <ComboWorkspace
        comboId={data.combo.id}
        title={data.combo.title}
        archived={data.combo.status !== "active"}
        legs={legs}
        legRows={data.legRows as unknown as VersionLegRow[]}
        versions={versions}
        watchLive={legs.some((l) => l.phase === "live" || (l.phase === "prematch" && Date.parse(l.kickoffAt) - now < 15 * 60_000))}
        minLegs={settings?.min_legs ?? 2}
        maxLegs={settings?.max_legs ?? 8}
      />
    </main>
  );
}
