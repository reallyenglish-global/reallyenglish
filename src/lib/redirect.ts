const campaignKeys = new Set(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']);

// The destination is a validated manifest path, never a request parameter.
export function redirectLocation(path: string, params: URLSearchParams): string {
  const campaign = new URLSearchParams();
  const seen = new Set<string>();
  for (const [key, value] of params) {
    if (!campaignKeys.has(key)) continue;
    if (seen.has(key)) {
      campaign.delete(key);
      continue;
    }
    seen.add(key);
    if (value.length <= 128 && value.trim() && /^[\p{L}\p{M}\p{N} ._~+&-]+$/u.test(value)) {
      campaign.append(key, value);
    }
  }
  return campaign.size ? `${path}?${campaign}` : path;
}
