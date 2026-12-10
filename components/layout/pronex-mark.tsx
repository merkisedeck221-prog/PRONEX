import { useId } from "react";
import { MARK_GREEN_FROM, MARK_GREEN_PATH, MARK_GREEN_TO, MARK_VIEWBOX, MARK_WHITE_PATH } from "@/lib/brand/mark-paths";

/**
 * Symbole PRONEX AI (nouveau logo fourni par le porteur le 10/12/2026) :
 * « P » (body) avec trait central et arcs verts (ball).
 * - body : couleur de la lettre (blanc sur fond sombre, bleu nuit ou noir sur fond clair).
 * - ball : couleur du vert ; par défaut le dégradé vert du logo.
 * - accent : conservé pour compatibilité, sans effet.
 */
export function PronexMark({
  body = "currentColor",
  ball,
  className,
  height,
}: {
  body?: string;
  ball?: string;
  accent?: string;
  className?: string;
  height?: number;
}) {
  const id = `pxg-${useId().replace(/:/g, "")}`;
  return (
    <svg className={className} viewBox={MARK_VIEWBOX} height={height} aria-hidden>
      {ball ? null : (
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={MARK_GREEN_FROM} />
            <stop offset="1" stopColor={MARK_GREEN_TO} />
          </linearGradient>
        </defs>
      )}
      <path fill={body} fillRule="evenodd" d={MARK_WHITE_PATH} />
      <path fill={ball ?? `url(#${id})`} fillRule="evenodd" d={MARK_GREEN_PATH} />
    </svg>
  );
}
