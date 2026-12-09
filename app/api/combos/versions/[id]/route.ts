import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/session";
import { getMyComboVersion } from "@/lib/combos/queries";

/**
 * Relecture d'une version de combiné (reprise après coupure du flux SSE, sondage de
 * secours toutes les 1,5 s, historique). Session de l'utilisateur : RLS + filtre
 * propriétaire. Le contenu renvoyé est celui écrit en base, déjà adapté au niveau payé.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/combos/versions/[id]">) {
  const headers = { "Cache-Control": "no-store" };
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Non connecté." }, { status: 401, headers });

  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: "Version invalide." }, { status: 400, headers });

  const result = await getMyComboVersion(user.id, id);
  if (!result) return NextResponse.json({ error: "Version introuvable." }, { status: 404, headers });
  return NextResponse.json(result, { headers });
}
