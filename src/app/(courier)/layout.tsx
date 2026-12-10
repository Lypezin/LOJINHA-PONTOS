import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { SessionKeeper } from "@/components/auth/session-keeper";
import { CourierShell } from "@/components/protected/courier-shell";
import { getCurrentAccount } from "@/features/points/period";
import { requirePageUser } from "@/lib/auth/session";
import { APP_SSO_MISSING_ID_COOKIE } from "@/lib/auth/app-sso-warning";

export default async function CourierLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser("/login?acesso=entregador");
  if (user.role === "ADMIN") redirect("/admin");
  if (!user.courierId || !user.courier) redirect("/login?erro=vinculo");
  const { account } = await getCurrentAccount(user.courierId);
  const missingId = (await cookies()).get(APP_SSO_MISSING_ID_COOKIE)?.value === "1";

  return (
    <CourierShell
      name={user.displayName || user.courier.name}
      balance={account?.balancePoints ?? 0}
      avatarVersion={user.avatarUpdatedAt?.getTime() ?? null}
    >
      <SessionKeeper />
      {missingId ? (
        <div role="status" className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          <p className="font-semibold">Identificador não recebido do aplicativo</p>
          <p className="mt-1">O aplicativo não enviou seu ID de entregador. Seus pontos podem não aparecer corretamente. Entre em contato com a equipe responsável para verificar seu cadastro.</p>
        </div>
      ) : null}
      {children}
    </CourierShell>
  );
}
