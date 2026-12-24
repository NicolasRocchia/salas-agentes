export const MAX_MODEL_CHARS = 80;
// Empieza con letra o número para que no se pueda leer como una opción del comando.
export const MODEL_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._:/\\[\\]-]*$';

export interface AdapterInfo {
  label: string;
  agentName: string;
  models: Record<string, string>;
  initialModel: string | null;
  account: string;
  install: string;
  installMac: string;
  otherInstall?: string;
  guide: string;
  login: string;
}

export const ADAPTERS = {
  'claude-code': {
    label: 'Claude Code',
    agentName: 'Claude',
    // Claude Code no informa su catálogo: estos son alias, que apuntan siempre a la versión vigente.
    models: { fable: 'Fable', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku, más liviano' },
    // El predeterminado de Claude Code puede ser el modelo que más uso gasta.
    initialModel: 'sonnet',
    account: 'Usa tu cuenta de Claude. Hace falta un plan pago o una cuenta de Console con crédito: el plan gratuito no lo incluye.',
    install: 'irm https://claude.ai/install.ps1 | iex',
    installMac: 'curl -fsSL https://claude.ai/install.sh | bash',
    guide: 'https://code.claude.com/docs/en/setup',
    login: 'abrí una terminal, corré "claude" y usá /login',
  },
  codex: {
    label: 'Codex',
    agentName: 'Codex',
    models: { 'gpt-6-astra': 'GPT-6-Astra', 'gpt-5.6-luna': 'GPT-5.6-Luna, más rápido' },
    initialModel: null,
    account: 'Usa tu cuenta de ChatGPT, con un plan que incluya Codex, o una clave de API de OpenAI.',
    install: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
    installMac: 'brew install --cask codex',
    otherInstall: 'Si ya tenés Node: npm install -g @openai/codex',
    guide: 'https://developers.openai.com/codex/cli',
    login: 'abrí una terminal y corré "codex login"',
  },
} satisfies Record<string, AdapterInfo>;

export type AdapterId = keyof typeof ADAPTERS;
export const ADAPTER_IDS = Object.keys(ADAPTERS) as AdapterId[];
export const modelsOf = (id: AdapterId): Record<string, string> => ADAPTERS[id].models;
