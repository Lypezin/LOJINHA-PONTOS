import { secureJson } from "@/lib/auth/http";

export async function POST() {
  return secureJson({ ok: false, message: "O cadastro de entregadores é feito pelo aplicativo EntreGô." }, { status: 403 });
}
