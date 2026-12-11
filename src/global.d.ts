import type { LolHelperApi } from '../electron/preload';

declare global {
  interface Window {
    lolHelper: LolHelperApi;
  }
}

export {};
