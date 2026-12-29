import { api } from "./api";
import type { UserProfile } from "../types/music";

export interface LoginPayload {
  email: string;
  password: string;
}

export interface RegisterPayload {
  name: string;
  email: string;
  password: string;
}

/**
 * Auth & Profile API service targeting the configured Node.js + Express + PostgreSQL backend.
 * Expected endpoints on VITE_API_BASE_URL (e.g. http://localhost:4000):
 *  - POST /auth/login
 *  - POST /auth/register
 *  - GET  /profile
 *  - PUT  /profile
 */
export const authService = {
  async login(payload: LoginPayload): Promise<{ token: string; user: UserProfile }> {
    const { data } = await api.post<{ token: string; user: UserProfile }>("/auth/login", payload);
    return data;
  },

  async register(payload: RegisterPayload): Promise<{ token: string; user: UserProfile }> {
    const { data } = await api.post<{ token: string; user: UserProfile }>("/auth/register", payload);
    return data;
  },

  async getProfile(): Promise<UserProfile> {
    const { data } = await api.get<{ user: UserProfile }>("/profile");
    return data.user;
  },
};
