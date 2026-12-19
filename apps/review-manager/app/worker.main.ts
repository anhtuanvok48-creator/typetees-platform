// Standalone worker process: npm run worker (same image as web, WORKER_ENABLED=true here, false on web).
import { checkConfig } from "./services/config.server";
import { startWorker } from "./worker.server";

process.env.WORKER_ENABLED = "true";
checkConfig();
startWorker();
