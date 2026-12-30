// Both hops accept only small JSON documents, including chunked bodies.
export const maxBytes = 512;
export async function boundedText(message: Request | Response) {
  const reader = message.body?.getReader();
  if (!reader) throw Error('missing body');
  const bytes = new Uint8Array(maxBytes);
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (size + value.length > maxBytes) {
      void reader.cancel().catch(() => {});
      throw Error('body too large');
    }
    bytes.set(value, size);
    size += value.length;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size));
}

// The isolated relay attests to readback; never forward its raw response.
export async function confirmed(response: Response) {
  if (response.status !== 200) {
    void response.body?.cancel().catch(() => {});
    return false;
  }
  const text = await boundedText(response);
  const receipt = JSON.parse(text);
  return receipt?.delivered === true && Object.keys(receipt).length === 1 && text.split(':').length === 2;
}
