import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ transaction: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
vi.mock("@/lib/city-access", () => ({ cityIsActive: vi.fn().mockResolvedValue(true), CITY_UNAVAILABLE_MESSAGE: "Cidade indisponível" }));
vi.mock("bcryptjs", () => ({ default: { hash: vi.fn().mockResolvedValue("hash") } }));

import { resolveAndProvisionAppCourier } from "./app-sso";

const courier = { id: "courier-1", externalCourierId: "uuid-1", cnpj: null, cpf: null, cnpjMatchStatus: "PENDING", plaza: "São Paulo", status: "ACTIVE", user: { id: "user-1", active: true, displayName: "Pessoa", email: "user@example.test" } };
const input = { externalCourierId: "uuid-1", cpf: "52998224725", cnpj: "11222333000181", name: null, email: null, city: null, next: "/loja", signed: true };

describe("vinculação de identidade vinda do aplicativo", () => {
  const tx = {
    courier: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn(), create: vi.fn() },
    user: { update: vi.fn(), create: vi.fn(), findUnique: vi.fn() },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.transaction.mockImplementation((fn) => fn(tx));
    tx.courier.findUnique.mockImplementation(({ where }) => where.externalCourierId ? courier : null);
    tx.courier.findMany.mockResolvedValue([]);
    tx.courier.findFirst.mockResolvedValue(null);
    tx.courier.update.mockResolvedValue({ ...courier, cpf: input.cpf, cnpj: input.cnpj });
  });

  it("vincula CPF e CNPJ ao cadastro encontrado pelo UUID", async () => {
    await expect(resolveAndProvisionAppCourier(input)).resolves.toMatchObject({ courierId: courier.id, userId: courier.user.id });
    expect(tx.courier.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: courier.id }, data: expect.objectContaining({ cpf: input.cpf, cnpj: input.cnpj }) }));
  });

  it("se o app chegar primeiro, cria o cadastro com o UUID que será usado na importação", async () => {
    tx.courier.findUnique.mockResolvedValue(null);
    tx.courier.create.mockResolvedValue({ ...courier, user: null, cpf: input.cpf, cnpj: input.cnpj });
    tx.user.findUnique.mockResolvedValue(null);
    tx.user.create.mockResolvedValue({ id: "new-user" });
    await expect(resolveAndProvisionAppCourier({ ...input, city: "São Paulo" })).resolves.toMatchObject({ userId: "new-user", courierId: courier.id });
    expect(tx.courier.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ externalCourierId: input.externalCourierId, cpf: input.cpf, cnpj: input.cnpj, source: "APP_SSO" }) }));
  });

  it("recusa documentos pertencentes a outro cadastro antes de alterar qualquer dado", async () => {
    tx.courier.findMany.mockResolvedValue([{ ...courier, id: "courier-2", externalCourierId: "uuid-2", cnpj: input.cnpj }]);
    await expect(resolveAndProvisionAppCourier(input)).rejects.toMatchObject({ code: "IDENTITY_CONFLICT" });
    expect(tx.courier.update).not.toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled();
  });

  it("recusa CPF diferente do já associado ao UUID", async () => {
    tx.courier.findUnique.mockImplementation(({ where }) => where.externalCourierId ? { ...courier, cpf: "11144477735" } : null);
    await expect(resolveAndProvisionAppCourier(input)).rejects.toMatchObject({ code: "IDENTITY_CONFLICT" });
    expect(tx.courier.update).not.toHaveBeenCalled();
  });

  it("atualiza um CNPJ anteriormente conciliado automaticamente quando o UUID corresponde", async () => {
    const previous = { ...courier, cnpj: "11444777000161", cnpjMatchStatus: "AUTO_MATCHED" };
    tx.courier.findUnique.mockImplementation(({ where }) => where.externalCourierId ? previous : null);
    await resolveAndProvisionAppCourier(input);
    expect(tx.courier.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cnpj: input.cnpj, cnpjMatchStatus: "MANUAL_MATCHED" }) }));
  });

  it("não substitui um CNPJ já confirmado manualmente", async () => {
    tx.courier.findUnique.mockImplementation(({ where }) => where.externalCourierId ? { ...courier, cnpj: "11444777000161", cnpjMatchStatus: "MANUAL_MATCHED" } : null);
    await expect(resolveAndProvisionAppCourier(input)).rejects.toMatchObject({ code: "IDENTITY_CONFLICT" });
    expect(tx.courier.update).not.toHaveBeenCalled();
  });
});
