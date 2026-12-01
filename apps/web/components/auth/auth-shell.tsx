import { BellRing, ShieldCheck, Sparkles, Users } from "lucide-react";
import { BackgroundBubbles } from "@/components/bubbles";
import { HealthOrb } from "@/components/health-orb";

const demo = [
  { name: "AWS", status: "healthy" as const },
  { name: "Cloudflare", status: "healthy" as const },
  { name: "Supabase", status: "healthy" as const },
  { name: "Render", status: "sleeping" as const },
  { name: "MongoDB", status: "healthy" as const },
  { name: "Azure", status: "healthy" as const },
];

const points = [
  { icon: BellRing, text: "Alerta no celular quando algo cai — e silêncio quando é só um plano free dormindo." },
  { icon: Sparkles, text: "Claude diagnostica com fontes oficiais. Nada muda sem a sua aprovação." },
  { icon: Users, text: "Cuide de sites com amigos, cada um com o acesso certo." },
];

/** Split layout: brand story on the left (desktop), the form in a glass card on the right. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <BackgroundBubbles />
      <div className="mx-auto grid min-h-dvh max-w-6xl items-center gap-10 px-4 py-10 lg:grid-cols-[1.1fr_1fr] lg:px-8">
        <section className="stack-enter hidden flex-col gap-8 lg:flex" aria-hidden>
          <div className="flex items-center gap-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.svg" alt="" className="size-9" />
            <span className="text-xl font-semibold tracking-tight">
              aero<span className="text-ember">.</span>
            </span>
          </div>
          <div className="flex items-center gap-6">
            <HealthOrb uptime={99.98} segments={demo} />
            <div>
              <p className="eyebrow">Tudo num só lugar</p>
              <h1 className="mt-2 max-w-sm text-3xl font-semibold leading-tight tracking-tight text-ink">
                Suas clouds e bancos, respirando juntos.
              </h1>
            </div>
          </div>
          <ul className="flex max-w-md flex-col gap-4">
            {points.map(({ icon: Icon, text }) => (
              <li key={text} className="flex gap-3 text-sm leading-relaxed text-ink-soft">
                <span className="tile flex size-8 shrink-0 items-center justify-center">
                  <Icon className="size-4 text-primary" />
                </span>
                {text}
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-2 font-mono text-[11px] text-ink-faint">
            <ShieldCheck className="size-3.5 text-ok" /> credenciais das clouds cifradas · 2FA e passkey
          </p>
        </section>

        <main className="stack-enter mx-auto w-full max-w-[400px]">
          <div className="mb-6 flex items-center justify-center gap-2.5 lg:hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.svg" alt="" className="size-9" />
            <span className="text-xl font-semibold tracking-tight">
              aero<span className="text-ember">.</span>
            </span>
          </div>
          <div className="glass p-6 sm:p-8">{children}</div>
        </main>
      </div>
    </>
  );
}

export function AuthHeader({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle?: React.ReactNode }) {
  return (
    <header className="mb-6">
      <p className="eyebrow">{eyebrow}</p>
      <h2 className="mt-1.5 text-[22px] font-semibold tracking-tight text-ink">{title}</h2>
      {subtitle ? <p className="mt-1.5 text-[13px] leading-relaxed text-ink-soft">{subtitle}</p> : null}
    </header>
  );
}
