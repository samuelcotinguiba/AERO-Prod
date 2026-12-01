import "server-only";
import { cookies } from "next/headers";
import { ALL_PERMISSIONS, effectivePermissions, type Permission } from "@aero/permissions";

export interface SiteAccess {
  siteId: string;
  name: string;
  slug: string;
  url: string | null;
  isOrgOwner: boolean;
  permissions: Permission[];
}

export interface Access {
  userId: string;
  name: string;
  sites: SiteAccess[];
}

const DEMO = process.env.NEXT_PUBLIC_DEMO === "1" && process.env.NODE_ENV !== "production";

/** Demo personas to preview the filtered dashboard without a database (dev only). */
export const DEMO_PERSONAS = {
  voce: { label: "Você · dono", name: "Samuel" },
  joao: { label: "João · operador da Loja (+ custos)", name: "João" },
  ana: { label: "Ana · observadora do Blog", name: "Ana" },
} as const;
export type Persona = keyof typeof DEMO_PERSONAS;

const DEMO_SITES = [
  { siteId: "loja", slug: "loja", name: "Loja do João", url: "https://lojadojoao.com.br" },
  { siteId: "blog", slug: "blog", name: "Blog da Ana", url: "https://blogdaana.dev" },
  { siteId: "saas", slug: "saas", name: "Meu SaaS", url: null },
];

function demoAccess(persona: Persona): Access {
  if (persona === "joao")
    return {
      userId: "joao",
      name: "João",
      sites: [{ ...DEMO_SITES[0]!, isOrgOwner: false, permissions: [...effectivePermissions({ role: "operator", grants: ["costs.view"] })] }],
    };
  if (persona === "ana")
    return { userId: "ana", name: "Ana", sites: [{ ...DEMO_SITES[1]!, isOrgOwner: false, permissions: [...effectivePermissions({ role: "viewer" })] }] };
  return { userId: "me", name: "Samuel", sites: DEMO_SITES.map((s) => ({ ...s, isOrgOwner: true, permissions: [...ALL_PERMISSIONS] })) };
}

/** What the signed-in person may see and do, per site. Server components only. */
export async function getAccess(persona?: string): Promise<Access | null> {
  if (DEMO) return demoAccess((persona && persona in DEMO_PERSONAS ? persona : "voce") as Persona);
  const api = process.env.API_URL ?? "http://localhost:4000";
  const cookie = (await cookies()).toString();
  try {
    const res = await fetch(`${api}/api/me/access`, { headers: { cookie }, cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as Access;
  } catch {
    return null;
  }
}

export function isDemo() {
  return DEMO;
}
