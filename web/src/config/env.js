// The ONLY file allowed to read import.meta.env.
const env = import.meta.env;

// Empty = same origin. In development the Vite proxy forwards /api to the Express
// server (see vite.config.js); in production Express serves this app itself.
// Set VITE_API_BASE_URL only if the API ever lives on a different domain.
export const API_BASE_URL = String(env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
export const IS_DEV = Boolean(env.DEV);
