/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  /** Backend origin, e.g. https://lowque-api.onrender.com. Empty = same origin (dev proxy). */
  readonly VITE_API_BASE?: string;
  /** Path the app is served under, e.g. /LowQue/ on GitHub Pages. Read via import.meta.env.BASE_URL. */
  readonly VITE_BASE_PATH?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
