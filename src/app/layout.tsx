import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import Layout from "@/components/Layout";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "AMASI Convocation 2026 - Certificate Management",
  description: "Track your convocation certificate, download your badge, and get event details for AMASI Convocation 2026 at Biswa Bangla Convention Center, Kolkata.",
  keywords: ["AMASI", "convocation", "2026", "certificate", "graduation", "Kolkata"],
  authors: [{ name: "AMASI" }],
  metadataBase: new URL("https://convocation-2026.vercel.app"),
  openGraph: {
    title: "AMASI Convocation 2026",
    description: "Track your convocation certificate and download your badge. 27th August 2026, Biswa Bangla Convention Center, Kolkata.",
    type: "website",
    siteName: "AMASI Convocation 2026",
  },
  twitter: {
    card: "summary",
    title: "AMASI Convocation 2026",
    description: "Track your convocation certificate and download your badge.",
  },
  manifest: "/manifest.json",
  icons: {
    icon: "/favicon.ico",
    apple: "/apple-touch-icon.png",
  },
  other: {
    "theme-color": "#0c1222",
    "apple-mobile-web-app-capable": "yes",
    "apple-mobile-web-app-status-bar-style": "black-translucent",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <Layout>{children}</Layout>
      </body>
    </html>
  );
}
