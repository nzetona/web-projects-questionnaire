import type { Condition, Definition, Localized, Option } from "./types.ts";
import {
  projectToRuntime,
  type QuestionDefinition,
  type QuestionnaireV2,
  type ServiceDefinition,
  type StepDefinition,
  type StepPlacement,
} from "./v2.ts";

const text = (en: string, ar: string): Localized => ({ en, ar });

const option = (value: string, en: string, ar: string): Option => ({
  value,
  label: text(en, ar),
});

const always: Condition = { op: "always" };

const specify = text("Please specify", "يرجى التوضيح");

const timelineNotice = text(
  "These requirements may affect the project timeline and cost. We will confirm the details in your proposal.",
  "قد تؤثر هذه المتطلبات على مدة تنفيذ المشروع وتكلفته. سنوضح التفاصيل في عرض السعر.",
);

const styleHelp = text("Choose up to 2 options.", "اختر خيارين كحد أقصى.");

const socialLabel = text(
  "Share your existing website or social media page link, if available.",
  "شارك رابط موقعك الإلكتروني أو صفحتك على وسائل التواصل الاجتماعي، إن وجد.",
);

const multiCountry: Condition = {
  op: "or",
  rules: [
    { op: "any", field: "e_countries", values: ["gcc", "worldwide", "other"] },
    {
      op: "and",
      rules: [
        { op: "has", field: "e_countries", value: "uae" },
        { op: "has", field: "e_countries", value: "ksa" },
      ],
    },
  ],
};

const wholesale: Condition = {
  op: "in",
  field: "e_customers",
  values: ["both", "b2b"],
};

type SeedQuestion = Omit<QuestionDefinition, "required"> & {
  required?: boolean;
  visibleWhen?: Condition;
};

type SeedStep = StepDefinition & {
  flow?: "business" | "ecommerce";
  items: SeedQuestion[];
};

const services: ServiceDefinition[] = [
  {
    id: "business",
    slug: "business-informational-website",
    label: text("Business / Informational Website", "موقع تعريفي / موقع شركة"),
    description: text("Business / Informational Website", "موقع تعريفي / موقع شركة"),
    active: true,
    order: 0,
  },
  {
    id: "ecommerce",
    slug: "e-commerce-online-store",
    label: text("E-commerce / Online Store", "متجر إلكتروني"),
    description: text("E-commerce / Online Store", "متجر إلكتروني"),
    active: true,
    order: 1,
  },
];

const seedSteps: SeedStep[] = [
  {
    id: "service",
    title: text("Service", "الخدمة"),
    role: "initial",
    system: "service",
    items: [
      {
        id: "service",
        type: "single_choice_cards",
        required: true,
        label: text("What service do you need?", "ما الخدمة التي تحتاجها؟"),
        options: [
          option("business", "Business / Informational Website", "موقع تعريفي / موقع شركة"),
          option("ecommerce", "E-commerce / Online Store", "متجر إلكتروني"),
        ],
      },
    ],
  },
  {
    id: "b_company",
    title: text("Your Company", "شركتك"),
    role: "middle",
    flow: "business",
    items: [
      {
        id: "b_name",
        type: "short_text",
        required: true,
        label: text("What is your company or brand name?", "ما اسم شركتك أو علامتك التجارية؟"),
      },
      {
        id: "b_description",
        type: "long_text",
        required: true,
        label: text("What does your business or brand do?", "ما طبيعة عمل شركتك أو علامتك التجارية؟"),
      },
      {
        id: "b_audience",
        type: "multi_choice",
        required: true,
        label: text("Who is your target audience?", "من هو جمهورك المستهدف؟"),
        options: [
          option("b2c", "Individual customers (B2C)", "الأفراد (B2C)"),
          option("b2b", "Businesses and organizations (B2B)", "الشركات والمؤسسات (B2B)"),
          option("employers", "Potential employers or recruiters", "جهات التوظيف أو مسؤولو التوظيف المحتملون"),
          option("investors", "Investors or business partners", "المستثمرون أو شركاء الأعمال"),
          option("other_unsure", "Other / Not sure", "أخرى / غير متأكد"),
        ],
      },
      {
        id: "b_project",
        type: "single_choice",
        required: true,
        label: text("What do you need help with?", "بماذا تحتاج إلى المساعدة؟"),
        options: [
          option("new", "Build a new website from scratch", "إنشاء موقع جديد من الصفر"),
          option("redesign", "Redesign an existing website", "إعادة تصميم موقع قائم"),
          option("improve", "Improve or add features to an existing website", "تحسين موقع قائم أو إضافة ميزات إليه"),
        ],
      },
      {
        id: "b_existing_social",
        type: "url",
        label: socialLabel,
        visibleWhen: { op: "eq", field: "b_project", value: "new" },
      },
      {
        id: "b_existing_url",
        type: "url",
        required: true,
        label: text("What is your existing website URL?", "ما رابط موقعك الإلكتروني الحالي؟"),
        visibleWhen: { op: "in", field: "b_project", values: ["redesign", "improve"] },
      },
    ],
  },
  {
    id: "b_branding",
    title: text("Branding & Visual Identity", "العلامة التجارية والهوية البصرية"),
    role: "middle",
    flow: "business",
    items: [
      {
        id: "b_identity",
        type: "single_choice",
        label: text("Do you have an existing brand identity?", "هل لديك هوية بصرية حالية؟"),
        options: [
          option("complete", "Yes, we have complete brand guidelines", "نعم، لدينا دليل متكامل للهوية البصرية"),
          option("basic", "Yes, but only a logo and basic brand elements", "نعم، لكن لدينا شعار وعناصر أساسية فقط"),
          option("support", "No, we need branding support", "لا، نحتاج إلى المساعدة في بناء الهوية"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
      },
      {
        id: "b_style",
        type: "multi_choice",
        label: text("What visual style do you prefer for your website?", "ما النمط البصري الذي تفضله لموقعك؟"),
        help: styleHelp,
        exclusive: ["unsure"],
        maxNormal: 2,
        options: [
          option("luxury", "Premium / Luxury", "راقٍ / فاخر"),
          option("minimal", "Minimal / Modern", "مينيمال / عصري"),
          option("bold", "Bold / Creative", "جريء / إبداعي"),
          option("corporate", "Corporate / Professional", "مؤسسي / احترافي"),
          option("functional", "Simple / Functional", "بسيط / عملي"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
      },
      {
        id: "b_references",
        type: "url_list",
        label: text("Are there any websites you like?", "هل توجد مواقع إلكترونية تعجبك؟"),
      },
    ],
  },
  {
    id: "b_content",
    title: text("Pages & Content", "الصفحات والمحتوى"),
    role: "middle",
    flow: "business",
    items: [
      {
        id: "b_pages",
        type: "multi_choice",
        label: text("Which pages or sections would you like on your website?", "ما الصفحات أو الأقسام التي ترغب بإضافتها إلى موقعك؟"),
        exclusive: ["unsure"],
        options: [
          option("home", "Home", "الرئيسية"),
          option("about", "About Us", "من نحن"),
          option("services", "Services", "الخدمات"),
          option("catalog", "Products / Catalog", "المنتجات / الكتالوج"),
          option("portfolio", "Projects / Portfolio", "المشاريع / الأعمال"),
          option("team", "Team", "الفريق"),
          option("clients", "Clients / Partners", "العملاء / الشركاء"),
          option("careers", "Careers", "الوظائف"),
          option("blog", "Blog / News", "المدونة / الأخبار"),
          option("faq", "FAQ", "الأسئلة الشائعة"),
          option("contact", "Contact", "تواصل معنا"),
          option("other", "Other", "أخرى"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
      },
      {
        id: "b_pages_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "has", field: "b_pages", value: "other" },
      },
      {
        id: "b_product_count",
        type: "single_choice",
        label: text("How many products do you plan to display?", "كم منتجًا تخطط لعرضه؟"),
        visibleWhen: { op: "has", field: "b_pages", value: "catalog" },
        options: [
          option("1_10", "1–10", "1–10"),
          option("11_50", "11–50", "11–50"),
          option("51_100", "51–100", "51–100"),
          option("over_100", "More than 100", "أكثر من 100"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
      {
        id: "b_languages",
        type: "multi_choice",
        required: true,
        label: text("Which languages do you need for your website?", "ما اللغات التي تحتاجها لموقعك؟"),
        exclusive: ["unsure"],
        options: [
          option("en", "English", "الإنجليزية"),
          option("ar", "Arabic", "العربية"),
          option("other", "Other", "أخرى"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
      },
      {
        id: "b_languages_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "has", field: "b_languages", value: "other" },
      },
      {
        id: "b_content_help",
        type: "single_choice",
        required: true,
        label: text("Do you need help preparing content for your website?", "هل تحتاج إلى مساعدة في إعداد محتوى موقعك؟"),
        options: [
          option("no", "No, we will provide all content", "لا، سنوفر جميع المحتويات"),
          option("some", "Yes, some content", "نعم، بعض المحتوى"),
          option("full", "Yes, full content creation support", "نعم، نحتاج إلى إعداد المحتوى بالكامل"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
      {
        id: "b_updates",
        type: "single_choice",
        label: text("Would you like to manage and update your website content yourself?", "هل ترغب بإدارة محتوى موقعك وتحديثه بنفسك؟"),
        options: [
          option("self", "Yes, ourselves", "نعم، بأنفسنا"),
          option("agency", "No, the agency handles updates", "لا، تتولى الوكالة التحديثات"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
    ],
  },
  {
    id: "b_features_step",
    title: text("Features & Integrations", "الميزات والتكاملات"),
    role: "middle",
    flow: "business",
    items: [
      {
        id: "b_features",
        type: "multi_choice",
        label: text("Does your website require any special features?", "هل يحتاج موقعك إلى ميزات خاصة؟"),
        exclusive: ["unsure"],
        options: [
          option("catalog", "Product Catalog with Search & Filters", "كتالوج منتجات مع البحث والتصفية"),
          option("booking", "Appointment / Booking System", "نظام مواعيد / حجوزات"),
          option("accounts", "Member Login / User Accounts", "تسجيل دخول الأعضاء / حسابات المستخدمين"),
          option("other", "Other Special Features", "ميزات خاصة أخرى"),
          option("unsure", "Not Sure", "غير متأكد"),
        ],
        notice: {
          text: timelineNotice,
          when: { op: "any", field: "b_features", values: ["catalog", "booking", "accounts", "other"] },
        },
      },
      {
        id: "b_features_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "has", field: "b_features", value: "other" },
      },
      {
        id: "b_systems",
        type: "multi_choice",
        label: text("Does your website need to connect with any external systems?", "هل يحتاج موقعك إلى الربط بأنظمة خارجية؟"),
        exclusive: ["none", "unsure"],
        options: [
          option("crm", "CRM / Customer Management", "إدارة علاقات العملاء"),
          option("email", "Email Marketing / Newsletter", "التسويق عبر البريد الإلكتروني / النشرة البريدية"),
          option("api", "Third-party Systems / API Integration", "أنظمة خارجية / تكامل API"),
          option("none", "None", "لا يوجد"),
          option("unsure", "Not Sure", "غير متأكد"),
        ],
        notice: {
          text: timelineNotice,
          when: { op: "any", field: "b_systems", values: ["crm", "email", "api"] },
        },
      },
      {
        id: "b_additional",
        type: "long_text",
        label: text("Do you have any additional website requirements?", "هل لديك أي متطلبات إضافية للموقع؟"),
      },
    ],
  },
  {
    id: "e_business",
    title: text("Your Business", "نشاطك التجاري"),
    role: "middle",
    flow: "ecommerce",
    items: [
      {
        id: "e_name",
        type: "short_text",
        required: true,
        label: text("What is your business or brand name?", "ما اسم نشاطك التجاري أو علامتك التجارية؟"),
      },
      {
        id: "e_sell",
        type: "long_text",
        required: true,
        label: text("What do you sell?", "ما الذي تبيعه؟"),
      },
      {
        id: "e_platform",
        type: "single_choice",
        label: text("Do you have a preferred platform?", "هل تفضل منصة معينة؟"),
        options: [
          option("shopify", "Shopify", "Shopify"),
          option("woocommerce", "WordPress / WooCommerce", "WordPress / WooCommerce"),
          option("recommend", "Recommend one for me", "اقترحوا منصة مناسبة لي"),
          option("other", "Other", "أخرى"),
        ],
      },
      {
        id: "e_platform_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "eq", field: "e_platform", value: "other" },
      },
      {
        id: "e_project",
        type: "single_choice",
        required: true,
        label: text("What type of e-commerce project do you need?", "ما نوع مشروع المتجر الإلكتروني الذي تحتاجه؟"),
        options: [
          option("new", "New online store", "متجر إلكتروني جديد"),
          option("redesign", "Redesign an existing online store", "إعادة تصميم متجر إلكتروني قائم"),
          option("migrate", "Migrate from another e-commerce platform", "نقل متجر من منصة تجارة إلكترونية أخرى"),
        ],
      },
      {
        id: "e_customers",
        type: "single_choice",
        label: text("Who do you plan to sell to?", "لمن تخطط للبيع؟"),
        options: [
          option("b2c", "Individual customers only (B2C)", "الأفراد فقط (B2C)"),
          option("both", "Both individual customers and businesses / wholesalers (B2C + B2B)", "الأفراد والشركات / تجار الجملة (B2C + B2B)"),
          option("b2b", "Businesses / wholesalers only (B2B)", "الشركات / تجار الجملة فقط (B2B)"),
        ],
      },
      {
        id: "e_wholesale_registration",
        type: "single_choice",
        label: text("How would you like wholesale customers to register?", "كيف ترغب بتسجيل عملاء الجملة؟"),
        visibleWhen: wholesale,
        options: [
          option("approval", "Apply and wait for approval", "تقديم طلب وانتظار الموافقة"),
          option("created", "We create accounts", "ننشئ الحسابات لهم"),
          option("both", "Both methods", "الطريقتان معًا"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
      {
        id: "e_wholesale_prices",
        type: "single_choice",
        label: text("How would you like to set wholesale prices?", "كيف ترغب بتحديد أسعار الجملة؟"),
        visibleWhen: wholesale,
        options: [
          option("same", "Same for all distributors", "نفس الأسعار لجميع الموزعين"),
          option("groups", "Different prices for a few groups", "أسعار مختلفة لمجموعات محددة"),
          option("individual", "Individually negotiated", "أسعار يتم الاتفاق عليها لكل عميل"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
      {
        id: "e_existing_social",
        type: "url",
        label: socialLabel,
        visibleWhen: { op: "eq", field: "e_project", value: "new" },
      },
      {
        id: "e_existing_url",
        type: "url",
        label: text("What is your current website address?", "ما رابط موقعك الإلكتروني الحالي؟"),
        visibleWhen: { op: "in", field: "e_project", values: ["redesign", "migrate"] },
      },
      {
        id: "e_current_platform",
        type: "single_choice",
        label: text("Which platform is your current store built on?", "على أي منصة تم إنشاء متجرك الحالي؟"),
        visibleWhen: { op: "in", field: "e_project", values: ["redesign", "migrate"] },
        options: [
          option("shopify", "Shopify", "Shopify"),
          option("woocommerce", "WooCommerce", "WooCommerce"),
          option("wix", "Wix", "Wix"),
          option("squarespace", "Squarespace", "Squarespace"),
          option("magento", "Magento", "Magento"),
          option("salla_zid", "Salla / Zid", "سلة / زد"),
          option("unsure", "Not sure", "غير متأكد"),
          option("other", "Other", "أخرى"),
        ],
      },
      {
        id: "e_current_platform_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "eq", field: "e_current_platform", value: "other" },
      },
    ],
  },
  {
    id: "e_products",
    title: text("Products & Content", "المنتجات والمحتوى"),
    role: "middle",
    flow: "ecommerce",
    items: [
      {
        id: "e_product_count",
        type: "single_choice",
        label: text("Approximately how many products will your store have at launch?", "كم عدد المنتجات التقريبي في متجرك عند الإطلاق؟"),
        options: [
          option("1_20", "1–20", "1–20"),
          option("21_50", "21–50", "21–50"),
          option("51_100", "51–100", "51–100"),
          option("101_500", "101–500", "101–500"),
          option("over_500", "More than 500", "أكثر من 500"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
      },
      {
        id: "e_variations",
        type: "single_choice",
        label: text("Do your products have variations, such as sizes, colors or options?", "هل لمنتجاتك خيارات مختلفة مثل المقاسات أو الألوان؟"),
        options: [option("yes", "Yes", "نعم"), option("no", "No", "لا")],
      },
      {
        id: "e_variation_types",
        type: "multi_choice",
        label: text("What types of options do your products have?", "ما أنواع الخيارات المتوفرة لمنتجاتك؟"),
        visibleWhen: { op: "eq", field: "e_variations", value: "yes" },
        options: [
          option("color", "Color", "اللون"),
          option("size", "Size", "المقاس"),
          option("other", "Other", "أخرى"),
        ],
      },
      {
        id: "e_variation_types_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "has", field: "e_variation_types", value: "other" },
      },
      {
        id: "e_readiness",
        type: "single_choice",
        label: text("Are your product images, descriptions, and prices ready?", "هل صور المنتجات وأوصافها وأسعارها جاهزة؟"),
        options: [
          option("ready", "Everything is ready", "كل شيء جاهز"),
          option("partial", "Partially ready", "جاهزة جزئيًا"),
          option("help", "We need help preparing them", "نحتاج إلى مساعدة في إعدادها"),
        ],
      },
      {
        id: "e_upload",
        type: "single_choice",
        label: text("Who will upload the products to the store?", "من سيتولى إضافة المنتجات إلى المتجر؟"),
        options: [
          option("client", "Our team", "فريقنا"),
          option("agency", "Effective Agency", "Effective Agency"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
      },
      {
        id: "e_bundles",
        type: "single_choice",
        label: text("Do you plan to sell product bundles or gift sets?", "هل تخطط لبيع باقات منتجات أو مجموعات هدايا؟"),
        options: [
          option("no", "No", "لا"),
          option("fixed", "Yes, fixed bundles", "نعم، باقات ثابتة"),
          option("custom", "Yes, customers choose the products", "نعم، يختار العملاء المنتجات"),
          option("both", "Both fixed and customizable", "باقات ثابتة وقابلة للتخصيص"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
      {
        id: "e_offers",
        type: "multi_choice",
        label: text("Do you plan to offer any of the following?", "هل تخطط لتوفير أي مما يلي؟"),
        exclusive: ["none", "unsure"],
        options: [
          option("preorder", "Pre-orders", "الطلبات المسبقة"),
          option("gift_cards", "Digital gift cards", "بطاقات هدايا رقمية"),
          option("subscriptions", "Recurring product subscriptions", "اشتراكات دورية للمنتجات"),
          option("none", "None", "لا يوجد"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
      },
    ],
  },
  {
    id: "e_design",
    title: text("Design & Branding", "التصميم والهوية"),
    role: "middle",
    flow: "ecommerce",
    items: [
      {
        id: "e_identity",
        type: "single_choice",
        label: text("Do you have an existing brand identity?", "هل لديك هوية بصرية حالية؟"),
        options: [
          option("complete", "Yes, complete brand guidelines", "نعم، دليل متكامل للهوية البصرية"),
          option("basic", "Logo and brand colors only", "شعار وألوان العلامة التجارية فقط"),
          option("support", "We need branding support", "نحتاج إلى المساعدة في بناء الهوية"),
        ],
      },
      {
        id: "e_style",
        type: "single_choice",
        label: text("What design approach do you prefer?", "ما التوجه التصميمي الذي تفضله؟"),
        options: [
          option("luxury", "Premium / Luxury", "راقٍ / فاخر"),
          option("minimal", "Minimal / Modern", "مينيمال / عصري"),
          option("bold", "Bold / Creative", "جريء / إبداعي"),
          option("corporate", "Corporate / Professional", "مؤسسي / احترافي"),
          option("functional", "Simple / Functional", "بسيط / عملي"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
      },
      {
        id: "e_references",
        type: "url_list",
        label: text("Share up to three websites you like.", "شارك روابط ما يصل إلى ثلاثة مواقع تعجبك."),
      },
      {
        id: "e_content_help",
        type: "single_choice",
        label: text("Do you need help creating website content or additional pages?", "هل تحتاج إلى مساعدة في إعداد محتوى الموقع أو صفحات إضافية؟"),
        options: [
          option("no", "No, we will provide everything", "لا، سنوفر كل شيء"),
          option("some", "Yes, some pages", "نعم، بعض الصفحات"),
          option("full", "Yes, full content support", "نعم، إعداد المحتوى بالكامل"),
        ],
      },
    ],
  },
  {
    id: "e_operations",
    title: text("Selling & Operations", "البيع والعمليات"),
    role: "middle",
    flow: "ecommerce",
    items: [
      {
        id: "e_countries",
        type: "multi_choice",
        label: text("Which countries do you plan to sell to?", "ما الدول التي تخطط للبيع فيها؟"),
        exclusive: ["unsure"],
        options: [
          option("uae", "UAE", "الإمارات العربية المتحدة"),
          option("ksa", "Saudi Arabia (KSA)", "المملكة العربية السعودية"),
          option("gcc", "Other GCC Countries", "دول مجلس التعاون الأخرى"),
          option("worldwide", "International / Worldwide", "دوليًا / جميع أنحاء العالم"),
          option("other", "Other / Specific Regions", "أخرى / مناطق محددة"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
      {
        id: "e_countries_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "has", field: "e_countries", value: "other" },
      },
      {
        id: "e_priority",
        type: "long_text",
        label: text("Which countries are your priorities at launch?", "ما الدول ذات الأولوية عند الإطلاق؟"),
        visibleWhen: { op: "has", field: "e_countries", value: "worldwide" },
      },
      {
        id: "e_outlets",
        type: "single_choice",
        label: text(
          "Do you have different outlets that need different products, prices, or website experiences?",
          "هل لديك فروع تحتاج إلى منتجات أو أسعار أو تجارب موقع مختلفة؟",
        ),
        options: [
          option("no", "No", "لا"),
          option("some", "Yes, some outlets differ", "نعم، تختلف بعض الفروع"),
          option("separate", "Yes, completely separate websites per country", "نعم، مواقع منفصلة بالكامل لكل دولة"),
          option("unsure", "Not sure — I need your recommendation", "غير متأكد، أحتاج إلى توصيتكم"),
        ],
      },
      {
        id: "e_languages",
        type: "multi_choice",
        label: text("Which languages should your store support?", "ما اللغات التي يجب أن يدعمها متجرك؟"),
        exclusive: ["unsure"],
        options: [
          option("en", "English", "الإنجليزية"),
          option("ar", "Arabic", "العربية"),
          option("unsure", "Not sure", "غير متأكد"),
          option("other", "Other", "أخرى"),
        ],
      },
      {
        id: "e_languages_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "has", field: "e_languages", value: "other" },
      },
      {
        id: "e_currency_mode",
        type: "single_choice",
        label: text("Which currencies should customers be able to pay in?", "بأي عملات ترغب أن يتمكن العملاء من الدفع؟"),
        options: [
          option("local", "Local currency", "العملة المحلية"),
          option("single", "One currency for all", "عملة واحدة للجميع"),
          option("unsure", "Not sure — we need your recommendation", "غير متأكد، نحتاج إلى توصيتكم"),
        ],
      },
      {
        id: "e_currency",
        type: "single_choice",
        label: text("Which currency would you prefer?", "ما العملة التي تفضلها؟"),
        visibleWhen: { op: "eq", field: "e_currency_mode", value: "single" },
        options: [
          option("aed", "AED", "الدرهم الإماراتي (AED)"),
          option("usd", "USD", "الدولار الأمريكي (USD)"),
          option("eur", "EUR", "اليورو (EUR)"),
          option("other", "Other", "أخرى"),
        ],
      },
      {
        id: "e_currency_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "eq", field: "e_currency", value: "other" },
      },
      {
        id: "e_country_pricing",
        type: "single_choice",
        label: text("How would you like to price your products across different countries?", "كيف ترغب بتسعير منتجاتك في الدول المختلفة؟"),
        visibleWhen: multiCountry,
        options: [
          option("converted", "Same base prices converted", "نفس الأسعار الأساسية مع تحويل العملة"),
          option("different", "Different prices for specific countries", "أسعار مختلفة لدول محددة"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
      {
        id: "e_payments",
        type: "multi_choice",
        label: text("Which payment methods do you want to offer?", "ما طرق الدفع التي ترغب بتوفيرها؟"),
        exclusive: ["unsure"],
        options: [
          option("cards", "Credit / Debit Cards", "بطاقات الائتمان / الخصم"),
          option("wallets", "Apple Pay / Google Pay", "Apple Pay / Google Pay"),
          option("cod", "Cash on Delivery (COD)", "الدفع عند الاستلام"),
          option("bnpl", "Buy now, pay later", "اشترِ الآن وادفع لاحقًا"),
          option("bank", "Bank transfer", "التحويل البنكي"),
          option("other", "Other", "أخرى"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
      },
      {
        id: "e_payments_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "has", field: "e_payments", value: "other" },
      },
      {
        id: "e_cod_scope",
        type: "single_choice",
        label: text("Where would you like to offer Cash on Delivery?", "أين ترغب بتوفير الدفع عند الاستلام؟"),
        visibleWhen: { op: "has", field: "e_payments", value: "cod" },
        options: [
          option("uae", "UAE only", "الإمارات فقط"),
          option("selected", "Selected countries", "دول محددة"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
      {
        id: "e_cod_countries",
        type: "long_text",
        label: text("Which countries should offer Cash on Delivery?", "ما الدول التي ترغب بتوفير الدفع عند الاستلام فيها؟"),
        visibleWhen: { op: "eq", field: "e_cod_scope", value: "selected" },
      },
      {
        id: "e_duties",
        type: "single_choice",
        label: text("How would you like to handle import duties for international orders?", "كيف ترغب بالتعامل مع الرسوم الجمركية للطلبات الدولية؟"),
        visibleWhen: multiCountry,
        options: [
          option("delivery", "Paid separately on delivery", "تُدفع بشكل منفصل عند الاستلام"),
          option("checkout", "Paid at checkout where supported", "تُدفع عند إتمام الطلب حيثما كان ذلك متاحًا"),
          option("unsure", "Not sure — we need your recommendation", "غير متأكد، نحتاج إلى توصيتكم"),
        ],
      },
    ],
  },
  {
    id: "e_delivery",
    title: text("Delivery & Fulfillment", "الشحن وتنفيذ الطلبات"),
    role: "middle",
    flow: "ecommerce",
    items: [
      {
        id: "e_origin",
        type: "single_choice",
        label: text("Where will orders be shipped from?", "من أين سيتم شحن الطلبات؟"),
        options: [
          option("one", "One location or warehouse", "موقع أو مستودع واحد"),
          option("multiple", "Multiple warehouses in different countries", "مستودعات متعددة في دول مختلفة"),
          option("third_party", "Third-party fulfillment company", "شركة خارجية لتنفيذ الطلبات"),
          option("supplier", "Directly from a manufacturer or supplier", "مباشرة من المصنع أو المورد"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
      {
        id: "e_warehouse",
        type: "single_choice",
        label: text("In which country is your warehouse located?", "في أي دولة يقع مستودعك؟"),
        visibleWhen: { op: "eq", field: "e_origin", value: "one" },
        options: [
          option("uae", "UAE", "الإمارات العربية المتحدة"),
          option("ksa", "Saudi Arabia (KSA)", "المملكة العربية السعودية"),
          option("other", "Other country", "دولة أخرى"),
        ],
      },
      {
        id: "e_warehouse_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "eq", field: "e_warehouse", value: "other" },
      },
      {
        id: "e_warehouses",
        type: "long_text",
        label: text("Which countries will your warehouses be located in?", "في أي دول ستكون مستودعاتك؟"),
        visibleWhen: { op: "eq", field: "e_origin", value: "multiple" },
      },
      {
        id: "e_courier",
        type: "short_text",
        label: text("Which courier or shipping company will you use?", "ما شركة الشحن أو التوصيل التي ستستخدمها؟"),
      },
      {
        id: "e_shipments",
        type: "single_choice",
        label: text("How would you like to manage shipments?", "كيف ترغب بإدارة الشحنات؟"),
        options: [
          option("manual", "Manually", "يدويًا"),
          option("automatic", "Automatically", "آليًا"),
          option("unsure", "Not sure — we need your recommendation", "غير متأكد، نحتاج إلى توصيتكم"),
        ],
      },
      {
        id: "e_shipping_fees",
        type: "multi_choice",
        label: text("How would you like to charge customers for shipping?", "كيف ترغب باحتساب رسوم الشحن على العملاء؟"),
        exclusive: ["unsure"],
        options: [
          option("fixed", "Fixed fees per country or area", "رسوم ثابتة حسب الدولة أو المنطقة"),
          option("threshold", "Free shipping above an amount", "شحن مجاني للطلبات فوق مبلغ معين"),
          option("weight_value", "Fees based on weight or value", "رسوم حسب الوزن أو قيمة الطلب"),
          option("live", "Live courier rates", "أسعار مباشرة من شركة الشحن"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
      },
    ],
  },
  {
    id: "e_features_step",
    title: text("Features & Integrations", "الميزات والتكاملات"),
    role: "middle",
    flow: "ecommerce",
    items: [
      {
        id: "e_features",
        type: "multi_choice",
        label: text("Do you need any of these additional features?", "هل تحتاج إلى أي من هذه الميزات الإضافية؟"),
        exclusive: ["none", "unsure"],
        options: [
          option("reviews", "Customer reviews", "تقييمات العملاء"),
          option("loyalty", "Loyalty / Rewards program", "برنامج ولاء / مكافآت"),
          option("customization", "Product customization", "تخصيص المنتجات"),
          option("discounts", "Advanced discounts / Promotions", "خصومات / عروض ترويجية متقدمة"),
          option("none", "None", "لا يوجد"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
        notice: {
          text: timelineNotice,
          when: { op: "any", field: "e_features", values: ["reviews", "loyalty", "customization", "discounts"] },
        },
      },
      {
        id: "e_marketing",
        type: "multi_choice",
        label: text("Which marketing activities would you like to use?", "ما الأنشطة التسويقية التي ترغب باستخدامها؟"),
        exclusive: ["none", "unsure"],
        options: [
          option("campaigns", "Promotional email campaigns", "حملات بريد إلكتروني ترويجية"),
          option("welcome", "Automated welcome emails", "رسائل ترحيب آلية بالبريد الإلكتروني"),
          option("abandoned", "Abandoned checkout reminders", "تذكيرات بعمليات الشراء غير المكتملة"),
          option("postpurchase", "Automated post-purchase email follow-ups", "رسائل متابعة آلية بالبريد بعد الشراء"),
          option("whatsapp", "WhatsApp marketing", "التسويق عبر واتساب"),
          option("none", "None", "لا يوجد"),
          option("unsure", "Not sure yet", "لم نحدد بعد"),
        ],
        notice: {
          text: timelineNotice,
          when: {
            op: "any",
            field: "e_marketing",
            values: ["campaigns", "welcome", "abandoned", "postpurchase", "whatsapp"],
          },
        },
      },
      {
        id: "e_systems",
        type: "multi_choice",
        label: text(
          "Do you use any business systems that need to connect with your online store?",
          "هل تستخدم أنظمة أعمال تحتاج إلى الربط بمتجرك الإلكتروني؟",
        ),
        exclusive: ["none", "unsure"],
        options: [
          option("accounting", "Accounting software", "برنامج محاسبة"),
          option("inventory", "Inventory / Warehouse management", "إدارة المخزون / المستودعات"),
          option("crm", "CRM / Customer management", "إدارة علاقات العملاء"),
          option("pos", "POS system for physical stores", "نظام نقاط بيع للمتاجر الفعلية"),
          option("other", "Other", "أخرى"),
          option("none", "None", "لا يوجد"),
          option("unsure", "Not sure", "غير متأكد"),
        ],
        notice: {
          text: timelineNotice,
          when: { op: "any", field: "e_systems", values: ["accounting", "inventory", "crm", "pos", "other"] },
        },
      },
      {
        id: "e_systems_other",
        type: "short_text",
        label: specify,
        visibleWhen: { op: "has", field: "e_systems", value: "other" },
      },
      {
        id: "e_system_names",
        type: "long_text",
        label: text("Which software or system are you currently using?", "ما البرنامج أو النظام الذي تستخدمه حاليًا؟"),
        visibleWhen: { op: "any", field: "e_systems", values: ["accounting", "inventory", "crm", "pos"] },
      },
      {
        id: "e_additional",
        type: "long_text",
        label: text("Are there any special features or requirements we haven't mentioned?", "هل توجد ميزات أو متطلبات خاصة لم نذكرها؟"),
      },
    ],
  },
  {
    id: "timeline",
    title: text("Timeline", "الجدول الزمني"),
    role: "terminal",
    system: "timeline",
    items: [
      {
        id: "launch_timeline",
        type: "single_choice",
        label: text("When would you like to launch your website?", "متى ترغب بإطلاق موقعك؟"),
        options: [
          option("month", "Within 1 month", "خلال شهر"),
          option("2_3_months", "Within 2–3 months", "خلال شهرين إلى ثلاثة أشهر"),
          option("3_6_months", "Within 3–6 months", "خلال ثلاثة إلى ستة أشهر"),
          option("flexible", "Flexible", "مرن"),
          option("no_deadline", "No fixed deadline", "لا يوجد موعد نهائي محدد"),
        ],
      },
    ],
  },
  {
    id: "contact",
    title: text("Your Contact Information", "معلومات التواصل"),
    role: "terminal",
    system: "contact",
    items: [
      {
        id: "contact_name",
        type: "short_text",
        required: true,
        label: text("Contact name", "اسم جهة التواصل"),
      },
      {
        id: "contact_email",
        type: "email",
        required: true,
        label: text("Email address", "البريد الإلكتروني"),
      },
      {
        id: "contact_phone",
        type: "phone",
        label: text("Phone / WhatsApp number", "رقم الهاتف / واتساب"),
      },
    ],
  },
];

function stepPlacement(step: SeedStep): StepPlacement {
  return {
    stepId: step.id,
    questions: step.items.map((item) => ({
      questionId: item.id,
      visibleWhen: item.visibleWhen ?? always,
    })),
  };
}

function toQuestionDefinition(item: SeedQuestion): QuestionDefinition {
  const copy = { ...item };
  delete copy.visibleWhen;
  return {
    ...copy,
    required: item.required ?? false,
  };
}

export const questionnaireSeed: QuestionnaireV2 = {
  schemaVersion: 2,
  id: "effective-v2",
  serviceLabel: text("Service", "الخدمة"),
  services,
  steps: seedSteps.map((step) => ({
    id: step.id,
    title: step.title,
    role: step.role,
    ...(step.system ? { system: step.system } : {}),
  })),
  questions: seedSteps.flatMap((step) => step.items.map(toQuestionDefinition)),
  sharedLayout: {
    initial: seedSteps.filter((step) => step.role === "initial").map(stepPlacement),
    terminal: seedSteps.filter((step) => step.role === "terminal").map(stepPlacement),
  },
  flows: services.map((service) => ({
    serviceId: service.id,
    steps: seedSteps.filter((step) => step.flow === service.id).map(stepPlacement),
  })),
  systemBindings: {
    serviceQuestionId: "service",
    contactNameQuestionId: "contact_name",
    contactEmailQuestionId: "contact_email",
    companyNameQuestionId: {
      business: "b_name",
      ecommerce: "e_name",
    },
  },
};

export const runtimeSeed: Definition = projectToRuntime(questionnaireSeed);
