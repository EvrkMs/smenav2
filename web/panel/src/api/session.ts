import { get, post } from './client';

export const sessionApi = {
  login: (username: string, password: string) => post<{ username: string }>('/login', { username, password }),
  logout: () => post<void>('/logout'),
  me: () => get<{ username: string }>('/me'),
  changePassword: (currentPassword: string, newPassword: string) => post<void>('/password', { currentPassword, newPassword }),
};
