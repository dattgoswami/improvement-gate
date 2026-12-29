/** GitHub Actions entrypoint. */

import { makeContext, escapeData } from './context.js';
import { run } from './run.js';
import { ConfigError } from './config.js';

let ctx = null;
try {
  ctx = makeContext(process.env);
  process.exitCode = await run(ctx);
} catch (error) {
  const message =
    error instanceof ConfigError || error?.name === 'ConfigError'
      ? error.message
      : ctx === null
        ? String(error?.message ?? error)
        : `Improvement Gate crashed: ${error?.stack ?? error}`;
  if (ctx) {
    ctx.log.error(message, { title: 'Improvement Gate' });
  } else {
    process.stdout.write(`::error title=Improvement Gate::${escapeData(message)}\n`);
  }
  try {
    ctx?.setOutput('passed', 'false');
  } catch {
    // outputs are best-effort during a crash
  }
  process.exitCode = 1;
}
