import { afterEach, describe, expect, it, vi } from "vitest";
import { archiveDigest, archiveStorageConfig, readArchive, writeVerifiedArchive } from "./archive-storage";

const config = { url: "https://example.supabase.co", serviceKey: "secret", bucket: "historico-importacoes" };

afterEach(() => vi.unstubAllGlobals());

describe("armazenamento privado do histórico", () => {
  it("exige configuração explícita e URL Supabase válida", () => {
    expect(() => archiveStorageConfig({})).toThrow();
    expect(() => archiveStorageConfig({ SUPABASE_URL: "https://example.com", SUPABASE_SERVICE_ROLE_KEY: "secret" })).toThrow();
    expect(archiveStorageConfig({ SUPABASE_URL: config.url, SUPABASE_SERVICE_ROLE_KEY: "secret" }).bucket).toBe(config.bucket);
  });

  it("confere os bytes recuperados depois do upload", async () => {
    const body = new TextEncoder().encode('{"ok":true}');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ public: false }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(body));
    vi.stubGlobal("fetch", fetchMock);
    await expect(writeVerifiedArchive(config, "imports/batch.json", body)).resolves.toBe(archiveDigest(body));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("não envia dados a um bucket público", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ public: true }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(writeVerifiedArchive(config, "imports/batch.json", new Uint8Array())).rejects.toThrow(/privado/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("recusa conteúdo adulterado, falhas de leitura e caminhos indevidos", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("outro conteúdo")));
    await expect(readArchive(config, "imports/batch.json", "incorrect")).rejects.toThrow(/integridade/i);
    await expect(readArchive(config, "../batch.json", "incorrect")).rejects.toThrow(/caminho/i);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    await expect(readArchive(config, "imports/batch.json", "incorrect")).rejects.toThrow(/ler/i);
  });
});
