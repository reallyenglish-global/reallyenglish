// Key, navigation label, English and Chinese paths, recommended course keys.
export const solutions = [
  ["blend", "Blended learning solution", "/blended-learning-solutions", "/zh-cn/blended-learning-solutions", []],
  ["corporate", "Corporates", "/corporate-solutions", "/zh-cn/corporate-solutions", ["practical", "business", "writing", "wordmine", "kickoff", "reading"]],
  ["schools", "Private Language Schools", "/private-language-schools", "/zh-cn/private-language-schools", ["starter", "practical", "ielts", "wordmine"]],
  ["university", "Universities", "/university-solutions", "/zh-cn/university-solutions", ["academic", "practical", "ielts", "wordmine"]],
];
export const solutionFiles = [...new Set([
  ...solutions.flatMap(([key,,,,courses])=>[key,...courses]),
  'figure-0-en','figure-0-zh','figure-1-en','figure-1-zh','support',
])].map(key=>`solution-${key}.webp`);
