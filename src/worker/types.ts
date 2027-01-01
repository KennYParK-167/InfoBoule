import type { Client } from "pg";
import type { PremiumLabel, Role, SexValue } from "../shared/constants";
import type { Env } from "./env";

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  birthDate: string;
  sex: SexValue;
  role: Role;
  accountStatus: "active" | "suspended";
  premiumUntil: string | null;
  profileVisibility: "public" | "private";
  bio: string | null;
  statusText: string | null;
  avatarKey: string | null;
  totpEnabled: boolean;
  createdAt: string;
  premiumLabel: PremiumLabel | null;
  recoveryCodesRemaining: number;
}

export interface AuthSession {
  id: string;
  expiresAt: string;
  absoluteExpiresAt: string;
}

export interface Variables {
  db: Client;
  user: AuthUser | null;
  session: AuthSession | null;
  clientIp: string;
  ipKey: string;
  ipHash: Uint8Array;
}

export type AppEnv = {
  Bindings: Env;
  Variables: Variables;
};
