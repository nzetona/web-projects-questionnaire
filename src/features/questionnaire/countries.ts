import type { Locale } from "./types.ts";

export type Country = {
  code: string;
  dialCode: string;
  flag: string;
  name: { en: string; ar: string };
};

export const DEFAULT_PHONE_COUNTRY_CODE = "AE";

function flagEmoji(code: string): string {
  const upper = code.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return "";
  return String.fromCodePoint(
    0x1f1e6 + upper.charCodeAt(0) - 65,
    0x1f1e6 + upper.charCodeAt(1) - 65,
  );
}

function country(code: string, dialCode: string, en: string, ar: string): Country {
  const upper = code.toUpperCase();
  return {
    code: upper,
    dialCode,
    flag: flagEmoji(upper),
    name: { en, ar },
  };
}

export const COUNTRIES: readonly Country[] = [
  country("AF", "+93", "Afghanistan", "أفغانستان"),
  country("AL", "+355", "Albania", "ألبانيا"),
  country("DZ", "+213", "Algeria", "الجزائر"),
  country("AD", "+376", "Andorra", "أندورا"),
  country("AO", "+244", "Angola", "أنغولا"),
  country("AG", "+1268", "Antigua and Barbuda", "أنتيغوا وبربودا"),
  country("AR", "+54", "Argentina", "الأرجنتين"),
  country("AM", "+374", "Armenia", "أرمينيا"),
  country("AW", "+297", "Aruba", "أروبا"),
  country("AU", "+61", "Australia", "أستراليا"),
  country("AT", "+43", "Austria", "النمسا"),
  country("AZ", "+994", "Azerbaijan", "أذربيجان"),
  country("BS", "+1242", "Bahamas", "الباهاما"),
  country("BH", "+973", "Bahrain", "البحرين"),
  country("BD", "+880", "Bangladesh", "بنغلاديش"),
  country("BB", "+1246", "Barbados", "باربادوس"),
  country("BY", "+375", "Belarus", "بيلاروسيا"),
  country("BE", "+32", "Belgium", "بلجيكا"),
  country("BZ", "+501", "Belize", "بليز"),
  country("BJ", "+229", "Benin", "بنين"),
  country("BM", "+1441", "Bermuda", "برمودا"),
  country("BT", "+975", "Bhutan", "بوتان"),
  country("BO", "+591", "Bolivia", "بوليفيا"),
  country("BA", "+387", "Bosnia and Herzegovina", "البوسنة والهرسك"),
  country("BW", "+267", "Botswana", "بوتسوانا"),
  country("BR", "+55", "Brazil", "البرازيل"),
  country("BN", "+673", "Brunei", "بروناي"),
  country("BG", "+359", "Bulgaria", "بلغاريا"),
  country("BF", "+226", "Burkina Faso", "بوركينا فاسو"),
  country("BI", "+257", "Burundi", "بوروندي"),
  country("KH", "+855", "Cambodia", "كمبوديا"),
  country("CM", "+237", "Cameroon", "الكاميرون"),
  country("CA", "+1", "Canada", "كندا"),
  country("CV", "+238", "Cape Verde", "الرأس الأخضر"),
  country("KY", "+1345", "Cayman Islands", "جزر كايمان"),
  country("CF", "+236", "Central African Republic", "جمهورية أفريقيا الوسطى"),
  country("TD", "+235", "Chad", "تشاد"),
  country("CL", "+56", "Chile", "تشيلي"),
  country("CN", "+86", "China", "الصين"),
  country("CO", "+57", "Colombia", "كولومبيا"),
  country("KM", "+269", "Comoros", "جزر القمر"),
  country("CG", "+242", "Congo", "الكونغو"),
  country("CD", "+243", "Congo (DRC)", "جمهورية الكونغو الديمقراطية"),
  country("CR", "+506", "Costa Rica", "كوستاريكا"),
  country("CI", "+225", "Côte d'Ivoire", "ساحل العاج"),
  country("HR", "+385", "Croatia", "كرواتيا"),
  country("CU", "+53", "Cuba", "كوبا"),
  country("CY", "+357", "Cyprus", "قبرص"),
  country("CZ", "+420", "Czechia", "التشيك"),
  country("DK", "+45", "Denmark", "الدنمارك"),
  country("DJ", "+253", "Djibouti", "جيبوتي"),
  country("DM", "+1767", "Dominica", "دومينيكا"),
  country("DO", "+1809", "Dominican Republic", "جمهورية الدومينيكان"),
  country("EC", "+593", "Ecuador", "الإكوادور"),
  country("EG", "+20", "Egypt", "مصر"),
  country("SV", "+503", "El Salvador", "السلفادور"),
  country("GQ", "+240", "Equatorial Guinea", "غينيا الاستوائية"),
  country("ER", "+291", "Eritrea", "إريتريا"),
  country("EE", "+372", "Estonia", "إستونيا"),
  country("SZ", "+268", "Eswatini", "إسواتيني"),
  country("ET", "+251", "Ethiopia", "إثيوبيا"),
  country("FJ", "+679", "Fiji", "فيجي"),
  country("FI", "+358", "Finland", "فنلندا"),
  country("FR", "+33", "France", "فرنسا"),
  country("GA", "+241", "Gabon", "الغابون"),
  country("GM", "+220", "Gambia", "غامبيا"),
  country("GE", "+995", "Georgia", "جورجيا"),
  country("DE", "+49", "Germany", "ألمانيا"),
  country("GH", "+233", "Ghana", "غانا"),
  country("GI", "+350", "Gibraltar", "جبل طارق"),
  country("GR", "+30", "Greece", "اليونان"),
  country("GL", "+299", "Greenland", "غرينلاند"),
  country("GD", "+1473", "Grenada", "غرينادا"),
  country("GT", "+502", "Guatemala", "غواتيمالا"),
  country("GN", "+224", "Guinea", "غينيا"),
  country("GW", "+245", "Guinea-Bissau", "غينيا بيساو"),
  country("GY", "+592", "Guyana", "غيانا"),
  country("HT", "+509", "Haiti", "هايتي"),
  country("HN", "+504", "Honduras", "هندوراس"),
  country("HK", "+852", "Hong Kong", "هونغ كونغ"),
  country("HU", "+36", "Hungary", "المجر"),
  country("IS", "+354", "Iceland", "آيسلندا"),
  country("IN", "+91", "India", "الهند"),
  country("ID", "+62", "Indonesia", "إندونيسيا"),
  country("IR", "+98", "Iran", "إيران"),
  country("IQ", "+964", "Iraq", "العراق"),
  country("IE", "+353", "Ireland", "أيرلندا"),
  country("IT", "+39", "Italy", "إيطاليا"),
  country("JM", "+1876", "Jamaica", "جامايكا"),
  country("JP", "+81", "Japan", "اليابان"),
  country("JO", "+962", "Jordan", "الأردن"),
  country("KZ", "+7", "Kazakhstan", "كازاخستان"),
  country("KE", "+254", "Kenya", "كينيا"),
  country("KI", "+686", "Kiribati", "كيريباتي"),
  country("XK", "+383", "Kosovo", "كوسوفو"),
  country("KW", "+965", "Kuwait", "الكويت"),
  country("KG", "+996", "Kyrgyzstan", "قيرغيزستان"),
  country("LA", "+856", "Laos", "لاوس"),
  country("LV", "+371", "Latvia", "لاتفيا"),
  country("LB", "+961", "Lebanon", "لبنان"),
  country("LS", "+266", "Lesotho", "ليسوتو"),
  country("LR", "+231", "Liberia", "ليبيريا"),
  country("LY", "+218", "Libya", "ليبيا"),
  country("LI", "+423", "Liechtenstein", "ليختنشتاين"),
  country("LT", "+370", "Lithuania", "ليتوانيا"),
  country("LU", "+352", "Luxembourg", "لوكسمبورغ"),
  country("MO", "+853", "Macao", "ماكاو"),
  country("MG", "+261", "Madagascar", "مدغشقر"),
  country("MW", "+265", "Malawi", "مالاوي"),
  country("MY", "+60", "Malaysia", "ماليزيا"),
  country("MV", "+960", "Maldives", "المالديف"),
  country("ML", "+223", "Mali", "مالي"),
  country("MT", "+356", "Malta", "مالطا"),
  country("MH", "+692", "Marshall Islands", "جزر مارشال"),
  country("MR", "+222", "Mauritania", "موريتانيا"),
  country("MU", "+230", "Mauritius", "موريشيوس"),
  country("MX", "+52", "Mexico", "المكسيك"),
  country("FM", "+691", "Micronesia", "ميكرونيزيا"),
  country("MD", "+373", "Moldova", "مولدوفا"),
  country("MC", "+377", "Monaco", "موناكو"),
  country("MN", "+976", "Mongolia", "منغوليا"),
  country("ME", "+382", "Montenegro", "الجبل الأسود"),
  country("MA", "+212", "Morocco", "المغرب"),
  country("MZ", "+258", "Mozambique", "موزمبيق"),
  country("MM", "+95", "Myanmar", "ميانمار"),
  country("NA", "+264", "Namibia", "ناميبيا"),
  country("NR", "+674", "Nauru", "ناورو"),
  country("NP", "+977", "Nepal", "نيبال"),
  country("NL", "+31", "Netherlands", "هولندا"),
  country("NZ", "+64", "New Zealand", "نيوزيلندا"),
  country("NI", "+505", "Nicaragua", "نيكاراغوا"),
  country("NE", "+227", "Niger", "النيجر"),
  country("NG", "+234", "Nigeria", "نيجيريا"),
  country("KP", "+850", "North Korea", "كوريا الشمالية"),
  country("MK", "+389", "North Macedonia", "مقدونيا الشمالية"),
  country("NO", "+47", "Norway", "النرويج"),
  country("OM", "+968", "Oman", "عُمان"),
  country("PK", "+92", "Pakistan", "باكستان"),
  country("PW", "+680", "Palau", "بالاو"),
  country("PS", "+970", "Palestine", "فلسطين"),
  country("PA", "+507", "Panama", "بنما"),
  country("PG", "+675", "Papua New Guinea", "بابوا غينيا الجديدة"),
  country("PY", "+595", "Paraguay", "باراغواي"),
  country("PE", "+51", "Peru", "بيرو"),
  country("PH", "+63", "Philippines", "الفلبين"),
  country("PL", "+48", "Poland", "بولندا"),
  country("PT", "+351", "Portugal", "البرتغال"),
  country("PR", "+1787", "Puerto Rico", "بورتوريكو"),
  country("QA", "+974", "Qatar", "قطر"),
  country("RO", "+40", "Romania", "رومانيا"),
  country("RU", "+7", "Russia", "روسيا"),
  country("RW", "+250", "Rwanda", "رواندا"),
  country("KN", "+1869", "Saint Kitts and Nevis", "سانت كيتس ونيفيس"),
  country("LC", "+1758", "Saint Lucia", "سانت لوسيا"),
  country("VC", "+1784", "Saint Vincent and the Grenadines", "سانت فنسنت والغرينادين"),
  country("WS", "+685", "Samoa", "ساموا"),
  country("SM", "+378", "San Marino", "سان مارينو"),
  country("ST", "+239", "São Tomé and Príncipe", "ساو تومي وبرينسيبي"),
  country("SA", "+966", "Saudi Arabia", "المملكة العربية السعودية"),
  country("SN", "+221", "Senegal", "السنغال"),
  country("RS", "+381", "Serbia", "صربيا"),
  country("SC", "+248", "Seychelles", "سيشل"),
  country("SL", "+232", "Sierra Leone", "سيراليون"),
  country("SG", "+65", "Singapore", "سنغافورة"),
  country("SK", "+421", "Slovakia", "سلوفاكيا"),
  country("SI", "+386", "Slovenia", "سلوفينيا"),
  country("SB", "+677", "Solomon Islands", "جزر سليمان"),
  country("SO", "+252", "Somalia", "الصومال"),
  country("ZA", "+27", "South Africa", "جنوب أفريقيا"),
  country("KR", "+82", "South Korea", "كوريا الجنوبية"),
  country("SS", "+211", "South Sudan", "جنوب السودان"),
  country("ES", "+34", "Spain", "إسبانيا"),
  country("LK", "+94", "Sri Lanka", "سريلانكا"),
  country("SD", "+249", "Sudan", "السودان"),
  country("SR", "+597", "Suriname", "سورينام"),
  country("SE", "+46", "Sweden", "السويد"),
  country("CH", "+41", "Switzerland", "سويسرا"),
  country("SY", "+963", "Syria", "سوريا"),
  country("TW", "+886", "Taiwan", "تايوان"),
  country("TJ", "+992", "Tajikistan", "طاجيكستان"),
  country("TZ", "+255", "Tanzania", "تنزانيا"),
  country("TH", "+66", "Thailand", "تايلاند"),
  country("TL", "+670", "Timor-Leste", "تيمور الشرقية"),
  country("TG", "+228", "Togo", "توغو"),
  country("TO", "+676", "Tonga", "تونغا"),
  country("TT", "+1868", "Trinidad and Tobago", "ترينيداد وتوباغو"),
  country("TN", "+216", "Tunisia", "تونس"),
  country("TR", "+90", "Turkey", "تركيا"),
  country("TM", "+993", "Turkmenistan", "تركمانستان"),
  country("TV", "+688", "Tuvalu", "توفالو"),
  country("UG", "+256", "Uganda", "أوغندا"),
  country("UA", "+380", "Ukraine", "أوكرانيا"),
  country("AE", "+971", "United Arab Emirates", "الإمارات العربية المتحدة"),
  country("GB", "+44", "United Kingdom", "المملكة المتحدة"),
  country("US", "+1", "United States", "الولايات المتحدة"),
  country("UY", "+598", "Uruguay", "أوروغواي"),
  country("UZ", "+998", "Uzbekistan", "أوزبكستان"),
  country("VU", "+678", "Vanuatu", "فانواتو"),
  country("VA", "+39", "Vatican City", "الفاتيكان"),
  country("VE", "+58", "Venezuela", "فنزويلا"),
  country("VN", "+84", "Vietnam", "فيتنام"),
  country("YE", "+967", "Yemen", "اليمن"),
  country("ZM", "+260", "Zambia", "زامبيا"),
  country("ZW", "+263", "Zimbabwe", "زيمبابوي"),
];

export const COUNTRY_BY_CODE: ReadonlyMap<string, Country> = new Map(
  COUNTRIES.map((item) => [item.code, item]),
);

const PREFERRED_DIAL_CODE_COUNTRY: Readonly<Record<string, string>> = {
  "+1": "US",
  "+7": "RU",
  "+39": "IT",
  "+44": "GB",
};

const COUNTRIES_BY_DIAL_LENGTH: readonly Country[] = [...COUNTRIES].sort((a, b) => {
  if (b.dialCode.length !== a.dialCode.length) {
    return b.dialCode.length - a.dialCode.length;
  }
  const aPref = PREFERRED_DIAL_CODE_COUNTRY[a.dialCode] === a.code ? 1 : 0;
  const bPref = PREFERRED_DIAL_CODE_COUNTRY[b.dialCode] === b.code ? 1 : 0;
  if (bPref !== aPref) return bPref - aPref;
  return a.code.localeCompare(b.code);
});

export function isValidCountryCode(code: string): boolean {
  return COUNTRY_BY_CODE.has(code.toUpperCase());
}

export function countryLabel(code: string, locale: Locale): string {
  return COUNTRY_BY_CODE.get(code.toUpperCase())?.name[locale] ?? code;
}

export function filterCountries(query: string): readonly Country[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return COUNTRIES;
  const digitsQuery = trimmed.startsWith("+") ? trimmed.slice(1) : trimmed;
  return COUNTRIES.filter((item) => {
    const dialDigits = item.dialCode.slice(1);
    return (
      item.name.en.toLowerCase().includes(trimmed) ||
      item.name.ar.toLowerCase().includes(trimmed) ||
      item.code.toLowerCase().includes(trimmed) ||
      item.dialCode.includes(trimmed) ||
      (digitsQuery !== "" && dialDigits.startsWith(digitsQuery))
    );
  });
}

export function parseE164Phone(
  value: string,
  fallbackCode: string = DEFAULT_PHONE_COUNTRY_CODE,
): { country: Country; national: string } {
  const fallback =
    COUNTRY_BY_CODE.get(fallbackCode.toUpperCase()) ??
    COUNTRY_BY_CODE.get(DEFAULT_PHONE_COUNTRY_CODE) ??
    COUNTRIES[0]!;
  const trimmed = value.trim();
  if (!trimmed) {
    return { country: fallback, national: "" };
  }
  const compact = trimmed.replace(/[\s()-]+/g, "");
  if (compact.startsWith("+")) {
    const matched = COUNTRIES_BY_DIAL_LENGTH.find((item) => compact.startsWith(item.dialCode));
    if (matched) {
      return {
        country: matched,
        national: compact.slice(matched.dialCode.length).replace(/[^\d]/g, ""),
      };
    }
  }
  return {
    country: fallback,
    national: compact.replace(/[^\d]/g, ""),
  };
}

export function composeE164Phone(dialCode: string, national: string): string {
  const digits = national.replace(/[^\d]/g, "").replace(/^0+/, "");
  if (!digits) return "";
  return `${dialCode}${digits}`;
}
