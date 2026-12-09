import { fileURLToPath } from "node:url";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers";

const dbDir = fileURLToPath(
  new URL("../../../../examples/vulnerable-express/db/", import.meta.url),
);

export interface Databases {
  pgUrl: string;
  mysqlUrl: string;
  stop(): Promise<void>;
}

/** Starts throwaway Postgres 16 and MySQL 8.4 seeded with the example app's init SQL. */
export async function startDatabases(): Promise<Databases> {
  const [pg, mysql]: [StartedPostgreSqlContainer, StartedTestContainer] = await Promise.all([
    new PostgreSqlContainer("postgres:16-alpine")
      .withDatabase("example")
      .withCopyFilesToContainer([
        { source: `${dbDir}postgres-init.sql`, target: "/docker-entrypoint-initdb.d/init.sql" },
      ])
      .start(),
    // Mirrors docker-compose.yml: password-less root (throwaway container), so mysql2 never
    // needs caching_sha2 RSA key retrieval over plain TCP.
    new GenericContainer("mysql:8.4")
      .withEnvironment({ MYSQL_ALLOW_EMPTY_PASSWORD: "yes", MYSQL_DATABASE: "example" })
      .withExposedPorts(3306)
      .withHealthCheck({
        // over TCP: the entrypoint runs init scripts on a temporary socket-only server first,
        // so a socket check can pass before the real server accepts TCP connections
        test: ["CMD-SHELL", "mysql -h127.0.0.1 -uroot -e 'SELECT 1 FROM example.products LIMIT 1'"],
        interval: 1000,
        timeout: 3000,
        retries: 120,
        startPeriod: 1000,
      })
      .withWaitStrategy(Wait.forHealthCheck())
      .withCopyFilesToContainer([
        { source: `${dbDir}mysql-init.sql`, target: "/docker-entrypoint-initdb.d/init.sql" },
      ])
      .start(),
  ]);
  return {
    pgUrl: pg.getConnectionUri(),
    mysqlUrl: `mysql://root@${mysql.getHost()}:${mysql.getMappedPort(3306)}/example`,
    async stop() {
      await Promise.allSettled([pg.stop(), mysql.stop()]);
    },
  };
}
