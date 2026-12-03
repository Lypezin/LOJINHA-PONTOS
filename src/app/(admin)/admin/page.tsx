import Link from "next/link";
import { Prisma } from "@prisma/client";
import {
  ArrowRight,
  Boxes,
  FileSpreadsheet,
  PackageCheck,
  ShoppingBag,
  UserRoundSearch,
  UsersRound,
  WalletCards,
} from "lucide-react";
import { buttonStyles } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { ensureCurrentPeriod } from "@/features/points/period";
import { requirePageAdmin } from "@/lib/auth/session";
import { db, retryDatabaseRead } from "@/lib/db";
import { formatDateTime, formatPoints } from "@/lib/format";
import { periodLabel, redemptionLabels, redemptionTone } from "@/lib/presentation";

export const metadata = { title: "Administração" };

type DashboardMetrics = {
  courierCount: number;
  productCount: number;
  pendingRedemptions: number;
  unresolvedMatches: number;
  balancePoints: number;
  importedPoints: number;
  redeemedPoints: number;
};

export default async function AdminDashboardPage() {
  await requirePageAdmin();
  const period = await ensureCurrentPeriod();
  const [metricsRows, recentRedemptions, latestImport, lowStock] = await Promise.all([
    retryDatabaseRead(() =>
      db.$queryRaw<DashboardMetrics[]>(Prisma.sql`
      SELECT
        (SELECT COUNT(*)::int FROM "Courier" WHERE "status" = 'ACTIVE'::"CourierStatus") AS "courierCount",
        (SELECT COUNT(*)::int FROM "Product" WHERE "status" = 'ACTIVE'::"ProductStatus") AS "productCount",
        (SELECT COUNT(*)::int FROM "Redemption" WHERE "status" IN ('REQUESTED', 'APPROVED', 'PREPARING', 'READY')) AS "pendingRedemptions",
        (SELECT COUNT(*)::int FROM "Courier" WHERE "cnpj" IS NULL AND "status" <> 'INACTIVE'::"CourierStatus") AS "unresolvedMatches",
        COALESCE(SUM("balancePoints"), 0)::double precision AS "balancePoints",
        COALESCE(SUM("importedPoints"), 0)::double precision AS "importedPoints",
        COALESCE(SUM("redeemedPoints"), 0)::double precision AS "redeemedPoints"
      FROM "PointAccount" AS account
      JOIN "MonthlyPeriod" AS activePeriod ON activePeriod."id" = account."periodId"
      WHERE activePeriod."status" = 'OPEN'::"PeriodStatus"
        AND activePeriod."startsAt" <= NOW()
        AND activePeriod."endsAt" > NOW()
    `),
    ),
    db.redemption.findMany({
      orderBy: { requestedAt: "desc" },
      take: 6,
      select: {
        id: true,
        code: true,
        productNameSnapshot: true,
        pointsSpent: true,
        status: true,
        requestedAt: true,
        courier: { select: { name: true } },
      },
    }),
    db.importBatch.findFirst({
      orderBy: { createdAt: "desc" },
      select: { id: true, filename: true, status: true, courierCount: true, totalPoints: true, createdAt: true },
    }),
    db.product.findMany({
      where: { status: "ACTIVE", stockQuantity: { lte: 5 } },
      orderBy: { stockQuantity: "asc" },
      take: 5,
      select: { id: true, name: true, stockQuantity: true },
    }),
  ]);

  const metrics = metricsRows[0] ?? {
    courierCount: 0,
    productCount: 0,
    pendingRedemptions: 0,
    unresolvedMatches: 0,
    balancePoints: 0,
    importedPoints: 0,
    redeemedPoints: 0,
  };
  const { courierCount, productCount, pendingRedemptions, unresolvedMatches } = metrics;

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={periodLabel(period)}
        title="Visão geral da lojinha"
        action={
          <Link href="/admin/importacoes" className={buttonStyles()}>
            <FileSpreadsheet className="size-4" aria-hidden="true" />
            Importar planilha
          </Link>
        }
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Indicadores principais">
        <StatCard
          label="Saldo em circulação"
          value={`${formatPoints(metrics.balancePoints)} pts`}
          helper={`${formatPoints(metrics.importedPoints)} pts creditados no ciclo`}
          icon={WalletCards}
        />
        <StatCard
          label="Resgates em andamento"
          value={formatPoints(pendingRedemptions)}
          helper={`${formatPoints(metrics.redeemedPoints)} pts já utilizados`}
          icon={PackageCheck}
        />
        <StatCard
          label="Entregadores ativos"
          value={formatPoints(courierCount)}
          helper="Cadastros liberados na operação"
          icon={UsersRound}
        />
        <StatCard
          label="Produtos ativos"
          value={formatPoints(productCount)}
          helper={`${lowStock.length} item(ns) com estoque baixo`}
          icon={Boxes}
        />
      </section>

      <nav className="flex flex-wrap items-center gap-x-7 gap-y-2 border-y border-slate-200 py-2" aria-label="Acessos rápidos">
        <Link href="/admin/resgates" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-[var(--brand-navy)] transition-colors hover:bg-white hover:text-[var(--brand-blue)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40">
          <ShoppingBag className="size-4 text-slate-500" aria-hidden="true" />
          Resgates
          <span className="font-normal text-slate-500">{pendingRedemptions} pendentes</span>
        </Link>
        <Link href="/admin/conciliacao" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-[var(--brand-navy)] transition-colors hover:bg-white hover:text-[var(--brand-blue)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40">
          <UserRoundSearch className="size-4 text-slate-500" aria-hidden="true" />
          Conciliação
          <span className="font-normal text-slate-500">{unresolvedMatches} para revisar</span>
        </Link>
        <Link href="/admin/produtos" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-[var(--brand-navy)] transition-colors hover:bg-white hover:text-[var(--brand-blue)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40">
          <Boxes className="size-4 text-slate-500" aria-hidden="true" />
          Produtos
          <span className="font-normal text-slate-500">{lowStock.length} com estoque baixo</span>
        </Link>
      </nav>

      <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
        <section aria-labelledby="recent-title">
          <div className="flex items-center justify-between gap-3">
            <h2 id="recent-title" className="font-display text-lg font-bold text-[var(--brand-navy)]">
              Resgates recentes
            </h2>
            <Link href="/admin/resgates" className="text-xs font-semibold text-[var(--brand-blue)] hover:underline">
              Ver todos
            </Link>
          </div>
          {recentRedemptions.length ? (
            <div className="mt-3.5 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
              <div className="divide-y divide-slate-200/70">
                {recentRedemptions.map((item) => (
                  <article
                    key={item.id}
                    className="flex flex-col gap-2.5 px-5 py-3.5 transition-colors hover:bg-slate-50/60 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--brand-navy)]">
                        {item.courier.name} • {item.productNameSnapshot}
                      </p>
                      <p className="mt-0.5 text-xs tabular-nums text-slate-500">
                        {item.code} • {formatDateTime(item.requestedAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <span className="text-sm font-semibold tabular-nums text-[var(--brand-navy)]">
                        {formatPoints(item.pointsSpent)} pts
                      </span>
                      <StatusBadge tone={redemptionTone[item.status]}>{redemptionLabels[item.status]}</StatusBadge>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-3.5">
              <EmptyState
                icon={<ShoppingBag className="size-5" />}
                title="Nenhum resgate registrado"
                description="Os pedidos feitos pelos entregadores aparecerão aqui."
                action={
                  <Link href="/admin/produtos" className={buttonStyles({ variant: "secondary", size: "sm" })}>
                    Revisar catálogo
                  </Link>
                }
              />
            </div>
          )}
        </section>

        <div className="space-y-5">
          <section
            className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
            aria-labelledby="import-title"
          >
            <h2 id="import-title" className="font-display text-base font-bold text-[var(--brand-navy)]">
              Importação mais recente
            </h2>
            {latestImport ? (
              <div className="mt-3.5">
                <p className="truncate text-sm font-semibold text-[var(--brand-navy)]">{latestImport.filename}</p>
                <p className="mt-0.5 text-xs tabular-nums text-slate-500">{formatDateTime(latestImport.createdAt)}</p>
                <dl className="mt-3.5 grid grid-cols-2 gap-4 border-t border-slate-200/70 pt-3.5">
                  <div>
                    <dt className="text-[11px] font-medium text-slate-500">Entregadores</dt>
                    <dd className="mt-0.5 font-bold tabular-nums text-[var(--brand-navy)]">
                      {formatPoints(latestImport.courierCount)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] font-medium text-slate-500">Pontos</dt>
                    <dd className="mt-0.5 font-bold tabular-nums text-[var(--brand-navy)]">
                      {formatPoints(latestImport.totalPoints)}
                    </dd>
                  </div>
                </dl>
              </div>
            ) : (
              <p className="mt-2.5 text-xs leading-relaxed text-slate-500">Nenhuma planilha foi importada ainda.</p>
            )}
            <Link
              href="/admin/importacoes"
              className="mt-4 inline-flex items-center text-xs font-semibold text-[var(--brand-blue)] hover:underline"
            >
              Abrir importações
              <ArrowRight className="ml-1.5 size-3.5" aria-hidden="true" />
            </Link>
          </section>

          <section
            className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
            aria-labelledby="stock-title"
          >
            <h2 id="stock-title" className="font-display text-base font-bold text-[var(--brand-navy)]">
              Estoque baixo
            </h2>
            {lowStock.length ? (
              <ul className="mt-3 divide-y divide-slate-200/70">
                {lowStock.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-4 py-2.5 text-xs">
                    <span className="truncate font-semibold text-[var(--brand-navy)]">{item.name}</span>
                    <span className="shrink-0 font-bold tabular-nums text-amber-700">{item.stockQuantity} un.</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2.5 text-xs text-slate-500">Nenhum item ativo precisa de reposição.</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
