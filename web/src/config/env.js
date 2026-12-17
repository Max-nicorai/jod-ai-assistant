// The ONLY file allowed to read import.meta.env.
// There's no setting for the API's address: it's always the one the app came from (in development the Vite
// proxy forwards /api to the Express server, see vite.config.js). The login cookie only works that way.
export const IS_DEV = Boolean(import.meta.env.DEV);
