import type { Metadata } from "next";
import Link from "next/link";
import { HistoryIcon } from "lucide-react";
import { LiveBadge } from "@/components/live/live-badge";
import { LiveBoard, type LiveQuote } from "@/components/live/live-board";
import { PageHeader } from "@/components/layout/page-header";
import { buttonVariants } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { listLiveMatches } from "@/lib/live/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Live · PRONEX",
  description: "Matchs en direct et coupons live générés par PRONEX AI selon le score et la minute.",
};

// La génération d'un coupon (API-Football + IA) est lancée depuis cette page.
export const maxDuration = 60;

async function readQuote(): Promise<LiveQuote> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_live_quote", { p_lines: 1 });
  const q = data as { ok?: boolean; via?: string; unit_cost?: number; message?: string } | null;
  if (q?.ok && (q.via === "pack" || q.via === "subscription")) return { ok: true, via: q.via, unitCost: q.unit_cost ?? 0 };
  return { ok: false, message: q?.message ?? "Générateur indisponible pour le moment." };
}

export default async function LivePage() {
  await requireUser();
  const [matches, quote] = await Promise.all([listLiveMatches(), readQuote()]);

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 space-y-6 px-4 py-6 sm:py-8">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            Live <LiveBadge />
          </span>
        }
        description="Scores, minutes et buteurs en direct. Choisissez un ou plusieurs matchs : PRONEX AI génère un coupon selon le score, la minute et les statistiques du moment."
      >
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Link href="/live/coupons" className={buttonVariants({ variant: "outline", size: "sm" })}>
            <HistoryIcon aria-hidden />
            Mes coupons live
          </Link>
          <span className="text-xs text-muted-foreground">18+ · Aucun gain garanti · Pronex n&apos;encaisse aucune mise.</span>
        </div>
      </PageHeader>
      <LiveBoard initial={{ matches, serverTime: new Date().toISOString() }} quote={quote} />
    </main>
  );
}
