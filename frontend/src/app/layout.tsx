import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "./providers";
import { NetworkGuard } from "@/components/NetworkGuard";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = {
  title: "InvoiceChain",
  description: "Blockchain invoice finance that prevents double financing",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        <Providers>
          <NetworkGuard />
          <SiteHeader />
          {children}
        </Providers>
      </body>
    </html>
  );
}
