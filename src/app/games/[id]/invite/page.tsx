import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { hostGameHome } from "@/server/host-games";
import { signedInHost } from "@/server/page-session";
import { productionDeps } from "@/server/production";
import { InviteClient } from "./invite-client";

export const metadata: Metadata = { title: "Invite players · Hybrid White Elephant", robots: { index: false }, referrer: "no-referrer" };

export default async function InvitePage({ params }: { params: Promise<{ id: string }> }) {
  const host = await signedInHost();
  if (!host) redirect("/login");
  const { id } = await params;
  const response = await hostGameHome(productionDeps(), host.id, id);
  if (!response.ok) notFound();
  const { name } = (await response.json()) as { name: string };
  return <InviteClient gameId={id} gameName={name} />;
}
