import { describe, expect, it } from "vitest";
import { SUBMIT_TOOL, SYSTEM_PROMPT, citedSnippets, diagnose, explainApiError, isOfficial, normalizeUrl, requestParams, verify, type DiagnoseInput, type Submitted } from "./diagnosis";

const INC = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DOC = "https://render.com/docs/free#spinning-down-on-idle";

const answer = (over: Partial<Submitted> = {}): Submitted => ({
  summary: "O serviço free do Render dormiu após 15 min sem acesso.",
  probable_cause: "Plano free com spin-down.",
  confidence: "high",
  evidence: [{ kind: "doc", ref: DOC, note: "dorme após 15 min" }],
  steps: ["Confirme o plano", "Considere um plano pago"],
  sources: [DOC],
  unknowns: [],
  ...over,
});

type Block = Record<string, unknown>;
const msg = (content: Block[], stop: string, usage: Block = {}) => ({
  id: "msg",
  model: "claude-opus-5-5",
  role: "assistant",
  stop_reason: stop,
  content,
  usage: { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: null, ...usage },
});

/** A scripted client: returns the queued responses in order and records every request. */
function fakeClient(responses: ReturnType<typeof msg>[]) {
  const requests: Record<string, unknown>[] = [];
  return {
    requests,
    client: {
      beta: {
        messages: {
          create: async (params: Record<string, unknown>) => {
            requests.push(structuredClone(params));
            const r = responses.shift();
            if (!r) throw new Error("no more responses");
            return r;
          },
        },
      },
    } as unknown as DiagnoseInput["client"],
  };
}

const base = (client: DiagnoseInput["client"], over: Partial<DiagnoseInput> = {}): DiagnoseInput => ({
  client,
  model: "claude-opus-5-5",
  effort: "medium",
  webSearch: true,
  maxSearches: 2,
  incidentId: INC,
  tools: [{ name: "get_incident_context", description: "ctx", input_schema: { type: "object" } }],
  runTool: async (name) => ({ content: JSON.stringify({ ok: name }), isError: false }),
  budgetLeftUsd: 5,
  ...over,
});

describe("diagnose loop", () => {
  it("tool call → search → submit: done, sources verified, usage summed", async () => {
    const ran: string[] = [];
    const { client, requests } = fakeClient([
      msg([{ type: "tool_use", id: "t1", name: "get_incident_context", input: { incident_id: INC } }], "tool_use"),
      msg(
        [
          { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "render free spin down" } },
          { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: "https://render.com/docs/free", title: "Free", encrypted_content: "x", page_age: null }] },
          { type: "tool_use", id: "t2", name: "submit_diagnosis", input: answer() },
        ],
        "tool_use",
        { server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } },
      ),
    ]);
    const r = await diagnose(base(client, { runTool: async (n) => (ran.push(n), { content: "{}", isError: false }) }));
    expect(r.status).toBe("done");
    expect(ran).toEqual(["get_incident_context"]);
    expect(r.turns).toBe(2);
    expect(r.usage).toMatchObject({ inputTokens: 2000, outputTokens: 400, webSearches: 1 });
    expect(r.costUsd).toBeGreaterThan(0);
    expect(r.diagnosis!.sources).toEqual([{ url: DOC, verified: true }]);
    expect(r.diagnosis!.confidence).toBe("high");
    // Second request carries the assistant turn unchanged and the tool result in one user message.
    const second = requests[1]!.messages as { role: string; content: unknown }[];
    expect(second.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect((second[2]!.content as { type: string; tool_use_id: string }[])[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1" });
  });

  it("a URL handed over by the docs cache counts as verified, with no web search", async () => {
    const { client } = fakeClient([
      msg([{ type: "tool_use", id: "t1", name: "search_docs_cache", input: { query: "render free spin down" } }], "tool_use"),
      msg([{ type: "tool_use", id: "t2", name: "submit_diagnosis", input: answer() }], "tool_use"),
    ]);
    const r = await diagnose(base(client, { runTool: async () => ({ content: "{}", isError: false, sources: ["https://render.com/docs/free"] }) }));
    expect(r.status).toBe("done");
    expect(r.usage.webSearches).toBe(0);
    expect(r.diagnosis!.sources).toEqual([{ url: DOC, verified: true }]);
    expect(r.diagnosis!.confidence).toBe("high");
  });

  it("cited excerpts from official pages come back for the docs cache", async () => {
    const { client } = fakeClient([
      msg(
        [
          { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "render free spin down" } },
          { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", url: "https://render.com/docs/free", title: "Free", encrypted_content: "x", page_age: null }] },
          {
            type: "text",
            text: "O Render dorme.",
            citations: [
              { type: "web_search_result_location", url: "https://render.com/docs/free", title: "Deploy for Free", cited_text: "Render spins down a Free web service that goes 15 minutes without receiving any inbound traffic.", encrypted_index: "x" },
              { type: "web_search_result_location", url: "https://blog.example.com/render", title: "Blog", cited_text: "Some unofficial claim that is long enough to count.", encrypted_index: "y" },
            ],
          },
          { type: "tool_use", id: "t2", name: "submit_diagnosis", input: answer() },
        ],
        "tool_use",
        { server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 } },
      ),
    ]);
    const r = await diagnose(base(client));
    expect(r.snippets).toEqual([
      { url: "https://render.com/docs/free", title: "Deploy for Free", text: "Render spins down a Free web service that goes 15 minutes without receiving any inbound traffic.", query: "render free spin down" },
    ]);
  });

  it("citedSnippets skips short and duplicate excerpts", () => {
    const cite = (cited_text: string) => ({ type: "web_search_result_location", url: "https://render.com/docs/free", title: "F", cited_text, encrypted_index: "x" });
    const text = "Render grants 750 Free instance hours to each workspace per calendar month.";
    const blocks = [{ type: "text", text: "a", citations: [cite(text), cite(`  ${text} `), cite("short")] }];
    expect(citedSnippets(blocks as never, ["q1", "q1", "q2"])).toEqual([{ url: "https://render.com/docs/free", title: "F", text, query: "q1 | q2" }]);
  });

  it("an invented URL is marked unverified and confidence drops to low", async () => {
    const { client } = fakeClient([msg([{ type: "tool_use", id: "t1", name: "submit_diagnosis", input: answer({ sources: ["https://render.com/docs/made-up"], evidence: [] }) }], "tool_use")]);
    const r = await diagnose(base(client));
    expect(r.diagnosis!.sources).toEqual([{ url: "https://render.com/docs/made-up", verified: false }]);
    expect(r.diagnosis!.confidence).toBe("low");
    expect(r.diagnosis!.confidenceLowered).toBe(true);
  });

  it("refusal and max_tokens fail with a plain message", async () => {
    expect((await diagnose(base(fakeClient([msg([], "refusal")]).client))).error).toMatch(/recusou/);
    expect((await diagnose(base(fakeClient([msg([{ type: "text", text: "…" }], "max_tokens")]).client))).error).toMatch(/tamanho/);
  });

  it("end_turn without submit: one nudge, then fails", async () => {
    const { client, requests } = fakeClient([msg([{ type: "text", text: "acho que é o Render" }], "end_turn"), msg([{ type: "text", text: "isso" }], "end_turn")]);
    const r = await diagnose(base(client));
    expect(r.status).toBe("failed");
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(requests[1]!.messages)).toMatch(/submit_diagnosis/);
  });

  it("an invalid submit gets an error result and another chance", async () => {
    const { client, requests } = fakeClient([
      msg([{ type: "tool_use", id: "t1", name: "submit_diagnosis", input: { summary: "" } }], "tool_use"),
      msg([{ type: "tool_use", id: "t2", name: "submit_diagnosis", input: answer({ sources: [], evidence: [] }) }], "tool_use"),
    ]);
    const r = await diagnose(base(client));
    expect(r.status).toBe("done");
    const results = (requests[1]!.messages as { content: unknown }[])[2]!.content as { is_error?: boolean }[];
    expect(results[0]!.is_error).toBe(true);
  });

  it("stops before passing the monthly cap", async () => {
    const { client } = fakeClient([msg([{ type: "tool_use", id: "t1", name: "get_incident_context", input: {} }], "tool_use", { input_tokens: 2_000_000 })]);
    const r = await diagnose(base(client, { budgetLeftUsd: 1 }));
    expect(r.status).toBe("failed");
    expect(r.error).toMatch(/teto/);
  });

  it("stops after maxTurns", async () => {
    const loop = () => msg([{ type: "tool_use", id: "t", name: "get_incident_context", input: {} }], "tool_use");
    const r = await diagnose(base(fakeClient([loop(), loop(), loop()]).client, { maxTurns: 3 }));
    expect(r.error).toMatch(/passos demais/);
  });

  it("pause_turn is sent back to continue", async () => {
    const { client, requests } = fakeClient([msg([{ type: "server_tool_use", id: "s", name: "web_search", input: {} }], "pause_turn"), msg([{ type: "tool_use", id: "t", name: "submit_diagnosis", input: answer({ sources: [], evidence: [] }) }], "tool_use")]);
    expect((await diagnose(base(client))).status).toBe("done");
    expect(requests).toHaveLength(2);
  });
});

describe("request shape", () => {
  it("frozen prefix: same tools and system for every incident; official domains only", () => {
    const a = requestParams(base({} as never), [{ role: "user", content: "x" }]);
    const b = requestParams(base({} as never, { incidentId: "other" }), [{ role: "user", content: "y" }]);
    expect(JSON.stringify(a.tools)).toBe(JSON.stringify(b.tools));
    expect(a.system[0]!.text).toBe(SYSTEM_PROMPT);
    const search = (a.tools as { name: string; type?: string; allowed_domains?: string[]; max_uses?: number }[]).find((t) => t.name === "web_search")!;
    expect(search).toMatchObject({ type: "web_search_20260209", max_uses: 2 });
    expect(search.allowed_domains).toContain("render.com");
    expect(a).toMatchObject({ output_config: { effort: "medium" }, fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] });
    expect((a.tools as { name: string }[]).map((t) => t.name)).toEqual(["get_incident_context", SUBMIT_TOOL.name, "web_search"]);
  });
  it("no search when off; Haiku uses the basic search and no fallback", () => {
    expect((requestParams(base({} as never, { webSearch: false }), []).tools as { name: string }[]).some((t) => t.name === "web_search")).toBe(false);
    const h = requestParams(base({} as never, { model: "claude-haiku-5-5" }), []);
    expect((h.tools as { name: string; type?: string }[]).find((t) => t.name === "web_search")!.type).toBe("web_search_20250305");
    expect("fallbacks" in h).toBe(false);
  });
});

describe("sources", () => {
  it("normalizes for matching", () => {
    expect(normalizeUrl("https://Render.com/docs/free/#x")).toBe("https://render.com/docs/free");
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
  });
  it("only official domains count", () => {
    expect(isOfficial("https://docs.aws.amazon.com/x")).toBe(true);
    expect(isOfficial("https://render.com.evil.io/docs")).toBe(false);
    expect(isOfficial("https://stackoverflow.com/q/1")).toBe(false);
  });
  it("a seen URL on a non-official domain is still unverified", () => {
    const d = verify(answer({ sources: ["https://blog.example.com/render"], evidence: [] }), new Set(["https://blog.example.com/render"]), 1);
    expect(d.sources[0]!.verified).toBe(false);
  });
  it("keeps at most 5 steps", () => {
    expect(verify(answer({ steps: ["1", "2", "3", "4", "5", "6"], sources: [], evidence: [] }), new Set(), 0).steps).toHaveLength(5);
  });
});

describe("explainApiError", () => {
  it("plain pt-BR per status, never the raw message", () => {
    expect(explainApiError({ status: 401, message: "invalid x-api-key sk-ant-123" })).toMatch(/recusada/);
    expect(explainApiError({ status: 429 })).toMatch(/limite/);
    expect(explainApiError(new Error("boom"))).not.toMatch(/boom/);
  });
});
