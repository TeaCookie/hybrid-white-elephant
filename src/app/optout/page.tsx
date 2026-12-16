import { OptOutConfirm } from "./optout-confirm";

export const metadata = { title: "Email choices · Hybrid White Elephant", referrer: "no-referrer" as const };

export default async function OptOutPage({
  searchParams,
}: {
  searchParams: Promise<{ member?: string; kind?: string; token?: string }>;
}) {
  const { member, kind, token } = await searchParams;
  return <OptOutConfirm member={member ?? ""} kind={kind ?? ""} token={token ?? ""} />;
}
