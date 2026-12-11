// Dedicated background worker process: `npm run worker` (after `npm run build`).
// Run the web server with WORKER_ENABLED=false and one or more of these, so
// print rendering never competes with storefront and admin requests.
import "@shopify/shopify-app-react-router/adapters/node";
import { startWorker } from "./worker.server";
import { checkProductionConfig } from "./services/config.server";
import { log } from "./services/logger.server";

process.env.WORKER_ENABLED = "true";
checkProductionConfig();
startWorker(1000, { keepAlive: true });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    log.info("worker.stopping", { signal });
    // A job interrupted mid-run is released after the lock timeout and retried.
    process.exit(0);
  });
}
