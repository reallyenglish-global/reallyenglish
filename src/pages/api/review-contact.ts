import { boundedText, confirmed, maxBytes } from '../../lib/review-contact';
import type { APIRoute } from 'astro';
import { syntheticContact } from '../../lib/review';

// A single low-volume review instance. No IPs, identifiers or form data retained.
const attempts: number[] = [];
function admit() {
  const now = performance.now();
  while (attempts.length && attempts[0] <= now - 60_000) attempts.shift();
  if (attempts.length >= 12) return false;
  attempts.push(now);
  return true;
}

const result = (status: number) => Response.json({ delivered: status === 200 }, {
  status, headers: { 'Cache-Control': 'no-store' },
});

function validate(text: string) {
  const data = JSON.parse(text);
  // None of the allowed keys or values contains a colon. Reject duplicate keys too.
  if (!data || Array.isArray(data) || Object.keys(data).length !== 4 || text.split(':').length !== 5) return;
  const { locale, topic, consent, submissionId } = data;
  if ((locale !== 'en' && locale !== 'zh-cn') || (topic !== 'course' && topic !== 'partnership' && topic !== 'trial')
    || consent !== true || typeof submissionId !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(submissionId)) return;
  return { locale, topic, consent, submissionId };
}

export const POST: APIRoute = async ({ request, url }) => {
  const headers = request.headers;
  if (!syntheticContact(headers.get('host') || '')) return result(404);
  if (headers.get('origin') !== 'https://web.reallyenglish.com') return result(403);
  if (url.search || url.pathname !== '/api/review-contact') return result(400);
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(headers.get('content-type') || '')
    || headers.has('content-encoding')) return result(415);
  if (Number(headers.get('content-length')) > maxBytes) return result(413);
  let submission;
  try {
    submission = validate(await boundedText(request));
  } catch {
    return result(400);
  }
  if (!submission) return result(400);
  if (!admit()) return result(429);
  try {
    const response = await fetch('http://127.0.0.1:19371/submit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(submission),
      redirect: 'error', signal: AbortSignal.timeout(12_000),
    });
    return result(await confirmed(response) ? 200 : 502);
  } catch {
    return result(502);
  }
};
