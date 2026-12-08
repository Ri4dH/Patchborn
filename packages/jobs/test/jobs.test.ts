import { describe, expect, it } from "vitest";
import { InMemoryJobQueue, QUEUES } from "../src/index.js";

describe("InMemoryJobQueue", () => {
  it("validates payloads and collapses singleton keys", async () => {
    const q = new InMemoryJobQueue();
    await q.send(
      QUEUES.group,
      { orgId: "org_1", environmentId: "env_1" },
      { singletonKey: "env_1" },
    );
    await q.send(
      QUEUES.group,
      { orgId: "org_1", environmentId: "env_1" },
      { singletonKey: "env_1" },
    );
    expect(q.jobs).toHaveLength(1);
    await expect(
      q.send(QUEUES.verifyDeploy, {
        orgId: "o",
        environmentId: "e",
        instanceId: "i",
        gitSha: "nope",
      }),
    ).rejects.toThrow();
    expect(q.take(QUEUES.group)).toEqual([{ orgId: "org_1", environmentId: "env_1" }]);
    expect(q.jobs).toHaveLength(0);
  });
});
