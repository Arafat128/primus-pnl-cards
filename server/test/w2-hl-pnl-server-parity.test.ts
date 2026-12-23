import { describe, expect, it } from "vitest";
import { extractHyperliquidClaims, sumHyperliquidUnrealizedPnl } from "../src/primus.js";
import type { PrimusAttestation } from "../src/types.js";

describe("W2-02: Hyperliquid unrealizedPnl exact fixed-point parity with PnLReceiptRegistry", () => {
  it("sums large whale PnL values without IEEE-754 floating-point drift", () => {
    const cases: Array<[string[], string]> = [
      [["10000.1", "0.2"], "10000.3"],
      [["100000.1", "0.2"], "100000.3"],
      [["123456.78", "0.01"], "123456.79"],
      [["1000000.123456", "0.000001"], "1000000.123457"],
      [["250000.15", "-125000.05", "0.1"], "125000.2"],
      [["-10000.1", "-0.2"], "-10000.3"],
      [["-0.000001", "0.000001"], "0"],
    ];

    for (const [pnls, expected] of cases) {
      const positions = pnls.map((p, idx) => ({
        type: "oneWay",
        position: { coin: `C${idx}`, unrealizedPnl: p },
      }));
      expect(sumHyperliquidUnrealizedPnl(positions)).toBe(expected);
    }
  });

  it("rejects non-decimal strings (hex, scientific notation, >12 decimals) and >512 positions like the contract", () => {
    const badValues = ["0x10", "1e-5", "1.1234567890123", "Infinity", "NaN", ""];
    for (const bad of badValues) {
      expect(() =>
        sumHyperliquidUnrealizedPnl([{ type: "oneWay", position: { coin: "ETH", unrealizedPnl: bad } }])
      ).toThrow();
    }

    const tooMany = Array.from({ length: 513 }, () => ({
      type: "oneWay",
      position: { coin: "ETH", unrealizedPnl: "1" },
    }));
    expect(() => sumHyperliquidUnrealizedPnl(tooMany)).toThrow();
  });

  it("extractHyperliquidClaims matches on-chain pnlUsd for JSON-string assetPositions", () => {
    const att = {
      data: JSON.stringify({
        accountValue: "500000.00",
        assetPositions: JSON.stringify([
          { type: "oneWay", position: { coin: "BTC", unrealizedPnl: "10000.1" } },
          { type: "oneWay", position: { coin: "ETH", unrealizedPnl: "0.2" } },
        ]),
      }),
    } as PrimusAttestation;
    expect(extractHyperliquidClaims(att).pnlUsd).toBe("10000.3");
  });
});
