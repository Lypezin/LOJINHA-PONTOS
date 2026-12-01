import "server-only";

import { basename } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { archiveStorageConfig } from "@/features/imports/archive-storage";
import { MAX_IMPORT_FILE_SIZE, validateXlsxArchive, type ImportUpload } from "@/features/imports/request";
import { DomainError } from "@/lib/domain-error";

const BUCKET = "importacoes-temporarias";
const schema = z.object({
  uploadId: z.string().uuid(),
  filename: z.string().min(1).max(255),
  pointsColumn: z.string().trim().min(1).max(100),
  previewHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).strict();

function pathFor(adminId: string, uploadId: string) {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(adminId) || !z.string().uuid().safeParse(uploadId).success) {
    throw new DomainError("Identificador de upload inválido.", "INVALID_UPLOAD", 400);
  }
  return `${adminId}/${uploadId}.xlsx`;
}

function credentials() {
  const { url, serviceKey } = archiveStorageConfig();
  return { url, headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` } };
}

async function cleanOldUploads(adminId: string, url: string, headers: Record<string, string>) {
  const list = await fetch(`${url}/storage/v1/object/list/${BUCKET}`, {
    method: "POST", headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ prefix: `${adminId}/`, limit: 100, sortBy: { column: "created_at", order: "asc" } }),
    cache: "no-store",
  });
  if (!list.ok) return;
  const files: unknown = await list.json();
  if (!Array.isArray(files)) return;
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const paths = files.flatMap((file: unknown) => {
    if (!file || typeof file !== "object") return [];
    const item = file as { name?: unknown; created_at?: unknown };
    if (typeof item.name !== "string" || !/^[0-9a-f-]{36}\.xlsx$/i.test(item.name) || typeof item.created_at !== "string") return [];
    const created = Date.parse(item.created_at);
    return Number.isFinite(created) && created < cutoff ? [`${adminId}/${item.name}`] : [];
  });
  if (paths.length) await fetch(`${url}/storage/v1/object/${BUCKET}`, { method: "DELETE", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ prefixes: paths }) });
}

export async function createStagedImport(adminId: string) {
  const uploadId = randomUUID();
  const path = pathFor(adminId, uploadId);
  const { url, headers } = credentials();
  const bucket = await fetch(`${url}/storage/v1/bucket/${BUCKET}`, { headers, cache: "no-store" });
  if (!bucket.ok || (await bucket.json()).public !== false) throw new Error("Armazenamento temporário não está privado.");
  await cleanOldUploads(adminId, url, headers).catch(() => console.error("Não foi possível limpar uploads temporários antigos."));
  const signed = await fetch(`${url}/storage/v1/object/upload/sign/${BUCKET}/${path}`, { method: "POST", headers, cache: "no-store" });
  if (!signed.ok) throw new Error("Não foi possível preparar o envio da planilha.");
  const data: unknown = await signed.json();
  const signedPath = data && typeof data === "object" && "url" in data ? data.url : null;
  if (typeof signedPath !== "string" || !signedPath.startsWith(`/object/upload/sign/${BUCKET}/${path}?token=`)) throw new Error("Resposta de upload inválida.");
  return { uploadId, uploadUrl: `${url}/storage/v1${signedPath}` };
}

export async function readStagedImport(request: Request, adminId: string): Promise<ImportUpload> {
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 4096) throw new DomainError("Solicitação muito grande.", "INVALID_REQUEST_SIZE", 413);
  const body = await request.text();
  if (new TextEncoder().encode(body).length > 4096) throw new DomainError("Solicitação muito grande.", "INVALID_REQUEST_SIZE", 413);
  let json: unknown;
  try { json = JSON.parse(body); } catch { throw new DomainError("Solicitação inválida.", "INVALID_UPLOAD", 400); }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new DomainError("Dados do upload inválidos.", "INVALID_UPLOAD", 422);
  const { uploadId, pointsColumn, previewHash } = parsed.data;
  const filename = basename(parsed.data.filename.replace(/\\/g, "/")).slice(0, 255);
  if (!filename.toLowerCase().endsWith(".xlsx")) throw new DomainError("Envie somente um arquivo .xlsx.", "INVALID_FILE_TYPE", 415);
  const path = pathFor(adminId, uploadId);
  const { url, headers } = credentials();
  const response = await fetch(`${url}/storage/v1/object/authenticated/${BUCKET}/${path}`, { headers, cache: "no-store" });
  if (!response.ok || !response.body) throw new DomainError("Não foi possível acessar a planilha enviada. Envie novamente.", "UPLOAD_NOT_FOUND", 404);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_IMPORT_FILE_SIZE) { await reader.cancel(); throw new DomainError("A planilha deve ter até 20 MB.", "INVALID_FILE_SIZE", 413); }
    chunks.push(value);
  }
  const buffer = Buffer.concat(chunks);
  if (!size || buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw new DomainError("O conteúdo enviado não é uma planilha .xlsx válida.", "INVALID_FILE_TYPE", 415);
  validateXlsxArchive(buffer);
  return { buffer, filename, periodKey: null, pointsColumn, uploadId, previewHash };
}

export async function deleteStagedImport(adminId: string, uploadId: string) {
  const { url, headers } = credentials();
  const response = await fetch(`${url}/storage/v1/object/${BUCKET}`, { method: "DELETE", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ prefixes: [pathFor(adminId, uploadId)] }) });
  if (!response.ok) console.error("Não foi possível limpar o arquivo temporário de importação.");
}
