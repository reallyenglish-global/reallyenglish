import { processOne } from '../src/lib/outbox.ts';

try {
  const outcome = await processOne();
  console.log(outcome);
  if (outcome === 'dead') process.exitCode = 2;
} catch {
  // Never print upstream errors, submitted data, database paths or credentials.
  console.error('outbox_unavailable');
  process.exitCode = 1;
}
