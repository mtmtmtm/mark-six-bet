import { getSnapshot } from "@/lib/mark-six/store";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const snapshot = await getSnapshot();
  const draw = snapshot.draws.find((entry) => entry.id === id);
  if (!draw) return Response.json({ error: "Draw not found." }, { status: 404 });
  return Response.json({ draw });
}
