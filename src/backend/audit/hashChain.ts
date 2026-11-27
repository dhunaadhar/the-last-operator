import crypto from 'crypto';
import type { AuditRecord, GlobalResources } from '../../shared/types';

const GENESIS_HASH = '0000000000000000000000000000000000000000000000000000000000000000';

export function computeRecordHash(record: Omit<AuditRecord, 'hash'>): string {
  const canonical = JSON.stringify({
    eventId: record.eventId,
    sequence: record.sequence,
    timestamp: record.timestamp,
    simTick: record.simTick,
    agentCycle: record.agentCycle,
    eventType: record.eventType,
    observation: record.observation,
    decision: record.decision,
    action: record.action,
    target: record.target,
    assignedUnit: record.assignedUnit,
    resourcesBefore: record.resourcesBefore,
    resourcesAfter: record.resourcesAfter,
    result: record.result,
    verification: record.verification,
    failureDetails: record.failureDetails ?? null,
    planVersion: record.planVersion,
    prevHash: record.prevHash,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export interface AppendAuditInput {
  simTick: number;
  agentCycle: number;
  eventType: string;
  observation: string;
  decision: string;
  action: string;
  target: string;
  assignedUnit: string;
  resourcesBefore: Partial<GlobalResources>;
  resourcesAfter: Partial<GlobalResources>;
  result: AuditRecord['result'];
  verification: string;
  failureDetails?: string;
  planVersion: number;
}

export function appendAuditRecord(
  log: AuditRecord[],
  input: AppendAuditInput
): AuditRecord {
  const sequence = log.length + 1;
  const prevHash = log.length > 0 ? log[log.length - 1].hash : GENESIS_HASH;
  const base: Omit<AuditRecord, 'hash'> = {
    eventId: `AUD-${String(sequence).padStart(4, '0')}`,
    sequence,
    timestamp: new Date().toISOString(),
    simTick: input.simTick,
    agentCycle: input.agentCycle,
    eventType: input.eventType,
    observation: input.observation,
    decision: input.decision,
    action: input.action,
    target: input.target,
    assignedUnit: input.assignedUnit,
    resourcesBefore: {
      fuel: input.resourcesBefore.fuel,
      medicalSupplies: input.resourcesBefore.medicalSupplies,
      engineeringCapacity: input.resourcesBefore.engineeringCapacity,
      batteryPower: input.resourcesBefore.batteryPower,
    },
    resourcesAfter: {
      fuel: input.resourcesAfter.fuel,
      medicalSupplies: input.resourcesAfter.medicalSupplies,
      engineeringCapacity: input.resourcesAfter.engineeringCapacity,
      batteryPower: input.resourcesAfter.batteryPower,
    },
    result: input.result,
    verification: input.verification,
    failureDetails: input.failureDetails,
    planVersion: input.planVersion,
    prevHash,
  };
  const hash = computeRecordHash(base);
  const fullRecord: AuditRecord = { ...base, hash };
  log.push(fullRecord);
  return fullRecord;
}

export function verifyAuditChain(log: AuditRecord[]): {
  valid: boolean;
  brokenAtSequence?: number;
  reason?: string;
} {
  let expectedPrev = GENESIS_HASH;
  for (const record of log) {
    if (record.prevHash !== expectedPrev) {
      return {
        valid: false,
        brokenAtSequence: record.sequence,
        reason: `Previous hash mismatch at sequence ${record.sequence}`,
      };
    }
    const { hash, ...rest } = record;
    const recomputed = computeRecordHash(rest);
    if (recomputed !== hash) {
      return {
        valid: false,
        brokenAtSequence: record.sequence,
        reason: `Content hash mismatch at sequence ${record.sequence}`,
      };
    }
    expectedPrev = hash;
  }
  return { valid: true };
}
