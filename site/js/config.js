// Public settings. No secrets here: the access code is typed by the learner
// and the Anthropic key lives only in the Cloudflare Worker.

/** Address of the tutor Worker. Empty until the Worker is deployed. */
export const WORKER_URL = "";

/** Daily goal in XP. */
export const DAILY_GOAL_XP = 30;

/** localStorage key for the saved progress. */
export const STORAGE_KEY = "rt.progress.v1";
