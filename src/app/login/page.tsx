import { redirect } from "next/navigation";
import { signedInHost } from "@/server/page-session";
import { LoginFlow } from "./login-flow";

export const metadata = { title: "Log in · Hybrid White Elephant" };

/** A host who is already signed in goes straight to their games. `?logged-out` says the host just logged out. `?account-deleted` says their account was just deleted. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (await signedInHost()) redirect("/games");
  const query = await searchParams;
  return <LoginFlow loggedOut={"logged-out" in query} accountDeleted={"account-deleted" in query} />;
}
