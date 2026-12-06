import { describe, expect, it } from "vitest";
import { providerOfUrl, rankSnippets, terms, type SnippetRow } from "./docs";

const row = (over: Partial<SnippetRow>): SnippetRow => ({
  provider: "render",
  url: "https://render.com/docs/free",
  title: "Deploy for Free",
  snippet: "Render spins down a Free web service that goes 15 minutes without receiving inbound traffic.",
  query: "render free spin down",
  fetchedAt: new Date("2026-12-05T10:00:00Z"),
  ...over,
});

describe("providerOfUrl", () => {
  it("maps official domains (and their subdomains) to the provider", () => {
    expect(providerOfUrl("https://docs.aws.amazon.com/ec2/x")).toBe("aws");
    expect(providerOfUrl("https://aws.amazon.com/cloudwatch/pricing/")).toBe("aws");
    expect(providerOfUrl("https://render.com/docs/free")).toBe("render");
    expect(providerOfUrl("https://status.supabase.com/")).toBe("supabase");
    expect(providerOfUrl("https://www.mongodb.com/docs/atlas/")).toBe("mongodb-atlas");
  });
  it("anything else is not cached", () => {
    expect(providerOfUrl("https://render.com.evil.io/docs")).toBeNull();
    expect(providerOfUrl("https://stackoverflow.com/q/1")).toBeNull();
    expect(providerOfUrl("javascript:alert(1)")).toBeNull();
    expect(providerOfUrl("not a url")).toBeNull();
  });
});

describe("terms", () => {
  it("lowercases, strips accents and common words", () => {
    expect(terms("Por que o serviço GRÁTIS do Render dorme?")).toEqual(["servico", "gratis", "render", "dorme"]);
  });
});

describe("rankSnippets", () => {
  it("needs at least half of the question's terms", () => {
    expect(rankSnippets("render spins down inbound traffic", [row({})])).toHaveLength(1);
    expect(rankSnippets("render postgres expiry backup restore", [row({})])).toEqual([]);
  });
  it("one excerpt per URL, title hits first, then newest, deterministically", () => {
    const rows = [
      row({ snippet: "Free instance hours: 750 per workspace.", fetchedAt: new Date("2026-12-01T00:00:00Z") }),
      row({ url: "https://render.com/docs/web-services", title: "Web Services", snippet: "A web service spins down when free.", query: "", fetchedAt: new Date("2026-12-06T00:00:00Z") }),
      row({}),
    ];
    const out = rankSnippets("free web service spins down", rows);
    // "Web Services" in the title outweighs a body-only match; docs/free keeps its best excerpt.
    expect(out.map((r) => r.url)).toEqual(["https://render.com/docs/web-services", "https://render.com/docs/free"]);
    expect(out[1]!.snippet).toMatch(/15 minutes/);
    expect(rankSnippets("free web service spins down", [...rows].reverse())).toEqual(out);
  });
  it("an empty or stop-word-only question finds nothing", () => {
    expect(rankSnippets("the and for", [row({})])).toEqual([]);
  });
});
