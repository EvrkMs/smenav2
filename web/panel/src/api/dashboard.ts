import { get } from './client';
import type { Overview } from './contracts';

export const dashboardApi = {
  overview: () => get<Overview>('/overview'),
};
