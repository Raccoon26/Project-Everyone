import { record, ref } from "./content-engine.ts";
import type { ContentRecord } from "../../packages/content-schema/src/model.ts";

const samples = [
  {
    locale: "ko",
    title: "같은 양을 다른 방법으로 나타내기",
    body: "피자 한 판을 똑같이 네 조각으로 나눴습니다. 그중 두 조각을 먹었다면 한 판의 절반을 먹은 셈입니다. 조각의 수는 달라도 전체에서 차지하는 양은 같을 수 있습니다.",
  },
  {
    locale: "ja",
    title: "表を使って変化を読み取ろう",
    body: "水を入れた容器の重さを、時間をおいて測りました。表を見ると、初めの重さは120グラムで、10分後は118グラムです。まず二つの値の差を求め、何が変わったのかを言葉で説明しましょう。",
  },
  {
    locale: "en",
    title: "Reading a change in context",
    body: "Two classes measured the same plant a week apart. The second measurement was 3 centimetres higher. Before you call that growth, check that both groups measured from the base of the stem to the same point on the plant.",
  },
];

export function printingRecords(disciplines: ContentRecord[]) {
  const discipline = disciplines[0]!;
  return samples.flatMap(({ locale, title, body }) => {
    const suffix = `print-language-${locale}`;
    const fields = { locale, disciplines: [discipline.id], title };
    const prose = record(
      `explanation:${suffix}`,
      "explanation",
      { body, format: "text", level: "standard" },
      fields,
    );
    const unit = record(
      `unit:${suffix}`,
      "unit",
      { summary: body, level: 2 },
      { ...fields, links: [ref("material", prose)] },
    );
    const course = record(
      `course:${suffix}`,
      "course",
      {
        intro: title,
        level: 2,
        prerequisites: [],
        objectives: [title],
        outline: [title],
        aliases: [],
      },
      { ...fields, links: [ref("subject", discipline), ref("units", unit)] },
    );
    return [prose, unit, course];
  });
}
