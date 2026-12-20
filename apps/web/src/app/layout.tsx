import type { Metadata } from "next";
import { Dancing_Script } from "next/font/google";
import "./globals.css";

/** The cursive for the name "Cozytopia". */
const script = Dancing_Script({ subsets: ["latin"], weight: ["700"], variable: "--font-cozy-script", display: "swap" });

export const metadata: Metadata = {
  title: "Cozytopia",
  description:
    "A cozy lo-fi study room that builds itself while you watch: the room, the weather, a jazz band and sticky notes, written live in OpenUI Lang.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={script.variable}>
      <body>{children}</body>
    </html>
  );
}
