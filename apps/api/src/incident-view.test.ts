import { describe, expect, it } from "vitest";
import { chartWindow, durationPt, metricFor, resourceFacts, ruleSentence, thin, timeline } from "./incident-view";
import { shortId } from "./routes/incidents";

const t = (iso: string) => new Date(iso);

describe("incident chart", () => {
  it("uses the rule's metric, else the resource's key metric", () => {
    expect(metricFor("cpu.percent", "ec2.instance")).toMatchObject({ label: "CPU", unit: "%", mode: "avg" });
    expect(metricFor(null, "http.endpoint")).toMatchObject({ name: "http.latency_ms", unit: "ms" });
    expect(metricFor(null, "render.web_service")).toMatchObject({ name: "render.requests", mode: "sum" });
    expect(metricFor(null, "algo.novo")).toBeNull();
    // An endpoint that stopped answering: % of checks answered, not the (tiny) latency of a refused connection.
    expect(metricFor(null, "http.endpoint", "down")).toMatchObject({ name: "http.up", unit: "%", scale: 100 });
    expect(metricFor(null, "http.endpoint", "degraded")).toMatchObject({ name: "http.latency_ms" });
  });

  it("window: 2 h before → 1 h after (or now), at most 48 h", () => {
    const now = t("2026-11-30T20:00:00Z");
    expect(chartWindow(t("2026-11-30T10:00:00Z"), t("2026-11-30T11:00:00Z"), now)).toEqual({ start: t("2026-11-30T08:00:00Z"), end: t("2026-11-30T12:00:00Z") });
    // Still open: ends now.
    expect(chartWindow(t("2026-11-30T19:30:00Z"), null, now)).toEqual({ start: t("2026-11-30T17:30:00Z"), end: now });
    // Very long incident: the last 48 h.
    expect(chartWindow(t("2026-11-25T00:00:00Z"), null, now).start).toEqual(t("2026-11-28T20:00:00Z"));
  });

  it("thins to at most N points: counters add up, gauges average; outside the window is dropped", () => {
    const win = { start: t("2026-11-30T10:00:00Z"), end: t("2026-11-30T10:10:00Z") };
    const pts = Array.from({ length: 10 }, (_, i) => ({ ts: new Date(win.start.getTime() + i * 60_000), value: i }));
    expect(thin(pts, win, "avg", 20)).toHaveLength(10);
    const avg = thin(pts, win, "avg", 5);
    expect(avg).toHaveLength(5);
    expect(avg[0]).toEqual({ ts: win.start, value: 0.5 });
    expect(thin(pts, win, "sum", 5)[0]!.value).toBe(1);
    expect(thin([{ ts: t("2026-11-30T09:00:00Z"), value: 1 }], win, "avg")).toEqual([]);
  });
});

describe("incident page text", () => {
  it("says when the rule fires, with its current limit and wait", () => {
    expect(ruleSentence({ key: "down", name: "Fora do ar", type: "state", config: { status: "down", forSec: 0 } })).toBe("Dispara quando o recurso para de responder.");
    expect(ruleSentence({ key: "cpu", name: "CPU alta", type: "threshold", config: { metric: "cpu.percent", op: ">", value: 85, forSec: 600 } })).toBe(
      "Dispara quando a CPU fica acima de 85% por 10 min.",
    );
  });

  it("resource facts come from a whitelist: no headers or secrets; links only to the resource or its dashboard", () => {
    const { facts, links } = resourceFacts("http.endpoint", null, {
      url: "https://loja.com.br/login",
      lastHttpStatus: 503,
      lastLatencyMs: 812,
      headers: { ciphertext: "x" },
      failStreak: 2,
    });
    expect(facts).toEqual([
      { label: "Tipo", value: "endereço HTTP" },
      { label: "Último HTTP", value: "503" },
      { label: "Última resposta", value: "812 ms" },
      { label: "Falhas seguidas", value: "2" },
    ]);
    expect(links).toEqual([{ label: "Abrir endereço", href: "https://loja.com.br/login" }]);
    expect(JSON.stringify(facts)).not.toContain("ciphertext");

    const render = resourceFacts("render.web_service", "oregon", {
      plan: "free",
      deploy: { status: "build_failed", commit: "corrige login", at: "2026-11-30T13:00:00Z" },
      dashboardUrl: "https://evil.example.com/x",
      url: "javascript:alert(1)",
      lastError: "último deploy: o build falhou",
    });
    expect(render.facts).toContainEqual({ label: "Último deploy", value: "build falhou · 30/11, 10:00" });
    expect(render.facts).toContainEqual({ label: "Plano", value: "free (dorme sem acesso)" });
    expect(render.links).toEqual([]); // not render.com, not http(s)
  });

  it("timeline: who did what + state changes, oldest first", () => {
    const items = timeline(
      [
        { ts: t("2026-11-30T10:00:00Z"), action: "incident.opened", actor: null, meta: { title: "x" } },
        { ts: t("2026-11-30T10:00:01Z"), action: "card.created", actor: null, meta: { key: "LOJ-12", by: "Aero" } },
        { ts: t("2026-11-30T10:05:00Z"), action: "incident.acknowledged", actor: "Samuel", meta: null },
        { ts: t("2026-11-30T10:20:00Z"), action: "incident.resolved", actor: null, meta: { by: "Aero" } },
        { ts: t("2026-11-30T10:21:00Z"), action: "member.invited", actor: "Samuel", meta: null },
      ],
      [{ ts: t("2026-11-30T09:59:00Z"), summary: "Loja: fora do ar (HTTP 503)" }],
    );
    expect(items.map((i) => [i.kind, i.text])).toEqual([
      ["state", "Loja: fora do ar (HTTP 503)"],
      ["opened", "Incidente aberto pelo Aero"],
      ["card", "Cartão LOJ-12 criado no quadro"],
      ["acknowledged", "Samuel marcou como visto"],
      ["resolved", "Resolvido sozinho: o problema passou"],
    ]);
  });

  it("short id and durations", () => {
    expect(shortId("abcd1234-0000-0000-0000-000000000000")).toBe("INC-ABCD");
    expect(durationPt(0, 4 * 60_000)).toBe("4 min");
    expect(durationPt(0, 20_000)).toBe("menos de 1 min");
    expect(durationPt(0, 125 * 60_000)).toBe("2 h 5 min");
  });
});

describe("resource page charts", () => {
  it("HTTP endpoints show availability and response time; others their key metric; unknown kinds none", async () => {
    const { resourceCharts } = await import("./routes/resources");
    expect(resourceCharts("http.endpoint").map((c) => c.name)).toEqual(["http.up", "http.latency_ms"]);
    expect(resourceCharts("ec2.instance").map((c) => c.name)).toEqual(["cpu.percent"]);
    expect(resourceCharts("algo.novo")).toEqual([]);
  });
});
