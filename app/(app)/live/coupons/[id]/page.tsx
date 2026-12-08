import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { CouponView } from "@/components/live/coupon-view";
import { PageHeader } from "@/components/layout/page-header";
import { requireUser } from "@/lib/auth/session";
import { getLiveCoupon, getLiveMatches } from "@/lib/live/queries";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, resolveTimezone } from "@/lib/utils/dates";

export const metadata: Metadata = { title: "Coupon live · PRONEX" };

// « Régénérer » relance une génération (API-Football + IA) depuis cette page.
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function LiveCouponPage({ params }: PageProps<"/live/coupons/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const coupon = await getLiveCoupon(id); // RLS : uniquement ses coupons
  if (!coupon) notFound();

  const timezone = resolveTimezone(user.profile.timezone);
  const active = coupon.lines.filter((l) => l.status === "active");
  const hidden = coupon.lines.length - active.length;
  const supabase = await createClient();
  const [matches, { data: quote }] = await Promise.all([
    getLiveMatches([...new Set(active.map((l) => l.fixtureId))]),
    supabase.rpc("get_live_quote", { p_lines: 1 }),
  ]);
  const q = quote as { ok?: boolean; via?: string; unit_cost?: number } | null;
  const unitCostLabel = q?.ok && q.via === "subscription" ? "inclus" : `${q?.unit_cost ?? 6} crédits`;

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 px-4 py-6 sm:py-8">
      <Link href="/live" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeftIcon className="size-4" aria-hidden />
        Retour au Live
      </Link>
      <PageHeader
        title="Coupon live"
        description={`Généré le ${formatDateTime(coupon.createdAt, timezone)}. Les lignes se mettent à jour avec le direct.`}
      />
      <CouponView
        createdAt={coupon.createdAt}
        lines={active}
        initialMatches={matches}
        timezone={timezone}
        unitCostLabel={unitCostLabel}
      />
      {hidden > 0 ? (
        <p className="text-center text-xs text-muted-foreground">
          {hidden} ligne{hidden > 1 ? "s" : ""} retirée{hidden > 1 ? "s" : ""} ou régénérée{hidden > 1 ? "s" : ""} :
          visible{hidden > 1 ? "s" : ""} dans{" "}
          <Link href="/live/coupons" className="underline underline-offset-4">
            Mes coupons live
          </Link>
          .
        </p>
      ) : null}
    </main>
  );
}
