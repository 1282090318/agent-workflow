import type {
  Graph,
  MovePreview,
  ProjectCreate,
  ProjectInfo,
  ProjectOpen,
  ProjectRun,
  ProjectRunStart,
  ProjectTemplateSummary,
  ProjectUpdate,
  RecentProject,
  Resource,
  Snapshot,
  Summary,
  Workflow,
} from '@weave/core/public';
import { request } from './index';
import type { RunInputField } from '../run/types';
import type { AgentDefinition, AgentTestRequest, AgentTestResult } from './library';

const base = 'projects';
const project = (id: string) => base + '/' + encodeURIComponent(id);
const workflow = (projectId: string, workflowId: string) =>
  project(projectId) + '/workflows/' + encodeURIComponent(workflowId);

export type WorkflowInput = { value: Workflow; id?: string; note?: string };
export type WorkflowSave = { value: Workflow; expectedVersion: number; note?: string };
export type RunStartResult = Summary & { runId: string };
export type ProjectMove = { path: string; expectedVersion: number };
export type AgentCreate = { value: AgentDefinition; id?: string; note?: string };
export type AgentSave = { value: AgentDefinition; expectedVersion: number; note?: string };

export const projects = {
  templates: (signal?: AbortSignal) =>
    request<ProjectTemplateSummary[]>('project-templates', undefined, 'GET', signal),
  recent: (signal?: AbortSignal) => request<RecentProject[]>(base + '/recent', undefined, 'GET', signal),
  create: (body: ProjectCreate, signal?: AbortSignal) => request<ProjectInfo>(base, body, 'POST', signal),
  open: (body: ProjectOpen, signal?: AbortSignal) =>
    request<ProjectInfo>(base + '/open', body, 'POST', signal),
  get: (id: string, signal?: AbortSignal) => request<ProjectInfo>(project(id), undefined, 'GET', signal),
  update: (id: string, body: ProjectUpdate) => request<ProjectInfo>(project(id), body, 'PUT'),
  close: (id: string, signal?: AbortSignal) =>
    request<{ id: string; closed: true }>(project(id) + '/close', undefined, 'POST', signal),
  movePreview: (id: string, path: string, signal?: AbortSignal) =>
    request<MovePreview>(
      project(id) + '/move-preview?path=' + encodeURIComponent(path),
      undefined,
      'GET',
      signal,
    ),
  move: (id: string, body: ProjectMove) => request<ProjectInfo>(project(id) + '/move', body, 'POST'),
  forgetRecent: (id: string, signal?: AbortSignal) =>
    request<{ projectId: string; forgotten: true }>(
      base + '/recent/' + encodeURIComponent(id),
      undefined,
      'DELETE',
      signal,
    ),
  workflow: (projectId: string, workflowId: string, signal?: AbortSignal) =>
    request<Resource<Workflow>>(workflow(projectId, workflowId), undefined, 'GET', signal),
  workflowForm: (projectId: string, workflowId: string, version?: number, signal?: AbortSignal) =>
    request<RunInputField[]>(
      workflow(projectId, workflowId) +
        '/form' +
        (version != null ? '?version=' + encodeURIComponent(String(version)) : ''),
      undefined,
      'GET',
      signal,
    ),
  createWorkflow: (projectId: string, body: WorkflowInput, signal?: AbortSignal) =>
    request<Resource<Workflow>>(project(projectId) + '/workflows', body, 'POST', signal),
  saveWorkflow: (projectId: string, workflowId: string, body: WorkflowSave, signal?: AbortSignal) =>
    request<Resource<Workflow>>(workflow(projectId, workflowId), body, 'PUT', signal),
  removeWorkflow: (projectId: string, workflowId: string, expectedVersion: number) =>
    request<{ id: string; deleted: true }>(
      workflow(projectId, workflowId) + '?expectedVersion=' + expectedVersion,
      undefined,
      'DELETE',
    ),
  validate: (projectId: string, graph: Graph, signal?: AbortSignal) =>
    request<{ valid: true }>(project(projectId) + '/validate', { graph }, 'POST', signal),
  startRun: (projectId: string, body: ProjectRunStart, signal?: AbortSignal) =>
    request<RunStartResult>(project(projectId) + '/runs', body, 'POST', signal),
  agents: (projectId: string, signal?: AbortSignal) =>
    request<Resource<AgentDefinition>[]>(project(projectId) + '/agents', undefined, 'GET', signal),
  agent: (projectId: string, agentId: string, version?: number, signal?: AbortSignal) =>
    request<Resource<AgentDefinition>>(
      project(projectId) +
        '/agents/' +
        encodeURIComponent(agentId) +
        (version != null ? '?version=' + encodeURIComponent(String(version)) : ''),
      undefined,
      'GET',
      signal,
    ),
  createAgent: (projectId: string, body: AgentCreate, signal?: AbortSignal) =>
    request<Resource<AgentDefinition>>(project(projectId) + '/agents', body, 'POST', signal),
  saveAgent: (projectId: string, agentId: string, body: AgentSave, signal?: AbortSignal) =>
    request<Resource<AgentDefinition>>(
      project(projectId) + '/agents/' + encodeURIComponent(agentId),
      body,
      'PUT',
      signal,
    ),
  testAgent: (projectId: string, body: AgentTestRequest, signal?: AbortSignal) =>
    // Trial runs can span several model steps; allow more time than ordinary requests.
    request<AgentTestResult>(project(projectId) + '/agents/test', body, 'POST', signal, 180000),
  run: (projectId: string, runId: string, signal?: AbortSignal) =>
    request<Snapshot & { live: boolean }>(
      project(projectId) + '/runs/' + encodeURIComponent(runId),
      undefined,
      'GET',
      signal,
    ),
  runs: (projectId: string, signal?: AbortSignal) =>
    request<ProjectRun[]>(project(projectId) + '/runs', undefined, 'GET', signal),
};

export type ProjectApi = typeof projects;
