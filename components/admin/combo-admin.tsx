import { ComboSettingsForm } from "@/components/admin/combo-settings-form";
import { Stat } from "@/components/admin/table-tools";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { adminRpc } from "@/lib/admin/queries";
import { createClient } from "@/lib/supabase/server";

type ModeStat = {
  mode: string;
  legs: number;
  succeeded: number;
  failed: number;
  excluded: number;
  cache_hits: number;
  p50_ms: number | null;
  p95_ms: number | null;
  p50_cache_ms: number | null;
  avg_cost_usd: number;
  cost_usd: number;
  won: number;
  lost: number;
};
type ComboStats = {
  days: number;
  by_mode: ModeStat[];
  versions: {
    count: number;
    succeeded: number;
    partial: number;
    failed: number;
    running: number;
    first_leg_p50_ms: number | null;
    first_leg_p95_ms: number | null;
    total_p50_ms: number | null;
    total_p95_ms: number | null;
    credits_charged: number;
    credits_refunded: number;
    cost_usd: number;
  };
  errors: { code: string; count: number }[];
  combos: number;
};

/** Objectifs chiffrés (plan validé le 09/12/2026). */
const TARGETS: Record<string, { first: number; total: number; failure: number; cost: number }> = {
  prematch: { first: 8000, total: 30000, failure: 2, cost: 0.01 },
  live: { first: 3000, total: 10000, failure: 1, cost: 0.002 },
};

const sec = (ms: number | null) => (ms === null ? "—" : `${(Math.round(ms / 100) / 10).toString().replace(".", ",")} s`);
const pct = (part: number, total: number) => (total === 0 ? "—" : `${(Math.round((part / total) * 1000) / 10).toString().replace(".", ",")} %`);
const usd = (v: number) => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 4 }).format(v)} $`;

export async function ComboAdmin() {
  const supabase = await createClient();
  const [stats, { data: settings }] = await Promise.all([
    // Migration du Combiné pas encore appliquée sur cette base : section remplacée par un avis.
    adminRpc<ComboStats>("admin_combo_stats", { p_days: 7 }).catch(() => null),
    supabase.from("combo_settings").select("*").eq("id", true).maybeSingle(),
  ]);
  if (!stats) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Combiné</CardTitle>
          <CardDescription>Statistiques indisponibles : les migrations du Combiné ne sont pas encore appliquées sur cette base.</CardDescription>
        </CardHeader>
      </Card>
    );
  }
  const v = stats.versions;

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Combiné : performances ({stats.days} derniers jours)</CardTitle>
          <CardDescription>
            Mesures réelles enregistrées à chaque génération (latence hors cache, cache, échecs, coût estimé). Objectifs : premier match ≤ 8 s avant-match / ≤ 3 s en direct, combiné de 5 matchs ≤ 30 s / ≤ 10 s (p95), échecs ≤ 2 % / ≤ 1 %, coût ≤ 0,01 $ / ≤ 0,002 $ par match.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Combinés créés" value={stats.combos} />
            <Stat label="Versions générées" value={v.count} hint={`${v.partial} partielles · ${v.failed} échouées · ${v.running} en cours`} />
            <Stat label="Premier match affiché" value={sec(v.first_leg_p50_ms)} hint={`p95 ${sec(v.first_leg_p95_ms)}`} />
            <Stat label="Combiné complet" value={sec(v.total_p50_ms)} hint={`p95 ${sec(v.total_p95_ms)}`} />
            <Stat label="Crédits débités" value={v.credits_charged} hint={`${v.credits_refunded} rendus`} />
            <Stat label="Coût IA estimé" value={usd(Number(v.cost_usd))} />
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Mode</TableHead>
                <TableHead className="text-right">Matchs</TableHead>
                <TableHead className="text-right">p50 / p95</TableHead>
                <TableHead className="text-right">Cache</TableHead>
                <TableHead className="text-right">Échecs</TableHead>
                <TableHead className="text-right">Coût moyen</TableHead>
                <TableHead className="text-right">Gagnés / perdus</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stats.by_mode.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="text-center text-muted-foreground">
                    Aucune génération sur la période.
                  </TableCell>
                </TableRow>
              ) : null}
              {stats.by_mode.map((m) => {
                const target = TARGETS[m.mode];
                const failure = m.legs ? (m.failed / m.legs) * 100 : 0;
                return (
                  <TableRow key={m.mode}>
                    <TableCell>{m.mode === "live" ? "En direct" : "Avant-match"}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.legs}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {sec(m.p50_ms)} / {sec(m.p95_ms)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {pct(m.cache_hits, m.succeeded)} ({sec(m.p50_cache_ms)})
                    </TableCell>
                    <TableCell className={`text-right tabular-nums ${target && failure > target.failure ? "text-destructive" : ""}`}>{pct(m.failed, m.legs)}</TableCell>
                    <TableCell className={`text-right tabular-nums ${target && Number(m.avg_cost_usd) > target.cost ? "text-destructive" : ""}`}>{usd(Number(m.avg_cost_usd))}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {m.won} / {m.lost}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {stats.errors.length > 0 ? (
            <p className="text-xs text-muted-foreground">Causes d&apos;échec ou d&apos;exclusion : {stats.errors.map((e) => `${e.code} (${e.count})`).join(", ")}.</p>
          ) : null}
        </CardContent>
      </Card>

      {settings ? (
        <Card>
          <CardHeader>
            <CardTitle>Combiné : réglages</CardTitle>
            <CardDescription>Prix en crédits, limites, délais et cache. Les combinés déjà payés gardent leur prix. Chaque modification est journalisée.</CardDescription>
          </CardHeader>
          <CardContent>
            <ComboSettingsForm settings={settings} />
          </CardContent>
        </Card>
      ) : null}
    </>
  );
}
