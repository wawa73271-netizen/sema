import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SEMA | Deriv Volatility System",
  description:
    "A Volatility market analyzer and trading bot builder for Deriv.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
