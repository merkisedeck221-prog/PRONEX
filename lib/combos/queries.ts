import "server-only";

import { createClient } from "@/lib/supabase/server";

/**
 * Lectures du Combiné avec la SESSION de l'utilisateur : la RLS ne laisse voir que
 * ses combinés, et le contenu des matchs a déjà été adapté au niveau du lot qui a
 * payé au moment de l'écriture (complete_combo_leg). Filtre `user_id` ajouté en plus
 * de la RLS pour qu'un administrateur ne voie ici que ses propres combinés.
 */

export const VERSION_COLUMNS =
  "id, combo_id, version_no, kind, status, credits_charged, credits_refunded, subtotal, discount_pct, summary, latency_ms, first_leg_ms, created_at, finished_at";

export const VERSION_LEG_COLUMNS =
  "id, version_id, fixture_id, position, mode, status, forced_market, is_regen, via, market, selection, selection_label, probability, confidence, risk, reasoning, alternative, credits_charged, refunded_at, result, error, created_at, data_snapshot";

const FIXTURE_COLUMNS =
  "id, competition_id, kickoff_at, status_short, ft_home, ft_away, competition:competitions(name), home:teams!fixtures_home_team_id_fkey(name, logo_url), away:teams!fixtures_away_team_id_fkey(name, logo_url)";

export async function getComboSettings() {
  const supabase = await createClient();
  const { data } = await supabase
    .from("combo_settings")
    .select("prematch_leg_cost, live_surcharge, regen_leg_cost, min_legs, max_legs, discounts, regen_cooldown_prematch_s, regen_cooldown_live_s, is_enabled")
    .eq("id", true)
    .maybeSingle();
  return data;
}

export async function listMyCombos(userId: string, limit = 30) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("combos")
    .select("id, title, status, created_at, updated_at, combo_legs(count), combo_versions(id, version_no, status, created_at)")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .order("version_no", { referencedTable: "combo_versions", ascending: false })
    .limit(1, { referencedTable: "combo_versions" })
    .limit(limit);
  return data ?? [];
}

export async function getMyCombo(userId: string, comboId: string) {
  const supabase = await createClient();
  const { data: combo } = await supabase
    .from("combos")
    .select(`id, title, status, created_at, combo_legs(id, fixture_id, position, forced_market, fixture:fixtures(${FIXTURE_COLUMNS}))`)
    .eq("id", comboId)
    .eq("user_id", userId)
    .order("position", { referencedTable: "combo_legs" })
    .maybeSingle();
  if (!combo) return null;

  const fixtureIds = combo.combo_legs.map((leg) => leg.fixture_id);
  const [versions, legRows, live] = await Promise.all([
    supabase.from("combo_versions").select(VERSION_COLUMNS).eq("combo_id", comboId).eq("user_id", userId).order("version_no", { ascending: false }).limit(20),
    supabase
      .from("combo_version_legs")
      .select(VERSION_LEG_COLUMNS)
      .eq("combo_id", comboId)
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(200),
    fixtureIds.length
      ? supabase.from("live_fixtures").select("fixture_id, status_short, elapsed, extra, goals_home, goals_away, is_live, updated_at").in("fixture_id", fixtureIds)
      : Promise.resolve({ data: [] as never[] }),
  ]);
  return { combo, versions: versions.data ?? [], legRows: legRows.data ?? [], live: live.data ?? [] };
}

export async function getMyComboVersion(userId: string, versionId: string) {
  const supabase = await createClient();
  const { data: version } = await supabase.from("combo_versions").select(VERSION_COLUMNS).eq("id", versionId).eq("user_id", userId).maybeSingle();
  if (!version) return null;
  const { data: legs } = await supabase
    .from("combo_version_legs")
    .select(VERSION_LEG_COLUMNS)
    .eq("version_id", versionId)
    .eq("user_id", userId)
    .order("position");
  return { version, legs: legs ?? [] };
}
