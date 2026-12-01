"use client";

import { Send } from "lucide-react";
import { useState } from "react";
import type { Permission } from "@aero/permissions";
import { Field, FormError } from "@/components/auth/fields";
import { ApiError, api } from "@/lib/api";
import { AccessEditor, type Access } from "./access-editor";
import { Sheet } from "./sheet";

export const TTL_OPTIONS = [
  { value: "48h", label: "48 horas" },
  { value: "7d", label: "7 dias" },
  { value: "30d", label: "30 dias" },
] as const;
export type Ttl = (typeof TTL_OPTIONS)[number]["value"];

export function TtlPicker({ value, onChange }: { value: Ttl; onChange: (t: Ttl) => void }) {
  return (
    <div className="segmented" role="group" aria-label="Validade do convite">
      {TTL_OPTIONS.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function InviteSheet({ open, onClose, siteId, siteName, grantable, onDone }: { open: boolean; onClose: () => void; siteId: string; siteName: string; grantable: readonly Permission[]; onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [access, setAccess] = useState<Access>({ role: "viewer", grants: [], revokes: [] });
  const [ttl, setTtl] = useState<Ttl>("7d");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Digite um e-mail válido.");
    setBusy(true);
    try {
      await api(`/api/sites/${siteId}/invitations`, { method: "POST", json: { email, ...access, ttl } });
      setEmail("");
      setAccess({ role: "viewer", grants: [], revokes: [] });
      onDone();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? (e.message !== e.code ? e.message : "Não foi possível enviar o convite.") : "Não foi possível enviar o convite.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      eyebrow={siteName}
      title="Convidar pessoa"
      footer={
        <button type="button" onClick={submit} disabled={busy} className="btn btn-ember h-11 w-full text-sm disabled:opacity-70">
          <Send className="size-4" /> Enviar convite
        </button>
      }
    >
      <div className="flex flex-col gap-5">
        <FormError message={error} />
        <Field
          label="E-mail"
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="amigo@exemplo.com"
          hint={<span className="font-mono text-[10px] text-ink-faint">só este e-mail poderá aceitar</span>}
        />
        <AccessEditor value={access} onChange={setAccess} grantable={grantable} />
        <div className="flex flex-col items-start gap-2">
          <span className="text-[12px] font-medium text-ink-soft">Convite vale por</span>
          <TtlPicker value={ttl} onChange={setTtl} />
        </div>
      </div>
    </Sheet>
  );
}
