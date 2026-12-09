"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { parseSseBuffer } from "@/lib/combos/sse";
import type { ComboRefusal } from "@/lib/combos/schemas";
import type { ComboEvent } from "@/lib/combos/types";
import type { VersionLegRow } from "@/lib/combos/view";

/**
 * Lecture du flux de génération (SSE) et repli : si le flux est coupé ou si la même
 * demande est déjà en cours (reprise), la version est relue toutes les 1,5 s.
 * Aucun contenu n'est inventé côté navigateur : chaque carte affiche la ligne
 * enregistrée en base (événement `leg_done` ou relecture).
 */

export type LegRunState =
  | { state: "waiting" }
  | { state: "running" }
  | { state: "done"; cacheHit: boolean; latencyMs: number }
  | { state: "failed"; message: string; refunded: number }
  | { state: "excluded"; message: string; refunded: number };

export interface GenerationRun {
  versionId: string | null;
  legs: Map<number, LegRunState>;
  finished: { status: string; creditsRefunded: number; latencyMs: number } | null;
  error: string | null;
}

const POLL_MS = 1_500;
const POLL_LIMIT_MS = 90_000;

type VersionPayload = { version: { status: string; credits_refunded: number; latency_ms: number | null }; legs: VersionLegRow[] };

export function useComboGeneration(comboId: string, onFinished: () => void) {
  const [run, setRun] = useState<GenerationRun | null>(null);
  const [rows, setRows] = useState<VersionLegRow[]>([]);
  const active = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const mergeRows = useCallback((incoming: VersionLegRow[]) => {
    setRows((prev) => {
      const byId = new Map(prev.map((r) => [r.id, r]));
      incoming.forEach((r) => byId.set(r.id, r));
      return [...byId.values()];
    });
  }, []);

  const poll = useCallback(
    async (versionId: string) => {
      const started = Date.now();
      while (alive.current && Date.now() - started < POLL_LIMIT_MS) {
        try {
          const response = await fetch(`/api/combos/versions/${versionId}`, { cache: "no-store" });
          if (response.ok) {
            const data = (await response.json()) as VersionPayload;
            mergeRows(data.legs);
            setRun((prev) => {
              if (!prev) return prev;
              const legs = new Map(prev.legs);
              for (const leg of data.legs) {
                if (leg.status === "succeeded") legs.set(leg.fixture_id, { state: "done", cacheHit: false, latencyMs: 0 });
                else if (leg.status === "failed") legs.set(leg.fixture_id, { state: "failed", message: "Analyse impossible : crédits rendus.", refunded: leg.credits_charged });
                else if (leg.status === "excluded") legs.set(leg.fixture_id, { state: "excluded", message: "Match exclu, non facturé.", refunded: leg.credits_charged });
              }
              const finished = data.version.status === "running" ? null : { status: data.version.status, creditsRefunded: data.version.credits_refunded, latencyMs: data.version.latency_ms ?? 0 };
              return { ...prev, versionId, legs, finished };
            });
            if (data.version.status !== "running") return true;
          }
        } catch {
          // Réseau instable : nouvel essai au prochain tour.
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      return false;
    },
    [mergeRows],
  );

  const handle = useCallback(
    (event: ComboEvent) => {
      if (event.type === "leg_done") {
        mergeRows([
          {
            ...event.leg,
            version_id: "",
            result: "pending",
            created_at: new Date().toISOString(),
          } as VersionLegRow,
        ]);
      }
      setRun((prev) => {
        if (!prev) return prev;
        const legs = new Map(prev.legs);
        switch (event.type) {
          case "version":
            event.legs.forEach((l) => legs.set(l.fixtureId, l.status === "excluded" ? { state: "excluded", message: "Match exclu, non facturé.", refunded: 0 } : { state: "waiting" }));
            return { ...prev, versionId: event.versionId, legs };
          case "leg_started":
            legs.set(event.fixtureId, { state: "running" });
            return { ...prev, legs };
          case "leg_done":
            legs.set(event.fixtureId, { state: "done", cacheHit: event.cacheHit, latencyMs: event.latencyMs });
            return { ...prev, legs };
          case "leg_failed":
            legs.set(event.fixtureId, { state: "failed", message: event.message, refunded: event.refunded });
            return { ...prev, legs };
          case "leg_excluded":
            legs.set(event.fixtureId, { state: "excluded", message: event.reason, refunded: event.refunded });
            return { ...prev, legs };
          case "done":
            return { ...prev, finished: { status: event.status, creditsRefunded: event.creditsRefunded, latencyMs: event.latencyMs } };
          case "error":
            return { ...prev, error: event.message };
          default:
            return prev;
        }
      });
    },
    [mergeRows],
  );

  /** Lance la génération (montant confirmé + clé d'idempotence). Renvoie un refus éventuel. */
  const start = useCallback(
    async (input: { fixtureIds: number[] | null; expectedCredits: number; idempotencyKey: string }): Promise<ComboRefusal | null> => {
      if (active.current) return null;
      active.current = true;
      let versionId: string | null = null;
      let gotDone = false;
      try {
        const response = await fetch(`/api/combos/${comboId}/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fixtureIds: input.fixtureIds ?? undefined, idempotencyKey: input.idempotencyKey, expectedCredits: input.expectedCredits }),
        });
        if (!response.headers.get("Content-Type")?.includes("text/event-stream") || !response.body) {
          const refusal = (await response.json().catch(() => null)) as ComboRefusal | null;
          return refusal ?? { ok: false, code: "UNAVAILABLE", message: "Le Combiné est momentanément indisponible." };
        }
        setRun({ versionId: null, legs: new Map((input.fixtureIds ?? []).map((id) => [id, { state: "waiting" }])), finished: null, error: null });

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const parsed = parseSseBuffer(buffer + decoder.decode(value, { stream: true }));
          buffer = parsed.rest;
          for (const event of parsed.events) {
            if (event.type === "version" || event.type === "resume") versionId = event.versionId;
            if (event.type === "done") gotDone = true;
            handle(event);
          }
        }
      } catch {
        // Flux coupé (réseau, mise en veille) : la génération continue côté serveur.
      } finally {
        if (!gotDone && versionId) await poll(versionId);
        active.current = false;
        if (alive.current) onFinished();
      }
      if (!versionId && !gotDone) {
        setRun((prev) => (prev ? { ...prev, error: prev.error ?? "Connexion interrompue : rechargez la page pour voir le résultat." } : prev));
      }
      return null;
    },
    [comboId, handle, onFinished, poll],
  );

  return { run, rows, start, dismiss: () => setRun(null) };
}
