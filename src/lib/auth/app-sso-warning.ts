export const APP_SSO_MISSING_ID_COOKIE = "lojinha_app_id_ausente";

export function appSsoMissingId(input: {
  externalCourierId: string | null;
  cpf: string | null;
  cnpj: string | null;
}): boolean {
  return !input.externalCourierId && Boolean(input.cpf && input.cnpj);
}
