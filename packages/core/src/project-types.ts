import type { AgentDefinition } from '@weave/agent-node';
import type { Graph, Values } from '@weave/workflow';
import type { Workflow, Summary, Resource } from './public';

export const PROJECT_FORMAT = 'weave.project/1';
export const RESOURCE_FORMAT = 'weave.resource/1';
export const RUN_FORMAT = 'weave.run/1';
export const LOCAL_FORMAT = 'weave.local/1';

export type ProjectTemplateSummary = {
  id: string;
  name: string;
  description: string;
  workflows: { id: string; name: string; nodes: number }[];
  agents: { id: string; name: string }[];
  prerequisites: string[];
  defaultWorkflow: string;
};

export type RecentProject = {
  projectId: string;
  path: string;
  name: string;
  lastOpenedAt: string;
  exists: boolean;
  templateId?: string;
};

export type ProjectTemplateRef = { id: string; name: string; version: number };
export type ProjectHandoff = { from: string; output: string; to: string; input: string };

export type ProjectModule = {
  name: string;
  description?: string;
  graph?: Graph;
  layout?: Record<string, { x: number; y: number }>;
  builtIn?: boolean;
  form?: Values;
};

export type ProjectContext = {
  name: string;
  description?: string;
  scope: 'project' | 'workflow' | 'run' | 'subgraph';
  content?: string;
  rules?: Values;
};

export type MissingDependency = {
  kind: 'model' | 'credential' | 'agent' | 'module' | 'tool' | 'git' | 'file';
  id: string;
  reason: string;
};

export type ProjectRun = Summary & { live: boolean };

export type ProjectInfo = {
  id: string;
  name: string;
  path: string;
  createdAt: string;
  updatedAt: string;
  defaultModelId?: string;
  template?: ProjectTemplateRef;
  handoffs: ProjectHandoff[];
  workflows: Resource<Workflow>[];
  agents: Resource<AgentDefinition>[];
  modules: Resource<ProjectModule>[];
  contexts: Resource<ProjectContext>[];
  runs: ProjectRun[];
  missing: MissingDependency[];
  workspaceVersion: number;
};

export type MovePreview = {
  projectId: string;
  from: string;
  to: string;
  contents: string[];
  kept: string[];
  requiresReauth: string[];
  activeRuns: number;
  target?: { projectId: string; name: string; path: string };
};

export type ProjectCreate = {
  name: string;
  path: string;
  templateId?: string;
  defaultModelId?: string;
};

export type ProjectOpen = { path: string; saveAs?: boolean };

export type ProjectUpdate = {
  name?: string;
  defaultModelId?: string | null;
};

export type ProjectRunStart = {
  workflowId: string;
  version?: number;
  inputs: Values;
  title?: string;
};
