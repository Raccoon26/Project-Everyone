import { expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  inventoryArtifact,
  verifyArtifact,
} from "../../tools/production-artifact.ts";

it("checks the immutable file inventory and rejects a changed or unexpected candidate", async () => {
  const root = await mkdtemp(join(tmpdir(), "production-artifact-"));
  try {
    await mkdir(join(root, "en"));
    await writeFile(join(root, "en", "index.html"), "Example");
    await writeFile(join(root, "app.js"), "example");
    const manifest = await inventoryArtifact(root);
    expect(manifest).toMatchObject({
      totalFiles: 2,
      totalBytes: 14,
      largest: 7,
      byKind: { html: { files: 1, bytes: 7 }, js: { files: 1, bytes: 7 } },
    });
    await expect(verifyArtifact(root, manifest)).resolves.toMatchObject({
      digest: manifest.digest,
    });
    await writeFile(join(root, "app.js"), "changed");
    await expect(verifyArtifact(root, manifest)).rejects.toThrow(
      /manifest mismatch/u,
    );
    await writeFile(join(root, "app.js"), "example");
    await writeFile(join(root, "extra.js"), "extra");
    await expect(verifyArtifact(root, manifest)).rejects.toThrow(
      /manifest mismatch/u,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
