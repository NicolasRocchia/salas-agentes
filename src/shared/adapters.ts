interface AdapterInfo {
  label: string;
  agentName: string;
  models: Record<string, string>;
}

export const ADAPTERS = {
  'claude-code': {
    label: 'Claude Code',
    agentName: 'Claude',
    models: { sonnet: 'Sonnet', haiku: 'Haiku, más liviano', opus: 'Opus, más capaz' },
  },
  codex: {
    label: 'Codex',
    agentName: 'Codex',
    models: { 'gpt-6-astra': 'GPT-6-Astra', 'gpt-5.6-luna': 'GPT-5.6-Luna, más rápido' },
  },
} satisfies Record<string, AdapterInfo>;

export type AdapterId = keyof typeof ADAPTERS;
export const ADAPTER_IDS = Object.keys(ADAPTERS) as AdapterId[];
export const modelsOf = (id: AdapterId): Record<string, string> => ADAPTERS[id].models;
