import { fileURLToPath } from "node:url";

/** Runtime configuration from env, with defaults matching docker-compose.yml. */
export const config = {
  host: "127.0.0.1", // never bind publicly: this app is exploitable by design
  port: Number(process.env.PORT ?? 3000),
  pgUrl: process.env.EXAMPLE_PG_URL ?? "postgres://postgres@127.0.0.1:54329/example",
  mysqlUrl: process.env.EXAMPLE_MYSQL_URL ?? "mysql://root@127.0.0.1:33069/example",
  metadataMockPort: Number(process.env.METADATA_MOCK_PORT ?? 9169),
  uploadDir: fileURLToPath(new URL("../uploads/", import.meta.url)),
};
