import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/auth/auth-forms", () => ({ LoginForm: () => createElement("form", null, "Formulário administrativo") }));

import LoginPage from "./page";

describe("tela de acesso", () => {
  it.each([
    [{ erro: "sso" }, "Não foi possível concluir o acesso automático"],
    [{ erro: "documento" }, "CPF ou CNPJ recebido do aplicativo é inválido"],
    [{ erro: "cpf-invalido" }, "CPF recebido do aplicativo é inválido"],
    [{ erro: "cnpj-invalido" }, "CNPJ recebido do aplicativo é inválido"],
    [{ erro: "cpf-cnpj-invalidos" }, "CPF e o CNPJ recebidos do aplicativo são inválidos"],
    [{ cidade: "indisponivel" }, "A Lojinha ainda não está disponível na sua cidade"],
    [{ acesso: "entregador" }, "abra a Lojinha pelo aplicativo EntreGô"],
  ])("mostra orientação ao entregador para %o", async (params, message) => {
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve(params) }));
    expect(html).toContain(message);
    expect(html).not.toContain("Formulário administrativo");
  });

  it("mantém o formulário de acesso administrativo em /login", async () => {
    const html = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Formulário administrativo");
  });
});
