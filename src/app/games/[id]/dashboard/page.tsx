import type { Metadata } from "next";
import { DashboardClient } from "./dashboard-client";

export const metadata: Metadata = { title: "Game board · Hybrid White Elephant", robots: { index: false }, referrer: "no-referrer" };

export default async function DashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <DashboardClient gameId={id} />;
}
