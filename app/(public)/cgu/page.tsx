import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/layout/legal-page";

export const metadata: Metadata = { title: "Conditions générales d'utilisation · PRONEX" };

// Texte provisoire conforme à la section 11 du cahier des charges.
export default function TermsPage() {
  return (
    <LegalPage title="Conditions générales d'utilisation" updatedAt="17 novembre 2026">
      <section>
        <h2>1. Nature du service</h2>
        <p>
          PRONEX propose des <strong>analyses de matchs de football</strong> produites par une intelligence
          artificielle à partir de données sportives (forme, classement, confrontations, absences). Le service vend
          l&apos;accès à ces analyses. <strong>Il ne s&apos;agit pas d&apos;un site de paris</strong> : aucune mise
          n&apos;est prise et aucun gain n&apos;est versé.
        </p>
      </section>

      <section>
        <h2>2. Absence de garantie</h2>
        <p>
          Les pronostics sont des <strong>estimations</strong> exprimées en probabilités, accompagnées d&apos;un
          indice de confiance. Ils ne constituent ni une certitude, ni un conseil financier, ni une incitation à
          parier. Aucun résultat n&apos;est garanti. Le taux de réussite réel de l&apos;IA est publié sur la page
          Performances.
        </p>
      </section>

      <section>
        <h2>3. Âge minimum</h2>
        <p>
          Le service est <strong>réservé aux personnes âgées de 18 ans ou plus</strong>. En créant un compte, vous
          déclarez avoir au moins 18 ans. La date de cette déclaration est enregistrée.
        </p>
      </section>

      <section>
        <h2>4. Packs de crédits et abonnement</h2>
        <ul>
          <li>
            L&apos;accès aux pronostics se fait par des <strong>packs de crédits</strong> (Starter, Standard, Premium) ou par
            l&apos;<strong>abonnement Illimité de 30 jours</strong>. Rien n&apos;est activé avant la confirmation du paiement ; aucun achat ne
            se renouvelle automatiquement.
          </li>
          <li>
            Chaque pronostic débloqué avec un pack utilise un nombre de crédits affiché avant la confirmation. Les crédits d&apos;un pack sont
            <strong> valables 30 jours après l&apos;achat</strong> : les crédits non utilisés à cette date expirent. Chaque pack donne accès à
            certaines catégories de pronostics et à un niveau d&apos;analyse.
          </li>
          <li>
            L&apos;abonnement Illimité donne accès à toutes les catégories sans consommer de crédits, dans la limite quotidienne destinée à
            empêcher les abus.
          </li>
          <li>Un pack ou un abonnement supérieur approfondit l&apos;analyse ; il ne garantit pas un meilleur résultat.</li>
          <li>
            Un pronostic n&apos;est payé qu&apos;une fois. Si un match est annulé ou reporté de plus de 48 heures, les crédits utilisés sur ce
            match sont rendus au pack d&apos;origine s&apos;il est encore valable.
          </li>
          <li>
            Les crédits achetés avant les packs à niveau restent utilisables pour débloquer des pronostics. Les crédits ne sont
            <strong> ni remboursables ni convertibles en argent</strong>.
          </li>
          <li>Le résultat d&apos;un match ne donne jamais lieu à un remboursement.</li>
        </ul>
      </section>

      <section>
        <h2>5. Compte et suspension</h2>
        <p>
          Vous êtes responsable de la confidentialité de votre mot de passe. En cas d&apos;abus (fraude, tentative
          de contournement des paiements, revente ou diffusion publique des pronostics, création de comptes
          multiples), le compte peut être suspendu. Un compte suspendu ne peut plus accéder à l&apos;espace membre
          ni débloquer de pronostic.
        </p>
      </section>

      <section>
        <h2>6. Données personnelles</h2>
        <p>
          Nous collectons le strict minimum : adresse e-mail, nom d&apos;affichage, pays et, si vous le
          souhaitez, numéro de téléphone. Vous pouvez demander la suppression de votre compte et de vos données en
          contactant le support ; la demande est traitée manuellement.
        </p>
      </section>

      <section>
        <h2>7. Jeu responsable</h2>
        <p>
          Si vous utilisez nos analyses pour parier ailleurs, faites-le avec modération. Consultez notre page{" "}
          <Link href="/jeu-responsable" className="font-medium text-foreground underline underline-offset-4">
            Jeu responsable
          </Link>
          .
        </p>
      </section>
    </LegalPage>
  );
}
