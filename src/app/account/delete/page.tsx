import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signedInHost } from "@/server/page-session";
import { DeleteAccountFlow } from "./delete-account-flow";

export const metadata: Metadata = {
  title: "Delete your account · Hybrid White Elephant",
  robots: { index: false },
};

/** Only a signed-in host can delete their account; anyone else is sent to log in. */
export default async function DeleteAccountPage() {
  const host = await signedInHost();
  if (!host) redirect("/login");
  return <DeleteAccountFlow email={host.email} />;
}
