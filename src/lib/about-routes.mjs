export const aboutRoutes = [
  ["values", "Our values", "/our-values", "/zh-cn/our-values"],
  ["voices", "Testimonials", "/reallyenglish-testimonials", "/zh-cn/reallyenglish-testimonials"],
  ["delivery", "How we deliver", "/how-we-deliver", "/zh-cn/how-we-deliver"],
  ["team", "Meet the team", "/meet-the-senior-team", "/zh-cn/meet-the-senior-team"],
];
export const teamSizes={en:13,zh:14};
export const aboutFiles=[
  'values-en','values-zh','voices','delivery','team','photo','network',
  ...Array.from({length:8},(_,i)=>`icon-${i}`),
  ...Object.entries(teamSizes).flatMap(([lang,count])=>Array.from({length:count},(_,i)=>`team-${lang}-${i}`)),
].map(name=>`about-${name}.webp`);
