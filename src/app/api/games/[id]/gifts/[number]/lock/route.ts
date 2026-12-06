import { setGiftLock } from "@/server/host-edits";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const POST = hostRoute<{ id: string; number: string }>("games/[id]/gifts/[number]/lock", (deps, hostId, request, { id, number }) =>
  setGiftLock(deps, hostId, id, number, request),
);
