/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  /** "1" in the public-demo build. */
  readonly VITE_DEMO?: string;
}
