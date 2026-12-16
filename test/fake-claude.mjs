import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const print = (message) => console.log(JSON.stringify(message));

if (args.includes('--version')) {
  console.log(process.env.FAKE_VERSION ?? '2.1.348 (Claude Code)');
  process.exit();
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const prompt = JSON.parse(line).message.content;
  print({ type: 'system', subtype: 'init', session_id: 'abc' });
  if (prompt === 'cuelga') return;
  if (prompt === 'explota') {
    console.error(`falló con ${process.env.SALAS_TOKEN}`);
    process.exit(3);
  }
  if (prompt === 'perdida') {
    print({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['No conversation found with session ID: x'] });
  } else if (prompt === 'sin login') {
    print({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' });
  } else {
    print({ type: 'result', subtype: 'success', is_error: false, result: prompt, total_cost_usd: 0.5 });
  }
});
