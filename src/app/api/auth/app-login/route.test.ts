import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ parse: vi.fn(), provision: vi.fn(), session: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/app-sso", () => ({
  AppSsoError: class AppSsoError extends Error { constructor(public code: string) { super(code); } },
  parseAppSsoRequest: mocks.parse,
  resolveAndProvisionAppCourier: mocks.provision,
}));
vi.mock("@/lib/auth/session", () => ({ cookieIsSecure: () => true, createSession: mocks.session, sessionCookieSameSite: () => "lax", sessionDurationMs: () => 86_400_000 }));
vi.mock("@/lib/auth/audit", () => ({ writeAuditLog: mocks.audit, hashForAudit: () => "hash" }));
vi.mock("@/lib/auth/rate-limit", () => ({ AUTH_RATE_LIMITS: { appSso: [] }, consumeAuthRateLimit: () => ({ allowed: true }), rateLimitResponse: () => new Response(null, { status: 429 }) }));
vi.mock("@/lib/db", () => ({ describeDatabaseError: () => ({}) }));

import { GET, POST } from "./route";
import { AppSsoError } from "@/lib/auth/app-sso";

describe("aviso após acesso pelo aplicativo", () => {
  const data = { externalCourierId: null, cpf: "52998224725", cnpj: "11444777000161", next: "/loja", signed: false };
  beforeEach(() => { vi.clearAllMocks(); mocks.parse.mockReturnValue(data); mocks.provision.mockResolvedValue({ userId: "user", courierId: "courier", provisioned: false }); mocks.audit.mockResolvedValue(undefined); });

  it("sinaliza o ID ausente no acesso por link", async () => {
    const response = await GET(new Request("https://example.test/api/auth/app-login?cpf=1&cnpj=2"));
    expect(response.status).toBe(302);
    expect(response.cookies.get("lojinha_app_id_ausente")?.value).toBe("1");
    expect(mocks.session).toHaveBeenCalledOnce();
  });

  it("limpa o aviso quando o aplicativo envia o ID", async () => {
    mocks.parse.mockReturnValue({ ...data, externalCourierId: "uuid" });
    const response = await GET(new Request("https://example.test/api/auth/app-login?uuid=uuid"));
    expect(response.cookies.get("lojinha_app_id_ausente")?.value).toBe("");
    expect(response.cookies.get("lojinha_app_id_ausente")?.maxAge).toBe(0);
  });

  it("também sinaliza o ID ausente no acesso por POST", async () => {
    const request = new Request("https://example.test/api/auth/app-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cpf: data.cpf, cnpj: data.cnpj }) });
    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(response.cookies.get("lojinha_app_id_ausente")?.value).toBe("1");
  });

  it("mostra o aviso mesmo quando a criação da sessão não pode ser concluída", async () => {
    mocks.provision.mockRejectedValue(new Error("cadastro indisponível"));
    const response = await GET(new Request("https://example.test/api/auth/app-login?cpf=1&cnpj=2"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("aviso=id-ausente");
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it.each([
    ["INVALID_IDENTIFIER", "documento"],
    ["INVALID_CPF", "cpf-invalido"],
    ["INVALID_CNPJ", "cnpj-invalido"],
    ["INVALID_CPF_CNPJ", "cpf-cnpj-invalidos"],
    ["MISSING_IDENTIFIER", "dados-ausentes"],
  ] as const)("encaminha %s com uma mensagem específica", async (code, reason) => {
    mocks.parse.mockImplementation(() => { throw new AppSsoError(code, code); });
    const response = await GET(new Request("https://example.test/api/auth/app-login?id=123"));
    expect(response.headers.get("location")).toContain(`erro=${reason}`);
    expect(mocks.session).not.toHaveBeenCalled();
  });
});
