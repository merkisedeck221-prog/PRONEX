"use client";

import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRefreshAll } from "@/lib/navigation/use-refresh-all";
import { ArchiveIcon, GaugeIcon, PlusIcon, SparklesIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { addComboLegAction, archiveComboAction, getComboQuoteAction, removeComboLegAction, setForcedMarketAction } from "@/lib/combos/actions";
import { getCartServerSnapshot, getCartSnapshot, subscribeCart, writeCart } from "@/lib/combos/cart";
import type { QuoteResult } from "@/lib/combos/schemas";
import { templateSummaryText } from "@/lib/combos/summary";
import { currentLegs, currentSummary, RISK_LABELS, VERSION_STATUS_LABELS, type VersionLegRow } from "@/lib/combos/view";
import { cn } from "@/lib/utils";
import { ComboConfirmDialog } from "./combo-confirm-dialog";
import { ComboLegCard, marketName, type WorkspaceLeg } from "./combo-leg-card";
import { useComboGeneration } from "./use-combo-generation";

export interface WorkspaceVersion {
  id: string;
  versionNo: number;
  kind: string;
  status: string;
  creditsCharged: number;
  creditsRefunded: number;
  createdLabel: string;
  latencyMs: number | null;
  summaryText: string | null;
}

const LIVE_REFRESH_MS = 15_000;

/**
 * Espace de travail d'un combiné : matchs (avant-match / direct / exclus), marché
 * imposé, génération confirmée (coût exact), cartes remplies match par match,
 * analyse globale, régénération d'un match, historique des versions.
 */
export function ComboWorkspace({
  comboId,
  title,
  archived,
  legs,
  legRows,
  versions,
  minLegs,
  maxLegs,
  watchLive,
}: {
  comboId: string;
  title: string;
  archived: boolean;
  legs: WorkspaceLeg[];
  legRows: VersionLegRow[];
  versions: WorkspaceVersion[];
  minLegs: number;
  maxLegs: number;
  /** Match en direct ou proche du coup d'envoi (calculé par le serveur). */
  watchLive: boolean;
}) {
  const router = useRouter();
  const refresh = useRefreshAll();
  const generation = useComboGeneration(comboId, refresh);
  const [dialog, setDialog] = useState<{ fixtureIds: number[] | null; quote: QuoteResult | null; key: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const [openVersion, setOpenVersion] = useState<string | null>(null);
  const cart = useSyncExternalStore(subscribeCart, getCartSnapshot, getCartServerSnapshot);

  const generating = Boolean(generation.run && !generation.run.finished && !generation.run.error);
  const busy = pending || generating || archived;

  const allRows = useMemo(() => {
    const byId = new Map(legRows.map((r) => [r.id, r]));
    generation.rows.forEach((r) => {
      if (!byId.has(r.id)) byId.set(r.id, r);
    });
    return [...byId.values()];
  }, [legRows, generation.rows]);
  const current = useMemo(() => currentLegs(allRows), [allRows]);
  const labels = useMemo(() => new Map(legs.map((l) => [l.fixtureId, `${l.home} - ${l.away}`])), [legs]);
  const summary = useMemo(
    () => currentSummary(legs.map((l) => ({ fixtureId: l.fixtureId, label: `${l.home} – ${l.away}`, competitionId: l.competitionId, kickoffAt: l.kickoffAt })), current),
    [legs, current],
  );
  const latest = versions[0];
  const summaryText = useMemo(() => {
    if (!summary) return null;
    // Texte rédigé par l'IA (chiffres vérifiés) seulement s'il décrit exactement les pronostics affichés.
    const fromLatest = latest && latest.kind === "full" && latest.summaryText && [...current.values()].every((r) => r.status !== "succeeded" || r.version_id === latest.id);
    return fromLatest ? latest.summaryText : templateSummaryText(summary);
  }, [summary, latest, current]);

  // Match en direct ou proche du coup d'envoi : score, minute et bascule avant-match → direct relus toutes les 15 s.
  useEffect(() => {
    if (!watchLive || generating) return;
    const id = setInterval(() => router.refresh(), LIVE_REFRESH_MS);
    return () => clearInterval(id);
  }, [watchLive, generating, router]);

  const openQuote = (fixtureIds: number[] | null) => {
    const key = crypto.randomUUID();
    setDialog({ fixtureIds, quote: null, key });
    startTransition(async () => {
      const quote = await getComboQuoteAction(comboId, fixtureIds);
      setDialog((prev) => (prev && prev.key === key ? { ...prev, quote } : prev));
    });
  };

  const confirm = (credits: number) => {
    if (!dialog) return;
    const { fixtureIds, key } = dialog;
    setDialog(null);
    void generation.start({ fixtureIds, expectedCredits: credits, idempotencyKey: key }).then((refusal) => {
      if (refusal) {
        toast.error(refusal.message);
        if (refusal.code === "PRICE_CHANGED") openQuote(fixtureIds);
      }
    });
  };

  const act = (work: () => Promise<{ ok: boolean; message?: string }>) =>
    startTransition(async () => {
      const result = await work();
      if (!result.ok) toast.error(result.message ?? "Action impossible.");
      router.refresh();
    });

  const cartToAdd = cart.filter((c) => !legs.some((l) => l.fixtureId === c.fixtureId));
  const addCart = () =>
    startTransition(async () => {
      for (const item of cartToAdd) {
        const result = await addComboLegAction(comboId, item.fixtureId);
        if (!result.ok) {
          toast.error(`${item.home} - ${item.away} : ${result.message}`);
          break;
        }
      }
      writeCart([]);
      router.refresh();
    });

  const analysable = legs.filter((l) => l.phase === "prematch" || l.phase === "live").length;
  const run = generation.run;

  return (
    <div className="space-y-6">
      {!archived && cartToAdd.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[20px] border border-dashed border-border p-4 text-sm">
          <span>
            {cartToAdd.length} match{cartToAdd.length > 1 ? "s" : ""} dans votre panier.
          </span>
          <Button type="button" variant="outline" size="sm" disabled={busy || legs.length + cartToAdd.length > maxLegs} onClick={addCart}>
            <PlusIcon aria-hidden />
            Ajouter à ce combiné
          </Button>
        </div>
      ) : null}

      {summary ? (
        <section aria-labelledby="analyse-globale" className="pxa-dark space-y-3 rounded-[20px] bg-[#042644] p-5 text-[#fff]">
          <h2 id="analyse-globale" className="flex items-center gap-2 text-sm font-semibold tracking-wide text-[#c9f13e] uppercase">
            <GaugeIcon className="size-4" aria-hidden />
            Analyse globale
          </h2>
          <dl className="grid grid-cols-3 gap-3 text-center">
            <div>
              <dt className="text-xs text-[#fff]/70">Probabilité</dt>
              <dd className="text-2xl font-bold tabular-nums">{String(summary.combinedProbability).replace(".", ",")} %</dd>
            </div>
            <div>
              <dt className="text-xs text-[#fff]/70">Confiance</dt>
              <dd className="text-2xl font-bold tabular-nums">{summary.confidence} %</dd>
            </div>
            <div>
              <dt className="text-xs text-[#fff]/70">Risque</dt>
              <dd className="text-2xl font-bold">{RISK_LABELS[summary.risk]}</dd>
            </div>
          </dl>
          {summaryText ? <p className="text-sm leading-relaxed text-[#fff]/90">{summaryText}</p> : null}
          <ul className="space-y-1 text-xs text-[#fff]/80">
            {summary.weakest ? (
              <li>
                Maillon faible : {summary.weakest.label} ({summary.weakest.probability} %)
              </li>
            ) : null}
            {summary.saferAlternative ? (
              <li>
                Version plus sûre : {summary.saferAlternative.label} → {summary.saferAlternative.selectionLabel} ({marketName(summary.saferAlternative.market, "prematch")}), probabilité du combiné{" "}
                {String(summary.saferAlternative.combinedProbability).replace(".", ",")} %
              </li>
            ) : null}
            {summary.correlationPenaltyPct > 0 ? <li>Prudence appliquée (matchs liés) : −{summary.correlationPenaltyPct} %</li> : null}
            {summary.dataGaps ? <li>Certaines données manquent : confiance plafonnée.</li> : null}
          </ul>
        </section>
      ) : null}

      {run?.finished || run?.error ? (
        <p role="status" className={cn("rounded-2xl p-3 text-sm", run.error ? "bg-destructive/10 text-destructive" : "bg-muted")}>
          {run.error ??
            `Génération ${VERSION_STATUS_LABELS[run.finished!.status]?.toLowerCase() ?? "terminée"} en ${Math.max(1, Math.round(run.finished!.latencyMs / 1000))} s${
              run.finished!.creditsRefunded > 0 ? ` · ${run.finished!.creditsRefunded} crédit${run.finished!.creditsRefunded > 1 ? "s" : ""} rendu${run.finished!.creditsRefunded > 1 ? "s" : ""}` : ""
            }.`}
        </p>
      ) : null}

      <section aria-labelledby="matchs-du-combine" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="matchs-du-combine" className="text-lg font-semibold">
            Matchs ({legs.length}/{maxLegs})
          </h2>
          {!archived ? (
            <Link href="/matchs" className="text-sm font-medium underline underline-offset-4">
              Ajouter des matchs
            </Link>
          ) : null}
        </div>
        <ul className="space-y-3">
          {legs.map((leg) => (
            <ComboLegCard
              key={leg.fixtureId}
              leg={leg}
              row={current.get(leg.fixtureId)}
              run={run?.legs.get(leg.fixtureId)}
              busy={busy}
              editable={!archived}
              onRegenerate={() => openQuote([leg.fixtureId])}
              onRemove={() => act(() => removeComboLegAction(comboId, leg.fixtureId))}
              onMarket={(market) => act(() => setForcedMarketAction(comboId, leg.fixtureId, market))}
            />
          ))}
        </ul>
      </section>

      {!archived ? (
        <div className="space-y-2">
          <Button type="button" variant="hero" size="lg" className="w-full" disabled={busy || analysable < minLegs} onClick={() => openQuote(null)}>
            <SparklesIcon aria-hidden />
            {generating ? "Génération en cours…" : versions.length ? "Régénérer tout le combiné" : "Générer le combiné"}
          </Button>
          {analysable < minLegs ? (
            <p className="text-center text-xs text-muted-foreground">
              Au moins {minLegs} matchs analysables (à venir ou en direct) sont nécessaires.
            </p>
          ) : null}
        </div>
      ) : null}

      {versions.length > 0 ? (
        <section aria-labelledby="versions" className="space-y-2">
          <h2 id="versions" className="text-lg font-semibold">
            Versions
          </h2>
          <ul className="divide-y divide-border rounded-[20px] border border-border bg-card">
            {versions.map((v) => {
              const rows = allRows.filter((r) => r.version_id === v.id);
              const expanded = openVersion === v.id;
              return (
                <li key={v.id} className="p-3 text-sm">
                  <button type="button" className="flex w-full items-center justify-between gap-3 text-left" aria-expanded={expanded} onClick={() => setOpenVersion(expanded ? null : v.id)}>
                    <span className="min-w-0">
                      <span className="font-medium">
                        Version {v.versionNo} · {v.kind === "full" ? "combiné entier" : "régénération"}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {v.createdLabel} · {VERSION_STATUS_LABELS[v.status] ?? v.status}
                        {v.latencyMs ? ` · ${Math.max(1, Math.round(v.latencyMs / 1000))} s` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums">
                      {v.creditsCharged - v.creditsRefunded > 0 ? `${v.creditsCharged - v.creditsRefunded} crédits` : "inclus / rendu"}
                    </span>
                  </button>
                  {expanded ? (
                    <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                      {rows.map((r) => (
                        <li key={r.id}>
                          {labels.get(r.fixture_id) ?? r.fixture_id} :{" "}
                          {r.status === "succeeded" ? `${r.selection_label ?? r.selection} (${r.probability} %)` : r.status === "excluded" ? "exclu, non facturé" : r.status === "failed" ? "échec, crédits rendus" : "en cours"}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {!archived ? (
        <div className="flex justify-center">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => act(async () => {
            const result = await archiveComboAction(comboId);
            if (result.ok) router.push("/combines");
            return result;
          })}>
            <ArchiveIcon aria-hidden />
            Archiver ce combiné
          </Button>
        </div>
      ) : null}

      <p className="text-center text-xs text-muted-foreground">
        Réservé aux 18 ans et plus. Analyses statistiques : aucun gain n&apos;est garanti. PRONEX n&apos;est pas un bookmaker.
      </p>

      <ComboConfirmDialog
        open={dialog !== null}
        onOpenChange={(next) => !next && setDialog(null)}
        quote={dialog?.quote ?? null}
        labels={labels}
        title={dialog?.fixtureIds?.length === 1 ? `Régénérer ${labels.get(dialog.fixtureIds[0]) ?? "ce match"}` : `Générer « ${title} »`}
        pending={pending && dialog?.quote === null}
        onConfirm={confirm}
        backHref={`/combines/${comboId}`}
      />
    </div>
  );
}
