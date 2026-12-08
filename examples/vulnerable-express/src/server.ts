import { createApp } from "./app.js";
import { config } from "./config.js";
import { closeDatabases } from "./db.js";
import { startMetadataMock } from "./metadata-mock.js";

const mock = await startMetadataMock(config.host, config.metadataMockPort);
const server = createApp().listen(config.port, config.host, () => {
  console.log(`vulnerable-express listening on http://${config.host}:${config.port}`);
});

function shutdown(): void {
  server.close();
  mock.close();
  void closeDatabases();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
