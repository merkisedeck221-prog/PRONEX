import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Règle (CLAUDE.md, phase 11 ; pentest du 01/12/2026) : un loading.tsx crée une
 * frontière Suspense qui envoie l'en-tête HTTP 200 avant que les segments enfants
 * ne s'exécutent. Un segment dynamique enfant ([id], [slug]…) qui appelle
 * notFound() renverrait alors un faux 200 (« soft 404 »). Le squelette d'une
 * liste doit donc vivre dans un groupe de routes, ex. matchs/(liste)/loading.tsx.
 */
function loadingFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...loadingFiles(path));
    else if (name === "loading.tsx") out.push(path);
  }
  return out;
}

describe("placement des loading.tsx (vrais statuts 404)", () => {
  it("aucun loading.tsx n'englobe un segment dynamique enfant", () => {
    const app = join(process.cwd(), "app");
    const offenders = loadingFiles(app).filter((file) => {
      const dir = join(file, "..");
      return readdirSync(dir).some((name) => /^\[.+\]$/.test(name) && statSync(join(dir, name)).isDirectory());
    });
    expect(offenders.map((f) => relative(process.cwd(), f))).toEqual([]);
  });

  it("aucun loading.tsx à côté d'une page qui appelle notFound()", () => {
    // La page est rendue DANS la frontière Suspense du loading.tsx voisin :
    // son notFound() arriverait après l'envoi du 200. (Un layout du même
    // segment est rendu avant la frontière : il peut appeler notFound().)
    const app = join(process.cwd(), "app");
    const offenders = loadingFiles(app).filter((file) => {
      const callsNotFound = (name: string) => {
        try {
          return /\bnotFound\(\)/.test(readFileSync(join(file, "..", name), "utf8"));
        } catch {
          return false;
        }
      };
      // Accepté si le layout du segment fait le même contrôle avant la frontière.
      return callsNotFound("page.tsx") && !callsNotFound("layout.tsx");
    });
    expect(offenders.map((f) => relative(process.cwd(), f))).toEqual([]);
  });
});
