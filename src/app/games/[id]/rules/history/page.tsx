import type { Metadata } from "next";
import { RuleHistoryClient } from "./rule-history-client";

export const metadata: Metadata = {
  title: "Rule history · Hybrid White Elephant",
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function RuleHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RuleHistoryClient gameId={id} />;
}
