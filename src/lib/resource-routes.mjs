export const caseEn='/reallyenglish-case-studies';
export const caseZh='/zh-cn/reallyenglish-case-studies';
export const blogPages=['/blog','/blog/page/2','/blog/page/3'];
export const indexes=[caseEn,caseZh,...blogPages,'/blog/page/1','/blog/all'];
// Stable id, exact reference path, collection, number of inline illustrations.
export const articles = [
  ["cases0", "/case-study-university-0-0-5-1", "cases", 0],
  ["cases1", "/case-study-university-2", "cases", 0],
  ["cases2", "/case-study-business-1", "cases", 0],
  ["cases3", "/case-study-university-0-0-3", "cases", 0],
  ["cases4", "/case-study-university-0-0-6", "cases", 0],
  ["cases5", "/case-study-business-0-0-2", "cases", 0],
  ["cases6", "/case-study-university-0-1-1", "cases", 0],
  ["cases7", "/case-study-business-0-3", "cases", 0],
  ["cases8", "/case-study-university-0-0-5", "cases", 0],
  ["china0", "/zh-cn/case-study-airline-china-eastern", "china", 0],
  ["china1", "/zh-cn/case-study-business-china-2", "china", 0],
  ["china2", "/zh-cn/case-study-china-nuniversity-1", "china", 0],
  ["post0", "/blog/bridging-the-gap-enhancing-online-language-learning-with-structured-self-study", "blog", 0],
  ["post1", "/blog/embracing-the-future-of-english-learning-harnessing-ai-to-empower-language-learners-worldwide", "blog", 0],
  ["post2", "/blog/unlocking-language-mastery-a-cutting-edge-platform-that-empowers-learners-to-thrive-in-the-digital-age", "blog", 0],
  ["post3", "/blog/how-long-does-it-take-to-achieve-an-ielts-score-of-6.5", "blog", 0],
  ["post4", "/blog/ever-wondered-how-you-can-keep-learners-studying-outside-of-the-classroom", "blog", 0],
  ["post5", "/blog/learner-engagement-is-a-big-problem-in-digital-learning-who-said-that", "blog", 0],
  ["post6", "/blog/learner-engagement-with-digital-learning-content-is-it-the-in-the-room", "blog", 0],
  ["post7", "/blog/academic-english-knowing-the-rules-of-engagement", "blog", 1],
  ["post8", "/blog/new-spoken-roleplay", "blog", 2],
  ["post9", "/blog/we-put-the-learner-at-the-centre-of-our-courses.-this-is-why-they-love-them-but-dont-take-our-word-for-it", "blog", 0],
  ["post10", "/blog/hospitality-english-yes-were-excited-too-sneak-peek-inside", "blog", 0],
  ["post11", "/blog/learners-use-our-app-to-access-their-courses-heres-why", "blog", 0],
  ["post12", "/blog/10-reasons-why-you-should-choose-digital-learning-solutions", "blog", 0],
  ["post13", "/blog/digital-learning-just-became-even-more-powerful-heres-why", "blog", 0],
  ["post14", "/blog/practical-english-new-edition-0", "blog", 0],
  ["post15", "/blog/key-questions-to-ask-when-choosing-digital-learning-content", "blog", 0],
  ["post16", "/blog/practical-english-new-edition", "blog", 0],
  ["post17", "/blog/cutting-through-the-noise-choosing-digital-english-language-learning-solutions-for-your-learners", "blog", 1],
  ["post18", "/blog/press-release-wednesday-15-may", "blog", 0],
  ["post19", "/blog/how-to-motivate-the-unmotivated", "blog", 0],
  ["post20", "/blog/reallyenglish-targets-global-expansion-with-unique-blend-of-mobile-delivery-and-content-rich-learning", "blog", 0],
];
export const resourceFiles=['cases','china',...articles.flatMap(([id,,,n])=>[
  id,...Array.from({length:n},(_,i)=>`${id}-${i}`),
])].map(name=>`resource-${name}.webp`);
