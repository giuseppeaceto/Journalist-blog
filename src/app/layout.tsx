import type { Metadata } from "next";
import { Fraunces, Source_Sans_3 } from "next/font/google";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import "./globals.css";

const sourceSans = Source_Sans_3({
  variable: "--font-body",
  subsets: ["latin"],
});

const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://giornalista.nadiaclementi.it"),
  title: {
    default: "Nadia Clementi",
    template: "%s · Nadia Clementi",
  },
  description:
    "Racconti, interviste e sguardi curiosi sul mondo. Il blog di Nadia Clementi, giornalista.",
  openGraph: {
    type: "website",
    siteName: "Nadia Clementi",
    locale: "it_IT",
    images: [
      {
        url: "/Cover/diario.jpg",
        width: 1280,
        height: 815,
        alt: "Nadia Clementi, giornalista",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="it" className={`${sourceSans.variable} ${fraunces.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
