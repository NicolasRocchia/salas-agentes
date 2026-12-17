export const MAX_MODEL_CHARS = 80;
// Empieza con letra o número para que no se pueda leer como una opción del comando.
export const MODEL_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._:/\\[\\]-]*$';

interface AdapterInfo {
  label: string;
  agentName: string;
  models: Record<string, string>;
}

export const ADAPTERS = {
  'claude-code': {
    label: 'Claude Code',
    agentName: 'Claude',
    // Claude Code no informa su catálogo: estos son alias, que apuntan siempre a la versión vigente.
    models: { fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku, más liviano' },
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
