import { describe, expect, it } from "vitest";
import { RAW_RETENTION_DAYS, retentionCutoffs, rollupWindow, startOfHour, weightedAverage } from "./retention";

const now = new Date("2026-11-26T14:37:12Z");

describe("retenção de métricas", () => {
  it("arredonda para o início da hora", () => {
    expect(startOfHour(now).toISOString()).toBe("2026-11-26T14:00:00.000Z");
  });

  it("recalcula as últimas 3 horas a cada rodada", () => {
    const w = rollupWindow(now);
    expect(w.from.toISOString()).toBe("2026-11-26T11:00:00.000Z");
    expect(w.to).toBe(now);
  });

  it("no backfill, relê tudo que ainda está guardado bruto", () => {
    const w = rollupWindow(now, true);
    expect(now.getTime() - w.from.getTime()).toBeGreaterThanOrEqual(RAW_RETENTION_DAYS * 86_400_000);
  });

  it("guarda bruto por 7 dias e resumos por 90", () => {
    const c = retentionCutoffs(now);
    expect(c.raw.toISOString()).toBe("2026-11-19T14:37:12.000Z");
    expect(c.hourly.toISOString()).toBe("2026-08-28T14:37:12.000Z");
  });

  it("disponibilidade de vários dias pesa cada hora pelo número de checagens", () => {
    // 1 h com 120 checagens todas no ar + 1 h com 10 checagens, metade fora
    expect(weightedAverage([{ avg: 1, samples: 120 }, { avg: 0.5, samples: 10 }])).toBeCloseTo(125 / 130);
    expect(weightedAverage([])).toBeNull();
  });
});
