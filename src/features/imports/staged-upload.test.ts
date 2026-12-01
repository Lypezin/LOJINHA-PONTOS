import ExcelJS from "exceljs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { createStagedImport, readStagedImport } from "./staged-upload";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

function configure() {
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "secret");
}

describe("envio temporário de planilhas", () => {
  it("cria link assinado apenas para o administrador autenticado", async () => {
    configure();
    const mock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/bucket/")) return Response.json({ public: false });
      if (url.includes("/object/list/")) return Response.json([]);
      const path = new URL(url).pathname.replace("/storage/v1", "");
      return Response.json({ url: `${path}?token=signed` });
    });
    vi.stubGlobal("fetch", mock);
    const result = await createStagedImport("admin123");
    expect(result.uploadUrl).toContain(`/admin123/${result.uploadId}.xlsx?token=`);
  });

  it("recusa bucket público antes de gerar link", async () => {
    configure();
    const mock = vi.fn().mockResolvedValue(Response.json({ public: true }));
    vi.stubGlobal("fetch", mock);
    await expect(createStagedImport("admin123")).rejects.toThrow(/privado/i);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("valida o arquivo e lê apenas o caminho do administrador da sessão", async () => {
    configure();
    const book = new ExcelJS.Workbook();
    book.addWorksheet("BANCO DE DADOS").addRow(["Teste"]);
    const bytes = Buffer.from(await book.xlsx.writeBuffer());
    const mock = vi.fn().mockResolvedValue(new Response(bytes));
    vi.stubGlobal("fetch", mock);
    const uploadId = "08a987f0-a64a-4e47-b988-e122b9bc8306";
    const request = new Request("https://app.test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ uploadId, filename: "planilha.xlsx", pointsColumn: "R" }) });
    const upload = await readStagedImport(request, "admin123");
    expect(upload.buffer.equals(bytes)).toBe(true);
    expect(mock.mock.calls[0][0]).toContain(`/admin123/${uploadId}.xlsx`);
  });
});
