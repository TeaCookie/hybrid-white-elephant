import { setGiftHolder } from "@/server/host-edits";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = hostRoute<{ id: string; number: string }>("games/[id]/gifts/[number]/holder", (deps, hostId, request, { id, number }) =>
  setGiftHolder(deps, hostId, id, number, request),
);
