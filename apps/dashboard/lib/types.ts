/** API response shapes used by the dashboard (dates arrive as ISO strings). */
export interface AppDto {
  id: string;
  name: string;
  framework: string | null;
  repoFullName: string | null;
  onboardingPrUrl: string | null;
  createdAt: string;
}
export interface EnvironmentDto {
  id: string;
  name: string;
  configVersion: number;
}
export interface InstanceDto {
  id: string;
  environmentId: string;
  nodeVersion: string;
  sdkVersion: string;
  gitSha: string;
  mode: Record<string, string>;
  lastHeartbeatAt: string;
  counters: Record<string, number>;
  frameworks: { name: string; version?: string }[];
}
export interface IncidentDto {
  id: string;
  environmentId: string;
  fingerprint: string;
  detector: string;
  severity: string;
  status: string;
  route: string | null;
  sink: string;
  appFrame: { file: string; line: number; function: string | null } | null;
  firstSeen: string;
  lastSeen: string;
  detectionCount: number;
  blockedCount: number;
  prUrl: string | null;
  needsHumanReason: string | null;
  ignoredReason: string | null;
}
export interface DetectionDto {
  id: string;
  decision: string;
  occurredAt: string;
  input: { source: string; path: string; snippet: string };
  operationSnippet: string;
  appFrames: { file: string; line: number; function: string | null }[];
  gitSha: string;
}
export interface TimelineEventDto {
  id: string;
  type: string;
  actor: string;
  createdAt: string;
  payload: Record<string, unknown>;
}
export interface TokenDto {
  id: string;
  prefix: string;
  createdAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
}
