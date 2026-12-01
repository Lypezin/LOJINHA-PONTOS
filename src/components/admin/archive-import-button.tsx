"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function ArchiveImportButton({ batchId }: { batchId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function archive() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/imports/archive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batchId }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || body.message || "Não foi possível arquivar.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível arquivar.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="mt-2">
    <AlertDialog.Root>
      <AlertDialog.Trigger asChild><Button variant="secondary" size="sm" disabled={busy}>{busy ? "Arquivando…" : "Arquivar importação"}</Button></AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-[var(--z-overlay)] bg-slate-950/45" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-[var(--z-drawer)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-6 shadow-xl">
          <AlertDialog.Title className="text-lg font-bold text-[var(--brand-navy)]">Arquivar esta importação?</AlertDialog.Title>
          <AlertDialog.Description className="mt-3 text-sm leading-6 text-slate-700">Os detalhes serão guardados em arquivo privado e continuarão no extrato. A importação será removida do banco somente após a verificação do arquivo. Os resgates e os saldos não serão alterados.</AlertDialog.Description>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild><Button variant="secondary">Cancelar</Button></AlertDialog.Cancel>
            <AlertDialog.Action asChild><Button onClick={() => void archive()}>Confirmar arquivamento</Button></AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
    {error ? <p role="alert" className="mt-2 text-xs text-red-700">{error}</p> : null}
  </div>;
}
