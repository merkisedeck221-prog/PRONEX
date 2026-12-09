"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { refreshAllPagesAction } from "@/lib/navigation/actions";
import { createClient } from "@/lib/supabase/client";

/**
 * Double authentification (TOTP) des administrateurs, avec Supabase Auth MFA :
 * - « enroll » : création d'un facteur, QR code à scanner, validation d'un code ;
 * - « verify » : saisie du code pour élever la session au niveau « aal2 ».
 * Le contrôle réel est côté serveur (requireAdmin) et en base (is_admin()).
 */
export function AdminMfaPanel({ mode, next }: { mode: "enroll" | "verify" | "ok"; next: string }) {
  const router = useRouter();
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (mode === "ok") {
      router.replace(next);
      return;
    }
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const { data: list } = await supabase.auth.mfa.listFactors();
      const verified = list?.totp?.find((f) => f.status === "verified");
      if (mode === "verify" && verified) {
        if (!cancelled) setFactorId(verified.id);
        return;
      }
      // Facteurs non validés d'une tentative précédente : supprimés avant d'en créer un neuf.
      for (const f of list?.all ?? []) {
        if (f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `PRONEX admin ${Date.now()}` });
      if (cancelled) return;
      if (enrollError || !data) {
        setError("Impossible de préparer la double authentification. Réessayez dans un instant.");
        return;
      }
      setFactorId(data.id);
      setQr(data.totp.qr_code);
      setSecret(data.totp.secret);
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, next, router]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!factorId || !/^\d{6}$/.test(code)) {
      setError("Saisissez les 6 chiffres du code.");
      return;
    }
    setPending(true);
    setError(null);
    const supabase = createClient();
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (verifyError) {
      setPending(false);
      setCode("");
      setError("Code incorrect ou expiré. Utilisez le code actuellement affiché par l'application.");
      return;
    }
    // Session passée en aal2 : oublier les pages gardées en mémoire (rendues avant la validation).
    await refreshAllPagesAction().catch(() => undefined);
    router.replace(next);
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {mode === "enroll" ? (
        <ol className="space-y-4 text-[15px]">
          <li>
            <span className="font-medium">1. Installez une application d&apos;authentification</span>
            <span className="block text-muted-foreground">Google Authenticator, Microsoft Authenticator ou Authy, sur votre téléphone.</span>
          </li>
          <li className="space-y-3">
            <span className="font-medium">2. Scannez ce QR code avec l&apos;application</span>
            <div className="flex items-center justify-center rounded-[20px] border border-border bg-[#fff] p-4">
              {qr ? (
                // QR code fourni par Supabase (image SVG en data URL).
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} alt="QR code de la double authentification" width={180} height={180} />
              ) : (
                <span className="py-16 text-sm text-[#000]/60">Préparation…</span>
              )}
            </div>
            {secret ? (
              <p className="text-xs break-all text-muted-foreground">
                Ou saisissez cette clé à la main : <span className="font-mono text-foreground">{secret}</span>
              </p>
            ) : null}
          </li>
          <li className="font-medium">3. Saisissez le code à 6 chiffres affiché</li>
        </ol>
      ) : null}

      <div className="space-y-2">
        <label htmlFor="mfa-code" className="text-sm font-medium">
          Code de sécurité
        </label>
        <Input
          id="mfa-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="123456"
          aria-invalid={error ? true : undefined}
          className="text-center font-mono text-xl tracking-[0.4em]"
        />
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="submit" variant="hero" size="lg" className="w-full" disabled={pending || !factorId}>
        <ShieldCheckIcon aria-hidden />
        {pending ? "Vérification…" : mode === "enroll" ? "Activer et continuer" : "Valider"}
      </Button>
      <p className="text-xs text-muted-foreground">
        Téléphone perdu ? Le propriétaire du projet peut réinitialiser la double authentification depuis Supabase (Authentification, Utilisateurs).
      </p>
    </form>
  );
}
