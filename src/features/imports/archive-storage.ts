import { createHash } from "node:crypto";

export interface ArchiveStorageConfig {
  url: string;
  serviceKey: string;
  bucket: string;
}

export function archiveStorageConfig(env: Record<string, string | undefined> = process.env): ArchiveStorageConfig {
  const url = env.SUPABASE_URL?.trim();
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const bucket = env.SUPABASE_ARCHIVE_BUCKET?.trim() || "historico-importacoes";
  if (!url || !serviceKey || !/^https:\/\/[^/]+\.supabase\.co\/?$/.test(url) || !/^[a-z0-9][a-z0-9_-]*$/.test(bucket)) {
    throw new Error("Armazenamento privado de histórico não configurado.");
  }
  return { url: url.replace(/\/$/, ""), serviceKey, bucket };
}

export function archiveDigest(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function objectUrl(config: ArchiveStorageConfig, path: string): string {
  if (!/^[a-zA-Z0-9/_-]+\.json$/.test(path) || path.includes("..")) {
    throw new Error("Caminho de arquivo inválido.");
  }
  return `${config.url}/storage/v1/object/${config.bucket}/${path}`;
}

function headers(config: ArchiveStorageConfig) {
  return { authorization: `Bearer ${config.serviceKey}`, apikey: config.serviceKey };
}

export async function assertPrivateArchiveBucket(config: ArchiveStorageConfig): Promise<void> {
  const response = await fetch(`${config.url}/storage/v1/bucket/${config.bucket}`, { headers: headers(config), cache: "no-store" });
  if (!response.ok) throw new Error("Não foi possível verificar o armazenamento privado.");
  const bucket: unknown = await response.json();
  if (!bucket || typeof bucket !== "object" || (bucket as { public?: unknown }).public !== false) {
    throw new Error("O armazenamento de histórico deve ser privado.");
  }
}

export async function readArchive(config: ArchiveStorageConfig, path: string, digest: string): Promise<Uint8Array> {
  const url = objectUrl(config, path).replace("/storage/v1/object/", "/storage/v1/object/authenticated/");
  const response = await fetch(url, { headers: headers(config), cache: "no-store" });
  if (!response.ok) throw new Error("Não foi possível ler o arquivo de histórico.");
  const data = new Uint8Array(await response.arrayBuffer());
  if (archiveDigest(data) !== digest) throw new Error("Integridade do arquivo de histórico inválida.");
  return data;
}

/** Uploads an immutable object and verifies the stored bytes before returning. */
export async function writeVerifiedArchive(config: ArchiveStorageConfig, path: string, data: Uint8Array): Promise<string> {
  await assertPrivateArchiveBucket(config);
  const digest = archiveDigest(data);
  const response = await fetch(objectUrl(config, path), {
    method: "POST",
    headers: { ...headers(config), "content-type": "application/json", "x-upsert": "false" },
    body: Buffer.from(data),
  });
  if (!response.ok) throw new Error("Não foi possível salvar o arquivo de histórico.");
  await readArchive(config, path, digest);
  return digest;
}
