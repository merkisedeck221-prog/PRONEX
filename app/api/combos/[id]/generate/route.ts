import { after, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { executeComboVersion } from "@/lib/combos/generate";
import { comboIdSchema, generateBodySchema, parseStart, refusalHttpStatus } from "@/lib/combos/schemas";
import { createSseChannel, SSE_HEADERS } from "@/lib/combos/sse";
import { enforceRateLimit } from "@/lib/security/rate-limit";
import { createClient } from "@/lib/supabase/server";

/**
 * Génération d'une version d'un combiné, affichée match par match (SSE).
 *
 * 1. Session vérifiée, limite par compte, corps Zod (identifiants + montant CONFIRMÉ).
 * 2. `start_combo_version` avec la session de l'utilisateur : prix recalculé en SQL,
 *    refus si différent du montant confirmé, débit tout ou rien, même clé = même version.
 * 3. Flux : version → leg_started / leg_done / leg_failed / leg_excluded → summary → done.
 *    La génération continue si le navigateur se déconnecte (`after`) ; la page relit
 *    alors `GET /api/combos/versions/[id]`.
 */
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(request: Request, { params }: RouteContext<"/api/combos/[id]/generate">) {
  const startedAt = Date.now();
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false, code: "NOT_AUTHENTICATED", message: "Connectez-vous pour utiliser le Combiné." }, { status: 401, headers: NO_STORE });

  const { id } = await params;
  const comboId = comboIdSchema.safeParse(id);
  const body = generateBodySchema.safeParse(await request.json().catch(() => null));
  if (!comboId.success || !body.success) {
    return NextResponse.json({ ok: false, code: "INVALID_INPUT", message: "Demande invalide." }, { status: 400, headers: NO_STORE });
  }

  const fixtureIds = body.data.fixtureIds ? [...new Set(body.data.fixtureIds)] : null;
  const limit = await enforceRateLimit([[fixtureIds ? "combo_regen_user" : "combo_generate_user", user.id]]);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, code: "RATE_LIMITED", message: limit.message, retry_after: limit.retryAfter },
      { status: 429, headers: { ...NO_STORE, "Retry-After": String(limit.retryAfter) } },
    );
  }

  const supabase = await createClient();
  // Combiné entier : tous ses matchs (RLS : seulement ceux de l'utilisateur ; la base revérifie).
  let legIds = fixtureIds;
  if (!legIds) {
    const { data: legs } = await supabase.from("combo_legs").select("fixture_id").eq("combo_id", comboId.data);
    legIds = (legs ?? []).map((leg) => leg.fixture_id);
    if (!legIds.length) return NextResponse.json({ ok: false, code: "NOT_FOUND", message: "Combiné introuvable ou vide." }, { status: 404, headers: NO_STORE });
  }
  const { data, error } = await supabase.rpc("start_combo_version", {
    p_combo_id: comboId.data,
    p_fixture_ids: legIds,
    p_idempotency_key: body.data.idempotencyKey,
    p_expected_credits: body.data.expectedCredits,
  });
  if (error) {
    console.error("[combo] start_combo_version :", error.message);
    return NextResponse.json({ ok: false, code: "UNAVAILABLE", message: "Le Combiné est momentanément indisponible." }, { status: 503, headers: NO_STORE });
  }
  const started = parseStart(data);
  if (!started.ok) return NextResponse.json(started, { status: refusalHttpStatus(started.code), headers: NO_STORE });

  const channel = createSseChannel();
  const start = started.result;
  if (start.existing) {
    channel.send({ type: "resume", versionId: start.version_id, status: start.status });
    channel.close();
  } else {
    const work = executeComboVersion(start, channel.send, startedAt).finally(channel.close);
    // Le travail payé va jusqu'au bout même si le navigateur ferme la page.
    after(() => work);
  }
  return new Response(channel.stream, { headers: SSE_HEADERS });
}
