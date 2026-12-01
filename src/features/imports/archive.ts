import "server-only";

import { randomUUID } from "node:crypto";
import { PeriodStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { DomainError } from "@/lib/domain-error";
import { archiveStorageConfig, readArchive, writeVerifiedArchive } from "./archive-storage";

const PREFIX = "imports.archive.";

type ArchivedBatch = {
  version: 1;
  batch: { id: string; filename: string; snapshots: Array<{ courierId: string; dailyPoints: unknown }> };
};

type ArchiveManifest = { path: string; digest: string; batchId: string };

function manifest(value: unknown): ArchiveManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Manifesto inválido.");
  const item = value as Record<string, unknown>;
  if (typeof item.path !== "string" || typeof item.digest !== "string" || typeof item.batchId !== "string") {
    throw new Error("Manifesto inválido.");
  }
  return { path: item.path, digest: item.digest, batchId: item.batchId };
}

/** Caller must authenticate and authorize before asking for courier-specific data. */
export async function archivedImportDetails(batchIds: string[], courierId: string) {
  const result = new Map<string, { filename: string; dailyPoints: unknown }>();
  const ids = [...new Set(batchIds)];
  if (!ids.length) return result;
  const settings = await db.systemSetting.findMany({ where: { key: { in: ids.map((id) => PREFIX + id) } } });
  if (!settings.length) return result;
  const config = archiveStorageConfig();
  for (const setting of settings) {
    const record = manifest(setting.value);
    if (setting.key !== PREFIX + record.batchId || !ids.includes(record.batchId)) throw new Error("Manifesto inconsistente.");
    const bytes = await readArchive(config, record.path, record.digest);
    const data = JSON.parse(new TextDecoder().decode(bytes)) as ArchivedBatch;
    if (data.version !== 1 || data.batch?.id !== record.batchId || !Array.isArray(data.batch.snapshots)) {
      throw new Error("Arquivo de histórico inválido.");
    }
    const snapshot = data.batch.snapshots.find((item) => item.courierId === courierId);
    if (snapshot) result.set(record.batchId, { filename: data.batch.filename, dailyPoints: snapshot.dailyPoints });
  }
  return result;
}

/** Archives immutable import data; never modifies redemptions, accounts or ledger amounts. */
export async function archiveClosedImport(batchId: string, actorId: string) {
  const config = archiveStorageConfig();
  return db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`import-archive:${batchId}`}))::text`);
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM "ImportBatch" WHERE id = ${batchId} FOR UPDATE`);
    if (!rows.length) throw new DomainError("Importação não encontrada ou já arquivada.", "IMPORT_NOT_FOUND", 404);
    const batch = await tx.importBatch.findUnique({ where: { id: batchId }, include: { period: true, snapshots: true, ledgerEntries: { select: { id: true, referenceType: true, referenceId: true } } } });
    if (!batch || batch.period.status !== PeriodStatus.CLOSED) throw new DomainError("Somente importações de ciclos encerrados podem ser arquivadas.", "PERIOD_NOT_CLOSED", 409);
    if (batch.ledgerEntries.some((entry) => entry.referenceType !== "IMPORT_BATCH" || entry.referenceId !== batch.id)) {
      throw new DomainError("As movimentações desta importação exigem revisão antes do arquivamento.", "INVALID_IMPORT_REFERENCES", 409);
    }
    const data = Buffer.from(JSON.stringify({ version: 1, batch }));
    const path = `imports/${batch.id}/${randomUUID()}.json`;
    const digest = await writeVerifiedArchive(config, path, data);
    await tx.systemSetting.create({ data: { key: PREFIX + batch.id, value: { path, digest, batchId: batch.id, filename: batch.filename, competenceKey: batch.competenceKey, pointsColumn: batch.pointsColumn, courierCount: batch.courierCount, totalPoints: batch.totalPoints, createdAt: batch.createdAt.toISOString(), archivedAt: new Date().toISOString() }, description: "Importação arquivada em armazenamento privado", updatedById: actorId } });
    await tx.importBatch.delete({ where: { id: batch.id } });
    await tx.auditLog.create({ data: { actorUserId: actorId, action: "import.archived", entityType: "ImportBatch", entityId: batch.id, metadata: { digest, snapshots: batch.snapshots.length } } });
    return { batchId: batch.id, snapshots: batch.snapshots.length };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 15_000, timeout: 120_000 });
}
