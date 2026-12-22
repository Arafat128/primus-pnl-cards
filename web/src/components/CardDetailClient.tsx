"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ExternalLink, ShieldCheck } from "lucide-react";
import {
  EXPLORER_BASE_URL,
  fetchReceiptById,
  formatUtcTimestamp,
  PRIMUS_VERIFIER_ADDRESS,
  REGISTRY_ADDRESS,
} from "@/lib/api";
import type { ReceiptCardData } from "@/lib/types";
import { PnLCard } from "./PnLCard";

export function CardDetailClient({ receiptId }: { receiptId: string }) {
  const [receipt, setReceipt] = useState<ReceiptCardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchReceiptById(receiptId)
      .then((data) => {
        if (active) setReceipt(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load receipt card.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [receiptId]);

  return (
    <div className="terminal-grid min-h-screen py-10 px-4 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-400 hover:text-emerald-300 transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Verified PnL Cards
          </Link>
          <span className="font-mono text-xs text-slate-500">BSC TESTNET · CHAIN 97</span>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-12 text-center font-mono text-sm text-slate-400">
            Loading verified receipt #{receiptId}...
          </div>
        ) : error || !receipt ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 font-mono text-sm text-rose-300"
          >
            {error || `Receipt #${receiptId} not found.`}
          </div>
        ) : (
          <>
            <PnLCard receipt={receipt} compact={false} showActions />

            <div className="rounded-2xl border border-slate-800/90 bg-[#0c1119]/95 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Cryptographic Attestation Audit Trail
                </h2>
              </div>

              <dl className="grid grid-cols-1 gap-3 text-xs font-mono">
                <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
                  <dt className="text-slate-500">Primus Proof Hash</dt>
                  <dd className="mt-1 text-slate-200 break-all">{receipt.proofHash}</dd>
                </div>
                <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
                  <dt className="text-slate-500">Attested Payload Data Hash</dt>
                  <dd className="mt-1 text-slate-200 break-all">{receipt.dataHash}</dd>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
                    <dt className="text-slate-500">Attested At</dt>
                    <dd className="mt-1 text-slate-200">{formatUtcTimestamp(receipt.attestedAt)}</dd>
                  </div>
                  <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
                    <dt className="text-slate-500">Anchored On-Chain At</dt>
                    <dd className="mt-1 text-slate-200">{formatUtcTimestamp(receipt.anchoredAt)}</dd>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
                    <dt className="text-slate-500">PnLReceiptRegistry</dt>
                    <dd className="mt-1">
                      <a
                        href={`${EXPLORER_BASE_URL}/address/${REGISTRY_ADDRESS}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-sky-400 hover:underline break-all"
                      >
                        {REGISTRY_ADDRESS}
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </dd>
                  </div>
                  <div className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3">
                    <dt className="text-slate-500">Primus Verifier</dt>
                    <dd className="mt-1">
                      <a
                        href={`${EXPLORER_BASE_URL}/address/${PRIMUS_VERIFIER_ADDRESS}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-emerald-400 hover:underline break-all"
                      >
                        {PRIMUS_VERIFIER_ADDRESS}
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </dd>
                  </div>
                </div>
              </dl>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
