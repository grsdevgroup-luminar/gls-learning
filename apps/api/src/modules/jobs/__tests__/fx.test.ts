import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { FxService } from "../fx.service";

// Minimal stand-ins: FxService only reaches for findAllRegions/updateRegionRate/
// upsertFxRates and one config key, so a full Nest testing module would be
// ceremony with no payoff.
function makeService(regions: { code: string; currency: string; fxRate: number }[]) {
  const update = vi.fn().mockResolvedValue({});
  const upsertAll = vi.fn().mockResolvedValue([]);
  const repo = {
    findAllRegions: vi.fn().mockResolvedValue(regions),
    updateRegionRate: update,
    upsertFxRates: upsertAll,
  };
  const config = { get: () => "https://fx.example/latest/AUD" };
  const service = new FxService(repo as never, config as never);
  return { service, update, upsertAll };
}

function mockFeed(body: unknown, ok = true) {
  if (body && typeof body === "object" && !("base_code" in body)) {
    body = { base_code: "AUD", ...body };
  }
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok, status: ok ? 200 : 500, json: async () => body }),
  );
}

const REGIONS = [
  { code: "AU", currency: "AUD", fxRate: 1 },
  { code: "BD", currency: "BDT", fxRate: 117 },
  { code: "GB", currency: "GBP", fxRate: 0.79 },
];

describe("FxService.refresh", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  afterEach(() => vi.unstubAllGlobals());

  it("writes the fetched rate for currencies the feed covers", async () => {
    mockFeed({ result: "success", rates: { BDT: 122.5, GBP: 0.81 } });
    const { service, update } = makeService(REGIONS);

    const result = await service.refresh();

    expect(result).toEqual({ updated: 2, skipped: [] });
    expect(update).toHaveBeenCalledWith("BD", 122.5, expect.any(Date));
  });

  it("never round-trips AUD through the feed — the base is always exactly 1", async () => {
    // A feed that wrongly reports AUD != 1 must not corrupt the base rate.
    mockFeed({ result: "success", rates: { AUD: 1.07, BDT: 117, GBP: 0.79 } });
    const { service, update } = makeService(REGIONS);

    await service.refresh();

    expect(update).not.toHaveBeenCalledWith("AU", expect.anything(), expect.anything());
  });

  it("refuses a feed quoted in another base (stale …/latest/USD URL)", async () => {
    mockFeed({ result: "success", base_code: "USD", rates: { BDT: 122.5, GBP: 0.79 } });
    const { service, update, upsertAll } = makeService(REGIONS);

    expect(await service.refresh()).toEqual({ error: "feed base USD != AUD" });
    expect(update).not.toHaveBeenCalled();
    expect(upsertAll).not.toHaveBeenCalled();
  });

  it("stores every sane feed rate, listed region or not, skipping AUD", async () => {
    mockFeed({ result: "success", rates: { AUD: 1, DKK: 4.4733, BDT: 80.1, XXX: -1 } });
    const { service, upsertAll } = makeService(REGIONS);

    await service.refresh();

    expect(upsertAll).toHaveBeenCalledTimes(1);
    expect(upsertAll).toHaveBeenCalledWith(
      [
        { currency: "DKK", rate: 4.4733 },
        { currency: "BDT", rate: 80.1 },
      ],
      expect.any(Date),
    );
  });

  it("keeps the last known rate when the feed is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ETIMEDOUT")));
    const { service, update } = makeService(REGIONS);

    const result = await service.refresh();

    expect(result).toEqual({ error: "ETIMEDOUT" });
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps the last known rate when the feed 200s with a failure body", async () => {
    mockFeed({ result: "error", "error-type": "invalid-key" });
    const { service, update } = makeService(REGIONS);

    expect(await service.refresh()).toEqual({ error: "feed result=error" });
    expect(update).not.toHaveBeenCalled();
  });

  it.each([
    ["zero", 0],
    ["negative", -5],
    ["absurdly large", 1e9],
    ["not a number", "122.5"],
    ["null", null],
  ])("rejects a %s rate rather than writing it", async (_label, bad) => {
    mockFeed({ result: "success", rates: { BDT: bad, GBP: 0.81 } });
    const { service, update } = makeService(REGIONS);

    const result = await service.refresh();

    expect(result).toEqual({ updated: 1, skipped: ["BDT"] });
    expect(update).not.toHaveBeenCalledWith("BD", expect.anything(), expect.anything());
  });

  it("skips currencies the feed omits, leaving their stored rate intact", async () => {
    mockFeed({ result: "success", rates: { GBP: 0.81 } });
    const { service, update } = makeService(REGIONS);

    expect(await service.refresh()).toEqual({ updated: 1, skipped: ["BDT"] });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("writes rates rounded to six significant digits", async () => {
    mockFeed({ result: "success", rates: { BDT: 80.1234567, GBP: 0.521234567 } });
    const { service, update } = makeService(REGIONS);

    await service.refresh();

    expect(update).toHaveBeenCalledWith("BD", 80.1235, expect.any(Date));
    expect(update).toHaveBeenCalledWith("GB", 0.521235, expect.any(Date));
  });

  it("stamps fxUpdatedAt when the rate has not meaningfully moved", async () => {
    mockFeed({ result: "success", rates: { BDT: 117.0001, GBP: 0.79 } });
    const { service, update } = makeService(REGIONS);

    expect(await service.refresh()).toEqual({ updated: 0, skipped: [] });
    expect(update).toHaveBeenCalledWith("BD", 117, expect.any(Date)); // 117.0001 → 6 s.f.
    expect(update).toHaveBeenCalledWith("GB", 0.79, expect.any(Date));
    expect(update).not.toHaveBeenCalledWith("AU", expect.anything(), expect.anything());
  });
});
