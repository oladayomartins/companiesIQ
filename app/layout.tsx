import type { Metadata } from "next";
import { Archivo, JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { Analytics } from "@/components/Analytics";
import { JsonLd } from "@/components/JsonLd";
import { Toaster } from "@/components/ui/Toaster";
import { SITE_URL, SITE_NAME, SITE_DESCRIPTION, SITE_KEYWORDS, BRAND_VARIANTS, COMPANIES_HOUSE_PROFILE } from "@/lib/site";

// The families the design system calls for, self-hosted by
// next/font at build time. This replaces a render-blocking Google Fonts
// stylesheet: there is no third-party request on the critical path, the files
// are preloaded automatically, and next/font generates size-adjusted fallback
// metrics so the swap cannot shift layout (CLS stays 0 while the webfont loads).
//
//   Plus Jakarta Sans  the public site
//   Archivo         the signed-in app, so not preloaded for everyone
//   JetBrains Mono  micro-labels, figures in tables, source lines
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], display: "swap", variable: "--font-jakarta" });
const archivo = Archivo({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-archivo",
});
const jetbrains = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  variable: "--font-jetbrains",
});

const DEFAULT_TITLE = "CompaniesIQ — Find New UK Companies to Sell To";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: DEFAULT_TITLE,
    template: "%s · CompaniesIQ",
  },
  description: SITE_DESCRIPTION,
  keywords: SITE_KEYWORDS,
  applicationName: SITE_NAME,
  alternates: { canonical: "/" },
  robots: { index: true, follow: true, "max-image-preview": "large" },
  icons: { icon: "/logo/ciq-mark.svg" },
  openGraph: {
    title: DEFAULT_TITLE,
    description: SITE_DESCRIPTION,
    url: SITE_URL,
    siteName: SITE_NAME,
    type: "website",
    locale: "en_GB",
  },
  twitter: {
    card: "summary_large_image",
    title: DEFAULT_TITLE,
    description: SITE_DESCRIPTION,
  },
};

const ORG_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "Organization",
  "@id": `${SITE_URL}/#organization`,
  name: SITE_NAME,
  alternateName: BRAND_VARIANTS,
  legalName: "CompaniesIQ Ltd",
  url: SITE_URL,
  description: SITE_DESCRIPTION,
  sameAs: [COMPANIES_HOUSE_PROFILE],
  logo: `${SITE_URL}/logo/ciq-mark.svg`,
};

const SITE_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "WebSite",
  "@id": `${SITE_URL}/#website`,
  name: SITE_NAME,
  alternateName: BRAND_VARIANTS,
  url: SITE_URL,
  description: SITE_DESCRIPTION,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${jakarta.variable} ${archivo.variable} ${jetbrains.variable}`}>
      <body>
        {children}
        <Toaster />
        <Analytics />
        <JsonLd data={[ORG_SCHEMA, SITE_SCHEMA]} />
      </body>
    </html>
  );
}
