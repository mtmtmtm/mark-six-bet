import { integerParam } from "@/lib/mark-six/query";
import { BALL_COUNT } from "@/lib/mark-six/rules";
import { getSnapshot } from "@/lib/mark-six/store";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const window = integerParam(params.get("window"), 100, 1, 10000);
  const includeSpecialParam = params.get("includeSpecial");
  if (window === null || (includeSpecialParam !== null && includeSpecialParam !== "true" && includeSpecialParam !== "false")) {
    return Response.json({ error: "Use window 1–10000 and includeSpecial true or false." }, { status: 400 });
  }

  const includeSpecial = includeSpecialParam === "true";
  const snapshot = await getSnapshot();
  const draws = snapshot.draws.slice(0, window);
  const main = Array<number>(BALL_COUNT + 1).fill(0);
  const special = Array<number>(BALL_COUNT + 1).fill(0);
  for (const draw of draws) {
    for (const ball of draw.numbers) main[ball]++;
    special[draw.specialNumber]++;
  }

  const frequencies = Array.from({ length: BALL_COUNT }, (_, index) => {
    const number = index + 1;
    return {
      number,
      mainCount: main[number],
      specialCount: special[number],
      count: main[number] + (includeSpecial ? special[number] : 0),
    };
  });
  const hot = [...frequencies].sort((left, right) => right.count - left.count || left.number - right.number).slice(0, 5);
  const cold = [...frequencies].sort((left, right) => left.count - right.count || left.number - right.number).slice(0, 5);

  return Response.json({ window, drawCount: draws.length, includeSpecial, frequencies, hot, cold });
}
