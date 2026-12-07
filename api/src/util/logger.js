import pino from "pino";
import { env } from "../config.js";

const transport = process.env.NODE_ENV === "development"
    ? { target: "pino-pretty" }
    : undefined;

export const logger = pino({
    level: env.logLevel,
    transport,
});
