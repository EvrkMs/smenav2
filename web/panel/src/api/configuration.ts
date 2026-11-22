import { get, post, put } from './client';
import type { CategoryKind, Category, Device, Settings } from './contracts';

export const configurationApi = {
  categories: () => get<Category[]>('/categories'),
  createCategory: (body: { kind: CategoryKind; name: string; counter: string | null }) => post<Category>('/categories', body),
  updateCategory: (id: number, body: { name: string; isArchived: boolean }) => put<void>(`/categories/${id}`, body),
  devices: () => get<Device[]>('/devices'),
  createDevice: (name: string) => post<{ id: string; name: string; token: string }>('/devices', { name }),
  revokeDevice: (id: string) => post<void>(`/devices/${id}/revoke`),
  settings: () => get<Settings>('/settings'),
  saveSettings: (body: Settings) => put<void>('/settings', body),
};
