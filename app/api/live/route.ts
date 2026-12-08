import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { getLiveMatches, listLiveMatches } from "@/lib/live/queries";
import type { LiveFeed } from "@/lib/live/types";

/**
 * Direct lu toutes les 15 s par la page Live et la page d'un coupon : score, minute
 * et événements recopiés d'API-Football par la tâche sync-live (aucun appel API ici).
 * `?ids=1,2` : matchs précis (page d'un coupon), même terminés.
 */
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const idsSchema = z
  .string()
  .regex(/^\d{1,12}(,\d{1,12}){0,9}$/)
  .transform((s) => [...new Set(s.split(",").map(Number))]);

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non connecté." }, { status: 401, headers: NO_STORE });

  const rawIds = request.nextUrl.searchParams.get("ids");
  const ids = rawIds === null ? null : idsSchema.safeParse(rawIds);
  if (ids && !ids.success) return NextResponse.json({ error: "Paramètre invalide." }, { status: 400, headers: NO_STORE });

  try {
    const matches = ids ? await getLiveMatches(ids.data) : await listLiveMatches();
    const feed: LiveFeed = { matches, serverTime: new Date().toISOString() };
    return NextResponse.json(feed, { headers: NO_STORE });
  } catch (error) {
    console.error("[live] flux :", (error as Error).message);
    return NextResponse.json({ error: "Direct indisponible." }, { status: 503, headers: NO_STORE });
  }
}
