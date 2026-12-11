import type { ParleyApi } from '@parley/shared';

declare global {
  interface Window {
    parley: ParleyApi;
  }
}

export const api: ParleyApi = window.parley;
