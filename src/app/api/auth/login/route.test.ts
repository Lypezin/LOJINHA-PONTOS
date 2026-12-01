import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findFirst: vi.fn(), compare: vi.fn(), session: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("bcryptjs", () => ({ default: { compare: mocks.compare } }));
vi.mock("@/lib/db", () => ({ db: { user: { findFirst: mocks.findFirst } }, describeDatabaseError: () => ({}) }));
vi.mock("@/lib/auth/origin", () => ({ isTrustedPostOrigin: () => true }));
vi.mock("@/lib/auth/session", () => ({ createSession: mocks.session }));
vi.mock("@/lib/auth/audit", () => ({ writeAuditLog: mocks.audit, hashForAudit: () => "hash" }));
vi.mock("@/lib/auth/rate-limit", () => ({ AUTH_RATE_LIMITS: { login: [] }, consumeAuthRateLimit: () => ({ allowed: true }), rateLimitResponse: () => new Response(null, { status: 429 }) }));
vi.mock("@/lib/city-access", () => ({ cityIsActive: () => true, CITY_UNAVAILABLE_MESSAGE: "Cidade indisponível" }));

import { POST as login } from "./route";
import { POST as register } from "../register/route";

function request() {
  return new Request("https://example.test/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ identifier: "user@example.test", password: "secret" }) });
}

describe("acesso por senha restrito a administradores", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.compare.mockResolvedValue(true); });

  it("mantém o acesso de administrador", async () => {
    mocks.findFirst.mockResolvedValue({ id: "admin", email: "user@example.test", role: "ADMIN", active: true, passwordHash: "hash", mustChangePassword: false, courier: null });
    const response = await login(request());
    expect(response.status).toBe(200);
    expect(mocks.session).toHaveBeenCalledOnce();
  });

  it("recusa senha válida de entregador", async () => {
    mocks.findFirst.mockResolvedValue({ id: "courier", email: "user@example.test", role: "COURIER", active: true, passwordHash: "hash", courier: { status: "ACTIVE" } });
    const response = await login(request());
    expect(response.status).toBe(401);
    expect(mocks.session).not.toHaveBeenCalled();
  });

  it("não permite criar conta pelo cadastro manual", async () => {
    const response = await register();
    expect(response.status).toBe(403);
  });
});
