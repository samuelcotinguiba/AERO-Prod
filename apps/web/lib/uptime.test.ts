import { describe, expect, it } from "vitest";
import { sleepyHost } from "./uptime";

describe("sleepyHost", () => {
  it("recognises hosts whose free plan sleeps", () => {
    expect(sleepyHost("https://ourives-programa.onrender.com/")).toMatchObject({ name: "Render", minutes: 15 });
    expect(sleepyHost("https://minha-loja.herokuapp.com/health")).toMatchObject({ name: "Heroku" });
  });

  it("leaves everything else alone (custom domains, half-typed text)", () => {
    expect(sleepyHost("https://lojadojoao.com.br")).toBeNull();
    expect(sleepyHost("https://onrender.com.golpe.example")).toBeNull();
    expect(sleepyHost("ourives.onrender")).toBeNull();
    expect(sleepyHost("")).toBeNull();
  });
});
