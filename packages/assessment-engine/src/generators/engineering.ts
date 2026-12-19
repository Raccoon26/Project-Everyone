import type { Module } from "../generator-contract.ts";

export const gearTrainMotion: Module = {
  type: "choice",
  levels: [3, 5],
  parameters: { maxRatioTerm: [3, 8, 5] },
  create(pick, { maxRatioTerm }) {
    const scale = pick(12, 16);
    const inputFactor = pick(1, maxRatioTerm!);
    const outputFactor = pick(1, maxRatioTerm!);
    const inputTeeth = inputFactor * scale;
    const outputTeeth = outputFactor * scale;
    const cycles = pick(1, 4);
    const inputTurns = cycles * outputFactor;
    const outputTurns = cycles * inputFactor;
    const intermediateTeeth = pick(0, 1) ? scale * pick(1, 4) : 0;
    const clockwiseInput = pick(0, 1) === 1;
    const clockwiseOutput = intermediateTeeth > 0 === clockwiseInput;
    const alternatives = [
      { turns: outputTurns, clockwise: true },
      { turns: outputTurns, clockwise: false },
      { turns: outputTurns + 1, clockwise: true },
      { turns: outputTurns + 1, clockwise: false },
    ];
    const choices = alternatives.map(({ turns, clockwise }, index) => ({
      id: String.fromCharCode(97 + index),
      text: `${turns} ${turns === 1 ? "turn" : "turns"}, ${clockwise ? "clockwise" : "counterclockwise"}`,
    }));
    const answerIndex = alternatives.findIndex(
      (option) =>
        option.turns === outputTurns && option.clockwise === clockwiseOutput,
    );
    return {
      prompt: `In an ideal gear train with equal-sized teeth, a ${inputTeeth}-tooth input ${intermediateTeeth ? `drives a ${intermediateTeeth}-tooth idler on its own shaft, which drives` : "directly drives"} a ${outputTeeth}-tooth output. All meshes are external; no teeth skip. The input makes ${inputTurns} ${inputTurns === 1 ? "turn" : "turns"} ${clockwiseInput ? "clockwise" : "counterclockwise"}. Viewed from the same side, what is the output motion?`,
      choices,
      answer: choices[answerIndex]!.id,
      reasoning: `${inputTurns} × ${inputTeeth} ÷ ${outputTeeth} = ${outputTurns} turns. ${intermediateTeeth ? "Two external meshes reverse the direction twice" : "One external mesh reverses the direction"}, so the output turns ${clockwiseOutput ? "clockwise" : "counterclockwise"}.`,
      witness: [
        inputTeeth,
        intermediateTeeth,
        outputTeeth,
        inputTurns,
        Number(clockwiseInput),
      ],
    };
  },
  check({ answer, choices, witness }) {
    if (witness.length !== 5 || !witness.every(Number.isSafeInteger))
      return false;
    const [input, idler, output, turns, clockwise] = witness;
    if (
      input! <= 0 ||
      idler! < 0 ||
      output! <= 0 ||
      turns! <= 0 ||
      ![0, 1].includes(clockwise!)
    )
      return false;
    const selected = choices?.find((choice) => choice.id === answer);
    const parsed = /^(\d+) turns?, (clockwise|counterclockwise)$/u.exec(
      selected?.text ?? "",
    );
    if (!parsed || Number(parsed[1]) * output! !== turns! * input!)
      return false;
    const signedInput = clockwise === 1 ? 1 : -1;
    const signedOutput = parsed[2] === "clockwise" ? 1 : -1;
    return signedOutput === signedInput * (idler === 0 ? -1 : 1);
  },
};
