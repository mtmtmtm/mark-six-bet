import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Hong Kong Mark Six",
  description: "Historical Hong Kong Mark Six results and upcoming draws.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-HK">
      <body className="bg-white font-sans text-slate-900">{children}</body>
    </html>
  );
}
