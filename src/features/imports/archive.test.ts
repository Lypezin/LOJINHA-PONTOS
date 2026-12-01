import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), findMany: vi.fn(), write: vi.fn(), read: vi.fn(), config: vi.fn(() => ({})) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction, systemSetting: { findMany: mocks.findMany } } }));
vi.mock("./archive-storage", () => ({ archiveStorageConfig: mocks.config, readArchive: mocks.read, writeVerifiedArchive: mocks.write }));

import { archiveClosedImport, archivedImportDetails } from "./archive";

describe("arquivamento de importações encerradas", () => {
  const batch = { id: "batch1", filename: "arquivo.xlsx", competenceKey: "2026-07", pointsColumn: "R", courierCount: 1, totalPoints: 1, createdAt: new Date("2026-07-01T00:00:00Z"), period: { status: "CLOSED" }, snapshots: [{ courierId: "c1", dailyPoints: [] }], ledgerEntries: [{ id: "e1", referenceType: "IMPORT_BATCH", referenceId: "batch1" }] };
  let tx: { $queryRaw: ReturnType<typeof vi.fn>; importBatch: { findUnique: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }; systemSetting: { create: ReturnType<typeof vi.fn> }; auditLog: { create: ReturnType<typeof vi.fn> } };

  beforeEach(() => {
    vi.clearAllMocks();
    tx = { $queryRaw: vi.fn().mockResolvedValue([{ id: "batch1" }]), importBatch: { findUnique: vi.fn().mockResolvedValue(batch), delete: vi.fn().mockResolvedValue({}) }, systemSetting: { create: vi.fn().mockResolvedValue({}) }, auditLog: { create: vi.fn().mockResolvedValue({}) } };
    mocks.transaction.mockImplementation(async (fn) => fn(tx));
    mocks.write.mockResolvedValue("checksum");
  });

  it("só remove a importação depois de verificar o arquivo e registrar o manifesto", async () => {
    await archiveClosedImport("batch1", "admin1");
    expect(mocks.write).toHaveBeenCalledOnce();
    expect(mocks.write.mock.invocationCallOrder[0]).toBeLessThan(tx.systemSetting.create.mock.invocationCallOrder[0]);
    expect(tx.systemSetting.create.mock.invocationCallOrder[0]).toBeLessThan(tx.importBatch.delete.mock.invocationCallOrder[0]);
    expect(tx.importBatch.delete).toHaveBeenCalledWith({ where: { id: "batch1" } });
    expect(tx.auditLog.create).toHaveBeenCalledOnce();
  });

  it("não remove nada se a gravação ou verificação falhar", async () => {
    mocks.write.mockRejectedValue(new Error("Falha de verificação"));
    await expect(archiveClosedImport("batch1", "admin1")).rejects.toThrow();
    expect(tx.systemSetting.create).not.toHaveBeenCalled();
    expect(tx.importBatch.delete).not.toHaveBeenCalled();
  });

  it("não arquiva ciclos abertos ou referências inconsistentes", async () => {
    tx.importBatch.findUnique.mockResolvedValueOnce({ ...batch, period: { status: "OPEN" } });
    await expect(archiveClosedImport("batch1", "admin1")).rejects.toThrow();
    tx.importBatch.findUnique.mockResolvedValueOnce({ ...batch, ledgerEntries: [{ referenceType: "OTHER", referenceId: null }] });
    await expect(archiveClosedImport("batch1", "admin1")).rejects.toThrow();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(tx.importBatch.delete).not.toHaveBeenCalled();
  });

  it("retorna apenas o detalhamento do entregador autenticado", async () => {
    mocks.findMany.mockResolvedValue([{ key: "imports.archive.batch1", value: { path: "imports/batch1/file.json", digest: "checksum", batchId: "batch1" } }]);
    mocks.read.mockResolvedValue(new TextEncoder().encode(JSON.stringify({ version: 1, batch: { id: "batch1", filename: "arquivo.xlsx", snapshots: [{ courierId: "c1", dailyPoints: [{ date: "2026-07-01", points: 4 }] }, { courierId: "c2", dailyPoints: [{ date: "2026-07-02", points: 8 }] }] } })));
    const details = await archivedImportDetails(["batch1"], "c1");
    expect(details.get("batch1")).toEqual({ filename: "arquivo.xlsx", dailyPoints: [{ date: "2026-07-01", points: 4 }] });
    expect(JSON.stringify([...details])).not.toContain("c2");
  });
});
