import { define, schema, validateQuestions, ask, type Question } from '@weave/tool';
export function askUser(maxQuestions = 5, maxOptions = 6) {
  const option = schema({ label: { type: 'string' }, recommended: { type: 'boolean' } }, ['label']);
  const question = schema(
    {
      type: { enum: ['text', 'single_select', 'multi_select'] },
      question: { type: 'string' },
      required: { type: 'boolean' },
      allow_custom: { type: 'boolean' },
      options: { type: 'array', maxItems: maxOptions, items: option },
    },
    ['type', 'question'],
  );
  return define<{ questions: Question[] }>(
    'ask_user',
    '询问用户，等待整组正式回答。推荐选项不自动选中。',
    schema({ questions: { type: 'array', minItems: 1, maxItems: maxQuestions, items: question } }),
    ({ questions }) => ask({ kind: 'business', title: '需要你的回答', questions }),
    { validate: ({ questions }) => validateQuestions(questions, maxQuestions, maxOptions) },
  );
}
