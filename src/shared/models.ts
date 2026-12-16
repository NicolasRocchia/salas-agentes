export const CLAUDE_MODELS = ['sonnet', 'haiku', 'opus'] as const;
export type ClaudeModel = (typeof CLAUDE_MODELS)[number];
