import { text } from 'node:stream/consumers';

const args = process.argv.slice(2);
const print = (message) => console.log(JSON.stringify(message));
const scene = args.find((arg) => arg.startsWith('--escena='))?.slice('--escena='.length);

if (args.includes('--version')) {
  console.log(process.env.FAKE_VERSION ?? 'codex-cli 0.153.4');
  process.exit();
}

const sent = await text(process.stdin);
const prompt = scene ?? sent;
if (prompt === 'muere') process.exit(401);
if (prompt === 'perdida') {
  console.error('Error: thread/resume failed: no rollout found for thread id x');
  process.exit(1);
}
print({ type: 'thread.started', thread_id: 'abc' });
print({ type: 'turn.started' });
if (prompt === 'cuelga') setInterval(() => {}, 1000);
else if (prompt === 'falla') {
  const message = JSON.stringify({ status: 400, error: { message: `modelo no disponible ${process.env.SALAS_TOKEN}` } });
  print({ type: 'error', message });
  print({ type: 'turn.failed', error: { message } });
  process.exitCode = 1;
} else if (prompt === 'sin login') {
  print({ type: 'turn.failed', error: { message: 'unexpected status 401 Unauthorized' } });
  process.exitCode = 1;
} else if (prompt === 'lista') {
  print({ type: 'turn.failed', error: { message: ['uno', 'dos'] } });
  process.exitCode = 1;
} else {
  const say = (text) => print({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text } });
  say('Voy a leer la sala.');
  print({ type: 'item.completed', item: { id: 'item_2', type: 'mcp_tool_call', server: 'salas', tool: 'read', status: 'completed' } });
  if (prompt !== 'calla') say(prompt);
  print({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 4, output_tokens: 2 } });
}
