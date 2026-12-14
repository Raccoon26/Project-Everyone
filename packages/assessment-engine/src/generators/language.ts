import type { Module } from "../generator-contract.ts";

const vocabulary = [
  ["patient", "able to wait without becoming upset"],
  ["brief", "lasting a short time"],
  ["fragile", "easily broken"],
  ["tidy", "arranged neatly"],
  ["distant", "far away"],
  ["silent", "making no sound"],
] as const;

export const contextualVocabulary: Module = {
  type: "choice",
  levels: [1, 6],
  parameters: { first: [0, 2, 0] },
  create(pick, { first }) {
    const selected = pick(first!, vocabulary.length - 1);
    const indices = [
      selected,
      (selected + pick(1, 2)) % 6,
      (selected + pick(3, 5)) % 6,
    ];
    const word = vocabulary[selected]!;
    return {
      prompt: `Select the meaning of “${word[0]}” in ordinary English.`,
      choices: indices.map((index) => ({
        id: vocabulary[index]![0],
        text: vocabulary[index]![1],
      })),
      answer: word[0],
      reasoning: `The intended sense is “${word[1]}”.`,
      witness: [selected],
    };
  },
  check({ witness, choices, answer, prompt }) {
    const meaning = vocabulary.find(
      ([word, definition]) =>
        prompt.includes(`“${word}”`) &&
        choices?.some((item) => item.id === answer && item.text === definition),
    );
    return meaning?.[0] === answer && vocabulary[witness[0]!]?.[0] === answer;
  },
};
