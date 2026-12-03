import type { CourierStatus, Prisma } from "@prisma/client";
import Link from "next/link";
import { UserPlus } from "lucide-react";

import { CourierManager, type AdminCourier } from "@/components/admin/courier-manager";
import { PageHeader } from "@/components/ui/page-header";
import { buttonStyles } from "@/components/ui/button";
import { ELITE_SETTING_KEY, eliteCourierIdsFromSetting } from "@/features/imports/elite-shared";
import { ensureCurrentPeriod } from "@/features/points/period";
import { requirePageAdmin } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { periodLabel } from "@/lib/presentation";

export const metadata = { title: "Entregadores" };

const PAGE_SIZE = 20;
const statuses = new Set<CourierStatus>(["ACTIVE", "PENDING", "INACTIVE"]);

export default async function AdminCouriersPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; page?: string }> }) {
  await requirePageAdmin();
  const params = await searchParams;
  const query = params.q?.trim().slice(0, 120) ?? "";
  const status = statuses.has(params.status as CourierStatus) ? (params.status as CourierStatus) : "ALL";
  const requestedPage = Number(params.page ?? 1);
  const digits = query.replace(/\D/g, "");
  const where: Prisma.CourierWhereInput = {
    ...(status === "ALL" ? {} : { status }),
    ...(query
      ? {
          OR: [
            { name: { contains: query, mode: "insensitive" } },
            ...(digits ? ([{ cnpj: { contains: digits } }] as const) : []),
            { user: { is: { email: { contains: query, mode: "insensitive" } } } },
            { plaza: { contains: query, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [period, total, eliteSetting] = await Promise.all([
    ensureCurrentPeriod(),
    db.courier.count({ where }),
    db.systemSetting.findUnique({ where: { key: ELITE_SETTING_KEY }, select: { value: true } }),
  ]);
  const eliteIds = new Set(eliteCourierIdsFromSetting(eliteSetting?.value));
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Number.isInteger(requestedPage) ? Math.min(Math.max(requestedPage, 1), pageCount) : 1;
  const couriers = await db.courier.findMany({
    where,
    orderBy: { name: "asc" },
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      externalCourierId: true,
      name: true,
      cnpj: true,
      plaza: true,
      status: true,
      cnpjMatchStatus: true,
      lastImportedAt: true,
      user: { select: { email: true } },
      pointAccounts: {
        where: { period: { status: "OPEN", startsAt: { lte: new Date() }, endsAt: { gt: new Date() } } },
        select: { balancePoints: true, importedPoints: true, redeemedPoints: true },
      },
    },
  });
  const data: AdminCourier[] = couriers.map((courier) => ({
    id: courier.id,
    isElite: Boolean(courier.externalCourierId && eliteIds.has(courier.externalCourierId.toLowerCase())),
    name: courier.name,
    cnpj: courier.cnpj,
    plaza: courier.plaza,
    status: courier.status,
    cnpjMatchStatus: courier.cnpjMatchStatus,
    email: courier.user?.email ?? null,
    lastImportedAt: courier.lastImportedAt?.toISOString() ?? null,
    balance: courier.pointAccounts.reduce((sum, account) => sum + account.balancePoints, 0),
    importedPoints: courier.pointAccounts.reduce((sum, account) => sum + account.importedPoints, 0),
    redeemedPoints: courier.pointAccounts.reduce((sum, account) => sum + account.redeemedPoints, 0),
  }));

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={periodLabel(period)}
        title="Entregadores"
        description="Cadastros, saldos e ajustes de pontos."
        action={<Link href="/admin/entregadores/primeiros-acessos" className={buttonStyles({ variant: "secondary" })}><UserPlus className="size-4" aria-hidden="true" />Histórico de primeiros acessos</Link>}
      />
      <CourierManager couriers={data} total={total} page={page} query={query} status={status} />
    </div>
  );
}
