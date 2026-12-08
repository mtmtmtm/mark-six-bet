import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Fraunces, Outfit } from "next/font/google";
import "./globals.css";

const fraunces = Fraunces({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-fraunces",
});

const outfit = Outfit({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-outfit",
});

export const metadata: Metadata = {
  title: "Hong Kong Mark Six",
  description: "A draw desk for Hong Kong Mark Six: the next draw, hot and cold numbers, and three ways to budget a stake.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-HK" className={`${fraunces.variable} ${outfit.variable}`}>
      <body>{children}</body>
    </html>
  );
}
