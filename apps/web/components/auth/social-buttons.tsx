"use client";

import { Fingerprint } from "lucide-react";
import { useEffect, useState } from "react";
import { authClient, fetchAuthMeta, type AuthMeta, type SocialProvider } from "@/lib/auth-client";

// Official marks, used as each provider's sign-in guidelines ask (monochrome on dark is allowed).
function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <path fill="#4285F4" d="M23.5 12.27c0-.79-.07-1.54-.19-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.86c2.26-2.09 3.59-5.17 3.59-8.64z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.29A7.2 7.2 0 0 1 4.89 12c0-.8.14-1.57.38-2.29V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75z" />
    </svg>
  );
}
function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
      <path d="M12 .5C5.7.5.5 5.7.5 12c0 5.1 3.3 9.4 7.9 10.9.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1.1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.3 1.2a11.3 11.3 0 0 1 6 0C17.3 4.7 18.3 5 18.3 5c.7 1.6.3 2.8.1 3.1.8.8 1.2 1.9 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A11.5 11.5 0 0 0 23.5 12C23.5 5.7 18.3.5 12 .5z" />
    </svg>
  );
}
function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
      <path d="M16.4 12.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9-1.7 0-3.3 1-4.2 2.6-1.8 3.1-.5 7.7 1.3 10.2.9 1.2 1.9 2.6 3.2 2.6 1.3-.1 1.8-.8 3.3-.8 1.6 0 2 .8 3.4.8s2.3-1.3 3.1-2.5c1-1.4 1.4-2.8 1.4-2.9 0 0-2.7-1-2.7-4.1zM13.9 5c.7-.9 1.2-2 1-3.2-1 0-2.3.7-3 1.6-.7.8-1.2 2-1.1 3.1 1.2.1 2.3-.6 3.1-1.5z" />
    </svg>
  );
}

const PROVIDERS: { id: SocialProvider; label: string; mark: () => React.JSX.Element }[] = [
  { id: "google", label: "Google", mark: GoogleMark },
  { id: "github", label: "GitHub", mark: GitHubMark },
  { id: "apple", label: "Apple", mark: AppleMark },
];

export function useAuthMeta() {
  const [meta, setMeta] = useState<AuthMeta | null>(null);
  useEffect(() => {
    fetchAuthMeta().then(setMeta);
  }, []);
  return meta;
}

/** Google / GitHub / Apple. A provider without credentials shows as disabled with the reason. */
export function SocialButtons({ next, onError }: { next: string; onError: (msg: string) => void }) {
  const meta = useAuthMeta();
  return (
    <div className="grid grid-cols-3 gap-2">
      {PROVIDERS.map(({ id, label, mark: Mark }) => {
        const enabled = meta?.social.includes(id) ?? false;
        return (
          <button
            key={id}
            type="button"
            disabled={!enabled}
            title={enabled ? `Entrar com ${label}` : `${label} ainda não configurado (.env)`}
            onClick={async () => {
              const { error } = await authClient.signIn.social({ provider: id, callbackURL: next });
              if (error) onError(error.message ?? `Não foi possível entrar com ${label}.`);
            }}
            className="btn btn-ghost h-11 rounded-[10px] text-[13px] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Mark />
            <span className="sr-only sm:not-sr-only">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PasskeyButton({ next, onError }: { next: string; onError: (msg: string) => void }) {
  return (
    <button
      type="button"
      onClick={async () => {
        const res = await authClient.signIn.passkey();
        if (res?.error) onError(res.error.message ?? "Não foi possível usar a passkey.");
        else window.location.href = next;
      }}
      className="btn btn-iris h-11 w-full text-sm"
    >
      <Fingerprint className="size-4" /> Entrar com passkey
    </button>
  );
}
