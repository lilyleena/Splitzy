import { createServer } from "node:http";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { prisma } from "./db";
import { startNotificationWorker } from "./infra/notifications";
import { openErApi, setRateProvider } from "./infra/rates";
import { attachRealtime } from "./infra/realtime";

const config = loadConfig(process.env);
setRateProvider(config.RATE_PROVIDER === "open-er-api" ? openErApi : null);

const server = createServer(createApp(config));
const io = attachRealtime(server, config);
const stopWorker = config.BOT_TOKEN ? startNotificationWorker(config.BOT_TOKEN) : () => {};

server.listen(config.PORT, () => console.log(`Splitzy API listening on :${config.PORT}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    stopWorker();
    void io.close();
    server.close(() => void prisma.$disconnect());
  });
}
