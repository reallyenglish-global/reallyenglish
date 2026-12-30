import {isWebReview} from './review';

// Advertise only actual page pairs in the review pilot.
export const enquiryText = {
  en: {name:'English', short:'EN', language:'Language', skip:'Skip to content',
    trial:'START A FREE TRIAL', contact:'Contact us',
    request:'Contact us to arrange a free trial.',
    details:'For course enquiries or a free trial, contact us by email or phone.'},
  'zh-cn': {name:'简体中文', short:'中文', language:'切换语言', skip:'跳至正文',
    trial:'免费试用', contact:'联系我们', request:'如需安排试用，请联系我们。',
    details:'如需咨询课程或安排试用，请通过以下方式联系我们。'},
  'ms-my': {name:'Bahasa Melayu', short:'MS', menu:'Menu', nav:'Navigasi utama', home:'Laman utama', privacy:'Dasar privasi (Inggeris)',
    language:'Bahasa', skip:'Langkau ke kandungan', courses:'Kursus',
    trial:'Percubaan percuma', contact:'Hubungi kami',
    request:'Hubungi kami untuk mengatur percubaan percuma.',
    details:'Untuk pertanyaan tentang kursus atau percubaan percuma, hubungi kami melalui e-mel atau telefon.'},
  'vi-vn': {name:'Tiếng Việt', short:'VI', menu:'Trình đơn', nav:'Điều hướng chính', home:'Trang chủ', privacy:'Chính sách quyền riêng tư (tiếng Anh)',
    language:'Ngôn ngữ', skip:'Chuyển đến nội dung', courses:'Khóa học',
    trial:'Dùng thử miễn phí', contact:'Liên hệ với chúng tôi',
    request:'Liên hệ với chúng tôi để đăng ký dùng thử miễn phí.',
    details:'Để tìm hiểu về các khóa học hoặc đăng ký dùng thử miễn phí, vui lòng liên hệ với chúng tôi qua email hoặc điện thoại.'},
} as const;
export type EnquiryLocale = keyof typeof enquiryText;
export const pilotLocales = ['ms-my','vi-vn'] as const satisfies readonly EnquiryLocale[];
export type PilotLocale = typeof pilotLocales[number];
export const enquiryPaths = {home:'',trial:'/individual-org-direct',contact:'/contact-reallyenglish',courses:'/courses'} as const;
export function enquiryPath(locale:EnquiryLocale, page:keyof typeof enquiryPaths) {
  return (locale==='en'?'':'/'+locale)+enquiryPaths[page] || '/';
}
export function pilotRoute(host:string,path:string) {
  if (!isWebReview(host)) return;
  for (const locale of pilotLocales) {
    for (const page of ['home','trial','contact','courses'] as const) {
      if (path===enquiryPath(locale,page)) return {locale,page};
    }
  }
}