import { deepseek, type Client, type Reply, type Request, type Block } from '@weave/llm-api';
export const model = deepseek('fixture', 128000, 8000);
export function call(name: string, args: unknown = {}, id = name): Block {
  return { type: 'tool-call', id, name, arguments: args };
}
export function answer(text: string, ...blocks: Block[]): Reply {
  return {
    status: 'completed',
    text,
    blocks: [...(text ? [{ type: 'text' as const, text }] : []), ...blocks],
    usage: { input: 100, output: 10 },
  };
}
export function scripted(...responses: (Reply | ((r: Request) => Reply | Promise<Reply>))[]) {
  const requests: Request[] = [];
  async function send(request: Request) {
    requests.push(request);
    const next = responses.shift();
    if (!next) throw Error('UNEXPECTED_MODEL_CALL');
    return typeof next === 'function' ? next(request) : next;
  }
  const client: Client = { model, complete: send, stream: send };
  return { client, requests };
}
