export const DEFAULT_MAX_OUTPUT = 65_536;

export type Protocol = 'chat' | 'responses';
export type Model = {
  id: string;
  protocol: Protocol;
  baseURL: string;
  window: number;
  maxOutput: number;
  outputCapability?: number;
  maxInput?: number;
  tools?: boolean;
  temperature?: number;
  thinking?: boolean;
  provider?: string;
  credential?: string;
};
export function deepseek(
  id: string,
  window: number,
  maxOutput: number,
  protocol: Protocol = 'chat',
): Model {
  return {
    id,
    window,
    maxOutput,
    protocol,
    baseURL: 'https://api.deepseek.com',
    provider: 'deepseek',
    tools: true,
  };
}
export type Call = { type: 'tool-call'; id: string; name: string; arguments: unknown; invalid?: string };
export type Text = { type: 'text'; text: string };
export type Block =
  | Text
  | Call
  | { type: 'reasoning-summary'; text: string }
  | { type: 'provider-data'; source: string; data: unknown };
export type Message =
  | { role: 'user' | 'system'; content: Text[] }
  | { role: 'assistant'; content: Block[] }
  | {
      role: 'tool';
      content: { type: 'tool-result'; callId: string; status: 'success' | 'error'; content: string }[];
    };
export const message = (text: string, role: 'user' | 'system' = 'user'): Message => ({
  role,
  content: [{ type: 'text', text }],
});
export type Definition = { name: string; description: string; parameters: Record<string, unknown> };
export type Usage = { input?: number; output?: number; cachedInput?: number };
export type Progress =
  | { type: 'text' | 'reasoning-summary' | 'arguments'; text: string; index?: number }
  | { type: 'retry'; attempt: number; delay: number }
  | { type: 'usage'; usage: Usage };
export type Request = {
  messages: Message[];
  tools?: Definition[];
  maxOutput?: number;
  temperature?: number;
  signal?: AbortSignal;
  onEvent?: (event: Progress) => void;
};
export type Reply = { usage?: Usage; stopReason?: string; text: string; blocks: Block[] } & (
  { status: 'completed' } | { status: 'incomplete' | 'failed' | 'cancelled'; code: string }
);
export interface Client {
  model: Model;
  complete(request: Request): Promise<Reply>;
  stream(request: Request): Promise<Reply>;
}
export const sourceOf = (m: Model) => JSON.stringify([m.provider, m.baseURL, m.protocol, m.id]);
export function validateModel(m: Model) {
  if (
    !m.id?.trim() ||
    !['chat', 'responses'].includes(m.protocol) ||
    !/^https?:$/.test(new URL(m.baseURL).protocol) ||
    [m.maxOutput, m.window, m.maxInput ?? 1, m.outputCapability ?? 1].some((n) => !Number.isSafeInteger(n) || n <= 0) ||
    m.maxOutput >= m.window
  )
    throw Error('INVALID_MODEL');
  if (m.outputCapability !== undefined && m.maxOutput > m.outputCapability)
    throw Error('MODEL_OUTPUT_LIMIT ' + m.id + ' ' + m.outputCapability);
}
