import "./globals.css";

import type { Metadata } from "next";
import { IBM_Plex_Mono } from "next/font/google";
import { ReactNode } from "react";

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono"
});

export const metadata: Metadata = {
  title: "Product Intake Agent",
  description: "Multimodal product intake to Jira and code changes."
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className={mono.variable}>{children}</body>
    </html>
  );
}
