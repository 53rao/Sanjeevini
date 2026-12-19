import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SANJEEVINI | Protect our native ecosystems",
  description: "Identify, document and report invasive plants to help protect native ecosystems. Identify. Report. Restore.",
  manifest: "/manifest.json",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Sanjeevini" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en">
      <body className="min-h-full flex flex-col bg-[#F3F5F2] font-sans text-[#181A16]">{children}</body>
    </html>
  );
}
