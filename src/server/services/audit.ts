/**
 * Amallar tarixi: kim, qachon, nimani o'zgartirdi.
 */

import { desc, eq, sql } from 'drizzle-orm';
import { after } from 'next/server';
import { db } from '@/db';
import type { Tx } from '@/db';
import { auditLog } from '@/db/schema';
import type { AuditEntry, Page } from '@/shared/types';
import { normalizePaging } from '@/shared/validation';

const MAX_DETAILS_LENGTH = 900;

export interface Actor {
  id: string;
  login: string;
  organizationId: string;
}

function stringify(details: unknown): string {
  if (details === null || details === undefined) return '';
  if (typeof details === 'string') return details.slice(0, MAX_DETAILS_LENGTH);
  try {
    return JSON.stringify(details).slice(0, MAX_DETAILS_LENGTH);
  } catch {
    return String(details).slice(0, MAX_DETAILS_LENGTH);
  }
}

export async function record(
  actor: Actor,
  action: string,
  entity: string,
  entityId: string,
  details: unknown = null,
  tx?: Tx,
): Promise<void> {
  const values = {
    organizationId: actor.organizationId,
    userId: actor.id,
    userLogin: actor.login,
    action,
    entity,
    entityId,
    details: stringify(details),
  };

  // Tranzaksiya ichida — o'sha tranzaksiyaning bir qismi (bekor bo'lsa audit ham ketadi).
  if (tx) {
    await tx.insert(auditLog).values(values);
    return;
  }

  // Aks holda jurnal javob qaytgandan KEYIN yoziladi: foydalanuvchi uni
  // kutmaydi, serverless funksiya esa yozib bo'lguncha yopilmaydi. So'rov
  // kontekstidan tashqarida (skriptlar) `after` ishlamaydi — u yerda kutiladi.
  const write = (): Promise<void> =>
    db
      .insert(auditLog)
      .values(values)
      .then(() => undefined)
      .catch((error: unknown) => console.error('Audit:', error));
  try {
    after(write);
  } catch {
    await write();
  }
}

export async function list(
  organizationId: string,
  offset: unknown,
  limit: unknown,
): Promise<Page<AuditEntry>> {
  const paging = normalizePaging(offset, limit);
  const scope = eq(auditLog.organizationId, organizationId);

  const [rows, counted] = await Promise.all([
    db
      .select()
      .from(auditLog)
      .where(scope)
      .orderBy(desc(auditLog.at))
      .limit(paging.limit)
      .offset(paging.offset),
    db.select({ total: sql<number>`count(*)::int` }).from(auditLog).where(scope),
  ]);

  return {
    items: rows.map((row) => ({
      id: row.id,
      at: row.at.toISOString(),
      userId: row.userId ?? '',
      userLogin: row.userLogin,
      action: row.action,
      entity: row.entity,
      entityId: row.entityId,
      details: row.details,
    })),
    total: counted[0]?.total ?? 0,
    offset: paging.offset,
    limit: paging.limit,
  };
}
