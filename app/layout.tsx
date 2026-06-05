import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "COACH·OS",
  description:
    "Knowledge-graph-grounded coaching plan builder — safe, personalized, explainable workouts.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
