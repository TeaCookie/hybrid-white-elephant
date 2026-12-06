import { getUndoStatus, undoStep } from "@/server/undo";
import { paramRoute } from "@/server/route";

export const dynamic = "force-dynamic";

export const GET = paramRoute<{ id: string }>("games/[id]/undo", (deps, request, { id }) => getUndoStatus(deps, request, id));

export const POST = paramRoute<{ id: string }>("games/[id]/undo", (deps, request, { id }) => undoStep(deps, request, id));
