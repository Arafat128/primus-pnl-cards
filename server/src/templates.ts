import type { AttNetworkResponseResolve, PresetTrader, VenueTemplate } from "./types.js";

export const HYPERLIQUID_INFO_URL = "https://api.hyperliquid.xyz/info";

// Hyperliquid clearinghouseState has no top-level PnL field. Unrealized PnL is
// carried on each `assetPositions[].position.unrealizedPnl` entry and summed
// after attestation.
export const HYPERLIQUID_RESPONSE_RESOLVES: AttNetworkResponseResolve[] = [
  { keyName: "accountValue", parseType: "json", parsePath: "$.marginSummary.accountValue" },
  { keyName: "totalNtlPos", parseType: "json", parsePath: "$.marginSummary.totalNtlPos" },
  { keyName: "withdrawable", parseType: "json", parsePath: "$.withdrawable" },
  { keyName: "totalMarginUsed", parseType: "json", parsePath: "$.marginSummary.totalMarginUsed" },
  { keyName: "assetPositions", parseType: "json", parsePath: "$.assetPositions" },
];

export const PRESET_TRADERS: PresetTrader[] = [
  {
    label: "Hyperliquid HLP Vault",
    address: "0xdfc24b077bc1425AD1DEA75bCB6f8158E10Df303",
    venue: "hyperliquid",
    tag: "Protocol Liquidity Vault",
  },
  {
    label: "Hyperliquid Top Whale 1",
    address: "0x85eCf584F25dB6F146718B86d493E33C5aF72052",
    venue: "hyperliquid",
    tag: "Leaderboard Perps Trader",
  },
  {
    label: "Hyperliquid Top Whale 2",
    address: "0x7839E2f2C375Dd2935193F2736167514EfFF9916",
    venue: "hyperliquid",
    tag: "Leaderboard Perps Trader",
  },
];

export const VENUE_TEMPLATES: VenueTemplate[] = [
  {
    id: "hyperliquid-clearinghouse",
    venue: "hyperliquid",
    name: "Hyperliquid Perps Account Snapshot",
    mode: "live-backend",
    description:
      "Live server-side Primus zkTLS proof against Hyperliquid Info API (clearinghouseState). Cryptographically binds the trader wallet address, account equity, unrealized PnL, withdrawable balance, notional exposure, and margin usage.",
    endpoint: HYPERLIQUID_INFO_URL,
    method: "POST",
    requiresAuth: false,
    samplePayload: {
      type: "clearinghouseState",
      user: "0xdfc24b077bc1425ad1dea75bcb6f8158e10df303",
    },
    responseResolves: HYPERLIQUID_RESPONSE_RESOLVES,
  },
  {
    id: "binance-futures-pnl",
    venue: "binance",
    name: "Binance Futures Private PnL & Equity",
    mode: "cex-extension",
    description:
      "Client-side Primus Browser Extension template for authenticated Binance Futures accounts. Proves total wallet balance and unrealized PnL directly from your browser session without sharing API keys.",
    endpoint: "https://fapi.binance.com/fapi/v2/account",
    method: "GET",
    requiresAuth: true,
    responseResolves: [
      { keyName: "accountValue", parseType: "json", parsePath: "$.totalWalletBalance" },
      { keyName: "pnl", parseType: "json", parsePath: "$.totalUnrealizedProfit" },
    ],
    extensionNote:
      "Run via @primuslabs/zktls-js-sdk + Primus Browser Extension and anchor directly from your connected wallet.",
  },
  {
    id: "okx-unified-pnl",
    venue: "okx",
    name: "OKX Unified Account Equity & PnL",
    mode: "cex-extension",
    description:
      "Client-side Primus Browser Extension template for OKX V5 Unified Account. Proves total equity and unrealized PnL with zero API key custody.",
    endpoint: "https://www.okx.com/api/v5/account/balance",
    method: "GET",
    requiresAuth: true,
    responseResolves: [
      { keyName: "accountValue", parseType: "json", parsePath: "$.data[0].totalEq" },
      { keyName: "pnl", parseType: "json", parsePath: "$.data[0].upl" },
    ],
    extensionNote:
      "Run via @primuslabs/zktls-js-sdk + Primus Browser Extension while signed in to OKX.",
  },
  {
    id: "bybit-unified-pnl",
    venue: "bybit",
    name: "Bybit Unified Wallet Balance & PnL",
    mode: "cex-extension",
    description:
      "Client-side Primus Browser Extension template for Bybit V5 Unified Trading Account. Proves equity and unrealized PnL privately.",
    endpoint: "https://api.bybit.com/v5/account/wallet-balance?accountType=UNIFIED",
    method: "GET",
    requiresAuth: true,
    responseResolves: [
      { keyName: "accountValue", parseType: "json", parsePath: "$.result.list[0].totalEquity" },
      { keyName: "pnl", parseType: "json", parsePath: "$.result.list[0].totalPerpUPL" },
    ],
    extensionNote:
      "Run via @primuslabs/zktls-js-sdk + Primus Browser Extension while signed in to Bybit.",
  },
];
