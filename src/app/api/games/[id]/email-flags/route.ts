import { getEmailFlags, setEmailFlags } from "@/server/email-flags";
import { hostRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = hostRoute<{ id: string }>("games/[id]/email-flags", (deps, hostId, _request, { id }) =>
  getEmailFlags(deps, hostId, id),
);

export const PUT = hostRoute<{ id: string }>("games/[id]/email-flags", (deps, hostId, request, { id }) =>
  setEmailFlags(deps, hostId, id, request),
);
