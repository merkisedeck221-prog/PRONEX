import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon, TicketIcon } from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import { requireUser } from "@/lib/auth/session";
import { liveSelectionLabel } from "@/lib/live/markets";
import { listLiveCoupons, type LiveCouponLineView } from "@/lib/live/queries";
import { cn } from "@/lib/utils";
import { formatDateTime, resolveTimezone } from "@/lib/utils/dates";

export const metadata: Metadata = { title: "Mes coupons live · PRONEX" };

const RESULT: Record<LiveCouponLineView["result"], { label: string; className: string }> = {
  pending: { label: "En cours", className: "bg-muted text-muted-foreground" },
  won: { label: "Gagné", className: "bg-[#22C55E]/15 text-[#15803d] [html.pxdark_&]:text-[#4ade80]" },
  lost: { label: "Perdu", className: "bg-[#EF4444]/15 text-[#b91c1c] [html.pxdark_&]:text-[#f87171]" },
  void: { label: "Annulé", className: "bg-muted text-muted-foreground" },
};

const STATUS_NOTE: Record<LiveCouponLineView["status"], string | null> = {
  active: null,
  removed: "retirée",
  replaced: "régénérée",
};

export default async function LiveCouponsPage() {
  const user = await requireUser();
  const timezone = resolveTimezone(user.profile.timezone);
  const coupons = await listLiveCoupons(user.id);
  const settled = coupons.flatMap((c) => c.lines).filter((l) => l.result === "won" || l.result === "lost");
  const won = settled.filter((l) => l.result === "won").length;

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-6 sm:py-8">
      <Link href="/live" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon className="size-4" aria-hidden />
        Retour au Live
      </Link>
      <PageHeader
        title="Mes coupons live"
        description={
          settled.length > 0
            ? `${won} ligne${won > 1 ? "s" : ""} gagnée${won > 1 ? "s" : ""} sur ${settled.length} résolue${settled.length > 1 ? "s" : ""} (temps réglementaire). Toutes les lignes restent visibles, gagnées comme perdues.`
            : "Vos coupons générés en direct, avec le résultat de chaque ligne après le match."
        }
      />
      {coupons.length === 0 ? (
        <EmptyState title="Aucun coupon live pour le moment" icon={TicketIcon}>
          Ouvrez la page{" "}
          <Link href="/live" className="font-medium underline underline-offset-4">
            Live
          </Link>
          , choisissez un ou plusieurs matchs en direct, puis touchez « Générer le coupon ».
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {coupons.map((c) => (
            <li key={c.id}>
              <Link href={`/live/coupons/${c.id}`} className="block rounded-[20px] border border-border bg-card p-4 transition-colors hover:bg-muted/40">
                <p className="mb-2 text-xs text-muted-foreground">{formatDateTime(c.createdAt, timezone)}</p>
                <ul className="space-y-2">
                  {c.lines.map((l) => (
                    <li key={l.id} className={cn("flex items-start justify-between gap-3 text-sm", l.status !== "active" && "opacity-60")}>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {l.home} - {l.away}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {liveSelectionLabel(l.market, l.selection, l.home, l.away)} · {l.probability} %
                          {STATUS_NOTE[l.status] ? ` · ${STATUS_NOTE[l.status]}` : ""}
                        </span>
                      </span>
                      <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold", RESULT[l.result].className)}>
                        {RESULT[l.result].label}
                      </span>
                    </li>
                  ))}
                </ul>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
