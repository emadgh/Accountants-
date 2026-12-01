import type { AccountingMutation } from '../accounting-commands';
import type { DomainCommand } from '../domain/commands';
import type { SqlStatement } from './database';

export type AuditAction = { name: string; recordId?: string };
export type AuditEntry = { revision: number; actor: string; createdAt: string; actions: AuditAction[] };

export function auditAction(command: AccountingMutation | DomainCommand): AuditAction {
  if (command.type === 'settings.update') return { name: command.type };
  const first = command.type === 'domain.execute' ? command.args[0]
    : 'id' in command ? command.id : command.value;
  const id = typeof first === 'string' ? first
    : first && typeof first === 'object' && 'id' in first ? first.id : undefined;
  const recordId = typeof id === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(id) ? id : undefined;
  return { name: command.type === 'domain.execute' ? command.action : command.type, recordId };
}

export function commandReceiptStatement(commandId: string, userId: string, revision: number, response: object, actions: AuditAction[]): SqlStatement {
  return {
    sql: 'INSERT INTO accounting_commands(command_id, user_id, revision, response_json, created_at, audit_actions) VALUES (?, ?, ?, ?, ?, ?)',
    bind: [commandId, userId, revision, JSON.stringify(response), new Date().toISOString(), JSON.stringify(actions)],
  };
}
