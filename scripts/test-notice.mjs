import { captureNotice } from '../src/lib/outbox-postgres.ts';

try {
  console.log(await captureNotice(process.env.TEST_NOTICE_RECIPIENT ?? ''));
} catch {
  console.error('test_mailbox_unavailable');
  process.exitCode = 1;
}
