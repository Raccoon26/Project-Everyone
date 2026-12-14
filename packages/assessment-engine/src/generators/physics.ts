import type { Module } from "../generator-contract.ts";

export const constantSpeed: Module = {
  type: "numeric",
  levels: [3, 6],
  parameters: { speedLimit: [2, 60, 15] },
  create(pick, { speedLimit }) {
    const speed = pick(1, speedLimit!);
    const time = pick(3, 20);
    return {
      prompt: `A cart travels ${speed * time} metres in ${time} seconds at constant speed. What is its speed in metres per second?`,
      answer: String(speed),
      reasoning: "Divide distance in metres by elapsed seconds.",
      witness: [speed * time, time],
    };
  },
  check({ answer, witness }) {
    const [distance, time] = witness as [number, number];
    return time > 0 && Number(answer) > 0 && Number(answer) * time === distance;
  },
};
