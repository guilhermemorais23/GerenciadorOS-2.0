import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Recria prisma/test.db do zero aplicando as migrations — o banco de dev não é tocado. */
export default function setup() {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    rmSync(path.join(backendRoot, "prisma", `test.db${suffix}`), { force: true });
  }
  // SQLite/Prisma precisa do arquivo vazio presente antes de aplicar o primeiro deploy.
  writeFileSync(path.join(backendRoot, "prisma", "test.db"), "");
  execFileSync(
    process.execPath,
    [path.join(backendRoot, "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"],
    {
      cwd: backendRoot,
      env: { ...process.env, DATABASE_URL: "file:./prisma/test.db" },
      stdio: "pipe",
    },
  );
}
