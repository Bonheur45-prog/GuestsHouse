import { newId } from '@gh/contracts';
import type { Tx } from '../data';
import { t } from '../data';
import type { Actor } from './actor';

/**
 * The audit log: who changed money, rates, roles, approvals or settings, and when.
 * Append-only (a database trigger refuses changes). Never put a password, token or ID
 * number in `summary` or `details`.
 */
export async function audit(
  tx: Tx,
  actor: Pick<Actor, 'userId' | 'userName' | 'companyId'> | null,
  entry: {
    action: string;
    entity: string;
    entityId?: string | null;
    summary: string;
    details?: Record<string, unknown>;
  },
  companyId?: string | null,
): Promise<void> {
  await tx.insert(t.auditLog).values({
    id: newId(),
    companyId: actor?.companyId ?? companyId ?? null,
    actorId: actor?.userId ?? null,
    actorName: actor?.userName ?? null,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    summary: entry.summary,
    details: entry.details ?? {},
  });
}
