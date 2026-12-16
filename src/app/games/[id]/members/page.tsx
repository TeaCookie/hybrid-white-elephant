import type { Metadata } from "next";
import { MembersClient } from "./members-client";

export const metadata: Metadata = { title: "Members · Hybrid White Elephant", robots: { index: false }, referrer: "no-referrer" };

export default async function MembersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MembersClient gameId={id} />;
}
