import type { Metadata } from "next";
import { AdminActionForm } from "@/components/admin/action-form";
import { PlanPriceForms } from "@/components/admin/plan-price-forms";
import { AdminPage, Field, inputClass } from "@/components/admin/table-tools";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { grantSubscriptionAction } from "@/lib/admin/actions/subscriptions";
import { requireAdmin } from "@/lib/auth/session";
import { PLAN_CODES, offerLabel } from "@/lib/subscriptions/levels";
import { planStatsSchema } from "@/lib/subscriptions/schemas";
import { createClient } from "@/lib/supabase/server";
import { formatXof } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Abonnements · Administration" };

/**
 * Formules d'abonnement (configuration centrale), usage et coût IA par formule,
 * attribution manuelle. Toutes les écritures passent par des Server Actions
 * (requireAdmin) puis la RLS admin ou une fonction SQL journalisée.
 */
export default async function AdminAbonnementsPage() {
  await requireAdmin();
  const supabase = await createClient();
  const [{ data: plans }, { data: statsRaw }] = await Promise.all([
    supabase
      .from("subscription_plans")
      .select("code, name, price_xof, duration_days, ai_level, categories, monthly_quota, kind, unit_cost, daily_unlock_limit, is_active, sort_order")
      .order("sort_order"),
    supabase.rpc("admin_subscription_stats"),
  ]);
  const stats = planStatsSchema.safeParse(statsRaw);
  const statsByCode = new Map(stats.success ? stats.data.plans.map((p) => [p.code, p]) : []);

  return (
    <AdminPage
      title="Packs et abonnement"
      description="3 packs de crédits à niveau (crédits valables 30 jours) et l'abonnement mensuel Illimité (décision du 01/12/2026). Les droits (catégories, crédits, profondeur d'analyse, limite quotidienne) sont appliqués par la base ; un achat garde les conditions du jour de l'achat."
    >
      <Card>
        <CardHeader>
          <CardTitle>Usage et coût sur 30 jours</CardTitle>
          <CardDescription>
            Revenus encaissés hors paiements simulés. Coût IA : estimation des analyses lancées à la demande par les clients (les analyses
            automatiques des matchs sont partagées par tous et suivies dans « Suivi de l&apos;IA »).
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Offre</TableHead>
                <TableHead>Actifs</TableHead>
                <TableHead>Ventes</TableHead>
                <TableHead>Revenus</TableHead>
                <TableHead>Déblocages</TableHead>
                <TableHead>Crédits expirés</TableHead>
                <TableHead>Analyses à la demande</TableHead>
                <TableHead>Coût IA estimé</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {PLAN_CODES.map((code) => {
                const s = statsByCode.get(code);
                return (
                  <TableRow key={code}>
                    <TableCell className="font-medium">{offerLabel(code)}</TableCell>
                    <TableCell className="tabular-nums">{s?.active ?? 0}</TableCell>
                    <TableCell className="tabular-nums">{s?.total ?? 0}</TableCell>
                    <TableCell className="tabular-nums">{formatXof(s?.revenue_xof ?? 0)}</TableCell>
                    <TableCell className="tabular-nums">{s?.unlocks_30d ?? 0}</TableCell>
                    <TableCell className="tabular-nums">{code === "UNLIMITED" ? "—" : (s?.credits_expired ?? 0)}</TableCell>
                    <TableCell className="tabular-nums">{s?.generations_30d ?? 0}</TableCell>
                    <TableCell className="tabular-nums">{(s?.ai_cost_usd_30d ?? 0).toFixed(4)} $</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Offres</CardTitle>
          <CardDescription>
            Pack : crédits du pack et crédits utilisés par pronostic (validité 30 jours). Illimité : aucun crédit ; la limite quotidienne
            protège contre les abus (partage de compte).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <PlanPriceForms plans={plans ?? []} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Attribuer un pack ou l&apos;abonnement</CardTitle>
          <CardDescription>
            Sans paiement (essai, compensation). Journalisé avec son motif. Un pack est actif tout de suite (30 jours) ; un abonnement
            Illimité commence à la fin de celui en cours.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <AdminActionForm action={grantSubscriptionAction} submitLabel="Attribuer">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="E-mail du compte">
                <input name="email" type="email" required className={`${inputClass} w-64`} />
              </Field>
              <Field label="Offre">
                <select name="plan_code" className={`${inputClass} w-48`} defaultValue="STARTER">
                  {PLAN_CODES.map((code) => (
                    <option key={code} value={code}>
                      {offerLabel(code)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Motif">
                <input name="reason" required minLength={3} maxLength={500} className={`${inputClass} w-64`} />
              </Field>
            </div>
          </AdminActionForm>
        </CardContent>
      </Card>
    </AdminPage>
  );
}
