export type RunInputField = {
  key: string;
  node: string;
  port: string;
  name: string;
  description?: string;
  type: string;
  required: boolean;
  defaultValue?: unknown;
  order: number;
  source: 'start' | 'input';
};
