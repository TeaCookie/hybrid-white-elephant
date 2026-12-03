import { confirmPick } from "@/server/picks";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = paramRoute<{ id: string }>("games/[id]/picks/confirm", (deps, request, { id }) =>
  confirmPick(deps, request, id),
);
