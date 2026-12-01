import { CircleAlert, MapPin, UsersRound } from "lucide-react";
import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { requirePageAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";

export const metadata = { title: "Conciliação" };

export default async function AdminReconciliationPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  await requirePageAdmin();
  const params = await searchParams;
  const requestedPage = Number(params.page ?? 1);
  const [pendingTotal, matchedTotal] = await Promise.all([
    db.courier.count({ where: { cnpj: null, status: { not: "INACTIVE" } } }),
    db.courier.count({ where: { cnpj: { not: null }, status: { not: "INACTIVE" } } }),
  ]);

  const pageCount = Math.max(1, Math.ceil(pendingTotal / 30));
  const page = Number.isInteger(requestedPage) ? Math.min(Math.max(requestedPage, 1), pageCount) : 1;
  const couriers = await db.courier.findMany({
    where: { cnpj: null, status: { not: "INACTIVE" } },
    orderBy: { name: "asc" },
    skip: (page - 1) * 30,
    take: 30,
    select: { id: true, name: true, externalCourierId: true, plaza: true },
  });
  const content = couriers.length ? (
    <div className="space-y-5">
      <div className="grid gap-4 xl:grid-cols-2">
        {couriers.map((courier) => (
          <article key={courier.id} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                <CircleAlert className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-balance font-extrabold text-[var(--brand-navy)]">{courier.name}</h2>
                <p className="mt-1 truncate text-xs tabular-nums text-slate-500">{courier.externalCourierId}</p>
                {courier.plaza ? (
                  <span className="mt-2 inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                    <MapPin className="size-3 text-slate-500" />
                    {courier.plaza}
                  </span>
                ) : null}
              </div>
            </div>
            <div className="mt-5 flex justify-end">
              <Link className={buttonStyles({ size: "sm" })} href={`/admin/entregadores?q=${encodeURIComponent(courier.name)}`}>
                Ver entregador
              </Link>
            </div>
          </article>
        ))}
      </div>
      {pendingTotal > 30 ? (
        <nav className="flex justify-end gap-2">
          {page > 1 ? (
            <Link className={buttonStyles({ variant: "secondary", size: "sm" })} href={`/admin/conciliacao?page=${page - 1}`}>
              Anterior
            </Link>
          ) : null}
          {page < pageCount ? (
            <Link className={buttonStyles({ variant: "secondary", size: "sm" })} href={`/admin/conciliacao?page=${page + 1}`}>
              Próxima
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  ) : (
    <EmptyState
      icon={<UsersRound className="size-6" />}
      title="Todos os entregadores estão conciliados"
      description="Nenhum entregador ativo está sem CNPJ."
    />
  );

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Nomes e CNPJ"
        title="Conciliação"
        description={`${matchedTotal.toLocaleString("pt-BR")} entregadores com CNPJ. Consulte as pendências e ajuste os cadastros quando necessário.`}
      />
      <h2 className="text-lg font-bold text-[var(--brand-navy)]">Pendências ({pendingTotal.toLocaleString("pt-BR")})</h2>
      {content}
    </div>
  );
}
