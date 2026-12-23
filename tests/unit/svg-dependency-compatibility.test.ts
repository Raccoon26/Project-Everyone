import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

// Exercise Astro's actual lazy ESM optimizer only with trusted synthetic
// fixtures. The hashes were measured from the original locked SVGO 4.1.0
// dependency graph before the targeted security overrides.
const webRequire = createRequire(
  new URL("../../apps/web/package.json", import.meta.url),
);
const shapes =
  '<g id="part"><path class="a" d="M0 0h10v10z"/><path class="b" d="M20 20h10v10z"/><text fill="black">Example</text></g>';

it.each([
  [".a", "c4ff7fe25ea3dd7fd498904013e21e8157556ce53ce12232ef96b898e13d1c1f"],
  [
    "#part .a",
    "c4ff7fe25ea3dd7fd498904013e21e8157556ce53ce12232ef96b898e13d1c1f",
  ],
  [
    "path + path",
    "8652ebe8505849644e4007f34d8a3459379e6329d8af667fe469dc4577dce009",
  ],
  [
    "path:first-child",
    "507741128329234cfd3cac7fefb100bdf20e499af4f550e0759d22676cdfb233",
  ],
  [
    "path:nth-child(2)",
    "8652ebe8505849644e4007f34d8a3459379e6329d8af667fe469dc4577dce009",
  ],
  [
    "g > path",
    "97615336f74023c3892377734b3ed98f7d52c88c4f09fb2e02fc239e41af336d",
  ],
  [
    '[class="a"]',
    "507741128329234cfd3cac7fefb100bdf20e499af4f550e0759d22676cdfb233",
  ],
  [
    "path:not(.b)",
    "507741128329234cfd3cac7fefb100bdf20e499af4f550e0759d22676cdfb233",
  ],
  [
    ":is(path,text)",
    "4e0d9bb2a993215c5ef7d2a200b1366292b891544a523c92ce0389285c8d2e9a",
  ],
  [
    "g:has(path)",
    "32dab23c8f13fee7cc3063760bf65c1222e0bece2dae05d0b419bd04cdb6807d",
  ],
  [
    "path:nth-last-child(2)",
    "8652ebe8505849644e4007f34d8a3459379e6329d8af667fe469dc4577dce009",
  ],
  [
    '[id^="pa"] path',
    "06fcb6a84356fbedabb0a3d96b5a3c660e1609923caedf4e653d0fe603ab3b7a",
  ],
])(
  "preserves the trusted SVG optimization output for %s",
  async (selector, expected) => {
    const { svgoOptimizer } = await import(
      pathToFileURL(webRequire.resolve("astro/config")).href
    );
    const optimizer = svgoOptimizer({ multipass: true });
    const fixture = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><style>${selector}{fill:#369;stroke:#f00}</style>${shapes}</svg>`;
    const result = await optimizer.optimize(fixture, "fixture.svg");
    expect(createHash("sha256").update(result).digest("hex")).toBe(expected);
  },
);
