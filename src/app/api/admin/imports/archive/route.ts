import { NextResponse } from "next/server";
import { z } from "zod";
import { archiveClosedImport } from "@/features/imports/archive";
import { parseJsonBody } from "@/lib/auth/http";
import { isTrustedPostOrigin } from "@/lib/auth/origin";
import { requireAdmin } from "@/lib/auth/session";
import { DomainError } from "@/lib/domain-error";
import { apiError } from "@/lib/http";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    if (!isTrustedPostOrigin(request)) throw new DomainError("Origem não permitida.", "INVALID_ORIGIN", 403);
    const admin = await requireAdmin();
    const body = await parseJsonBody(request, z.object({ batchId: z.string().min(1).max(128) }).strict());
    if (!body.success) return body.response;
    const result = await archiveClosedImport(body.data.batchId, admin.id);
    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    return apiError(error instanceof DomainError ? error : new DomainError("Não foi possível arquivar a importação; os dados do banco foram preservados.", "ARCHIVE_FAILED", 500));
  }
}
