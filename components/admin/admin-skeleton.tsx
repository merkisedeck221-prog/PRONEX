import { Skeleton } from "@/components/ui/skeleton";

/**
 * Squelette d'une page d'administration : affiché IMMÉDIATEMENT au clic
 * (préchargé avec le lien), pendant que le serveur prépare la page.
 */
export function AdminPageSkeleton({ blocks = "table" }: { blocks?: "table" | "stats" }) {
  return (
    <div className="min-w-0 flex-1 space-y-4" aria-busy="true" aria-live="polite">
      <span className="sr-only">Chargement…</span>
      <Skeleton className="h-8 w-48" />
      {blocks === "stats" ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : (
        <Skeleton className="h-16 w-full" />
      )}
      <Skeleton className="h-72 w-full" />
    </div>
  );
}
