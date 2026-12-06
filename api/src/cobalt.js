import "dotenv/config";
import { logger } from "./util/logger.js";

import express from "express";
import cluster from "node:cluster";

import path from "path";
import { fileURLToPath } from "url";

import { env, isCluster } from "./config.js"
import { initCluster } from "./misc/cluster.js";
import { setupEnvWatcher } from "./core/env.js";

const app = express();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename).slice(0, -4);

app.disable("x-powered-by");

if (env.apiURL) {
    const { runAPI } = await import("./core/api.js");

    if (isCluster) {
        logger.info("Initializing cluster");
        await initCluster();
    }

    if (env.envFile) {
        logger.debug("Starting environment watcher");
        setupEnvWatcher();
    }

    runAPI(express, app, __dirname, cluster.isPrimary);
} else {
    logger.fatal("API_URL env variable is missing, cobalt api can't start.");
}
