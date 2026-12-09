"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

/**
 * Barre de progression de navigation (performance, 09/12/2026) : un retour visuel
 * IMMÉDIAT au clic sur un lien interne ou à l'envoi d'un formulaire de recherche,
 * même quand la page suivante n'est pas encore préchargée. Elle disparaît dès que
 * l'adresse affichée change (page suivante rendue), ou au bout de 15 s.
 * Aucun appel serveur, aucune donnée : uniquement l'état de la navigation.
 */
function Bar() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const current = `${pathname}?${search}`;
  // Adresse de départ de la navigation en cours : la barre s'affiche tant qu'on y est.
  const [from, setFrom] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      setFrom(`${window.location.pathname}?${new URLSearchParams(window.location.search).toString()}`);
      clearTimeout(timer);
      timer = setTimeout(() => setFrom(null), 15_000);
    };
    const isInternalNavigation = (url: URL) =>
      url.origin === window.location.origin &&
      (url.pathname !== window.location.pathname || url.search !== window.location.search) &&
      !url.pathname.startsWith("/api/");

    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]");
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if ((anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return;
      if (isInternalNavigation(new URL(anchor.href, window.location.href))) start();
    };
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || form.method.toLowerCase() !== "get") return;
      if (isInternalNavigation(new URL(form.action, window.location.href))) start();
    };

    // Phase de capture : <Link> annule l'action par défaut du clic pour naviguer sans rechargement.
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);

  if (from === null || from !== current) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-[3px]">
      <div className="nav-progress h-full bg-[#c9f13e] shadow-[0_0_8px_rgb(201_241_62/0.7)]" />
    </div>
  );
}

export function NavigationProgress() {
  return (
    <Suspense fallback={null}>
      <Bar />
    </Suspense>
  );
}
