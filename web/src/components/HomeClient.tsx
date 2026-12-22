"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import {
  EXPLORER_BASE_URL,
  fetchReceipts,
  fetchTemplates,
  PRIMUS_VERIFIER_ADDRESS,
  REGISTRY_ADDRESS,
  requestHyperliquidProof,
  shortAddr,
} from "@/lib/api";
import type { PresetTrader, ReceiptCardData, VenueTemplate } from "@/lib/types";
import { PnLCard } from "./PnLCard";

const FALLBACK_PRESETS: PresetTrader[] = [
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
];

export function HomeClient() {
  const [traderAddress, setTraderAddress] = useState(FALLBACK_PRESETS[0].address);
  const [traderLabel, setTraderLabel] = useState(FALLBACK_PRESETS[0].label);
  const [templates, setTemplates] = useState<VenueTemplate[]>([]);
  const [presets, setPresets] = useState<PresetTrader[]>(FALLBACK_PRESETS);
  const [receipts, setReceipts] = useState<ReceiptCardData[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [proving, setProving] = useState(false);
  const [proveError, setProveError] = useState<string | null>(null);
  const [latestCreated, setLatestCreated] = useState<{
    receiptId: number;
    txHash: string;
    explorerUrl: string;
  } | null>(null);

  const [copiedTplId, setCopiedTplId] = useState<string | null>(null);

  async function refreshData() {
    setFeedError(null);
    try {
      const [tplOutcome, recOutcome] = await Promise.allSettled([
        fetchTemplates(),
        fetchReceipts(30),
      ]);
      if (tplOutcome.status === "fulfilled") {
        setTemplates(tplOutcome.value.templates);
        if (tplOutcome.value.presetTraders.length > 0) setPresets(tplOutcome.value.presetTraders);
      }
      if (recOutcome.status === "fulfilled") {
        setReceipts(recOutcome.value.receipts);
      } else {
        const err = recOutcome.reason;
        setFeedError(err instanceof Error ? err.message : "Failed to load on-chain receipts.");
      }
      if (tplOutcome.status === "rejected" && recOutcome.status === "fulfilled") {
        const err = tplOutcome.reason;
        setFeedError(err instanceof Error ? err.message : "Failed to load venue templates.");
      }
    } finally {
      setLoadingFeed(false);
    }
  }

  useEffect(() => {
    void refreshData();
  }, []);

  async function handleGenerateProof(e: React.FormEvent) {
    e.preventDefault();
    setProveError(null);
    setLatestCreated(null);

    const cleaned = traderAddress.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(cleaned)) {
      setProveError("Enter a valid 0x-prefixed 40-hex Hyperliquid wallet address.");
      return;
    }

    setProving(true);
    try {
      const res = await requestHyperliquidProof({
        traderAddress: cleaned,
        traderLabel: traderLabel.trim() || undefined,
        anchor: true,
      });
      if (res.anchored) {
        setLatestCreated({
          receiptId: res.anchored.receiptId,
          txHash: res.anchored.txHash,
          explorerUrl: res.anchored.explorerUrl,
        });
      }
      await refreshData();
    } catch (err) {
      setProveError(err instanceof Error ? err.message : "Proof generation failed.");
    } finally {
      setProving(false);
    }
  }

  async function handleCopyTemplate(tpl: VenueTemplate) {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          {
            templateId: tpl.id,
            venue: tpl.venue,
            endpoint: tpl.endpoint,
            method: tpl.method,
            responseResolves: tpl.responseResolves,
            registryContract: REGISTRY_ADDRESS,
            chainId: 97,
          },
          null,
          2
        )
      );
      setCopiedTplId(tpl.id);
      setTimeout(() => setCopiedTplId(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  }

  const cexTemplates = templates.filter((t) => t.mode === "cex-extension");

  return (
    <div className="terminal-grid min-h-screen">
      <header className="border-b border-slate-800/80 bg-[#070a0f]/85 backdrop-blur-md sticky top-0 z-20">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
            </div>
            <div>
              <span className="font-semibold tracking-tight text-slate-100">
                Primus PnL Cards
              </span>
              <span className="ml-2 hidden sm:inline-block rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                zkTLS · BSC TESTNET
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs font-mono">
            <a
              href={`${EXPLORER_BASE_URL}/address/${REGISTRY_ADDRESS}`}
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1 text-slate-400 hover:text-emerald-300 transition"
            >
              Registry {shortAddr(REGISTRY_ADDRESS)}
              <ExternalLink className="h-3 w-3" />
            </a>
            <a
              href={`${EXPLORER_BASE_URL}/address/${PRIMUS_VERIFIER_ADDRESS}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300 hover:bg-emerald-500/20 transition"
            >
              Primus Verifier
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 space-y-12">
        {/* Hero + Live Hyperliquid zkTLS Generator */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 space-y-5">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-mono text-emerald-300">
              <Sparkles className="h-3.5 w-3.5" />
              Receipt-Backed Trader Proofs
            </div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-50 leading-tight">
              No screenshots.
              <br />
              <span className="text-emerald-400">Cryptographic PnL cards</span> verified on-chain.
            </h1>
            <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
              Generate a Primus zkTLS attestation directly from Hyperliquid&apos;s live API—or prove
              private Binance, OKX, and Bybit PnL via the Primus Browser Extension—and anchor a
              tamper-proof receipt card on BSC Testnet.
            </p>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3.5">
                <p className="font-mono text-[11px] uppercase text-slate-500">Live Backend Mode</p>
                <p className="mt-1 text-sm font-semibold text-slate-200">Hyperliquid Perps API</p>
                <p className="mt-0.5 text-xs text-slate-400">Strict trader-to-recipient binding</p>
              </div>
              <div className="rounded-xl border border-slate-800/90 bg-slate-950/60 p-3.5">
                <p className="font-mono text-[11px] uppercase text-slate-500">Private CEX Mode</p>
                <p className="mt-1 text-sm font-semibold text-slate-200">Binance · OKX · Bybit</p>
                <p className="mt-0.5 text-xs text-slate-400">Zero API keys via browser zkTLS</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-2xl border border-slate-800/90 bg-[#0c1119]/95 p-6 shadow-2xl shadow-black/40">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200 font-mono">
                  Live Hyperliquid zkTLS Proof Generator
                </h2>
              </div>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                POST /info
              </span>
            </div>

            <div className="mb-4">
              <p className="text-xs font-mono text-slate-400 mb-2">Preset Active Traders</p>
              <div className="flex flex-wrap gap-2">
                {presets.map((p) => (
                  <button
                    key={p.address}
                    type="button"
                    onClick={() => {
                      setTraderAddress(p.address);
                      setTraderLabel(p.label);
                      setProveError(null);
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-mono transition cursor-pointer ${
                      traderAddress.toLowerCase() === p.address.toLowerCase()
                        ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                        : "border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-600"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <form onSubmit={handleGenerateProof} className="space-y-4">
              <div>
                <label className="block text-xs font-mono text-slate-400 mb-1.5">
                  Hyperliquid Trader Wallet (0x...)
                </label>
                <input
                  type="text"
                  value={traderAddress}
                  onChange={(e) => setTraderAddress(e.target.value)}
                  placeholder="0xdfc24b077bc1425AD1DEA75bCB6f8158E10Df303"
                  className="w-full rounded-xl border border-slate-800 bg-slate-950/90 px-3.5 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-mono text-slate-400 mb-1.5">
                  Card Display Label (optional)
                </label>
                <input
                  type="text"
                  value={traderLabel}
                  onChange={(e) => setTraderLabel(e.target.value)}
                  maxLength={48}
                  placeholder="e.g. Hyperliquid HLP Vault"
                  className="w-full rounded-xl border border-slate-800 bg-slate-950/90 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none"
                />
              </div>

              {proveError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs font-mono text-rose-300"
                >
                  {proveError}
                </div>
              )}

              {latestCreated && (
                <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs font-mono text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                  <span>Anchored Receipt #{latestCreated.receiptId} on BSC Testnet!</span>
                  <div className="flex items-center gap-3">
                    <Link
                      href={`/card/${latestCreated.receiptId}`}
                      className="inline-flex items-center gap-1 font-semibold text-emerald-300 underline"
                    >
                      View Card <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    <a
                      href={latestCreated.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-sky-300 underline"
                    >
                      BscScan <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={proving}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-60 transition cursor-pointer"
              >
                {proving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Generating Primus zkTLS Proof &amp; Anchoring...
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4" />
                    Generate zkTLS Proof &amp; Anchor Card
                  </>
                )}
              </button>
            </form>
          </div>
        </section>

        {/* Verified PnL Cards Feed */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-100">
                Verified PnL Cards Feed
              </h2>
              <p className="text-xs font-mono text-slate-400 mt-0.5">
                Permanently anchored on PnLReceiptRegistry (BSC Testnet)
              </p>
            </div>
            <span className="rounded-full border border-slate-800 bg-slate-900 px-3 py-1 font-mono text-xs text-slate-300">
              {receipts.length} anchored
            </span>
          </div>

          {feedError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs font-mono text-rose-300"
            >
              {feedError}
            </div>
          )}

          {loadingFeed ? (
            <div className="rounded-2xl border border-slate-800/80 bg-slate-950/50 p-10 text-center text-sm font-mono text-slate-400">
              Loading on-chain receipts...
            </div>
          ) : receipts.length === 0 ? (
            <div className="rounded-2xl border border-slate-800/80 bg-slate-950/50 p-10 text-center text-sm font-mono text-slate-400">
              No receipts anchored yet. Generate the first Hyperliquid zkTLS PnL card above.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {receipts.map((receipt) => (
                <PnLCard key={receipt.id} receipt={receipt} compact />
              ))}
            </div>
          )}
        </section>

        {/* CEX Browser Extension Templates */}
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-xl font-bold tracking-tight text-slate-100">
                Private CEX Proof Templates
              </h2>
              <p className="text-xs font-mono text-slate-400">
                Prove Binance, OKX, or Bybit PnL via @primuslabs/zktls-js-sdk + Primus Browser
                Extension — zero API keys shared.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {cexTemplates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-800/90 bg-[#0c1119]/90 p-5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="rounded-full border border-sky-500/35 bg-sky-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-sky-300">
                      {tpl.venue}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">EXTENSION zkTLS</span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-100">{tpl.name}</h3>
                  <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">{tpl.description}</p>
                  <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/80 p-2.5 font-mono text-[11px] text-slate-300 break-all">
                    {tpl.method} {tpl.endpoint}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyTemplate(tpl)}
                  className="mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-2 text-xs font-mono text-slate-200 hover:border-sky-400/60 transition cursor-pointer"
                >
                  {copiedTplId === tpl.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Copied Extension Template JSON
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copy Template Config
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
