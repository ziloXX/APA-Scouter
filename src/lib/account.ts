/** Contrato de /api/me y /api/admin/* compartido entre el server y el front. */
export type AccountStatus = "pending" | "approved" | "blocked";

export interface PublicAccount {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string;
  status: AccountStatus;
  isAdmin: boolean;
  /** Admin definido en ADMIN_DISCORD_IDS: no se le pueden quitar permisos desde el panel */
  fixedAdmin: boolean;
  createdAt: number;
  lastLoginAt: number;
  reviewedBy: string | null;
  reviewedAt: number | null;
}

export interface MeResponse {
  user: PublicAccount | null;
  /** El server corre sin login (AUTH_DISABLED, solo desarrollo/benchmarks) */
  authDisabled: boolean;
  /** Hay credenciales de Discord cargadas en el server */
  loginConfigured: boolean;
  /** Solo para admins: cuentas esperando aprobación */
  pendingCount?: number;
}

export type AdminAction = "approve" | "block" | "make-admin" | "remove-admin";

export const ADMIN_ACTIONS: readonly AdminAction[] = ["approve", "block", "make-admin", "remove-admin"];

/** Lo que borraría (o borró) una purga de scouts sin uso. */
export interface PurgeSummary {
  cutoff: number;
  scouts: number;
  scoutReplays: number;
  sharedScouts: number;
  derivedAlts: number;
  replays: number;
  threadPosts: number;
  /** Bytes aproximados del contenido que se libera */
  approxBytes: number;
}

/** GET /api/admin/storage */
export interface StorageReport {
  /** Bytes en uso de la base (null si el proveedor no lo informa) */
  usedBytes: number | null;
  limitBytes: number;
  months: number;
  preview: PurgeSummary;
}
