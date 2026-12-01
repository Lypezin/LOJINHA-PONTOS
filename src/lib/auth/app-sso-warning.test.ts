import { describe, expect, it } from "vitest";
import { appSsoMissingId } from "./app-sso-warning";

describe("aviso de identificador do aplicativo", () => {
  it("identifica CPF e CNPJ recebidos sem UUID", () => {
    expect(appSsoMissingId({ externalCourierId: null, cpf: "52998224725", cnpj: "11444777000161" })).toBe(true);
  });

  it("não avisa quando o UUID foi enviado ou faltam os dois documentos", () => {
    expect(appSsoMissingId({ externalCourierId: "uuid", cpf: "52998224725", cnpj: "11444777000161" })).toBe(false);
    expect(appSsoMissingId({ externalCourierId: null, cpf: "52998224725", cnpj: null })).toBe(false);
  });
});
