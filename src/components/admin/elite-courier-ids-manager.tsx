"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { LoaderCircle, Save, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { parseEliteCourierIds } from "@/features/imports/elite-shared";

const fieldClass =
  "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-[var(--brand-navy)] outline-none placeholder:text-slate-400 focus:border-[var(--brand-blue)] focus:ring-4 focus:ring-blue-100";

function responseError(data: unknown) {
  if (data && typeof data === "object" && "error" in data) {
    const error = data.error;
    if (typeof error === "string") return error;
    if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  }
  return "Não foi possível salvar os IDs Elite.";
}

type EliteRecalculation = {
  periodKey: string;
  batchesUpdated: number;
  snapshotsUpdated: number;
  couriersUpdated: number;
  bonusPoints: number;
};

type EliteSaveResponse = {
  setting?: unknown;
  eliteRecalculation?: EliteRecalculation | null;
};

export function EliteCourierIdsManager({ initialIds }: { initialIds: string[] }) {
  const router = useRouter();
  const [text, setText] = useState(initialIds.join("\n"));
  const [savedCount, setSavedCount] = useState(initialIds.length);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const parsed = parseEliteCourierIds(text);

  async function save(ids: string[]) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: "points.eliteCourierIds", value: { ids } }),
      });
      const data = await response.json().catch(() => null) as EliteSaveResponse | null;
      if (!response.ok || !data?.setting) throw new Error(responseError(data));
      setText(ids.join("\n"));
      setSavedCount(ids.length);
      if (!ids.length) {
        setNotice("Lista Elite limpa. As próximas importações usarão a pontuação normal; bônus já creditados permanecem.");
      } else if (data?.eliteRecalculation?.bonusPoints) {
        const result = data.eliteRecalculation;
        setNotice(
          ids.length.toLocaleString("pt-BR") + " IDs Elite salvos. Bônus aplicado a " +
          result.couriersUpdated.toLocaleString("pt-BR") + " entregadores: +" +
          result.bonusPoints.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " pts.",
        );
      } else {
        setNotice(ids.length.toLocaleString("pt-BR") + " IDs Elite salvos. Nenhuma importação anterior deste ciclo precisava de ajuste.");
      }
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível salvar os IDs e recalcular os pontos anteriores.");
    } finally {
      setBusy(false);
    }
  }

  function saveCurrent() {
    if (parsed.invalid.length) {
      setError(parsed.invalid.length + " item(ns) não parecem UUIDs válidos. Confira a lista antes de salvar.");
      setNotice("");
      return;
    }
    if (parsed.exceedsLimit) {
      setError("O limite é de 20.000 IDs por lista.");
      setNotice("");
      return;
    }
    void save(parsed.ids);
  }

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-7" aria-labelledby="elite-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[var(--brand-blue)]">Bônus de pontuação</p>
          <h2 id="elite-title" className="mt-0.5 text-xl font-extrabold text-[var(--brand-navy)]">Entregadores Elite</h2>
          <p className="mt-1 text-sm text-slate-600">Cada ID Elite recebe 1,5x os pontos da planilha.</p>
        </div>
        <span className="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-bold tabular-nums text-[var(--brand-blue-dark)]">
          {savedCount.toLocaleString("pt-BR")} ativos
        </span>
      </div>

      <label htmlFor="elite-courier-ids" className="mb-1.5 mt-5 block text-sm font-bold text-[var(--brand-navy)]">IDs Elite</label>
      <textarea
        id="elite-courier-ids"
        className={fieldClass + " min-h-36 resize-y font-mono text-xs leading-6"}
        value={text}
        onChange={(event) => { setText(event.target.value); setError(""); setNotice(""); }}
        placeholder="Cole os UUIDs, um por linha ou separados por vírgula"
        spellCheck={false}
        aria-describedby="elite-help"
      />
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p id="elite-help" className="text-xs text-slate-500">{parsed.ids.length.toLocaleString("pt-BR")} IDs reconhecidos. A lista vale até ser substituída ou limpa.</p>
        <div className="flex flex-wrap gap-2">
          <AlertDialog.Root>
            <AlertDialog.Trigger asChild>
              <Button type="button" variant="secondary" disabled={busy || savedCount === 0}>
                <Trash2 className="size-4" aria-hidden="true" />Limpar IDs
              </Button>
            </AlertDialog.Trigger>
            <AlertDialog.Portal>
              <AlertDialog.Overlay className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-[2px]" />
              <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-6 shadow-xl focus:outline-none">
                <AlertDialog.Title className="text-lg font-extrabold text-[var(--brand-navy)]">Limpar a lista Elite?</AlertDialog.Title>
                <AlertDialog.Description className="mt-2 text-sm leading-6 text-slate-600">As próximas importações usarão a pontuação normal até você cadastrar outros IDs.</AlertDialog.Description>
                <div className="mt-6 flex justify-end gap-3">
                  <AlertDialog.Cancel asChild><Button type="button" variant="secondary">Cancelar</Button></AlertDialog.Cancel>
                  <AlertDialog.Action asChild><Button type="button" disabled={busy} onClick={() => void save([])}><Trash2 className="size-4" aria-hidden="true" />Limpar</Button></AlertDialog.Action>
                </div>
              </AlertDialog.Content>
            </AlertDialog.Portal>
          </AlertDialog.Root>
          <Button type="button" disabled={busy || parsed.invalid.length > 0 || parsed.exceedsLimit} onClick={saveCurrent}>
            {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Save className="size-4" aria-hidden="true" />}
            {busy ? "Salvando…" : "Salvar IDs"}
          </Button>
        </div>
      </div>
      {parsed.invalid.length ? <p className="mt-2 text-sm font-semibold text-red-700" role="alert">{parsed.invalid.length} item(ns) inválido(s). Use somente UUIDs dos entregadores.</p> : null}
      {parsed.exceedsLimit ? <p className="mt-2 text-sm font-semibold text-red-700" role="alert">O limite é de 20.000 IDs por lista.</p> : null}
      {savedCount > 0 ? <p className="mt-2 text-xs text-slate-500">Ao salvar, o sistema aplica automaticamente o bônus às importações anteriores do ciclo aberto e evita créditos duplicados.</p> : null}
      {error ? <p className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800" role="alert">{error}</p> : null}
      {notice ? <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800" role="status">{notice}</p> : null}
    </section>
  );
}
