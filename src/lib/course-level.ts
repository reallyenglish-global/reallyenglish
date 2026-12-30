// Only labelled, visible rows are evidence. Component levels may disagree;
// do not pick the first, combine ranges or infer a level from exam scores.
export function courseLevel(lines: string[]): string | undefined {
  let value: string | undefined;
  let key: string | undefined;
  for (const line of lines) {
    const label = /^\s*(?:level|cefr level|course level|级别|水平级别|课程级别|等级|适合水平)\s*[:：]/i.exec(line);
    if (!label) continue;
    const [first, ...scores] = line.slice(label[0].length).split(/[|｜]/);
    const level = first.trim();
    const match = /^CEFR\s+([ABC][12])(?:\s*[-–—]\s*([ABC][12]))?$/.exec(level);
    if (!match || scores.some(score => /CEFR|\b[ABC][12]\b/i.test(score))) return;
    const [, low, high] = match;
    if (high && high < low) return;
    const range = `${low}:${high ?? low}`;
    if (key && key !== range) return;
    key = range;
    value ??= level;
  }
  return value;
}
