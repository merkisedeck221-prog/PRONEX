import Image from "next/image";
import type { MobileMoneyNetwork } from "@/lib/payments/types";
import { cn } from "@/lib/utils";

/**
 * Logo d'un réseau mobile money. Fichiers officiels récupérés le 07/12/2026 sur
 * les sites des opérateurs (`public/payments/networks/`, voir README.md du dossier).
 * Mixx by Yas = nouveau nom de Free Money (Sénégal) et de T-Money / Togocel (Togo).
 * Mobi Cash (Mali) : aucun logo officiel trouvé, pastille de repli.
 * Couleurs en hexadécimal : le fond ne suit pas le thème clair / sombre.
 */
type Logo = { src: string; bg: string; padding?: string };

const MTN: Logo = { src: "/payments/networks/mtn.svg", bg: "#FFCB05", padding: "p-1" };
const ORANGE: Logo = { src: "/payments/networks/orange.svg", bg: "#FF7900", padding: "p-0" };
const MOOV: Logo = { src: "/payments/networks/moov.png", bg: "#FFFFFF", padding: "p-0.5" };
const WAVE: Logo = { src: "/payments/networks/wave.png", bg: "#FFFFFF", padding: "p-1" };
const MIXX: Logo = { src: "/payments/networks/mixx.svg", bg: "#FFFFFF", padding: "p-1" };

const LOGOS: Partial<Record<MobileMoneyNetwork, Logo>> = {
  mtn_bj: MTN,
  mtn_ci: MTN,
  moov_bj: MOOV,
  moov_bf: MOOV,
  moov_ci: MOOV,
  moov_ml: MOOV,
  moov_tg: MOOV,
  orange_bf: ORANGE,
  orange_ci: ORANGE,
  orange_ml: ORANGE,
  orange_sn: ORANGE,
  wave_ci: WAVE,
  wave_sn: WAVE,
  celtiis_bj: { src: "/payments/networks/celtiis.svg", bg: "#FFFFFF", padding: "p-0.5" },
  freemoney_sn: MIXX,
  togocel: MIXX,
  airtel_ne: { src: "/payments/networks/airtel.png", bg: "#FFFFFF", padding: "p-1" },
};

export function NetworkLogo({ network, className }: { network: MobileMoneyNetwork; className?: string }) {
  const logo = LOGOS[network];
  const box = cn("flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-black/10", className);
  if (!logo) {
    return (
      <span aria-hidden className={cn(box, "px-1 text-center text-[9px] leading-none font-extrabold")} style={{ backgroundColor: "#042644", color: "#FFFFFF" }}>
        Mobi Cash
      </span>
    );
  }
  return (
    <span aria-hidden className={cn(box, logo.padding)} style={{ backgroundColor: logo.bg }}>
      <Image src={logo.src} alt="" width={48} height={48} className="size-full object-contain" />
    </span>
  );
}
