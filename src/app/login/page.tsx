import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/auth-forms";
import { AppMark } from "@/components/ui/app-mark";
import { buildAppSsoQueryString, hasAppSsoParams } from "@/lib/auth/app-sso-parser";

export const metadata: Metadata = { title: "Entrar" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  if (hasAppSsoParams(params)) {
    const query = buildAppSsoQueryString(params);
    redirect(`/api/auth/app-login?${query}`);
  }

  const courierAccess = params.acesso === "entregador" || params.cidade === "indisponivel" ||
    (typeof params.erro === "string" && ["sso", "inativo", "identidade", "vinculo", "documento", "cpf-invalido", "cnpj-invalido", "cpf-cnpj-invalidos", "dados-ausentes"].includes(params.erro));

  if (courierAccess) {
    const message = params.cidade === "indisponivel"
      ? "A Lojinha ainda não está disponível na sua cidade. Fale com a equipe responsável para mais informações."
      : params.erro === "inativo"
        ? "Seu cadastro está inativo no momento. Fale com a equipe responsável para mais informações."
        : params.erro === "identidade" || params.erro === "vinculo"
          ? "Não foi possível identificar seu cadastro. Fale com a equipe responsável."
          : params.erro === "documento"
            ? "O CPF ou CNPJ recebido do aplicativo é inválido. Peça à equipe responsável para verificar seu cadastro."
            : params.erro === "cpf-invalido"
              ? "O CPF recebido do aplicativo é inválido. Peça à equipe responsável para verificar seu cadastro."
              : params.erro === "cnpj-invalido"
                ? "O CNPJ recebido do aplicativo é inválido. Peça à equipe responsável para verificar seu cadastro."
                : params.erro === "cpf-cnpj-invalidos"
                  ? "O CPF e o CNPJ recebidos do aplicativo são inválidos. Peça à equipe responsável para verificar seu cadastro."
            : params.erro === "dados-ausentes"
              ? "O aplicativo não enviou os dados necessários para identificar seu cadastro. Fale com a equipe responsável."
          : params.erro === "sso"
            ? "Não foi possível concluir o acesso automático. Abra a Lojinha novamente pelo aplicativo ou procure o suporte."
            : "Para acessar sua conta, abra a Lojinha pelo aplicativo EntreGô.";

    return (
      <main className="flex min-h-dvh items-center justify-center bg-[var(--background)] px-4 py-8">
        <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8" aria-labelledby="courier-access-title">
          <AppMark href="/login?acesso=entregador" />
          <h1 id="courier-access-title" className="mt-8 text-xl font-bold text-[var(--brand-navy)]">
            {params.cidade === "indisponivel" ? "Lojinha indisponível" : "Acesso à Lojinha"}
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-700">{message}</p>
          {params.aviso === "id-ausente" ? (
            <p role="status" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
              O aplicativo não enviou seu ID de entregador. Entre em contato com a equipe responsável para verificar seu cadastro.
            </p>
          ) : null}
        </section>
      </main>
    );
  }

  const initialMessage =
    params.senha === "redefinida"
            ? "Senha atualizada. Agora você já pode entrar."
            : params.cadastro === "concluido"
              ? "Cadastro criado. Entre com seu e-mail e senha."
              : undefined;

  return (
    <AuthShell
      title="Acesso administrativo"
      description="Administradores entram com e-mail e senha. Entregadores devem abrir a Lojinha pelo aplicativo EntreGô."
      footer={null}
    >
      <LoginForm initialMessage={initialMessage} />
    </AuthShell>
  );
}
