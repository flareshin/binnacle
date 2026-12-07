import type { BinnacleApi } from '../shared/ipc.ts';

declare global {
  interface Window {
    binnacle: BinnacleApi;
  }
}
