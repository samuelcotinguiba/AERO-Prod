import { describe, expect, it } from "vitest";
import { isLocalDatabase, sslOptions } from "./index";

describe("TLS do banco", () => {
  it("exige TLS em qualquer banco fora do computador", () => {
    expect(sslOptions("postgresql://u:p@aws-0-us-east-1.pooler.supabase.com:5432/postgres")).toEqual({ ssl: "require" });
  });
  it("banco local no Docker não precisa", () => {
    expect(sslOptions("postgres://aero:aero@localhost:5433/aero")).toEqual({});
    expect(isLocalDatabase("postgres://a@127.0.0.1/x")).toBe(true);
    expect(isLocalDatabase("postgres://a@db.exemplo.com/x")).toBe(false);
  });
});

describe("poolOptions", () => {
  it("Supabase session pooler: 5 per process and idle ones closed (15 clients in total there)", async () => {
    const { poolOptions } = await import("./index");
    expect(poolOptions("postgresql://postgres.abc:x@aws-0-sa-east-1.pooler.supabase.com:5432/postgres")).toEqual({ max: 5, idle_timeout: 20 });
    expect(poolOptions("postgres://aero:aero@localhost:5433/aero")).toEqual({ max: 10 });
  });
});
