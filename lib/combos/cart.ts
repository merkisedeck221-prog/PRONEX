/**
 * Panier du Combiné (navigateur seulement) : matchs choisis AVANT la création du
 * combiné. Il ne contient que des identifiants et des libellés d'affichage ; tout est
 * revérifié en SQL à la création (match publié, non terminé, même équipe interdite).
 * Mémorisé dans localStorage (« pronex-combo-cart ») ; lecture tolérante. Module testé.
 */

export const CART_KEY = "pronex-combo-cart";
export const CART_MAX = 8;

export interface CartItem {
  fixtureId: number;
  home: string;
  away: string;
  kickoffAt: string;
}

export function parseCart(raw: string | null): CartItem[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const seen = new Set<number>();
    const items: CartItem[] = [];
    for (const entry of value) {
      if (!entry || typeof entry !== "object") continue;
      const { fixtureId, home, away, kickoffAt } = entry as Record<string, unknown>;
      if (typeof fixtureId !== "number" || !Number.isInteger(fixtureId) || fixtureId <= 0 || seen.has(fixtureId)) continue;
      if (typeof home !== "string" || typeof away !== "string" || typeof kickoffAt !== "string") continue;
      seen.add(fixtureId);
      items.push({ fixtureId, home: home.slice(0, 80), away: away.slice(0, 80), kickoffAt });
      if (items.length >= CART_MAX) break;
    }
    return items;
  } catch {
    return [];
  }
}

export type ToggleResult = { items: CartItem[]; added: boolean; full: boolean };

/** Ajoute ou retire un match ; refuse au-delà du maximum. */
export function toggleCartItem(items: readonly CartItem[], item: CartItem, max = CART_MAX): ToggleResult {
  if (items.some((i) => i.fixtureId === item.fixtureId)) {
    return { items: items.filter((i) => i.fixtureId !== item.fixtureId), added: false, full: false };
  }
  if (items.length >= max) return { items: [...items], added: false, full: true };
  return { items: [...items, item], added: true, full: false };
}

// --- Magasin partagé entre les boutons et la barre du panier (useSyncExternalStore) ---

const EMPTY: CartItem[] = [];
let cache: { raw: string | null; items: CartItem[] } = { raw: null, items: EMPTY };
const listeners = new Set<() => void>();

function read(): string | null {
  try {
    return localStorage.getItem(CART_KEY);
  } catch {
    return null;
  }
}

export function getCartSnapshot(): CartItem[] {
  const raw = read();
  if (raw !== cache.raw) cache = { raw, items: parseCart(raw) };
  return cache.items;
}

export function getCartServerSnapshot(): CartItem[] {
  return EMPTY;
}

export function subscribeCart(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === CART_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function writeCart(items: CartItem[]): void {
  try {
    if (items.length) localStorage.setItem(CART_KEY, JSON.stringify(items));
    else localStorage.removeItem(CART_KEY);
  } catch {
    // Stockage indisponible (navigation privée) : le panier reste vide.
  }
  listeners.forEach((listener) => listener());
}
