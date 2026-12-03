import type { Prisma } from "@prisma/client";
import { ArrowLeft, ArrowRight, Search, UserPlus } from "lucide-react";
import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { requirePageAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { formatCnpj } from "@/lib/presentation";

export const metadata = { title: "Histórico de primeiros acessos" };

const PAGE_SIZE = 20;
const REGISTRATION_ACTION = "auth.app_sso_provisioned";

function registrationDate(value: Date) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  }).format(value);
}

export default async function FirstAccessHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  await requirePageAdmin();
  const params = await searchParams;
  const query = params.q?.trim().slice(0, 120) ?? "";
  const digits = query.replace(/\D/g, "");
  const actorFilters: Prisma.UserWhereInput[] = query
    ? [
        { displayName: { contains: query, mode: "insensitive" } },
        { email: { contains: query, mode: "insensitive" } },
        { courier: { is: { name: { contains: query, mode: "insensitive" } } } },
        { courier: { is: { plaza: { contains: query, mode: "insensitive" } } } },
        ...(digits ? [{ courier: { is: { cnpj: { contains: digits } } } }] : []),
      ]
    : [];
  const where: Prisma.AuditLogWhereInput = {
    action: REGISTRATION_ACTION,
    entityType: "User",
    ...(query ? { actor: { is: { OR: actorFilters } } } : {}),
  };

  const total = await db.auditLog.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const requestedPage = Number(params.page ?? 1);
  const page = Number.isInteger(requestedPage) ? Math.min(Math.max(requestedPage, 1), pageCount) : 1;
  const registrations = await db.auditLog.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      createdAt: true,
      actor: {
        select: {
          displayName: true,
          email: true,
          active: true,
          courier: {
            select: { name: true, plaza: true, cnpj: true },
          },
        },
      },
    },
  });

  function pageHref(targetPage: number) {
    const search = new URLSearchParams();
    if (query) search.set("q", query);
    if (targetPage > 1) search.set("page", String(targetPage));
    const suffix = search.toString();
    return `/admin/entregadores/primeiros-acessos${suffix ? `?${suffix}` : ""}`;
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Base de entregadores"
        title="Histórico de primeiros acessos"
        description="Acompanhe os entregadores cujo cadastro foi criado automaticamente quando entraram pela primeira vez pelo aplicativo EntreGô."
        action={
          <Link href="/admin/entregadores" className={buttonStyles({ variant: "secondary" })}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            Voltar aos entregadores
          </Link>
        }
      />

      <section className="space-y-5" aria-labelledby="first-access-list-title">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-sm font-bold text-[var(--brand-blue)]">Cadastros automáticos registrados</p>
            <h2 id="first-access-list-title" className="mt-1 text-xl font-extrabold text-[var(--brand-navy)]">
              {total.toLocaleString("pt-BR")} {total === 1 ? "primeiro acesso" : "primeiros acessos"}
            </h2>
          </div>
          <form method="get" className="flex w-full gap-2 sm:max-w-lg">
            <label className="relative block min-w-0 flex-1">
              <span className="sr-only">Buscar por nome, CNPJ, região ou e-mail</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                name="q"
                className="h-10 w-full rounded-xl border border-slate-200/90 bg-white px-3 pl-10 text-sm text-[var(--brand-navy)] outline-none placeholder:text-slate-400 focus:border-[var(--brand-blue)] focus:ring-2 focus:ring-blue-500/15"
                defaultValue={query}
                placeholder="Nome, CNPJ, região ou e-mail"
              />
            </label>
            <button type="submit" className={buttonStyles({ variant: "secondary" })}>Buscar</button>
          </form>
        </div>

        {registrations.length ? (
          <div className="space-y-3">
            {registrations.map((registration) => {
              const user = registration.actor;
              const courier = user?.courier;
              const name = user?.displayName || courier?.name || "Conta de entregador";
              const isInternalIdentity = user?.email.endsWith("@interno.entrego.local");

              return (
                <article key={registration.id} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex min-w-0 gap-3.5">
                      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700" aria-hidden="true">
                        <UserPlus className="size-5" />
                      </span>
                      <div className="min-w-0">
                        <h3 className="break-words font-bold text-[var(--brand-navy)]">{name}</h3>
                        <p className="mt-1 break-all text-sm text-slate-600">
                          {isInternalIdentity ? "Identificado pelo aplicativo EntreGô" : user?.email || "Conta removida"}
                        </p>
                        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs font-medium text-slate-500">
                          {courier?.plaza ? <span>Região: {courier.plaza}</span> : null}
                          {courier?.cnpj ? <span>CNPJ: {formatCnpj(courier.cnpj)}</span> : null}
                          {user ? <span>{user.active ? "Acesso ativo" : "Acesso desativado"}</span> : null}
                        </div>
                      </div>
                    </div>
                    <div className="shrink-0 sm:text-right">
                      <span className="inline-flex rounded-full bg-blue-50 px-2.5 py-1 text-xs font-bold text-[var(--brand-blue-dark)]">
                        Cadastro automático
                      </span>
                      <p className="mt-2 text-xs font-medium text-slate-500">{registrationDate(registration.createdAt)}</p>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={<UserPlus className="size-5" />}
            title={query ? "Nenhum primeiro acesso encontrado" : "Ainda não há cadastros automáticos registrados"}
            description={query
              ? "Tente buscar por outro nome, CNPJ, região ou e-mail."
              : "Quando um entregador entrar pela primeira vez pelo aplicativo EntreGô e a lojinha criar o cadastro, ele aparecerá aqui."}
            action={query ? <Link href={pageHref(1)} className={buttonStyles({ variant: "secondary" })}>Limpar busca</Link> : undefined}
          />
        )}

        {pageCount > 1 ? (
          <nav className="flex items-center justify-between gap-3" aria-label="Paginação do histórico">
            {page > 1 ? (
              <Link href={pageHref(page - 1)} className={buttonStyles({ variant: "secondary", size: "sm" })}>
                <ArrowLeft className="size-4" aria-hidden="true" />Anterior
              </Link>
            ) : <span />}
            <span className="text-sm font-medium text-slate-500">Página {page} de {pageCount}</span>
            {page < pageCount ? (
              <Link href={pageHref(page + 1)} className={buttonStyles({ variant: "secondary", size: "sm" })}>
                Próxima<ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            ) : <span />}
          </nav>
        ) : null}
      </section>
    </div>
  );
}
