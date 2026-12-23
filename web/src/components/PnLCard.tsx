"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Image as ImageIcon,
  ShieldCheck,
} from "lucide-react";
import type { ReceiptCardData } from "@/lib/types";
import { formatUsd, formatUtcTimestamp, shortAddr, shortHash } from "@/lib/api";

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildCardSvgString(receipt: ReceiptCardData): string {
  const venueLabel = receipt.venue.toUpperCase();
  const title = receipt.traderLabel || shortAddr(receipt.trader);
  const equity = formatUsd(receipt.accountValueUsd);
  const pnlNum = Number(receipt.pnlUsd || "0");
  const pnlKnown = Number.isFinite(pnlNum);
  const pnlText = !pnlKnown
    ? "—"
    : `${pnlNum > 0 ? "+" : ""}${formatUsd(receipt.pnlUsd)}`;
  const pnlColor = !pnlKnown ? "#38bdf8" : pnlNum > 0 ? "#10b981" : pnlNum < 0 ? "#f43f5e" : "#38bdf8";
  const withdrawable = receipt.withdrawableUsd ? formatUsd(receipt.withdrawableUsd) : "—";
  const notional = receipt.totalNtlPosUsd ? formatUsd(receipt.totalNtlPosUsd) : "—";
  const marginUsed = receipt.totalMarginUsedUsd ? formatUsd(receipt.totalMarginUsedUsd) : "—";
  const attested = formatUtcTimestamp(receipt.attestedAt);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540" fill="none">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="960" y2="540" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0d141f"/>
      <stop offset="55%" stop-color="#090d14"/>
      <stop offset="100%" stop-color="#0c131d"/>
    </linearGradient>
    <radialGradient id="glow" cx="15%" cy="15%" r="55%">
      <stop offset="0%" stop-color="#10b981" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#10b981" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="960" height="540" rx="28" fill="url(#bg)"/>
  <rect width="960" height="540" rx="28" fill="url(#glow)"/>
  <rect x="2" y="2" width="956" height="536" rx="26" stroke="#1e293b" stroke-width="2"/>
  <rect x="44" y="40" width="160" height="34" rx="17" fill="#064e3b" fill-opacity="0.55" stroke="#10b981" stroke-opacity="0.5"/>
  <text x="124" y="62" text-anchor="middle" fill="#6ee7b7" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13" font-weight="700">${escapeXml(venueLabel)} · zkTLS</text>
  <text x="916" y="62" text-anchor="end" fill="#94a3b8" font-family="ui-monospace, SFMono-Regular, monospace" font-size="14">RECEIPT #${receipt.id} · BSC TESTNET</text>

  <text x="44" y="128" fill="#f8fafc" font-family="Inter, system-ui, sans-serif" font-size="30" font-weight="700">${escapeXml(title)}</text>
  <text x="44" y="158" fill="#64748b" font-family="ui-monospace, SFMono-Regular, monospace" font-size="15">${escapeXml(receipt.trader)}</text>

  <text x="44" y="222" fill="#94a3b8" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13" letter-spacing="1.4">ATTESTED ACCOUNT EQUITY</text>
  <text x="44" y="286" fill="#f8fafc" font-family="Inter, system-ui, sans-serif" font-size="58" font-weight="800">${escapeXml(equity)}</text>

  <rect x="650" y="216" width="266" height="86" rx="16" fill="#0f172a" stroke="#1e293b"/>
  <text x="674" y="246" fill="#94a3b8" font-family="ui-monospace, SFMono-Regular, monospace" font-size="12" letter-spacing="1.2">ATTESTED PNL</text>
  <text x="674" y="282" fill="${pnlColor}" font-family="ui-monospace, SFMono-Regular, monospace" font-size="26" font-weight="700">${escapeXml(pnlText)}</text>

  <line x1="44" y1="336" x2="916" y2="336" stroke="#1e293b" stroke-width="1.5"/>

  <text x="44" y="372" fill="#64748b" font-family="ui-monospace, SFMono-Regular, monospace" font-size="12">WITHDRAWABLE</text>
  <text x="44" y="402" fill="#e2e8f0" font-family="ui-monospace, SFMono-Regular, monospace" font-size="20" font-weight="600">${escapeXml(withdrawable)}</text>

  <text x="340" y="372" fill="#64748b" font-family="ui-monospace, SFMono-Regular, monospace" font-size="12">NOTIONAL EXPOSURE</text>
  <text x="340" y="402" fill="#e2e8f0" font-family="ui-monospace, SFMono-Regular, monospace" font-size="20" font-weight="600">${escapeXml(notional)}</text>

  <text x="650" y="372" fill="#64748b" font-family="ui-monospace, SFMono-Regular, monospace" font-size="12">MARGIN USED</text>
  <text x="650" y="402" fill="#e2e8f0" font-family="ui-monospace, SFMono-Regular, monospace" font-size="20" font-weight="600">${escapeXml(marginUsed)}</text>

  <rect x="44" y="438" width="872" height="62" rx="14" fill="#0b111b" stroke="#1e293b"/>
  <text x="68" y="464" fill="#10b981" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13" font-weight="700">PRIMUS zkTLS VERIFIED ON-CHAIN</text>
  <text x="68" y="486" fill="#64748b" font-family="ui-monospace, SFMono-Regular, monospace" font-size="12">PROOF: ${escapeXml(shortHash(receipt.proofHash))}  ·  ${escapeXml(attested)}</text>
  <text x="892" y="476" text-anchor="end" fill="#94a3b8" font-family="ui-monospace, SFMono-Regular, monospace" font-size="13" font-weight="600">primus-pnl-cards</text>
</svg>`;
}

export function PnLCard({
  receipt,
  compact = false,
  showActions = true,
}: {
  receipt: ReceiptCardData;
  compact?: boolean;
  showActions?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [exportErr, setExportErr] = useState<string | null>(null);

  const pnlNum = Number(receipt.pnlUsd || "0");
  const pnlKnown = Number.isFinite(pnlNum);
  const pnlPositive = pnlNum > 0;
  const pnlNegative = pnlNum < 0;

  async function handleCopyShareLink() {
    setExportErr(null);
    try {
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      await navigator.clipboard.writeText(`${origin}/card/${receipt.id}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setExportErr("Unable to copy share link to clipboard.");
    }
  }

  function handleDownloadSvg() {
    setExportErr(null);
    try {
      const svg = buildCardSvgString(receipt);
      const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `primus-pnl-card-${receipt.id}.svg`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setExportErr("Failed to export SVG card.");
    }
  }

  async function handleDownloadPng() {
    setExportErr(null);
    try {
      const svg = buildCardSvgString(receipt);
      const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(svgBlob);
      const img = new window.Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("SVG render failed"));
        img.src = url;
      });
      const canvas = document.createElement("canvas");
      canvas.width = 1920;
      canvas.height = 1080;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");
      ctx.drawImage(img, 0, 0, 1920, 1080);
      URL.revokeObjectURL(url);

      const pngUrl = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = pngUrl;
      a.download = `primus-pnl-card-${receipt.id}.png`;
      a.click();
    } catch {
      setExportErr("Failed to export PNG image.");
    }
  }

  return (
    <div className="card-foil relative overflow-hidden rounded-2xl border border-slate-800/90 p-5 sm:p-6 shadow-2xl shadow-black/50">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-3 py-1 text-xs font-mono font-semibold text-emerald-300">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          <span>{receipt.venue.toUpperCase()}</span>
          <span className="text-emerald-500/60">·</span>
          <span>zkTLS VERIFIED</span>
        </div>
        <span className="font-mono text-xs text-slate-400">
          RECEIPT #{receipt.id} · BSC TESTNET
        </span>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-slate-400">
            {receipt.traderLabel || "Verified Trader"}
          </p>
          <p className="mt-1 font-mono text-xs text-slate-500 break-all">
            {compact ? shortAddr(receipt.trader) : receipt.trader}
          </p>
          <p className="mt-4 text-[11px] font-mono uppercase tracking-widest text-slate-400">
            Attested Account Equity
          </p>
          <p className="mt-1 text-3xl sm:text-4xl font-bold tracking-tight text-slate-50 tabular-nums">
            {formatUsd(receipt.accountValueUsd)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3 min-w-[160px]">
          <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
            Attested PnL
          </p>
          <p
            className={`mt-1 font-mono text-lg font-bold tabular-nums ${
              !pnlKnown
                ? "text-sky-300"
                : pnlPositive
                  ? "text-emerald-400"
                  : pnlNegative
                    ? "text-rose-400"
                    : "text-sky-300"
            }`}
          >
            {!pnlKnown
              ? "—"
              : `${pnlPositive ? "+" : ""}${formatUsd(receipt.pnlUsd)}`}
          </p>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-3 gap-3 border-t border-slate-800/80 pt-4">
        <div>
          <p className="text-[11px] font-mono uppercase text-slate-500">Withdrawable</p>
          <p className="mt-0.5 font-mono text-sm font-medium text-slate-200 tabular-nums">
            {receipt.withdrawableUsd ? formatUsd(receipt.withdrawableUsd) : "—"}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-mono uppercase text-slate-500">Notional Pos</p>
          <p className="mt-0.5 font-mono text-sm font-medium text-slate-200 tabular-nums">
            {receipt.totalNtlPosUsd ? formatUsd(receipt.totalNtlPosUsd) : "—"}
          </p>
        </div>
        <div>
          <p className="text-[11px] font-mono uppercase text-slate-500">Margin Used</p>
          <p className="mt-0.5 font-mono text-sm font-medium text-slate-200 tabular-nums">
            {receipt.totalMarginUsedUsd ? formatUsd(receipt.totalMarginUsedUsd) : "—"}
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3.5 py-2.5 text-xs font-mono">
        <span className="text-slate-400">
          Proof <span className="text-slate-200">{shortHash(receipt.proofHash)}</span>
        </span>
        <span className="text-slate-500">{formatUtcTimestamp(receipt.attestedAt)}</span>
      </div>

      {showActions && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {compact ? (
            <Link
              href={`/card/${receipt.id}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 transition"
            >
              Open Card
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          ) : null}

          <button
            type="button"
            onClick={handleCopyShareLink}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 transition cursor-pointer"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied Link" : "Copy Share Link"}
          </button>

          <button
            type="button"
            onClick={handleDownloadSvg}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 transition cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            SVG
          </button>

          <button
            type="button"
            onClick={handleDownloadPng}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 transition cursor-pointer"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            PNG
          </button>

          {receipt.explorerUrl && (
            <a
              href={receipt.explorerUrl}
              target="_blank"
              rel="noreferrer"
              className="ml-auto inline-flex items-center gap-1.5 text-xs font-mono text-sky-400 hover:text-sky-300"
            >
              BscScan
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      )}

      {exportErr && (
        <p className="mt-2 text-xs text-rose-400 font-mono" role="alert">
          {exportErr}
        </p>
      )}
    </div>
  );
}
