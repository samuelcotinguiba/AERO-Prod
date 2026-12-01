import { describe, expect, it } from "vitest";
import { isPublicPath, safeNext } from "./safe-next";

describe("redirecionamento depois do login", () => {
  it("aceita caminhos do próprio app", () => {
    expect(safeNext("/integracoes?site=1")).toBe("/integracoes?site=1");
    expect(safeNext("/quadro")).toBe("/quadro");
  });

  it("recusa mandar para outro site", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "https://evil.com", "evil.com", "/\tx", "", null, undefined]) {
      expect(safeNext(bad)).toBe("/");
    }
  });
});

describe("telas abertas sem login", () => {
  it("só as de entrar, criar conta, senha e convite", () => {
    expect(isPublicPath("/entrar")).toBe(true);
    expect(isPublicPath("/entrar/2fa")).toBe(true);
    expect(isPublicPath("/convite/abc")).toBe(true);
  });

  it("todo o resto exige login, inclusive caminhos que não existem", () => {
    for (const p of ["/", "/admin", "/entrarx", "/conta", "/sites/loja", "/integracoes", "/apiadmin"]) {
      expect(isPublicPath(p)).toBe(false);
    }
  });
});
