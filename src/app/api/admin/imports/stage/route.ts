import { NextResponse } from "next/server";
import { createStagedImport } from "@/features/imports/staged-upload";
import { isTrustedPostOrigin } from "@/lib/auth/origin";
import { requireAdmin } from "@/lib/auth/session";
import { DomainError } from "@/lib/domain-error";
import { apiError } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    if (!isTrustedPostOrigin(request)) throw new DomainError("Origem não permitida.", "INVALID_ORIGIN", 403);
    const admin = await requireAdmin();
    const data = await createStagedImport(admin.id);
    return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error instanceof DomainError ? error : new DomainError("Não foi possível preparar o envio da planilha.", "UPLOAD_PREPARATION_FAILED", 500));
  }
}
