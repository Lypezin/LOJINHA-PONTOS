"use client";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { AlertTriangle, CheckCircle2, ChevronDown, FileCheck2, FileSpreadsheet, RefreshCw, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatPoints } from "@/lib/format";

type ImportIssue = { code: string; severity: "error" | "warning"; message: string; row?: number; count?: number };
type ImportColumn = { index: number; letter: string; header: string; normalizedHeader: string; nonEmptyCount: number; integerCount: number; invalidIntegerCount: number; canBePoints: boolean };
type ImportPreview = {
  filename: string;
  fileHash: string;
  previewHash: string;
  sheets: { data: string; cnpj: string; dataHeaderRow: number; cnpjHeaderRow: number };
  columns: ImportColumn[];
  selection: { pointsColumn: string; pointsColumnIndex: number; pointsColumnLetter: string; periodKey: string | null; detectedPeriodKeys: string[]; dates: string[] };
  summary: { rows: number; couriers: number; totalPoints: number; cnpjRegistryEntries: number; cnpjMatches: { exact: number; fuzzy: number; ambiguous: number; notFound: number }; errors: number; warnings: number };
  elite: { configuredIds: number; matchedCouriers: number };
  issues: ImportIssue[];
  canCommit: boolean;
  duplicate: boolean;
  duplicateBatchId: string | null;
};

type CommitResult = { batchId: string; status: string; duplicate: boolean; periodKey: string; rows: number; couriers: number; totalPoints: number; warningCount: number };

const fieldClass = "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-[var(--brand-navy)] outline-none file:mr-3 file:rounded-xl file:border-0 file:bg-blue-50 file:px-3 file:py-2 file:text-xs file:font-bold file:text-[var(--brand-blue-dark)] focus:border-[var(--brand-blue)] focus:ring-4 focus:ring-blue-100";

function responseError(data: unknown, fallback: string) {
  if (data && typeof data === "object") {
    const direct = "error" in data ? data.error : undefined;
    if (typeof direct === "string") return direct;
    if (direct && typeof direct === "object" && "message" in direct && typeof direct.message === "string") return direct.message;
  }
  return fallback;
}

export function ImportWizard({ defaultPointsColumn }: { defaultPointsColumn: string }) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stagedRef = useRef<{ file: File; uploadId: string } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pointsColumn, setPointsColumn] = useState(defaultPointsColumn);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [columnSettingsOpen, setColumnSettingsOpen] = useState(false);
  const [pending, setPending] = useState<"preview" | "commit" | "">("");
  const [error, setError] = useState("");

  async function payload(previewHash?: string) {
    if (!file) throw new Error("Selecione uma planilha .xlsx para continuar.");
    if (!file.name.toLowerCase().endsWith(".xlsx") || file.size <= 0 || file.size > 20 * 1024 * 1024) throw new Error("Selecione uma planilha .xlsx de até 20 MB.");
    if (!stagedRef.current || stagedRef.current.file !== file) {
      const response = await fetch("/api/admin/imports/stage", { method: "POST" });
      const data = await response.json().catch(() => null) as { data?: { uploadId: string; uploadUrl: string } } | null;
      if (!response.ok || !data?.data?.uploadId || !data.data.uploadUrl) throw new Error(responseError(data, "Não foi possível preparar o envio da planilha."));
      const uploaded = await fetch(data.data.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: file });
      if (!uploaded.ok) throw new Error(uploaded.status === 413 ? "A planilha excede o limite de 20 MB." : "Não foi possível enviar a planilha. Tente novamente.");
      stagedRef.current = { file, uploadId: data.data.uploadId };
    }
    return JSON.stringify({ uploadId: stagedRef.current.uploadId, filename: file.name, pointsColumn: pointsColumn || "R", ...(previewHash ? { previewHash } : {}) });
  }

  async function analyze(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setPending("preview");
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/admin/imports/preview", { method: "POST", headers: { "content-type": "application/json" }, body: await payload() });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; data?: ImportPreview; error?: unknown } | null;
      if (!response.ok || !data?.data) throw new Error(responseError(data, response.status === 413 ? "A planilha excede o limite permitido." : "Não foi possível analisar a planilha."));
      setPreview(data.data);
      setPointsColumn(data.data.selection.pointsColumnLetter || data.data.selection.pointsColumn);
      setColumnSettingsOpen(true);
    } catch (caught) {
      setPreview(null);
      setError(caught instanceof Error ? caught.message : "Não foi possível analisar a planilha.");
    } finally {
      setPending("");
    }
  }

  async function commit() {
    setPending("commit");
    setError("");
    try {
      if (!preview) throw new Error("Gere uma prévia antes de importar.");
      const response = await fetch("/api/admin/imports/commit", { method: "POST", headers: { "content-type": "application/json" }, body: await payload(preview.previewHash) });
      const data = (await response.json().catch(() => null)) as { ok?: boolean; data?: CommitResult; error?: unknown } | null;
      if (!response.ok || !data?.data) throw new Error(responseError(data, response.status === 413 ? "A planilha excede o limite permitido." : "Não foi possível importar a planilha."));
      setResult(data.data);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Não foi possível importar a planilha.");
    } finally {
      setPending("");
    }
  }

  function reset() {
    setFile(null);
    stagedRef.current = null;
    setPreview(null);
    setResult(null);
    setError("");
    setPointsColumn(defaultPointsColumn);
    setColumnSettingsOpen(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-6" aria-labelledby="wizard-title">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h2 id="wizard-title" className="text-balance text-xl font-extrabold text-[var(--brand-navy)]">Importar pontos</h2>
        <ol className="flex items-center gap-2 text-xs" aria-label="Etapas da importação">
          {[
            { label: "Arquivo", complete: Boolean(preview || result) },
            { label: "Prévia", complete: Boolean(result) },
            { label: "Resultado", complete: false },
          ].map((step, index) => {
            const currentStep = result ? 2 : preview ? 1 : 0;
            const current = index === currentStep;
            return (
              <li key={step.label} className="flex items-center gap-2" aria-current={current ? "step" : undefined}>
                {index > 0 ? <span aria-hidden="true" className={`h-px w-3 sm:w-5 ${step.complete || current ? "bg-[var(--brand-blue)]" : "bg-slate-200"}`} /> : null}
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className={`flex size-5 items-center justify-center rounded-full text-[10px] font-bold ${step.complete ? "bg-emerald-100 text-emerald-800" : current ? "bg-blue-100 text-[var(--brand-blue-dark)]" : "bg-slate-100 text-slate-500"}`}>
                    {step.complete ? "✓" : index + 1}
                  </span>
                  <span className={current ? "font-bold text-[var(--brand-blue-dark)]" : "font-medium text-slate-500"}>{step.label}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </header>

      <form onSubmit={analyze} className="mt-6">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <div className="min-w-0">
            <label htmlFor="import-file" className="mb-1.5 block text-sm font-bold text-[var(--brand-navy)]">Planilha de desempenho</label>
            <input
              ref={fileInputRef}
              id="import-file"
              type="file"
              accept=".xlsx"
              required
              aria-describedby="import-file-help"
              className="peer sr-only"
              onChange={(event) => { stagedRef.current = null; setFile(event.target.files?.[0] ?? null); setPreview(null); setResult(null); }}
            />
            <label htmlFor="import-file" className="flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 transition-colors hover:border-blue-300 hover:bg-blue-50/30 peer-focus-visible:border-[var(--brand-blue)] peer-focus-visible:ring-4 peer-focus-visible:ring-blue-100">
              <span className="flex min-w-0 items-center gap-3">
                <FileSpreadsheet className="size-5 shrink-0 text-[var(--brand-blue)]" aria-hidden="true" />
                <span className="min-w-0 truncate text-sm font-semibold text-[var(--brand-navy)]" title={file?.name}>{file?.name || "Nenhum arquivo selecionado"}</span>
              </span>
              <span className="shrink-0 rounded-lg bg-blue-50 px-3 py-2 text-xs font-bold text-[var(--brand-blue-dark)]">{file ? "Trocar" : "Escolher arquivo"}</span>
            </label>
            <p id="import-file-help" className="mt-1.5 text-xs text-slate-500">.xlsx · até 20 MB</p>
          </div>
          <Button type="submit" disabled={pending !== "" || !file} className="min-h-11 w-full sm:w-auto"><Upload className="size-4" aria-hidden="true" />{pending === "preview" ? "Analisando…" : preview ? "Atualizar prévia" : "Gerar prévia"}</Button>
        </div>

        <details
          open={columnSettingsOpen}
          onToggle={(event) => setColumnSettingsOpen(event.currentTarget.open)}
          className="group mt-4 border-t border-slate-100 pt-2"
        >
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm font-semibold text-slate-700 outline-none marker:hidden hover:text-[var(--brand-blue-dark)] focus-visible:rounded-lg focus-visible:ring-4 focus-visible:ring-blue-100 [&::-webkit-details-marker]:hidden">
            Ajustar coluna de pontos
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-bold tabular-nums text-slate-600">{pointsColumn || "R"}</span>
            <ChevronDown className="ml-auto size-4 text-slate-500 transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-2 max-w-sm">
            <label htmlFor="points-column" className="mb-1.5 block text-sm font-bold text-[var(--brand-navy)]">Coluna de pontos</label>
            {preview ? (
              <select id="points-column" className={fieldClass} value={pointsColumn} onChange={(event) => { setPointsColumn(event.target.value); setPreview(null); }}>
                {preview.columns.map((column) => <option key={column.index} value={column.letter}>{column.letter} — {column.header || "Sem cabeçalho"}</option>)}
              </select>
            ) : (
              <input id="points-column" className={`${fieldClass} tabular-nums`} value={pointsColumn} onChange={(event) => setPointsColumn(event.target.value)} placeholder="R" />
            )}
          </div>
        </details>
      </form>

      <div aria-live="polite">
        {error ? <p className="mt-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm font-semibold text-red-800" role="alert">{error}</p> : null}
        {pending ? <p className="mt-5 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm font-semibold text-[var(--brand-blue-dark)]">{pending === "preview" ? "Lendo a planilha e validando datas e UUIDs…" : "Aplicando créditos aos entregadores…"}</p> : null}
      </div>

      {preview ? (
        <div className="mt-7 space-y-6 border-t border-slate-200 pt-7">
          <div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-sm font-bold text-[var(--brand-blue)]">Prévia validada</p><h3 className="mt-1 text-balance text-lg font-extrabold text-[var(--brand-navy)]">{preview.filename}</h3><p className="mt-1 text-xs tabular-nums text-slate-500">Coluna {preview.selection.pointsColumnLetter} • {preview.selection.pointsColumn} • datas: {preview.selection.dates.map((date) => date.split("-").reverse().join("/")).join(", ")}</p></div>{preview.duplicate ? <StatusBadge tone="warning">Arquivo já importado</StatusBadge> : preview.canCommit ? <StatusBadge tone="success">Pronto para importar</StatusBadge> : <StatusBadge tone="danger">Correções necessárias</StatusBadge>}</div>

          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            {[
              ["Linhas", preview.summary.rows], ["Entregadores", preview.summary.couriers], ["Pontos", preview.summary.totalPoints], ["Avisos", preview.summary.warnings], ["Erros", preview.summary.errors],
            ].map(([label, value]) => <div key={String(label)} className="rounded-2xl border border-slate-200 p-4"><dt className="text-xs font-semibold text-slate-500">{label}</dt><dd className="mt-1 text-xl font-extrabold tabular-nums text-[var(--brand-navy)]">{formatPoints(Number(value))}</dd></div>)}
          </dl>
          {preview.elite.configuredIds ? <p className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-semibold text-[var(--brand-blue-dark)]">Multiplicador Elite 1,5x aplicado a {formatPoints(preview.elite.matchedCouriers)} de {formatPoints(preview.summary.couriers)} entregadores.</p> : null}

          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-2xl bg-slate-50 p-5" aria-labelledby="sheet-summary"><h4 id="sheet-summary" className="font-extrabold text-[var(--brand-navy)]">Fonte dos dados</h4><dl className="mt-4 space-y-3 text-sm"><div className="flex justify-between gap-4"><dt className="text-slate-500">Planilha</dt><dd className="font-bold text-right text-[var(--brand-navy)]">{preview.sheets.data} • cabeçalho {preview.sheets.dataHeaderRow}</dd></div><div className="flex justify-between gap-4"><dt className="text-slate-500">Identificação</dt><dd className="font-bold text-right text-[var(--brand-navy)]">UUID da planilha e dados do aplicativo</dd></div></dl></section>
          </div>

          {preview.issues.length ? <section aria-labelledby="issues-title"><h4 id="issues-title" className="font-extrabold text-[var(--brand-navy)]">Validações da planilha</h4><ul className="mt-3 max-h-72 space-y-2 overflow-y-auto">{preview.issues.map((issue, index) => <li key={`${issue.code}-${index}`} className={issue.severity === "error" ? "flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800" : "flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"}>{issue.severity === "error" ? <X className="size-4 shrink-0" aria-hidden="true" /> : <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />}<span><strong className="font-extrabold">{issue.severity === "error" ? "Erro" : "Aviso"}</strong>{issue.row ? ` na linha ${issue.row}` : ""}: {issue.message}{issue.count ? ` (${issue.count} ocorrências)` : ""}</span></li>)}</ul></section> : <p className="flex items-center gap-2 rounded-xl bg-emerald-50 p-4 text-sm font-bold text-[var(--brand-mint-ink)]"><CheckCircle2 className="size-5" aria-hidden="true" />Nenhum erro ou aviso encontrado.</p>}

          <div className="flex flex-col gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={() => setPreview(null)}><RefreshCw className="size-4" aria-hidden="true" />Revisar dados</Button>
            <AlertDialog.Root>
              <AlertDialog.Trigger asChild><Button disabled={!preview.canCommit || pending !== ""}><FileCheck2 className="size-4" aria-hidden="true" />Importar planilha</Button></AlertDialog.Trigger>
          <AlertDialog.Portal><AlertDialog.Overlay className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-[2px]" /><AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl bg-white p-6 shadow-xl focus:outline-none"><div className="flex items-start justify-between gap-4"><div><p className="text-sm font-bold text-[var(--brand-blue)]">Confirmação final</p><AlertDialog.Title className="mt-1 text-balance text-xl font-extrabold text-[var(--brand-navy)]">Importar {formatPoints(preview.summary.totalPoints)} pontos?</AlertDialog.Title></div><AlertDialog.Cancel asChild><button className="flex size-11 shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100" aria-label="Fechar confirmação"><X className="size-5" aria-hidden="true" /></button></AlertDialog.Cancel></div><AlertDialog.Description className="mt-3 text-pretty text-sm leading-6 text-slate-600">Os pontos serão somados para {formatPoints(preview.summary.couriers)} entregadores no ciclo vigente. Arquivos com datas já importadas serão recusados.</AlertDialog.Description><div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end"><AlertDialog.Cancel asChild><Button variant="secondary">Voltar à prévia</Button></AlertDialog.Cancel><AlertDialog.Action asChild><Button onClick={() => void commit()}>Confirmar importação</Button></AlertDialog.Action></div></AlertDialog.Content></AlertDialog.Portal>
            </AlertDialog.Root>
          </div>
        </div>
      ) : null}

      {result ? (
        <div className="mt-7 rounded-2xl border border-emerald-200 bg-emerald-50 p-6" aria-live="polite">
          <CheckCircle2 className="size-8 text-[var(--brand-mint-ink)]" aria-hidden="true" />
          <h3 className="mt-4 text-balance text-xl font-extrabold text-[var(--brand-mint-ink)]">{result.duplicate ? "Esta importação já estava concluída" : "Planilha importada"}</h3>
          <p className="mt-2 text-pretty text-sm leading-6 text-emerald-900">{formatPoints(result.totalPoints)} pontos de {formatPoints(result.couriers)} entregadores foram somados ao ciclo vigente. {result.warningCount ? `${result.warningCount} aviso(s) ficaram registrados.` : "Nenhum aviso ficou pendente."}</p>
          <Button variant="secondary" className="mt-5" onClick={reset}><FileSpreadsheet className="size-4" aria-hidden="true" />Importar outro arquivo</Button>
        </div>
      ) : null}
    </section>
  );
}
