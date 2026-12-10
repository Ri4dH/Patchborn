import { fileURLToPath } from "node:url";

/** Runtime configuration from env, with defaults matching docker-compose.yml. */
export const config = {
  // never bind publicly: this app is exploitable by design. Only the demo container sets
  // EXAMPLE_BIND_HOST=0.0.0.0, and docker compose publishes it on 127.0.0.1 only.
  host: process.env.EXAMPLE_BIND_HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
  pgUrl: process.env.EXAMPLE_PG_URL ?? "postgres://postgres@127.0.0.1:54329/example",
  mysqlUrl: process.env.EXAMPLE_MYSQL_URL ?? "mysql://root@127.0.0.1:33069/example",
  metadataMockPort: Number(process.env.METADATA_MOCK_PORT ?? 9169),
  uploadDir: fileURLToPath(new URL("../uploads/", import.meta.url)),
};
