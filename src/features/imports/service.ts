import {
  ImportStatus,
  MatchStatus,
  PeriodStatus,
  PointEntryType,
  Prisma,
} from "@prisma/client";
import { createHash } from "node:crypto";

import type {
  CnpjMatch,
  CourierAggregate,
  ImportIssue,
  ImportPreviewResponse,
  ParsedImportWorkbook,
} from "@/features/imports/types";
import { MAX_DATABASE_INT } from "@/features/imports/normalization";
import { ELITE_SETTING_KEY, normalizeEliteCourierIds } from "@/features/imports/elite-shared";
import { getCnpjMatchCounts } from "@/features/imports/workbook";
import { ensureCurrentPeriod } from "@/features/points/period";
import { pointsCycleDefinitionForDate } from "@/features/points/cycle";
import { db } from "@/lib/db";
import { DomainError } from "@/lib/domain-error";

interface CommitImportOptions {
  parsed: ParsedImportWorkbook;
  adminUserId: string;
  expectedPreviewHash?: string;
}

export interface CommitImportResult {
  batchId: string;
  status: ImportStatus;
  duplicate: boolean;
  periodKey: string;
  rows: number;
  couriers: number;
  totalPoints: number;
  warningCount: number;
}

function issueCount(issues: ImportIssue[], severity: ImportIssue["severity"]): number {
  return issues
    .filter((issue) => issue.severity === severity)
    .reduce((total, issue) => total + (issue.count ?? 1), 0);
}

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function desiredMatch(match: CnpjMatch | undefined) {
  if (match?.kind === "EXACT" && match.cnpj) {
    return {
      cnpj: match.cnpj,
      sourceCnpjName: match.sourceName,
      cnpjMatchStatus: MatchStatus.AUTO_MATCHED,
      cnpjMatchScore: 1,
    };
  }
  if (match?.kind === "FUZZY" || match?.kind === "AMBIGUOUS") {
    return {
      cnpj: null,
      sourceCnpjName: null,
      cnpjMatchStatus: MatchStatus.AMBIGUOUS,
      cnpjMatchScore: match.score,
    };
  }
  return {
    cnpj: null,
    sourceCnpjName: null,
    cnpjMatchStatus: MatchStatus.NOT_FOUND,
    cnpjMatchScore: match?.score ?? null,
  };
}

function importDates(parsed: ParsedImportWorkbook) {
  return [...new Set(parsed.aggregates.flatMap((item) => item.dailyPoints.map((day) => day.date)))].sort();
}

function eliteIdsFromSetting(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return normalizeEliteCourierIds((value as Record<string, unknown>).ids);
}

function importPreviewHash(parsed: ParsedImportWorkbook, eliteIds: string[]) {
  return createHash("sha256")
    .update(JSON.stringify([
      parsed.fileHash,
      parsed.pointsColumn.header,
      parsed.selectedPeriodKey,
      [...eliteIds].sort(),
    ]))
    .digest("hex");
}

function scoreAggregates(aggregates: CourierAggregate[], eliteIds: string[]) {
  const eliteIdSet = new Set(eliteIds);
  let matchedCouriers = 0;
  let totalPoints = 0;
  let valid = true;
  const scoredAggregates = aggregates.map((aggregate) => {
    const isElite = eliteIdSet.has(aggregate.externalCourierId.toLowerCase());
    const multiplier = isElite ? 1.5 : 1;
    if (isElite) matchedCouriers += 1;
    const points = aggregate.points * multiplier;
    if (!Number.isSafeInteger(points * 2) || points < 0 || points > MAX_DATABASE_INT) valid = false;
    totalPoints += points;
    return {
      ...aggregate,
      points,
      sourcePoints: aggregate.points,
      sourceDailyPoints: aggregate.dailyPoints,
      eliteMultiplier: multiplier,
      dailyPoints: aggregate.dailyPoints.map((day) => ({ ...day, points: day.points * multiplier })),
    };
  });
  if (!Number.isSafeInteger(totalPoints * 2) || totalPoints > MAX_DATABASE_INT) valid = false;
  return { aggregates: scoredAggregates, totalPoints, matchedCouriers, valid };
}

async function loadEliteIds(client: typeof db | Prisma.TransactionClient) {
  const setting = await client.systemSetting.findUnique({
    where: { key: ELITE_SETTING_KEY },
    select: { value: true },
  });
  return eliteIdsFromSetting(setting?.value);
}

function scaleDailyPoints(value: unknown, multiplier: number) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const daily = item as Record<string, unknown>;
    return typeof daily.points === "number"
      ? { ...daily, points: daily.points * multiplier }
      : item;
  });
}

async function dateConflicts(client: Prisma.TransactionClient, parsed: ParsedImportWorkbook, now: Date) {
  const dates = importDates(parsed);
  const cycle = pointsCycleDefinitionForDate(now);
  const outside = dates.filter((date) => {
    const instant = new Date(`${date}T12:00:00-03:00`);
    return instant < cycle.startsAt || instant >= cycle.endsAt;
  });
  const issues: ImportIssue[] = [];
  if (outside.length) issues.push({ code: "DATE_OUTSIDE_CYCLE", severity: "error", message: `Datas fora do ciclo atual: ${outside.join(", ")}.` });
  if (!dates.length) return issues;
  const overlaps = await client.$queryRaw<Array<{ date: string }>>(Prisma.sql`
    SELECT DISTINCT day->>'date' AS date
    FROM "ImportCourierSnapshot" snapshot
    JOIN "ImportBatch" batch ON batch.id = snapshot."batchId"
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(snapshot."dailyPoints") = 'array' THEN snapshot."dailyPoints" ELSE '[]'::jsonb END) day
    WHERE batch.status IN ('COMPLETED'::"ImportStatus", 'COMPLETED_WITH_WARNINGS'::"ImportStatus")
      AND day->>'date' IN (${Prisma.join(dates)})
    ORDER BY date
  `);
  if (overlaps.length) issues.push({ code: "DATES_ALREADY_IMPORTED", severity: "error", message: `Datas já importadas: ${overlaps.map((item) => item.date).join(", ")}.` });
  const unknown = await client.importBatch.findFirst({
    where: { competenceKey: { in: [...new Set(dates.map((date) => date.slice(0, 7)))] }, status: { in: [ImportStatus.COMPLETED, ImportStatus.COMPLETED_WITH_WARNINGS] }, snapshots: { some: { dailyPoints: { equals: Prisma.DbNull } } } },
    select: { id: true },
  });
  if (unknown) issues.push({ code: "HISTORICAL_DATES_UNKNOWN", severity: "error", message: "Uma importação anterior deste mês não tem datas detalhadas. Revise o histórico antes de importar para evitar pontos duplicados." });
  return issues;
}

export async function buildImportPreview(
  parsed: ParsedImportWorkbook,
): Promise<ImportPreviewResponse> {
  let duplicateBatchId: string | null = null;
  const eliteIds = await loadEliteIds(db);
  const scoring = scoreAggregates(parsed.aggregates, eliteIds);
  const previewIssues = [...parsed.issues, ...await dateConflicts(db, parsed, new Date())];
  if (!scoring.valid) {
    previewIssues.push({
      code: "UNSAFE_ELITE_POINTS_TOTAL",
      severity: "error",
      message: "A pontuação com o bônus Elite excede o limite seguro.",
    });
  }
  if (parsed.selectedPeriodKey) {
    const existing = await db.importBatch.findUnique({
      where: {
        fileHash_competenceKey_pointsColumn: {
          fileHash: parsed.fileHash,
          competenceKey: parsed.selectedPeriodKey,
          pointsColumn: parsed.pointsColumn.header,
        },
      },
      select: { id: true },
    });
    duplicateBatchId = existing?.id ?? null;
  }

  const matches = getCnpjMatchCounts(parsed);
  return {
    filename: parsed.filename,
    fileHash: parsed.fileHash,
    previewHash: importPreviewHash(parsed, eliteIds),
    sheets: {
      data: parsed.dataSheet,
      cnpj: parsed.cnpjSheet,
      dataHeaderRow: parsed.dataHeaderRow,
      cnpjHeaderRow: parsed.cnpjHeaderRow,
    },
    columns: parsed.columns,
    selection: {
      pointsColumn: parsed.pointsColumn.header,
      pointsColumnIndex: parsed.pointsColumn.index,
      pointsColumnPosition: parsed.pointsColumn.position,
      pointsColumnLetter: parsed.pointsColumn.letter,
      periodKey: parsed.selectedPeriodKey,
      detectedPeriodKeys: parsed.detectedPeriodKeys,
      dates: importDates(parsed),
    },
    summary: {
      rows: parsed.rowCount,
      couriers: parsed.aggregates.length,
      totalPoints: scoring.totalPoints,
      cnpjRegistryEntries: parsed.cnpjEntries.length,
      cnpjMatches: matches,
      errors: issueCount(previewIssues, "error"),
      warnings: issueCount(previewIssues, "warning"),
    },
    elite: {
      configuredIds: eliteIds.length,
      matchedCouriers: scoring.matchedCouriers,
    },
    issues: previewIssues,
    canCommit: parsed.canCommit && !duplicateBatchId && !previewIssues.some((issue) => issue.severity === "error"),
    duplicate: Boolean(duplicateBatchId),
    duplicateBatchId,
  };
}

interface ExistingCourier {
  id: string;
  externalCourierId: string | null;
  cnpj: string | null;
  sourceCnpjName: string | null;
  cnpjMatchStatus: MatchStatus;
  cnpjMatchScore: number | null;
}

function courierCreateData(
  aggregate: CourierAggregate,
  parsed: ParsedImportWorkbook,
  importedAt: Date,
) {
  const match = desiredMatch(parsed.cnpjMatches.get(aggregate.externalCourierId));
  return {
    externalCourierId: aggregate.externalCourierId,
    name: aggregate.name,
    normalizedName: aggregate.normalizedName,
    plaza: aggregate.plaza,
    subPlaza: aggregate.subPlaza,
    tag: aggregate.tag,
    source: aggregate.source,
    lastImportedAt: importedAt,
    ...match,
  };
}

async function bulkUpdateCouriers(
  tx: Prisma.TransactionClient,
  parsed: ParsedImportWorkbook,
  existingByExternalId: Map<string, ExistingCourier>,
  importedAt: Date,
) {
  const values = parsed.aggregates.flatMap((aggregate) => {
    const existing = existingByExternalId.get(aggregate.externalCourierId);
    if (!existing) return [];
    const automatedMatch = desiredMatch(parsed.cnpjMatches.get(aggregate.externalCourierId));
    const match =
      existing.cnpj !== null || existing.cnpjMatchStatus === MatchStatus.MANUAL_MATCHED
        ? {
            cnpj: existing.cnpj,
            sourceCnpjName: existing.sourceCnpjName,
            cnpjMatchStatus: existing.cnpjMatchStatus,
            cnpjMatchScore: existing.cnpjMatchScore,
          }
        : automatedMatch;
    return [
      Prisma.sql`(
        ${existing.id}, ${aggregate.name}, ${aggregate.normalizedName},
        ${aggregate.plaza}, ${aggregate.subPlaza}, ${aggregate.tag}, ${aggregate.source},
        ${match.cnpj}, ${match.sourceCnpjName}, ${match.cnpjMatchStatus},
        ${match.cnpjMatchScore}
      )`,
    ];
  });

  if (!values.length) return;
  const CHUNK_SIZE = 1000;
  for (let i = 0; i < values.length; i += CHUNK_SIZE) {
    const chunk = values.slice(i, i + CHUNK_SIZE);
    await tx.$executeRaw(Prisma.sql`
      UPDATE "Courier" AS courier
      SET
        "name" = incoming."name"::text,
        "normalizedName" = incoming."normalizedName"::text,
        "plaza" = incoming."plaza"::text,
        "subPlaza" = incoming."subPlaza"::text,
        "tag" = incoming."tag"::text,
        "source" = incoming."source"::text,
        "cnpj" = CASE
          WHEN courier."cnpj" IS NOT NULL OR courier."cnpjMatchStatus" = 'MANUAL_MATCHED'::"MatchStatus"
            THEN courier."cnpj"
          ELSE incoming."cnpj"::text
        END,
        "sourceCnpjName" = CASE
          WHEN courier."cnpj" IS NOT NULL OR courier."cnpjMatchStatus" = 'MANUAL_MATCHED'::"MatchStatus"
            THEN courier."sourceCnpjName"
          ELSE incoming."sourceCnpjName"::text
        END,
        "cnpjMatchStatus" = CASE
          WHEN courier."cnpj" IS NOT NULL OR courier."cnpjMatchStatus" = 'MANUAL_MATCHED'::"MatchStatus"
            THEN courier."cnpjMatchStatus"
          ELSE incoming."cnpjMatchStatus"::text::"MatchStatus"
        END,
        "cnpjMatchScore" = CASE
          WHEN courier."cnpj" IS NOT NULL OR courier."cnpjMatchStatus" = 'MANUAL_MATCHED'::"MatchStatus"
            THEN courier."cnpjMatchScore"
          ELSE incoming."cnpjMatchScore"::double precision
        END,
        "lastImportedAt" = ${importedAt},
        "updatedAt" = ${importedAt}
      FROM (VALUES ${Prisma.join(chunk)}) AS incoming(
        "id", "name", "normalizedName", "plaza", "subPlaza", "tag", "source",
        "cnpj", "sourceCnpjName", "cnpjMatchStatus", "cnpjMatchScore"
      )
      WHERE courier."id" = incoming."id"::text
    `);
  }
}

async function updateRegistryMatches(
  tx: Prisma.TransactionClient,
  parsed: ParsedImportWorkbook,
  courierIdByExternalId: Map<string, string>,
) {
  const exactValues: Prisma.Sql[] = [];
  const pendingValues = new Map<string, number | null>();

  for (const [externalCourierId, match] of parsed.cnpjMatches) {
    const courierId = courierIdByExternalId.get(externalCourierId);
    if (!courierId) continue;
    if (match.kind === "EXACT" && match.cnpj) {
      for (const sourceKey of match.sourceKeys) {
        exactValues.push(Prisma.sql`(${sourceKey}, ${courierId}, ${match.score})`);
      }
    } else if (match.kind === "FUZZY" || match.kind === "AMBIGUOUS") {
      for (const sourceKey of match.sourceKeys) pendingValues.set(sourceKey, match.score);
    }
  }

  if (pendingValues.size) {
    const values = [...pendingValues].map(
      ([sourceKey, score]) => Prisma.sql`(${sourceKey}, ${score})`,
    );
    const CHUNK_SIZE = 1000;
    for (let i = 0; i < values.length; i += CHUNK_SIZE) {
      const chunk = values.slice(i, i + CHUNK_SIZE);
      await tx.$executeRaw(Prisma.sql`
        UPDATE "CnpjRegistryEntry" AS entry
        SET
          "courierId" = NULL,
          "matchStatus" = 'AMBIGUOUS'::"MatchStatus",
          "matchScore" = incoming."score"::double precision,
          "updatedAt" = NOW()
        FROM (VALUES ${Prisma.join(chunk)}) AS incoming("sourceKey", "score")
        WHERE entry."sourceKey" = incoming."sourceKey"::text
          AND entry."matchStatus" <> 'MANUAL_MATCHED'::"MatchStatus"
      `);
    }
  }

  if (exactValues.length) {
    const CHUNK_SIZE = 1000;
    for (let i = 0; i < exactValues.length; i += CHUNK_SIZE) {
      const chunk = exactValues.slice(i, i + CHUNK_SIZE);
      await tx.$executeRaw(Prisma.sql`
        UPDATE "CnpjRegistryEntry" AS entry
        SET
          "courierId" = incoming."courierId"::text,
          "matchStatus" = 'AUTO_MATCHED'::"MatchStatus",
          "matchScore" = incoming."score"::double precision,
          "updatedAt" = NOW()
        FROM (VALUES ${Prisma.join(chunk)}) AS incoming("sourceKey", "courierId", "score")
        WHERE entry."sourceKey" = incoming."sourceKey"::text
          AND entry."matchStatus" <> 'MANUAL_MATCHED'::"MatchStatus"
      `);
    }
  }
}

export async function commitImport({
  parsed,
  adminUserId,
  expectedPreviewHash,
}: CommitImportOptions): Promise<CommitImportResult> {
  if (!parsed.canCommit || !parsed.selectedPeriodKey) {
    throw new DomainError(
      "A planilha contém erros de validação. Revise a prévia antes de importar.",
      "IMPORT_VALIDATION_FAILED",
      422,
    );
  }

  const competenceKey = parsed.selectedPeriodKey;
  const parsedWarningCount = issueCount(parsed.issues, "warning");
  const now = new Date();
  const definition = pointsCycleDefinitionForDate(now);
  if (definition.endsAt <= now) throw new DomainError("O ciclo atual já foi encerrado. Atualize a página e tente novamente.", "PERIOD_EXPIRED", 409);

  // Mantém contas mensais abertas na virada da regra dentro do ciclo inicial.
  await ensureCurrentPeriod(now);

  return db.$transaction(
    async (tx) => {
      // Todas as importações do ciclo compartilham contas; serializa seus ajustes.
      await tx.$queryRaw(Prisma.sql`
        SELECT pg_advisory_xact_lock(hashtext(${`lojinha-import:${definition.key}`}))::text
          AS "lock"
      `);

      await tx.$queryRaw(Prisma.sql`
        SELECT pg_advisory_xact_lock(hashtext(${`lojinha-setting:${ELITE_SETTING_KEY}`}))::text
      `);
      const eliteSettings = await tx.$queryRaw<Array<{ value: unknown }>>(Prisma.sql`
        SELECT "value" FROM "SystemSetting"
        WHERE "key" = ${ELITE_SETTING_KEY}
      `);
      const eliteIds = eliteIdsFromSetting(eliteSettings[0]?.value);
      if (expectedPreviewHash && expectedPreviewHash !== importPreviewHash(parsed, eliteIds)) {
        throw new DomainError(
          "A lista Elite mudou desde a prévia. Gere uma nova prévia.",
          "PREVIEW_MISMATCH",
          409,
        );
      }
      const scoring = scoreAggregates(parsed.aggregates, eliteIds);
      if (!scoring.valid) {
        throw new DomainError(
          "A pontuação com o bônus Elite excede o limite seguro.",
          "UNSAFE_ELITE_POINTS_TOTAL",
          422,
        );
      }

      const cyclePeriod = await tx.monthlyPeriod.upsert({
        where: { key: definition.key },
        update: {},
        create: definition,
      });
      await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "MonthlyPeriod" WHERE "id" = ${cyclePeriod.id} FOR UPDATE
      `);
      const lockedCycle = await tx.monthlyPeriod.findUniqueOrThrow({
        where: { id: cyclePeriod.id },
        select: { status: true, startsAt: true, endsAt: true },
      });
      const transactionNow = new Date();
      if (
        lockedCycle.status === PeriodStatus.CLOSED ||
        lockedCycle.startsAt > transactionNow ||
        lockedCycle.endsAt <= transactionNow
      ) {
        throw new DomainError(
          "O ciclo atual já foi encerrado e não aceita novas importações.",
          "PERIOD_CLOSED",
          409,
        );
      }

      const uniqueImport = {
        fileHash: parsed.fileHash,
        competenceKey,
        pointsColumn: parsed.pointsColumn.header,
      };
      const duplicate = await tx.importBatch.findUnique({
        where: { fileHash_competenceKey_pointsColumn: uniqueImport },
      });
      if (duplicate) {
        throw new DomainError("Esta planilha já foi importada. Nenhum ponto foi alterado.", "IMPORT_ALREADY_EXISTS", 409);
      }

      const conflicts = await dateConflicts(tx, parsed, transactionNow);
      if (conflicts.length) throw new DomainError(conflicts.map((issue) => issue.message).join(" "), "IMPORT_DATE_CONFLICT", 409);
      const period = cyclePeriod;

      const batch = await tx.importBatch.create({
        data: {
          filename: parsed.filename,
          ...uniqueImport,
          periodId: period.id,
          dataSheet: parsed.dataSheet,
          cnpjSheet: parsed.cnpjSheet,
          pointsColumnIndex: parsed.pointsColumn.position,
          status: ImportStatus.PROCESSING,
          rowCount: parsed.rowCount,
          courierCount: parsed.aggregates.length,
          totalPoints: scoring.totalPoints,
          warningCount: parsedWarningCount,
          warnings: jsonValue(parsed.issues),
          createdById: adminUserId,
        },
      });

      if (parsed.cnpjEntries.length) {
        const entries = parsed.cnpjEntries.map((entry) => ({
          sourceName: entry.sourceName,
          normalizedName: entry.normalizedName,
          cnpj: entry.cnpj,
          sourceRow: entry.sourceRow,
          sourceKey: entry.sourceKey,
        }));
        const CHUNK_SIZE = 1000;
        for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
          await tx.cnpjRegistryEntry.createMany({
            data: entries.slice(i, i + CHUNK_SIZE),
            skipDuplicates: true,
          });
        }
      }
      const manualRegistryEntries = parsed.cnpjEntries.length
        ? await tx.cnpjRegistryEntry.findMany({
            where: {
              sourceKey: { in: parsed.cnpjEntries.map((entry) => entry.sourceKey) },
              matchStatus: MatchStatus.MANUAL_MATCHED,
            },
            select: {
              sourceKey: true,
              courier: { select: { externalCourierId: true } },
            },
          })
        : [];
      const manualTargetBySourceKey = new Map(
        manualRegistryEntries.map((entry) => [
          entry.sourceKey,
          entry.courier?.externalCourierId ?? null,
        ]),
      );
      let manualMatchConflictCount = 0;
      const effectiveMatches = new Map(parsed.cnpjMatches);
      for (const [externalCourierId, match] of effectiveMatches) {
        if (match.kind !== "EXACT") continue;
        const conflictsWithManualDecision = match.sourceKeys.some((sourceKey) => {
          if (!manualTargetBySourceKey.has(sourceKey)) return false;
          return manualTargetBySourceKey.get(sourceKey) !== externalCourierId;
        });
        if (!conflictsWithManualDecision) continue;
        manualMatchConflictCount += 1;
        effectiveMatches.set(externalCourierId, {
          ...match,
          kind: "AMBIGUOUS",
          cnpj: null,
          sourceName: null,
        });
      }
      const proposedCnpjs = [...effectiveMatches.values()].flatMap((match) =>
        match.kind === "EXACT" && match.cnpj ? [match.cnpj] : [],
      );
      const existingCnpjOwners = proposedCnpjs.length
        ? await tx.courier.findMany({
            where: { cnpj: { in: proposedCnpjs } },
            select: {
              id: true,
              cnpj: true,
              externalCourierId: true,
              sourceCnpjName: true,
              cnpjMatchStatus: true,
              cnpjMatchScore: true,
            },
          })
        : [];
      const ownerByCnpj = new Map(
        existingCnpjOwners.flatMap((owner) =>
          owner.cnpj ? [[owner.cnpj, owner.externalCourierId] as const] : [],
        ),
      );
      const ownerRecordByCnpj = new Map(
        existingCnpjOwners.flatMap((owner) =>
          owner.cnpj ? [[owner.cnpj, owner] as const] : [],
        ),
      );
      for (const [externalCourierId, match] of effectiveMatches) {
        if (match.kind !== "EXACT" || !match.cnpj) continue;
        const currentOwner = ownerByCnpj.get(match.cnpj);
        if (!currentOwner || currentOwner === externalCourierId) continue;
        manualMatchConflictCount += 1;
        effectiveMatches.set(externalCourierId, {
          ...match,
          kind: "AMBIGUOUS",
          cnpj: null,
          sourceName: null,
        });
      }
      const effectiveParsed: ParsedImportWorkbook = manualMatchConflictCount
        ? { ...parsed, cnpjMatches: effectiveMatches }
        : parsed;

      const externalIds = parsed.aggregates.map((aggregate) => aggregate.externalCourierId);
      const existingCouriers = await tx.courier.findMany({
        where: { externalCourierId: { in: externalIds } },
        select: {
          id: true,
          externalCourierId: true,
          cnpj: true,
          sourceCnpjName: true,
          cnpjMatchStatus: true,
          cnpjMatchScore: true,
        },
      });
      const existingByExternalId = new Map(
        existingCouriers.flatMap((courier) =>
          courier.externalCourierId ? [[courier.externalCourierId, courier] as const] : [],
        ),
      );

      // Vincula externalCourierId em entregadores pré-criados pelo app (sem externalCourierId ainda)
      const claimedOwnerIds = new Set<string>();
      for (const aggregate of scoring.aggregates) {
        if (existingByExternalId.has(aggregate.externalCourierId)) continue;
        const match = effectiveParsed.cnpjMatches.get(aggregate.externalCourierId);
        if (match?.kind !== "EXACT" || !match.cnpj) continue;
        const owner = ownerRecordByCnpj.get(match.cnpj);
        if (!owner || owner.externalCourierId !== null || claimedOwnerIds.has(owner.id)) continue;
        claimedOwnerIds.add(owner.id);
        await tx.courier.update({
          where: { id: owner.id },
          data: { externalCourierId: aggregate.externalCourierId },
        });
        existingByExternalId.set(aggregate.externalCourierId, {
          ...owner,
          externalCourierId: aggregate.externalCourierId,
        });
      }

      const newCouriers = parsed.aggregates.filter(
        (aggregate) => !existingByExternalId.has(aggregate.externalCourierId),
      );
      if (newCouriers.length) {
        const data = newCouriers.map((aggregate) =>
          courierCreateData(aggregate, effectiveParsed, now),
        );
        const CHUNK_SIZE = 1000;
        for (let i = 0; i < data.length; i += CHUNK_SIZE) {
          await tx.courier.createMany({
            data: data.slice(i, i + CHUNK_SIZE),
            skipDuplicates: true,
          });
        }
      }
      await bulkUpdateCouriers(tx, effectiveParsed, existingByExternalId, now);

      const couriers = await tx.courier.findMany({
        where: { externalCourierId: { in: externalIds } },
        select: { id: true, externalCourierId: true },
      });
      const courierIdByExternalId = new Map(
        couriers.flatMap((courier) =>
          courier.externalCourierId ? [[courier.externalCourierId, courier.id] as const] : [],
        ),
      );
      if (courierIdByExternalId.size !== parsed.aggregates.length) {
        throw new DomainError(
          "Não foi possível criar todos os entregadores da importação.",
          "COURIER_IMPORT_CONFLICT",
          409,
        );
      }

      await tx.cnpjRegistryEntry.updateMany({
        where: {
          courierId: { in: [...courierIdByExternalId.values()] },
          matchStatus: MatchStatus.AUTO_MATCHED,
        },
        data: {
          courierId: null,
          matchStatus: MatchStatus.PENDING,
          matchScore: null,
        },
      });
      await updateRegistryMatches(tx, effectiveParsed, courierIdByExternalId);

      const courierIds = [...courierIdByExternalId.values()];
      const relevantAccountIds = courierIds;
      // Materializar primeiro elimina a janela de corrida de uma conta inexistente:
      // ajustes concorrentes passam a disputar a mesma linha, em vez de criarem
      // uma conta entre a leitura e o createMany da importação.
      const accountData = courierIds.map((courierId) => ({ courierId, periodId: period.id }));
      const CHUNK_SIZE = 1000;
      for (let i = 0; i < accountData.length; i += CHUNK_SIZE) {
        await tx.pointAccount.createMany({
          data: accountData.slice(i, i + CHUNK_SIZE),
          skipDuplicates: true,
        });
      }

      // Resgates e ajustes também atualizam PointAccount. O lock precisa vir
      // antes da leitura do saldo para que o UPDATE absoluto e o balanceAfter
      // do ledger usem o estado confirmado mais recente.
      await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id"
        FROM "PointAccount"
        WHERE "periodId" = ${period.id}
          AND "courierId" IN (${Prisma.join(relevantAccountIds)})
        ORDER BY "id"
        FOR UPDATE
      `);

      const periodAccounts = await tx.pointAccount.findMany({
        where: {
          periodId: period.id,
          courierId: { in: relevantAccountIds },
        },
      });
      const existingAccountByCourierId = new Map(
        periodAccounts.map((account) => [account.courierId, account]),
      );
      const accountUpdates: Prisma.Sql[] = [];
      const ledgerRows: Prisma.PointLedgerEntryCreateManyInput[] = [];
      const snapshotRows: Prisma.ImportCourierSnapshotCreateManyInput[] = [];

      for (const aggregate of scoring.aggregates) {
        const courierId = courierIdByExternalId.get(aggregate.externalCourierId)!;
        const account = existingAccountByCourierId.get(courierId);
        if (!account) {
          throw new DomainError(
            "Não foi possível criar todas as contas de pontos da importação.",
            "POINT_ACCOUNT_CONFLICT",
            409,
          );
        }
        const previousPoints = 0;
        const deltaPoints = aggregate.points;
        const importedPointsAfter = account.importedPoints + deltaPoints;
        const balanceAfter = account.balancePoints + deltaPoints;
        if (
          importedPointsAfter < 0 || importedPointsAfter > MAX_DATABASE_INT ||
          balanceAfter < 0 || balanceAfter > MAX_DATABASE_INT ||
          !Number.isSafeInteger(importedPointsAfter * 2) ||
          !Number.isSafeInteger(balanceAfter * 2)
        ) {
          throw new DomainError(
            "Uma correção deixaria o saldo fora do intervalo permitido. Ajuste os resgates ou os pontos antes de importar.",
            "INVALID_BALANCE_AFTER_IMPORT",
            409,
          );
        }
        if (deltaPoints !== 0) {
          accountUpdates.push(
            Prisma.sql`(${account.id}, ${importedPointsAfter}, ${balanceAfter})`,
          );
        }
        if (deltaPoints !== 0) {
          ledgerRows.push({
            accountId: account.id,
            type:
              previousPoints === 0 && deltaPoints > 0
                ? PointEntryType.IMPORT_CREDIT
                : PointEntryType.IMPORT_CORRECTION,
            amount: deltaPoints,
            balanceAfter,
            description:
              previousPoints === 0 && deltaPoints > 0
                ? `Crédito da importação da competência ${competenceKey}`
                : `Correção da importação da competência ${competenceKey}`,
            referenceType: "IMPORT_BATCH",
            referenceId: batch.id,
            importBatchId: batch.id,
            actorUserId: adminUserId,
          });
        }
        snapshotRows.push({
          batchId: batch.id,
          courierId,
          externalCourierId: aggregate.externalCourierId,
          sourceName: aggregate.name,
          normalizedName: aggregate.normalizedName,
          sourceRowCount: aggregate.sourceRowCount,
          points: aggregate.points,
          sourcePoints: aggregate.sourcePoints,
          dailyPoints: jsonValue(aggregate.dailyPoints),
          sourceDailyPoints: jsonValue(aggregate.sourceDailyPoints),
          eliteMultiplier: aggregate.eliteMultiplier,
          previousPoints,
          deltaPoints,
          warnings: aggregate.warnings.length ? jsonValue(aggregate.warnings) : undefined,
        });
      }

      if (accountUpdates.length) {
        const CHUNK_SIZE = 1000;
        for (let i = 0; i < accountUpdates.length; i += CHUNK_SIZE) {
          const chunk = accountUpdates.slice(i, i + CHUNK_SIZE);
          await tx.$executeRaw(Prisma.sql`
            UPDATE "PointAccount" AS account
            SET
              "importedPoints" = incoming."importedPoints"::double precision,
              "balancePoints" = incoming."balancePoints"::double precision,
              "version" = account."version" + 1,
              "updatedAt" = NOW()
            FROM (VALUES ${Prisma.join(chunk)}) AS incoming(
              "id", "importedPoints", "balancePoints"
            )
            WHERE account."id" = incoming."id"::text
          `);
        }
      }
      if (ledgerRows.length) {
        const CHUNK_SIZE = 1000;
        for (let i = 0; i < ledgerRows.length; i += CHUNK_SIZE) {
          await tx.pointLedgerEntry.createMany({ data: ledgerRows.slice(i, i + CHUNK_SIZE) });
        }
      }
      if (snapshotRows.length) {
        const CHUNK_SIZE = 1000;
        for (let i = 0; i < snapshotRows.length; i += CHUNK_SIZE) {
          await tx.importCourierSnapshot.createMany({ data: snapshotRows.slice(i, i + CHUNK_SIZE) });
        }
      }

      const warningCount = parsedWarningCount + manualMatchConflictCount;
      const finalIssues: unknown[] = [...parsed.issues];
      if (manualMatchConflictCount) {
        finalIssues.push({
          code: "CNPJ_AMBIGUOUS",
          severity: "warning",
          message:
            "Correspondências automáticas conflitantes com vínculos de CNPJ existentes ficaram pendentes.",
          count: manualMatchConflictCount,
        });
      }
      const status = warningCount
        ? ImportStatus.COMPLETED_WITH_WARNINGS
        : ImportStatus.COMPLETED;
      await tx.importBatch.update({
        where: { id: batch.id },
        data: {
          status,
          processedAt: now,
          warningCount,
          warnings: jsonValue(finalIssues),
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          action: "EXCEL_IMPORT_COMPLETED",
          entityType: "ImportBatch",
          entityId: batch.id,
          metadata: {
            periodKey: competenceKey,
            cycleKey: definition.key,
            pointsColumn: parsed.pointsColumn.header,
            rowCount: parsed.rowCount,
            courierCount: parsed.aggregates.length,
            totalPoints: scoring.totalPoints,
            eliteCourierCount: scoring.matchedCouriers,
            warningCount,
          },
        },
      });

      return {
        batchId: batch.id,
        status,
        duplicate: false,
        periodKey: competenceKey,
        rows: parsed.rowCount,
        couriers: parsed.aggregates.length,
        totalPoints: scoring.totalPoints,
        warningCount,
      };
    },
    {
      // READ COMMITTED faz a transação que aguardou o advisory lock enxergar
      // o lote concluído pela transação anterior e retornar como duplicado.
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 15_000,
      timeout: 120_000,
    },
  );
}

export interface ApplyEliteToExistingImportsResult {
  periodKey: string;
  batchesUpdated: number;
  snapshotsUpdated: number;
  couriersUpdated: number;
  bonusPoints: number;
}

async function applyEliteToExistingImportsInTransaction(
  tx: Prisma.TransactionClient,
  adminUserId: string,
  period: { id: string; key: string },
  now: Date,
  locksAlreadyHeld = false,
): Promise<ApplyEliteToExistingImportsResult> {
    if (!locksAlreadyHeld) {
      await tx.$queryRaw(Prisma.sql`
        SELECT pg_advisory_xact_lock(hashtext(${`lojinha-import:${period.key}`}))::text
      `);
      await tx.$queryRaw(Prisma.sql`
        SELECT pg_advisory_xact_lock(hashtext(${`lojinha-setting:${ELITE_SETTING_KEY}`}))::text
      `);
    }

    const activePeriod = await tx.monthlyPeriod.findUnique({
      where: { id: period.id },
      select: { key: true, status: true, startsAt: true, endsAt: true },
    });
    if (
      !activePeriod ||
      activePeriod.status !== PeriodStatus.OPEN ||
      activePeriod.startsAt > now ||
      activePeriod.endsAt <= now
    ) {
      throw new DomainError("O ciclo atual não aceita novos créditos.", "PERIOD_CLOSED", 409);
    }

    const setting = await tx.systemSetting.findUnique({
      where: { key: ELITE_SETTING_KEY },
      select: { value: true, updatedAt: true },
    });
    const eliteIds = eliteIdsFromSetting(setting?.value);
    if (!setting || !eliteIds.length) {
      throw new DomainError("Cadastre os IDs Elite antes de atualizar as importações.", "ELITE_IDS_REQUIRED", 409);
    }

    const snapshots = await tx.importCourierSnapshot.findMany({
      where: {
        externalCourierId: { in: eliteIds },
        eliteMultiplier: { lt: 1.5 },
        batch: {
          periodId: period.id,
          createdAt: { lt: setting.updatedAt },
          status: { in: [ImportStatus.COMPLETED, ImportStatus.COMPLETED_WITH_WARNINGS] },
        },
      },
      select: {
        id: true,
        batchId: true,
        courierId: true,
        points: true,
        sourcePoints: true,
        dailyPoints: true,
        sourceDailyPoints: true,
      },
    });

    if (!snapshots.length) {
      return {
        periodKey: activePeriod.key,
        batchesUpdated: 0,
        snapshotsUpdated: 0,
        couriersUpdated: 0,
        bonusPoints: 0,
      };
    }

    const snapshotUpdates = snapshots.map((snapshot) => {
      const points = snapshot.sourcePoints * 1.5;
      return {
        id: snapshot.id,
        batchId: snapshot.batchId,
        courierId: snapshot.courierId,
        currentPoints: snapshot.points,
        points,
        bonusPoints: points - snapshot.points,
        dailyPoints: scaleDailyPoints(snapshot.sourceDailyPoints ?? snapshot.dailyPoints, 1.5),
      };
    });
    if (snapshotUpdates.some((snapshot) =>
      !Number.isSafeInteger(snapshot.points * 2) ||
      snapshot.points < snapshot.currentPoints ||
      snapshot.points > MAX_DATABASE_INT
    )) {
      throw new DomainError("A pontuação Elite excede o limite seguro.", "UNSAFE_ELITE_POINTS_TOTAL", 422);
    }

    const bonusByCourier = new Map<string, number>();
    const bonusByBatch = new Map<string, number>();
    for (const snapshot of snapshotUpdates) {
      if (snapshot.bonusPoints <= 0) continue;
      bonusByCourier.set(snapshot.courierId, (bonusByCourier.get(snapshot.courierId) ?? 0) + snapshot.bonusPoints);
      bonusByBatch.set(snapshot.batchId, (bonusByBatch.get(snapshot.batchId) ?? 0) + snapshot.bonusPoints);
    }
    const totalBonus = [...bonusByCourier.values()].reduce((sum, value) => sum + value, 0);
    if (!Number.isSafeInteger(totalBonus * 2) || totalBonus > MAX_DATABASE_INT) {
      throw new DomainError("O total do bônus Elite excede o limite seguro.", "UNSAFE_ELITE_POINTS_TOTAL", 422);
    }

    const courierIds = [...bonusByCourier.keys()].sort();
    const accounts = courierIds.length
      ? await tx.$queryRaw<Array<{ id: string; courierId: string; importedPoints: number; balancePoints: number }>>(Prisma.sql`
          SELECT "id", "courierId", "importedPoints", "balancePoints"
          FROM "PointAccount"
          WHERE "periodId" = ${period.id}
            AND "courierId" IN (${Prisma.join(courierIds)})
          ORDER BY "courierId"
          FOR UPDATE
        `)
      : [];
    const accountByCourier = new Map(accounts.map((account) => [account.courierId, account]));
    if (accountByCourier.size !== courierIds.length) {
      throw new DomainError("Não foi possível localizar todas as contas de pontos do ciclo.", "POINT_ACCOUNT_CONFLICT", 409);
    }

    const accountUpdates = accounts.map((account) => {
      const bonus = bonusByCourier.get(account.courierId) ?? 0;
      return {
        id: account.id,
        courierId: account.courierId,
        importedPoints: account.importedPoints + bonus,
        balancePoints: account.balancePoints + bonus,
      };
    });
    if (accountUpdates.some((account) =>
      account.importedPoints > MAX_DATABASE_INT ||
      account.balancePoints > MAX_DATABASE_INT ||
      !Number.isSafeInteger(account.importedPoints * 2) ||
      !Number.isSafeInteger(account.balancePoints * 2)
    )) {
      throw new DomainError("O bônus deixaria um saldo fora do intervalo permitido.", "INVALID_BALANCE_AFTER_IMPORT", 409);
    }

    const chunkSize = 500;
    for (let start = 0; start < snapshotUpdates.length; start += chunkSize) {
      const values = snapshotUpdates.slice(start, start + chunkSize).map((snapshot) =>
        Prisma.sql`(
          ${snapshot.id},
          ${snapshot.points},
          ${snapshot.points},
          1.5,
          ${JSON.stringify(snapshot.dailyPoints)}
        )`,
      );
      await tx.$executeRaw(Prisma.sql`
        UPDATE "ImportCourierSnapshot" AS snapshot
        SET
          "points" = incoming."points"::double precision,
          "deltaPoints" = incoming."deltaPoints"::double precision,
          "eliteMultiplier" = incoming."eliteMultiplier"::double precision,
          "dailyPoints" = incoming."dailyPoints"::jsonb
        FROM (VALUES ${Prisma.join(values)}) AS incoming(
          "id", "points", "deltaPoints", "eliteMultiplier", "dailyPoints"
        )
        WHERE snapshot."id" = incoming."id"::text
      `);
    }

    const batchDeltas = [...bonusByBatch.entries()];
    for (let start = 0; start < batchDeltas.length; start += chunkSize) {
      const values = batchDeltas.slice(start, start + chunkSize).map(([batchId, bonus]) =>
        Prisma.sql`(${batchId}, ${bonus})`,
      );
      await tx.$executeRaw(Prisma.sql`
        UPDATE "ImportBatch" AS batch
        SET "totalPoints" = batch."totalPoints" + incoming."bonusPoints"::double precision
        FROM (VALUES ${Prisma.join(values)}) AS incoming("id", "bonusPoints")
        WHERE batch."id" = incoming."id"::text
      `);
    }

    if (accountUpdates.length) {
      for (let start = 0; start < accountUpdates.length; start += chunkSize) {
        const values = accountUpdates.slice(start, start + chunkSize).map((account) =>
          Prisma.sql`(${account.id}, ${account.importedPoints}, ${account.balancePoints})`,
        );
        await tx.$executeRaw(Prisma.sql`
          UPDATE "PointAccount" AS account
          SET
            "importedPoints" = incoming."importedPoints"::double precision,
            "balancePoints" = incoming."balancePoints"::double precision,
            "version" = account."version" + 1,
            "updatedAt" = NOW()
          FROM (VALUES ${Prisma.join(values)}) AS incoming(
            "id", "importedPoints", "balancePoints"
          )
          WHERE account."id" = incoming."id"::text
        `);
      }

      const ledgerEntries: Prisma.PointLedgerEntryCreateManyInput[] = accountUpdates.map((account) => ({
        accountId: account.id,
        type: PointEntryType.ELITE_BONUS,
        amount: bonusByCourier.get(account.courierId)!,
        balanceAfter: account.balancePoints,
        description: "Bônus Elite retroativo das importações do ciclo " + activePeriod.key,
        referenceType: "ELITE_BONUS",
        referenceId: period.id,
        actorUserId: adminUserId,
      }));
      await tx.pointLedgerEntry.createMany({ data: ledgerEntries });
    }

    await tx.auditLog.create({
      data: {
        actorUserId: adminUserId,
        action: "ELITE_IMPORTS_RECALCULATED",
        entityType: "MonthlyPeriod",
        entityId: period.id,
        metadata: {
          periodKey: activePeriod.key,
          snapshotsUpdated: snapshotUpdates.length,
          batchesUpdated: batchDeltas.length,
          couriersUpdated: accountUpdates.length,
          bonusPoints: totalBonus,
        },
      },
    });

    return {
      periodKey: activePeriod.key,
      batchesUpdated: batchDeltas.length,
      snapshotsUpdated: snapshotUpdates.length,
      couriersUpdated: accountUpdates.length,
      bonusPoints: totalBonus,
    };
}

const ELITE_TRANSACTION_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 15_000,
  timeout: 120_000,
} as const;

export async function applyEliteToExistingImports(adminUserId: string): Promise<ApplyEliteToExistingImportsResult> {
  const now = new Date();
  const period = await ensureCurrentPeriod(now);

  return db.$transaction(
    (tx) => applyEliteToExistingImportsInTransaction(tx, adminUserId, period, now),
    ELITE_TRANSACTION_OPTIONS,
  );
}

export async function saveEliteCourierIdsAndApplyBackfill(adminUserId: string, ids: string[]) {
  const now = new Date();
  const period = await ensureCurrentPeriod(now);

  return db.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtext(${`lojinha-import:${period.key}`}))::text
    `);
    await tx.$queryRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtext(${`lojinha-setting:${ELITE_SETTING_KEY}`}))::text
    `);

    const setting = await tx.systemSetting.upsert({
      where: { key: ELITE_SETTING_KEY },
      update: { value: { ids }, updatedById: adminUserId },
      create: { key: ELITE_SETTING_KEY, value: { ids }, updatedById: adminUserId },
    });
    await tx.auditLog.create({
      data: {
        actorUserId: adminUserId,
        action: "SETTING_UPDATED",
        entityType: "SystemSetting",
        entityId: setting.id,
        metadata: { key: ELITE_SETTING_KEY },
      },
    });

    const eliteRecalculation = ids.length
      ? await applyEliteToExistingImportsInTransaction(tx, adminUserId, period, now, true)
      : {
          periodKey: period.key,
          batchesUpdated: 0,
          snapshotsUpdated: 0,
          couriersUpdated: 0,
          bonusPoints: 0,
        };

    return { setting, eliteRecalculation };
  }, ELITE_TRANSACTION_OPTIONS);
}
