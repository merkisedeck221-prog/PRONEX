"use client";

import "./landing.css";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { PronexMark } from "@/components/layout/pronex-mark";
import { MARKET_CARDS } from "@/components/landing/markets";
import type { LandingData } from "@/lib/catalog/landing";
import { AI_LEVEL_LABELS, CATEGORY_LABELS, PLAN_FEATURES, isPlanCode, type AiLevel, type Category } from "@/lib/subscriptions/levels";

/**
 * Landing PRONEX (refonte validée par le porteur le 27/11/2026) : mise en page,
 * couleurs, composants et animations du modèle étudié, contenus PRONEX réels.
 * - Packs et prix lus en base (LandingData) : jamais de valeur inventée.
 * - Aucun témoignage, avis, réseau social ou statistique fictifs.
 * - Visuels : fonds « terrain » en attendant les photos libres de droits.
 * Styles : ./landing.css, limités à `.pxl`.
 */

type Props = {
  marketCodes: string[];
  plans: LandingData["plans"];
  pricing: LandingData["pricing"];
  competitions: LandingData["competitions"];
  /** Nombre réel de compétitions actives (0 si illisible). */
  competitionCount: number;
};

const ARROW = (
  <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
    <path d="M2 6h8M6.5 2.5 10 6l-3.5 3.5" />
  </svg>
);
const LEFT = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#000" strokeWidth="1.6" aria-hidden>
    <path d="M13 8H3M7 4 3 8l4 4" />
  </svg>
);
const RIGHT = (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#000" strokeWidth="1.6" aria-hidden>
    <path d="M3 8h10M9 4l4 4-4 4" />
  </svg>
);
const UP_RIGHT = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="#000" strokeWidth="1.6" aria-hidden>
    <path d="M3.5 10.5l7-7M5 3.5h5.5V9" />
  </svg>
);

/** Symbole PRONEX (composant partagé). */
function Symbol({ body, ball, accent, height }: { body: string; ball: string; accent: string; height: number }) {
  return <PronexMark className="pxsym" body={body} ball={ball} accent={accent} height={height} />;
}

/* Photos générées pour PRONEX (Higgsfield, 27/11/2026) : public/landing/v2/. */
const IMG = {
  hero: "/landing/v2/hero.webp",
  cta: "/landing/v2/cta.webp",
  sprint: "/landing/v2/sprint.webp",
  aerial: "/landing/v2/aerial.webp",
  net: "/landing/v2/net.webp",
} as const;

/** Photo de fond (remplit son parent, positionné). */
function Photo({ src, className = "bgimg", sizes = "(min-width: 1140px) 560px, 100vw", priority = false }: { src: string; className?: string; sizes?: string; priority?: boolean }) {
  return <Image src={src} alt="" fill sizes={sizes} className={className} priority={priority} />;
}

const fr = (n: number) => new Intl.NumberFormat("fr-FR").format(n).replace(/ /g, " ");

/* ---------- Apparition au défilement + compteurs ---------- */
function useReveal() {
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const countUp = (el: HTMLElement) => {
      const to = Number(el.dataset.count), suffix = el.dataset.suffix ?? "";
      if (reduce) { el.textContent = fr(to) + suffix; return; }
      const t0 = performance.now();
      const tick = (t: number) => {
        const k = Math.min(1, (t - t0) / 1600), e = 1 - Math.pow(1 - k, 3);
        el.textContent = fr(Math.round(to * e)) + suffix;
        if (k < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(
      (entries) =>
        entries.forEach((e) => {
          if (!e.isIntersecting) return;
          const el = e.target as HTMLElement;
          el.classList.add("in");
          io.unobserve(el);
          el.querySelectorAll<HTMLElement>("[data-count]").forEach(countUp);
          el.querySelectorAll<HTMLElement>("[data-bars]").forEach((bars) => {
            const on = Math.round(bars.children.length * Number(bars.dataset.bars));
            [...bars.children].forEach((b, i) => setTimeout(() => b.classList.toggle("on", i < on), reduce ? 0 : 40 * i));
          });
        }),
      { threshold: 0.15 },
    );
    document.querySelectorAll(".pxl [data-a]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
}

/* ---------- Carrousel infini (pas mesuré : largeur d'une carte + espace) ---------- */
function useLoop(count: number, trackRef: RefObject<HTMLDivElement | null>) {
  const [index, setIndex] = useState(count);
  const [animate, setAnimate] = useState(true);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const measure = () => {
      const track = trackRef.current, first = track?.children[0] as HTMLElement | undefined;
      if (!track || !first) return;
      setStep(first.offsetWidth + parseFloat(getComputedStyle(track).columnGap || "0"));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [trackRef]);
  const onEnd = useCallback(() => {
    if (index >= count * 2 || index < count) {
      setAnimate(false);
      setIndex((i) => (i >= count * 2 ? i - count : i + count));
    }
  }, [index, count]);
  useEffect(() => {
    if (animate) return;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)));
    return () => cancelAnimationFrame(id);
  }, [animate]);
  return {
    index,
    style: { transform: `translateX(${-index * step}px)`, transition: animate ? undefined : "none" },
    next: () => setIndex((i) => i + 1),
    prev: () => setIndex((i) => i - 1),
    onEnd,
  };
}

const SHORT: Record<string, string> = {
  MATCH_RESULT: "1N2",
  DOUBLE_CHANCE: "1N · 12",
  HANDICAP: "±1,5",
  OVER_UNDER_1_5: "1,5",
  OVER_UNDER_2_5: "2,5",
  OVER_UNDER_3_5: "3,5",
  BTTS: "BTTS",
  EXACT_SCORE: "2-1",
  HT_RESULT: "MT",
  HT_FT: "N/1",
  CORNERS_OVER_UNDER_9_5: "9,5",
  CARDS_OVER_UNDER_4_5: "4,5",
  COMBO: "IA+",
};

const STEPS: [string, string][] = [
  ["Découvrez les matchs", "Consultez les rencontres disponibles et choisissez le match qui vous intéresse. Forme, classement et confrontations sont en accès libre."],
  ["PRONEX AI analyse", "L'intelligence artificielle étudie les statistiques et les informations disponibles, puis donne probabilités, niveau de confiance et explication."],
  ["Débloquez les pronostics", "Achetez un pack de crédits (6 crédits par pronostic) ou l'abonnement Illimité. Plus le pack est élevé, plus l'analyse est approfondie."],
  ["Suivez les résultats", "Retrouvez vos pronostics, leur statut et les performances. Gagné, perdu ou annulé : vérifié automatiquement après le match."],
];

/* Nom, pays et identifiant API-Football (logo de repli si la base n'en fournit pas).
   Les 5 premières : bandeau de l'en-tête. Les suivantes (mise à jour du 09/12/2026) :
   carrousel « Compétitions », affichées seulement si elles sont actives en base. */
const COMPETITIONS: [string, string, number][] = [
  ["Premier League", "Angleterre", 39],
  ["LaLiga", "Espagne", 140],
  ["Serie A", "Italie", 135],
  ["Bundesliga", "Allemagne", 78],
  ["Ligue 1", "France", 61],
  ["Ligue des champions", "Europe", 2],
  ["Ligue Europa", "Europe", 3],
  ["Ligue des champions CAF", "Afrique", 12],
  ["Saudi Pro League", "Arabie saoudite", 307],
  ["Championnat National", "Bénin", 415],
  ["Botola Pro", "Maroc", 200],
  ["Süper Lig", "Turquie", 203],
];
const HERO_COMPETITIONS = 5;

function Pill({ children }: { children: ReactNode }) {
  return <span className="pill-tag">{children}</span>;
}

/** Logo d'une compétition (API-Football, lu en base) sur pastille blanche. */
function LeagueLogo({ src, name, size }: { src: string | null; name: string; size: number }) {
  if (!src) return null;
  return <Image src={src} alt={name} width={size} height={size} className="league-logo" />;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/* Photo de fond de chaque type de pronostic (5 photos générées, en alternance). */
const MARKET_PHOTOS = [IMG.hero, IMG.sprint, IMG.aerial, IMG.net, IMG.cta];

/* Section Live (09/12/2026) : présentation du module Live réservé aux membres.
   Le tableau est un EXEMPLE affiché comme tel (équipes génériques) : les scores
   réels ne sont lisibles qu'une fois connecté, aucune donnée n'est inventée. */
const LIVE_FEATURES: [string, string][] = [
  ["Scores et événements en direct", "Buts, cartons et minute de jeu actualisés pendant le match, avec l'alerte « BUT ! »."],
  ["Coupons live", "Résultat, double chance, total de buts, les deux équipes marquent : une probabilité calculée à partir du score, de la minute et des statistiques du match."],
  ["Combiné multi-matchs", "Associez des matchs avant le coup d'envoi et des matchs en direct, avec une analyse globale du combiné."],
];
const LIVE_LINES: [string, number][] = [
  ["Double chance · Équipe A ou nul", 86],
  ["Total de buts · Plus de 2,5", 74],
  ["Les deux équipes marquent · Oui", 61],
];

function LiveSection() {
  return (
    <section className="live" id="live" aria-labelledby="live-titre">
      <div className="wrap live-grid">
        <div className="live-copy" data-a="up">
          <Pill>Live</Pill>
          <h2 className="h2" id="live-titre">Le match en direct, analysé minute par minute.</h2>
          <p className="live-lead">
            Suivez les rencontres en cours et obtenez des pronostics live qui tiennent compte de ce qui se passe sur le terrain.
          </p>
          <ul className="live-list">
            {LIVE_FEATURES.map(([t, d]) => (
              <li key={t}>
                <svg width="20" height="20" viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="8" fill="#c9f13e" /><path d="M4.5 8.2l2.2 2.2 4.8-4.8" stroke="#000" strokeWidth="1.6" fill="none" /></svg>
                <div><b>{t}</b><span>{d}</span></div>
              </li>
            ))}
          </ul>
          <div className="live-ctas">
            <Link className="btn btn-lime" href="/inscription">Créer mon compte <span className="dot">{ARROW}</span></Link>
            <Link className="live-login" href={`/connexion?next=${encodeURIComponent("/live")}`}>J&apos;ai déjà un compte</Link>
          </div>
          <p className="live-note">Réservé aux membres de 18 ans et plus. Une probabilité n&apos;est pas une certitude : aucun gain garanti.</p>
        </div>

        <div className="live-board" data-a="scale" aria-label="Exemple d'écran Live">
          <div className="live-top">
            <span className="live-badge"><i aria-hidden />EN DIRECT</span>
            <span className="live-ex">Exemple</span>
          </div>
          <div className="live-score">
            <div className="live-team"><span className="live-crest" aria-hidden>A</span><span>Équipe A</span></div>
            <div className="live-mid">
              <b>2<em>–</em>1</b>
              <span className="live-min">67&apos;</span>
            </div>
            <div className="live-team"><span className="live-crest b" aria-hidden>B</span><span>Équipe B</span></div>
          </div>
          <div className="live-goal" aria-hidden>BUT&nbsp;!</div>
          <ol className="live-events">
            <li><span>23&apos;</span>But · Équipe A</li>
            <li><span>51&apos;</span>But · Équipe B</li>
            <li><span>64&apos;</span>But · Équipe A</li>
          </ol>
          <div className="live-coupon">
            <p className="live-k">Coupon live</p>
            {LIVE_LINES.map(([label, pct]) => (
              <div key={label} className="live-line">
                <div className="live-line-t"><span>{label}</span><b>{pct}&nbsp;%</b></div>
                <div className="live-bar"><i style={{ width: `${pct}%` }} /></div>
              </div>
            ))}
            <p className="live-foot">Probabilités calculées par le modèle PRONEX à partir du score, de la minute et des statistiques.</p>
          </div>
        </div>
      </div>
    </section>
  );
}

export function PronexLanding({ marketCodes, plans, competitions, competitionCount }: Props) {
  const allComps = COMPETITIONS.map(([name, country, apiId], i) => {
    const db = competitions.find((c) => c.api_league_id === apiId) ?? competitions.find((c) => norm(c.name) === norm(name));
    return {
      name,
      country,
      hero: i < HERO_COMPETITIONS,
      // Liste illisible (erreur) : on garde l'affichage d'origine plutôt qu'une section vide.
      active: competitions.length === 0 || Boolean(db),
      logo: db?.logo_url ?? `https://media.api-sports.io/football/leagues/${apiId}.png`,
    };
  });
  const heroComps = allComps.filter((c) => c.hero);
  // Moins de 5 compétitions retenues (base incomplète) : carrousel d'origine (5 championnats).
  const activeComps = allComps.filter((c) => c.active);
  const comps = activeComps.length >= HERO_COMPETITIONS ? activeComps : heroComps;
  useReveal();

  const markets = MARKET_CARDS.filter((m) => marketCodes.length === 0 || marketCodes.includes(m.code));
  const marketCount = markets.length;

  /* Pronostics */
  const mkTrack = useRef<HTMLDivElement>(null);
  const mk = useLoop(markets.length, mkTrack);
  /* Compétitions */
  const coTrack = useRef<HTMLDivElement>(null);
  const co = useLoop(comps.length, coTrack);

  /* Étapes */
  const [step, setStep] = useState(0);

  /* Diaporama */
  const [slide, setSlide] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSlide((s) => (s + 1) % 3), 3500);
    return () => clearInterval(id);
  }, []);

  /* Engagements */
  const QUOTES = [
    `“Vos crédits restants sont affichés avant chaque déblocage. Un pronostic n'est payé qu'une fois, et les crédits d'un match annulé sont rendus.”`,
    `“Chaque pronostic publié est vérifié automatiquement après le match. Les gagnés, les perdus et les annulés sont comptés, toujours : le taux de réussite de PRONEX AI est public.”`,
    `“Un pronostic est une estimation : il peut être perdu, même avec un niveau de confiance élevé. PRONEX ne garantit aucun gain. Réservé aux 18 ans et plus.”`,
  ];
  const [quote, setQuote] = useState(1);
  const [quoteVisible, setQuoteVisible] = useState(true);
  const quoteRef = useRef(1);
  const showQuote = useCallback((i: number) => {
    quoteRef.current = i;
    setQuoteVisible(false);
    setTimeout(() => { setQuote(i); setQuoteVisible(true); }, 400);
  }, []);
  useEffect(() => {
    const id = setInterval(() => showQuote((quoteRef.current + 1) % 3), 7000);
    return () => clearInterval(id);
  }, [showQuote]);

  /* Formules */
  const minPlan = plans.length ? Math.min(...plans.map((p) => p.price_xof)) : null;
  const plansRef = useRef<HTMLDivElement>(null);
  const [plan, setPlan] = useState(0);
  const planShift = () => {
    const first = plansRef.current?.children[0] as HTMLElement | undefined;
    return first ? first.offsetWidth + 19.5 : 0;
  };
  const [planOffset, setPlanOffset] = useState(0);
  const movePlan = (d: number) => {
    const visible = window.innerWidth > 1100 ? 3 : 1;
    const next = Math.max(0, Math.min(plans.length - visible, plan + d));
    setPlan(next);
    setPlanOffset(next * planShift());
  };
  const STYLES = ["dark", "light", "photo", "dark", "light"];

  /* FAQ */
  const FAQ: [string, string][] = [
    ["Qu'est-ce que PRONEX ?", "PRONEX est une plateforme de pronostics football assistés par intelligence artificielle. Pour chaque match analysé, PRONEX AI propose une sélection, une probabilité estimée, un niveau de confiance et une explication. Ce sont des estimations : elles aident à comprendre une rencontre, elles ne garantissent aucun résultat."],
    ["Comment fonctionne PRONEX AI ?", "Pour chaque match, PRONEX AI rassemble les données disponibles (forme récente, classement, confrontations directes, absences signalées, statistiques) puis analyse la rencontre une seule fois. Chaque pronostic est contrôlé automatiquement avant d'être publié."],
    ["Comment acheter des crédits ?", `Une fois inscrit, choisissez un pack ou l'abonnement Illimité depuis la page Packs et abonnement${plans.length ? ` (${plans.map((p) => `${p.name} : ${fr(p.price_xof)} FCFA`).join(" ; ")})` : ""}. Les crédits d'un pack sont valables 30 jours ; l'abonnement Illimité dure 30 jours et ne se renouvelle pas automatiquement. Rien n'est activé avant la confirmation du paiement.`],
    ["Comment débloquer un pronostic ?", "Ouvrez la fiche d'un match : chaque pronostic débloqué utilise 6 crédits de pack. Pronostics Classiques dès le pack Starter, Premium dès le pack Standard, VIP avec le pack Premium. L'abonnement Illimité donne tout, y compris le match complet, sans consommer de crédits."],
    ["Comment sont calculées les performances ?", "Après chaque match, les pronostics sont vérifiés automatiquement à partir du score officiel au temps réglementaire : gagné, perdu ou annulé. Le taux de réussite est égal aux gagnés divisés par (gagnés + perdus) ; les pronostics perdus sont toujours publiés."],
    ["PRONEX garantit-il des gains ?", "Non. Un pronostic de PRONEX AI est une estimation fondée sur des données : il peut être perdu, même avec un niveau de confiance élevé. PRONEX ne garantit aucun gain. Réservé aux personnes de 18 ans ou plus."],
  ];
  const [faq, setFaq] = useState<number | null>(0);

  return (
    <div className="pxl">
      {/* ================= EN-TÊTE ================= */}
      <section className="hero ph has-img">
        <Photo src={IMG.hero} className="bg" sizes="100vw" priority />
        <nav className="nav" aria-label="Navigation principale">
          <Link className="logo" href="/" aria-label="PRONEX, accueil">
            <Symbol body="#fff" ball="#c9f13e" accent="#fff" height={30} />
            <span className="pxwm">PRONEX</span>
          </Link>
          <ul>
            <li><a href="#fonctionnement">Fonctionnement</a></li>
            <li><a href="#pronostics">Pronostics</a></li>
            <li><a href="#tarifs">Tarifs</a></li>
            <li><a href="#faq">FAQ</a></li>
            <li><Link href="/connexion">Connexion</Link></li>
          </ul>
          <span className="nav-actions">
            <Link className="login-m" href="/connexion">Connexion</Link>
            <Link className="join" href="/inscription">Créer mon compte</Link>
          </span>
        </nav>
        <div className="hero-in">
          <div className="hero-avatars hero-anim">
            {heroComps.map((c, i) => (
              <span key={c.name} className="lg-item">
                {i > 0 ? <i /> : null}
                <span className="lg-dot"><LeagueLogo src={c.logo} name="" size={18} /></span>
                {c.name}
              </span>
            ))}
          </div>
          <p className="hero-small hero-anim d1">Prédisez. Analysez. Dominez. Des pronostics football expliqués par l&apos;intelligence artificielle.</p>
          <div className="hero-bottom">
            <h1 className="hero-anim d1">Le football analysé par l&apos;intelligence artificielle.</h1>
            <p className="lead hero-anim d2">Probabilités, niveaux de confiance et explications claires pour chaque match, avec des résultats publiés en toute transparence.</p>
            <div className="ctas hero-anim d3">
              <Link className="btn btn-lime" href="/inscription">Créer mon compte <span className="dot">{ARROW}</span></Link>
              <Link className="btn btn-white" href="/performances">Voir les performances <span className="dot">{ARROW}</span></Link>
            </div>
          </div>
        </div>
      </section>

      <main id="contenu" tabIndex={-1} style={{ outline: "none" }}>
        {/* ================= MANIFESTE + CARTES ================= */}
        <section className="manifesto" id="presentation">
          <div className="wrap">
            <h2 data-a="up56">
              Chez PRONEX, un pronostic n&apos;est pas une intuition.{" "}
              <span className="inl racket ph has-img" data-a="pop" style={{ width: 124, height: 51, borderRadius: 99, overflow: "hidden" }} aria-hidden><Photo src={IMG.net} sizes="140px" /></span>{" "}
              C&apos;est une analyse fondée sur les données, expliquée{" "}
              <span className="inl racket ph has-img" data-a="pop" style={{ width: 131, height: 51, borderRadius: 99, overflow: "hidden" }} aria-hidden><Photo src={IMG.aerial} sizes="140px" /></span>{" "}
              clairement et vérifiée après chaque match.
            </h2>

            <div className="trio">
              <div className="card people" data-a="scale">
                <p className="k">PRONEX AI</p>
                <h3>Une sélection, une probabilité et une explication pour chaque pronostic.</h3>
                <div className="team">
                  <div className="conf"><span>Faible</span><span>Moyen</span><span className="on">Élevé</span></div>
                  <span>Niveau de<br />confiance indiqué.</span>
                </div>
                <a className="about" href="#fonctionnement">FONCTIONNEMENT</a>
              </div>
              <div className="card photo-card ph has-img" data-a="scale">
                <Photo src={IMG.net} className="bg" sizes="(min-width: 1140px) 361px, 100vw" />
                <i className="shade" aria-hidden />
                <div className="chips">Analyse &nbsp;•&nbsp; Probabilités &nbsp;•&nbsp; Confiance</div>
                <div className="glass">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#c9f13e" strokeWidth="1.8" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 7l3 2-1 4h-4l-1-4z" /></svg>
                  <b data-count={marketCount}>0</b>
                  <span>Types de pronostics</span>
                </div>
                <p className="big">Moins d&apos;intuition.<br />Plus d&apos;analyse.</p>
              </div>
              <div className="card impact" data-a="scale">
                <p className="k">EXEMPLE D&apos;ANALYSE</p>
                <p className="pct" data-count={90} data-suffix={" %"}>0&nbsp;%</p>
                <p className="lbl">Probabilité estimée</p>
                <span className="ico"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2" aria-hidden><path d="M5 20V12M10 20V6M15 20v-9M20 20V9" /></svg></span>
                <div className="bars" data-bars="0.9" aria-hidden>{Array.from({ length: 22 }, (_, i) => <i key={i} />)}</div>
                <div className="scale"><span>0&nbsp;%</span><span>100&nbsp;%</span></div>
                <div className="rec">
                  <span>Chaque sélection affiche sa probabilité<br />et son niveau de confiance.</span>
                  <a className="circle-arrow" href="#pronostics" aria-label="Voir les types de pronostics">{ARROW}</a>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="numbers" aria-label="PRONEX en quelques chiffres">
          <div className="wrap" data-a="up">
            <h3>PRONEX en quelques chiffres</h3>
            <div className="nums">
              <div><b data-count={marketCount}>0</b><span>Types de pronostics</span></div>
              {competitionCount > 0 ? (
                <div><b data-count={competitionCount}>0</b><span>{competitionCount > 1 ? "Compétitions couvertes" : "Compétition couverte"}</span></div>
              ) : (
                <div><b data-count={5}>0</b><span>Grands championnats</span></div>
              )}
              <div><b data-count={48} data-suffix={" h"}>0&nbsp;h</b><span>Fenêtre d&apos;analyse avant le match</span></div>
              <div><b data-count={100} data-suffix={" %"}>0&nbsp;%</b><span>Des pronostics vérifiés</span></div>
            </div>
          </div>
        </section>

        {/* ================= TYPES DE PRONOSTICS ================= */}
        <section className="services" id="pronostics" aria-labelledby="pronostics-titre">
          <div className="wrap">
            <div className="svc-head" data-a="up">
              <div><Pill>PRONOSTICS</Pill><h2 className="h2" id="pronostics-titre">Tous les angles d&apos;un match.</h2></div>
              <p>Chaque match est analysé sur {marketCount} types de pronostics. Débloquez-les un par un, ou tous ensemble avec le match complet.</p>
            </div>
            <div className="svc-row" data-a="scale8">
              <div className="svc-left">
                <div className="arrows">
                  <button type="button" className="arr w" onClick={mk.prev} aria-label="Pronostic précédent">{LEFT}</button>
                  <button type="button" className="arr" onClick={mk.next} aria-label="Pronostic suivant">{RIGHT}</button>
                </div>
              </div>
              <div className="svc-viewport">
                <div className="svc-track" ref={mkTrack} style={mk.style} onTransitionEnd={mk.onEnd}>
                  {[...markets, ...markets, ...markets].map((m, i) => (
                    <article key={i} className={`svc-card mk has-img${i === mk.index ? " on" : ""}${i === mk.index + 1 ? " on2" : ""}`} aria-hidden={i < markets.length || i >= markets.length * 2}>
                      <Photo src={MARKET_PHOTOS[(i % markets.length) % MARKET_PHOTOS.length]} sizes="(min-width: 1140px) 378px, 300px" />
                      <i className="mk-shade" aria-hidden />
                      <span className="code">{SHORT[m.code] ?? m.name}</span>
                      <span className="num">{String((i % markets.length) + 1).padStart(2, "0")}&nbsp;/&nbsp;{markets.length}</span>
                      <div className="glass"><h4>{m.name}</h4><p>{m.text}</p></div>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ================= FONCTIONNEMENT ================= */}
        <section className="steps" id="fonctionnement" aria-labelledby="fonctionnement-titre">
          <div className="wrap grid" data-a="up">
            <div>
              <Pill>Fonctionnement</Pill>
              <h2 className="h2" id="fonctionnement-titre">Du choix du match<br />au suivi des résultats.</h2>
              <div>
                {STEPS.map(([t, d], i) => (
                  <div key={t} className={`step${step === i ? " on" : ""}`} onClick={() => setStep(i)} onMouseEnter={() => setStep(i)}>
                    <button type="button" className="t" aria-expanded={step === i} onClick={() => setStep(i)}><small>0{i + 1}</small>{t}</button>
                    <div className="d"><p>{d}</p></div>
                  </div>
                ))}
              </div>
            </div>
            <div className="step-img" aria-hidden>
              {STEPS.map(([t], i) => (
                <div key={t} className="ph has-img" style={{ position: "absolute", inset: 0, opacity: step === i ? 1 : 0, transition: "opacity .8s var(--ease)" }}><Photo src={[IMG.sprint, IMG.aerial, IMG.net, IMG.hero][i]} /></div>
              ))}
            </div>
          </div>
        </section>

        {/* ================= POURQUOI PRONEX ================= */}
        <section className="why" aria-labelledby="pourquoi-titre">
          <div className="wrap">
            <div data-a="up"><Pill>Pourquoi PRONEX</Pill><h2 className="h2" id="pourquoi-titre">Plus qu&apos;un pronostic. Une analyse transparente.</h2></div>
            <div className="why-grid">
              <div className="slides" data-a="left" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="ph has-img" style={{ position: "absolute", inset: 0, opacity: slide === i ? 1 : 0, transition: "opacity 1s var(--ease)" }}><Photo src={[IMG.aerial, IMG.sprint, IMG.net][i]} sizes="(min-width: 1140px) 720px, 100vw" /></div>
                ))}
                <div className="dots">{[0, 1, 2].map((i) => <i key={i} className={slide === i ? "on" : ""} />)}</div>
              </div>
              <div className="why-a" data-a="down80">
                <span className="icon"><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></svg></span>
                <b>{plans.length || "—"}</b>
                <span>Offres : 3 packs de crédits et l&apos;abonnement Illimité</span>
              </div>
              <div className="why-b" data-a="up20">
                <span className="icon"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M20 6 9 17l-5-5" /></svg></span>
                <b>30 jours</b>
                <span>{minPlan ? `Crédits valables 30 jours, dès ${fr(minPlan)} FCFA` : "Crédits valables 30 jours"}</span>
              </div>
            </div>
            <div className="why-row">
              <div className="card ph has-img" data-a="up"><Photo src={IMG.sprint} sizes="(min-width: 1140px) 318px, 100vw" /><i className="shade" aria-hidden /><h4>Sans engagement</h4><p>Aucun renouvellement automatique.</p></div>
              <div className="card wide ph has-img" data-a="right"><Photo src={IMG.aerial} sizes="(min-width: 1140px) 802px, 100vw" /><i className="shade" aria-hidden /><h4>Résultats publics</h4><p>Gagnés, perdus et annulés&nbsp;: tout est compté.</p></div>
            </div>
          </div>
        </section>

        {/* ================= ENGAGEMENTS ================= */}
        <section className="quote" aria-label="Nos engagements">
          <div className="wrap">
            <blockquote data-a="up56" style={{ opacity: quoteVisible ? undefined : 0 }}>{QUOTES[quote]}</blockquote>
            <div className="authors">
              {[["€", "Prix affiché", "Avant chaque déblocage"], ["%", "Transparence", "Résultats publics"], ["18+", "Jeu responsable", "Aucun gain garanti"]].map(([b, t, s], i) => (
                <button type="button" key={t} className={`author${quote === i ? " on" : ""}`} onClick={() => showQuote(i)} aria-pressed={quote === i}>
                  <span className="badge">{b}</span><b>{t}</b><span>{s}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* ================= COMPÉTITIONS ================= */}
        <section className="coaches" id="competitions" aria-labelledby="competitions-titre">
          <div className="wrap">
            <div data-a="up56"><Pill>Compétitions</Pill><h2 className="h2" id="competitions-titre">Les plus grands championnats.</h2></div>
            {competitionCount > 0 ? (
              <p className="co-sub" data-a="up">
                {competitionCount} {competitionCount > 1 ? "compétitions couvertes" : "compétition couverte"}&nbsp;: les grands championnats européens, les coupes d&apos;Europe et d&apos;Afrique, la Saudi Pro League, le Championnat National du Bénin et des championnats du monde entier.
              </p>
            ) : null}
            <div className="co-view" data-a="up">
              <div className="co-track" ref={coTrack} style={co.style} onTransitionEnd={co.onEnd}>
                {[...comps, ...comps, ...comps].map((comp, i) => (
                  <article key={i} className="coach ph has-img" aria-hidden={i < comps.length || i >= comps.length * 2}>
                    <Photo src={[IMG.sprint, IMG.aerial, IMG.net, IMG.hero, IMG.cta][(i % comps.length) % 5]} sizes="(min-width: 1140px) 373px, 300px" />
                    <i className="shade" aria-hidden />
                    <span className="country">{comp.country}</span>
                    {comp.logo ? <span className="lg-tile"><LeagueLogo src={comp.logo} name={`Logo ${comp.name}`} size={72} /></span> : null}
                    <div className="glass"><h4>{comp.name}</h4><p>Matchs analysés par PRONEX AI</p></div>
                  </article>
                ))}
              </div>
            </div>
            <div className="co-arrows">
              <button type="button" className="arr" onClick={co.prev} aria-label="Compétition précédente">{LEFT}</button>
              <button type="button" className="arr l" onClick={co.next} aria-label="Compétition suivante">{RIGHT}</button>
            </div>
          </div>
        </section>

        {/* ================= LIVE ================= */}
        <LiveSection />

        {/* ================= TARIFS ================= */}
        <section className="pricing" id="tarifs" aria-labelledby="tarifs-titre">
          <div className="wrap">
            <div data-a="up56"><Pill>Tarifs</Pill><h2 className="h2" id="tarifs-titre">Choisissez votre offre</h2></div>
            {plans.length ? (
              <>
                <div className="plans-view" data-a="up">
                  <div className="plans" ref={plansRef} style={{ transform: `translateX(${-planOffset}px)` }}>
                    {plans.map((p, i) => {
                      const k = STYLES[i % STYLES.length];
                      const features = isPlanCode(p.code) ? PLAN_FEATURES[p.code] : [];
                      return (
                        <article key={p.code} className={`plan ${k}${k === "photo" ? " ph has-img" : ""}`}>
                          {k === "photo" ? <Photo src={IMG.aerial} className="bg" sizes="367px" /> : null}
                          <div className="top">
                            <div className="tags"><span>{p.code === "PREMIUM" ? "Recommandé" : p.name}</span><span>{p.duration_days} jours</span></div>
                            <div className="trust">Niveau<br />{AI_LEVEL_LABELS[p.ai_level as AiLevel] ?? p.ai_level}</div>
                          </div>
                          <h4>{p.name}</h4>
                          <p className="credits">
                            {p.monthly_quota ?? "∞"}
                            <small>
                              {p.monthly_quota
                                ? "crédits"
                                : "pronostics illimités"}
                            </small>
                          </p>
                          <p className="desc">Catégories : {p.categories.map((c) => CATEGORY_LABELS[c as Category] ?? c).join(", ")}.</p>
                          <div className="price"><b>{fr(p.price_xof)}&nbsp;F</b><small>{p.kind === "subscription" ? `/ ${p.duration_days} jours` : `· valables ${p.duration_days} jours`}</small></div>
                          <p className="inc">Ce qui est inclus</p>
                          <ul>
                            {features.map((t) => (
                              <li key={t}>
                                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="8" fill="#c9f13e" /><path d="M4.5 8.2l2.2 2.2 4.8-4.8" stroke="#000" strokeWidth="1.6" fill="none" /></svg>
                                {t}
                              </li>
                            ))}
                          </ul>
                          <div className="foot">
                            <span>Choisir {p.name}</span>
                            <Link className="go" href={`/connexion?next=${encodeURIComponent("/recharger")}`} aria-label={`Choisir ${p.kind === "subscription" ? "l'abonnement" : "le pack"} ${p.name}`}>{UP_RIGHT}</Link>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
                <div className="pl-arrows">
                  <button type="button" className="arr" onClick={() => movePlan(-1)} aria-label="Offres précédentes">{LEFT}</button>
                  <button type="button" className="arr l" onClick={() => movePlan(1)} aria-label="Offres suivantes">{RIGHT}</button>
                </div>
              </>
            ) : (
              <p className="note">Les offres sont momentanément indisponibles.</p>
            )}
            <p className="note">
              Packs : 6 crédits par pronostic, crédits valables 30 jours. Illimité : abonnement de 30 jours, sans renouvellement automatique.
              PRONEX AI ne garantit aucun résultat : un pack supérieur approfondit l&apos;analyse, il ne rend pas un pronostic plus sûr.
            </p>
          </div>
        </section>

        {/* ================= FAQ ================= */}
        <section className="faq" id="faq" aria-labelledby="faq-titre">
          <div className="wrap grid">
            <div data-a="up56">
              <Pill>FAQ</Pill>
              <h2 className="h2" id="faq-titre">Des questions&nbsp;? Nous avons les réponses.</h2>
              <div className="img ph has-img">
                <Photo src={IMG.aerial} sizes="(min-width: 1140px) 487px, 100vw" />
                <i className="shade" aria-hidden />
                <div><h4>Plus qu&apos;un pronostic.<br /><em>Une analyse.</em></h4><p>Prédisez. Analysez. Dominez.</p></div>
              </div>
            </div>
            <div data-a="down56">
              {FAQ.map(([q, a], i) => (
                <div key={q} className={`qa${faq === i ? " on" : ""}`}>
                  <button type="button" className="q" aria-expanded={faq === i} onClick={() => setFaq(faq === i ? null : i)}>
                    {q}<span className="ic" aria-hidden />
                  </button>
                  <div className="a"><p>{a}</p></div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ================= APPEL FINAL ================= */}
        <section className="cta ph has-img" aria-labelledby="cta-titre">
          <Photo src={IMG.cta} className="ctabg" sizes="100vw" />
          <div className="wrap">
            <h2 data-a="up56" id="cta-titre">Prêt à analyser le football autrement&nbsp;?</h2>
            <p data-a="up56">Rejoignez PRONEX et découvrez les analyses de notre intelligence artificielle. Inscription gratuite, packs de crédits et abonnement sans engagement.</p>
            <div className="ctas" data-a="up56">
              <Link className="btn btn-lime" href="/inscription">Créer mon compte <span className="dot">{ARROW}</span></Link>
              <Link className="btn btn-glass" href="/performances">Voir les performances <span className="dot">{ARROW}</span></Link>
            </div>
            <div className="cta-card" data-a="up">
              <div className="ph has-img" style={{ position: "relative", height: 210, borderRadius: 12, overflow: "hidden" }} aria-hidden><Photo src={IMG.sprint} sizes="260px" /></div>
              <p>Inscription gratuite. Réservé aux personnes de 18 ans et plus.</p>
              <Link href="/inscription">Commencer</Link>
            </div>
          </div>
        </section>
      </main>

      {/* ================= PIED DE PAGE ================= */}
      <footer>
        <div className="wrap">
          <div className="brand" data-a="up56">
            <Symbol body="#000" ball="#000" accent="#c9f13e" height={172} />
            <span>PRONEX</span>
          </div>
          <div className="fcols">
            <p>Plateforme de pronostics football assistés par intelligence artificielle&nbsp;: analyses match par match, probabilités, niveaux de confiance et résultats publiés en toute transparence.</p>
            <ul>
              <li><a href="#fonctionnement">Fonctionnement</a></li>
              <li><a href="#pronostics">Pronostics</a></li>
              <li><a href="#tarifs">Tarifs</a></li>
              <li><a href="#faq">FAQ</a></li>
              <li><Link href="/performances">Performances</Link></li>
            </ul>
            <ul className="soc">
              <li><Link href="/connexion">Connexion</Link></li>
              <li><Link href="/inscription">Inscription</Link></li>
              <li><Link href="/cgu">Conditions</Link></li>
              <li><Link href="/jeu-responsable">Jeu responsable</Link></li>
            </ul>
          </div>
        </div>
        <div className="copy">© {new Date().getFullYear()} PRONEX. Tous droits réservés. <span>· 18+ · Pronostics à titre informatif&nbsp;: aucun gain n&apos;est garanti.</span></div>
      </footer>
    </div>
  );
}
