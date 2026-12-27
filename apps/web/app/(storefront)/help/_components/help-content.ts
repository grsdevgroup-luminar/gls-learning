/** Help center answers. They describe how the platform works today: if a flow
 *  changes (login codes, invitations, refunds, certificates…), update
 *  the matching answer. Refund answers must agree with /terms. */

export type HelpTopic = "Account" | "Payments" | "Learning" | "Certificates" | "Teams and partners";
export const HELP_TOPICS: HelpTopic[] = ["Account", "Payments", "Learning", "Certificates", "Teams and partners"];

export type HelpArticle = {
  /** Used in the address (/help#id), so don't rename once published. */
  id: string;
  topic: HelpTopic;
  question: string;
  /** Paragraphs shown first. */
  answer: string[];
  /** Numbered steps shown after the answer. */
  steps?: string[];
  link?: { href: string; label: string };
  /** Extra words people may search for. */
  keywords?: string;
};

export const HELP_ARTICLES: HelpArticle[] = [
  // ── Account ──
  {
    id: "log-in",
    topic: "Account",
    question: "How do I log in without a password?",
    answer: ["You don't need a password. Each time you log in, we email you a 6-digit code."],
    steps: [
      "Open the login page and enter your account's email address.",
      "Find the code in your email. It works once and expires after 10 minutes.",
      "Enter the code to log in.",
    ],
    link: { href: "/login", label: "Go to login" },
    keywords: "sign in signin otp one-time forgot forgotten reset passwordless locked out",
  },
  {
    id: "login-code",
    topic: "Account",
    question: "My login code didn't arrive or doesn't work",
    answer: ["Codes usually arrive quickly, but email can be slow. Try these steps:"],
    steps: [
      "Check your spam folder, and that you entered the email address you signed up with.",
      "Wait a minute, then select Resend code.",
      "Use the newest code. Asking for a new one cancels the one before it.",
      "After 5 tries a code stops working, so request another. There's also a limit on how many you can request, so you may need to wait an hour or longer.",
    ],
    link: { href: "/contact", label: "Contact us" },
    keywords: "otp verification expired invalid wrong email missing not received password sign in",
  },
  {
    id: "change-name",
    topic: "Account",
    question: "How do I change my name or phone number?",
    answer: [
      "Open your account settings, edit your details and select Save changes.",
      "Your name is printed on your certificates, so check it before you finish a course. Changing it later doesn't change certificates you already have.",
    ],
    link: { href: "/account", label: "Open account settings" },
    keywords: "profile edit update details spelling",
  },
  {
    id: "change-email-country",
    topic: "Account",
    question: "Can I change my email address or country?",
    answer: ["You can't change your email address yourself, or your country once it's set. Contact us from your current email address and tell us what needs to change."],
    link: { href: "/contact", label: "Contact us" },
    keywords: "wrong country location",
  },
  {
    id: "reminder-emails",
    topic: "Account",
    question: "How do I stop reminder emails?",
    answer: ["Open your account settings and turn off the email reminders you don't want. You'll still get important messages, such as receipts and login codes."],
    link: { href: "/account", label: "Open account settings" },
    keywords: "unsubscribe notifications marketing",
  },
  // ── Payments ──
  {
    id: "payment-methods",
    topic: "Payments",
    question: "How can I pay?",
    answer: ["You'll see the options available to you at checkout. They can include credit or debit card, PayPal, and SSLCommerz for local methods such as bKash and Nagad."],
    keywords: "visa mastercard amex stripe mobile banking method",
  },
  {
    id: "currency",
    topic: "Payments",
    question: "Which currency will I be charged in?",
    answer: ["You're charged in Australian dollars (AUD). A price shown in your own currency is an estimate, and your bank may use a different rate or add a fee."],
    keywords: "aud exchange rate price usd bdt conversion",
  },
  {
    id: "checkout-location",
    topic: "Payments",
    question: "Why can't checkout confirm my location?",
    answer: ["Prices can differ between countries, so we may check that you're in the country on your account."],
    steps: [
      "Turn off any VPN or proxy and try again.",
      "Check that your account has the right country.",
      "If it's wrong, or you're travelling, contact us.",
    ],
    link: { href: "/contact", label: "Contact us" },
    keywords: "vpn country mismatch blocked payment failed",
  },
  {
    id: "discount-code",
    topic: "Payments",
    question: "How do I use a discount code or store credit?",
    answer: ["Enter your code in the cart or at checkout, and the total updates before you pay. If you have store credit, you can choose to use it at checkout."],
    link: { href: "/cart", label: "Go to your cart" },
    keywords: "coupon promo voucher referral balance",
  },
  {
    id: "receipt",
    topic: "Payments",
    question: "Where is my receipt?",
    answer: ["We email your receipt after you pay. You can also download it at any time from Billing in your dashboard."],
    link: { href: "/dashboard/billing", label: "Open billing" },
    keywords: "invoice order id purchase history pdf tax",
  },
  {
    id: "refund",
    topic: "Payments",
    question: "How do I ask for a refund?",
    answer: [
      "Contact us with your Order ID, which is on your receipt, and tell us what went wrong. We review each request.",
      "Approved refunds are normally returned as store credit, and a fully refunded course is removed from your account. This doesn't affect your rights under Australian Consumer Law.",
    ],
    link: { href: "/terms#refunds", label: "Read the refund terms" },
    keywords: "money back cancel return",
  },
  // ── Learning ──
  {
    id: "start-course",
    topic: "Learning",
    question: "Where do I find my courses?",
    answer: ["Log in and open your dashboard. Select a course to start, or to carry on from where you stopped."],
    link: { href: "/dashboard", label: "Open your dashboard" },
    keywords: "access begin continue missing enrolled",
  },
  {
    id: "locked-lesson",
    topic: "Learning",
    question: "Why is my next lesson locked?",
    answer: ["Lessons open in order. Finish the one before it first. If that's a quiz, you need to pass it, and if it has written answers, they need to be marked."],
    keywords: "unlock previous sequence cannot open",
  },
  {
    id: "quiz-retake",
    topic: "Learning",
    question: "What if I don't pass a quiz?",
    answer: ["Review your answers and select Retake quiz to try again. If your quiz is still being marked, you can retake it once you have the result."],
    keywords: "fail exam attempt score assessment",
  },
  {
    id: "quiz-pending",
    topic: "Learning",
    question: "Why does my quiz say it's pending review?",
    answer: ["Multiple-choice answers are marked straight away, but a person marks written answers. The score you see until then isn't final. Your marks and any feedback appear in the quiz when it's done."],
    keywords: "written answer grading marking exam result waiting",
  },
  {
    id: "video-problem",
    topic: "Learning",
    question: "A video won't play. What can I do?",
    answer: ["If it says the video is being prepared, it will start by itself when it's ready. Otherwise:"],
    steps: [
      "Reload the page and check your internet connection.",
      "Update your browser, or try a different one.",
      "Turn off browser extensions such as ad blockers.",
      "If it still won't play, send us the course and lesson name.",
    ],
    link: { href: "/contact", label: "Contact us" },
    keywords: "black screen buffering loading stuck stream",
  },
  {
    id: "download-videos",
    topic: "Learning",
    question: "Can I download course videos?",
    answer: ["No, videos can only be watched online. Your email address appears on them to discourage copying. If a lesson includes files to keep, you'll find them in its Resources tab."],
    keywords: "offline save watermark materials slides",
  },
  // ── Certificates ──
  {
    id: "get-certificate",
    topic: "Certificates",
    question: "When do I get my certificate?",
    answer: ["You get it automatically when you've completed every lesson and passed any required quizzes. We'll notify you, and you can view, download or share it from Certificates in your dashboard."],
    link: { href: "/dashboard/certificates", label: "Open your certificates" },
    keywords: "pdf completion finish download linkedin",
  },
  {
    id: "verify-certificate",
    topic: "Certificates",
    question: "How do I check that a certificate is genuine?",
    answer: ["Scan its QR code, or enter its certificate number or unique ID on our verification page. You'll see the holder's name, course and dates. This also works for certificates moved over from our previous website."],
    link: { href: "/verify", label: "Verify a certificate" },
    keywords: "employer validate authentic fake old legacy",
  },
  {
    id: "certificate-mistake",
    topic: "Certificates",
    question: "There's a mistake on my certificate",
    answer: ["Contact us with your certificate number and the correct details. We may ask for proof before changing a name."],
    link: { href: "/contact", label: "Contact us" },
    keywords: "wrong name spelling correct fix date",
  },
  // ── Teams and partners ──
  {
    id: "team-training",
    topic: "Teams and partners",
    question: "Can you train my whole team?",
    answer: ["Yes. With an organisation account, you can invite your people, see the courses set up for your team and follow how training is going. Tell us how many people you have and which standards you need."],
    link: { href: "/contact", label: "Ask about team training" },
    keywords: "company business employees group organisation bulk seats",
  },
  {
    id: "invitation",
    topic: "Teams and partners",
    question: "My invitation link doesn't work",
    answer: ["Invitations expire after 7 days, and only work with the email address they were sent to. Check that you're using that address. If the link has expired, ask the person who invited you to send a new one."],
    keywords: "join organisation partner expired invite",
  },
  {
    id: "become-instructor",
    topic: "Teams and partners",
    question: "How do I become an instructor?",
    answer: ["Fill in the application with your expertise and background. We review each one and email you our decision."],
    link: { href: "/teach", label: "Apply to teach" },
    keywords: "teach trainer create course apply",
  },
  {
    id: "become-partner",
    topic: "Teams and partners",
    question: "How do I become a delivery partner?",
    answer: ["Delivery partners earn commission when people buy through their link or code. You apply while creating a new account, so if you already have one, contact us first."],
    link: { href: "/partner", label: "See the partner programme" },
    keywords: "affiliate referral commission reseller",
  },
];
