export const MAX_MODEL_CHARS = 80;
// Empieza con letra o número para que no se pueda leer como una opción del comando.
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:\/\[\]-]*$/;
export const isModelName = (model: string): boolean => model.length <= MAX_MODEL_CHARS && MODEL_NAME.test(model);

export type ModelNote = 'lighter' | 'faster';

export interface AdapterInfo {
  label: string;
  agentName: string;
  models: Record<string, string>;
  notes: Record<string, ModelNote>;
  initialModel: string | null;
  install: string;
  installMac: string;
  npmInstall?: string;
  guide: string;
}

export const ADAPTERS = {
  'claude-code': {
    label: 'Claude Code',
    agentName: 'Claude',
    // Claude Code no informa su catálogo: estos son alias, que apuntan siempre a la versión vigente.
    models: { fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' },
    notes: { haiku: 'lighter' },
    // El predeterminado de Claude Code puede ser el modelo que más uso gasta.
    initialModel: 'sonnet',
    install: 'irm https://claude.ai/install.ps1 | iex',
    installMac: 'curl -fsSL https://claude.ai/install.sh | bash',
    guide: 'https://code.claude.com/docs/en/setup',
  },
  codex: {
    label: 'Codex',
    agentName: 'Codex',
    models: { 'gpt-6-astra': 'GPT-6-Astra', 'gpt-5.6-luna': 'GPT-5.6-Luna' },
    notes: { 'gpt-5.6-luna': 'faster' },
    initialModel: null,
    install: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
    installMac: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
    npmInstall: 'npm install -g @openai/codex',
    guide: 'https://developers.openai.com/codex/cli',
  },
} satisfies Record<string, AdapterInfo>;

export type AdapterId = keyof typeof ADAPTERS;
export const ADAPTER_IDS = Object.keys(ADAPTERS) as AdapterId[];
export const modelsOf = (id: AdapterId): Record<string, string> => ADAPTERS[id].models;
export const modelNotesOf = (id: AdapterId): Record<string, ModelNote> => ADAPTERS[id].notes;
