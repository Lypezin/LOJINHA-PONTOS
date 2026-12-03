import { spawnSync } from "node:child_process";

if (process.env.VERCEL_ENV !== "production") {
  process.exit(0);
}

const result = spawnSync("npx", ["prisma", "migrate", "deploy"], {
  stdio: "inherit",
  env: process.env,
});

if (result.error) {
  console.error("Não foi possível aplicar as migrations de produção.");
  process.exit(1);
}

process.exit(result.status ?? 1);
