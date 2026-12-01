import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/auth-forms";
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

  const initialMessage =
    params.cidade === "indisponivel"
      ? "A Lojinha ainda não está disponível na sua cidade. Fale com a equipe responsável para mais informações."
      : params.erro === "inativo"
        ? "Seu cadastro está inativo no momento. Fale com a equipe responsável para mais informações."
        : params.erro === "identidade"
          ? "Os dados do aplicativo não correspondem a um único cadastro. Fale com a equipe responsável."
        : params.erro === "sso"
          ? "Não foi possível concluir o acesso automático. Abra a Lojinha novamente pelo aplicativo ou procure o suporte."
          : params.senha === "redefinida"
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
      {params.aviso === "id-ausente" ? (
        <div role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <p className="font-semibold">Identificador não recebido do aplicativo</p>
          <p className="mt-1">O aplicativo não enviou seu ID de entregador. Seus pontos podem não aparecer corretamente. Entre em contato com a equipe responsável para verificar seu cadastro.</p>
        </div>
      ) : null}
      <LoginForm initialMessage={initialMessage} />
    </AuthShell>
  );
}
