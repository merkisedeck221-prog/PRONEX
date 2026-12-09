import type { Metadata } from "next";
import Link from "next/link";
import { LayersIcon } from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { requireUser } from "@/lib/auth/session";
import { getComboSettings, listMyCombos } from "@/lib/combos/queries";
import { VERSION_STATUS_LABELS } from "@/lib/combos/view";
import { cn } from "@/lib/utils";
import { formatDateTime, resolveTimezone } from "@/lib/utils/dates";

export const metadata: Metadata = { title: "Mes combinés · PRONEX" };

export default async function CombosPage() {
  const user = await requireUser();
  const timezone = resolveTimezone(user.profile.timezone);
  const [combos, settings] = await Promise.all([listMyCombos(user.id), getComboSettings()]);
  const min = settings?.min_legs ?? 2;
  const max = settings?.max_legs ?? 8;

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-6 sm:py-8">
      <PageHeader
        title="Mes combinés"
        description={`De ${min} à ${max} matchs, avant-match ou en direct : un pronostic par match et une analyse globale (probabilité, confiance, risque, maillon faible). Le coût exact s'affiche avant chaque génération.`}
      />
      {settings && !settings.is_enabled ? (
        <p role="status" className="rounded-2xl bg-muted p-3 text-sm">
          Le Combiné est momentanément indisponible. Vos combinés restent consultables.
        </p>
      ) : null}
      {combos.length === 0 ? (
        <EmptyState title="Aucun combiné pour le moment" icon={LayersIcon}>
          Ouvrez la page{" "}
          <Link href="/matchs" className="font-medium underline underline-offset-4">
            Matchs
          </Link>{" "}
          ou{" "}
          <Link href="/live" className="font-medium underline underline-offset-4">
            Live
          </Link>
          , touchez l&apos;icône « Ajouter au combiné » sur {min} matchs ou plus, puis « Créer ».
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {combos.map((combo) => {
            const legs = combo.combo_legs[0]?.count ?? 0;
            const last = combo.combo_versions[0];
            return (
              <li key={combo.id}>
                <Link
                  href={`/combines/${combo.id}`}
                  className={cn("block rounded-[20px] border border-border bg-card p-4 transition-colors hover:bg-muted/40", combo.status === "archived" && "opacity-60")}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate font-semibold">{combo.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {legs} match{legs > 1 ? "s" : ""}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {combo.status === "archived" ? "Archivé · " : ""}
                    {last ? `Version ${last.version_no} · ${VERSION_STATUS_LABELS[last.status] ?? last.status} · ${formatDateTime(last.created_at, timezone)}` : `Créé le ${formatDateTime(combo.created_at, timezone)} · pas encore généré`}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-center text-xs text-muted-foreground">Réservé aux 18 ans et plus. Aucun gain n&apos;est garanti.</p>
    </main>
  );
}
