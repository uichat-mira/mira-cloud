import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureSpace, openWriter, viewReport } from "../../packages/omm-runtime/dist/index.js";

export async function populate(directory, sql) {
  const disk = { node: "omm-drill", volume: randomUUID(), directory };
  // In the disposable fixture the actual migration user is also the database
  // owner. Use its portable PG16 name so no source login is needed on host B.
  sql("ALTER POLICY inventory_owner ON public.omm_spaces TO pg_database_owner");
  mkdirSync(disk.directory, { mode: 0o700 });
  writeFileSync(join(disk.directory, ".omm-volume"), disk.volume);
  for (const label of ["a", "b"]) {
    const row = { ...disk, id: randomUUID(), marker: randomUUID(), active: false };
    const owner = label.repeat(64);
    sql(
      `
      INSERT INTO omm_spaces(id,marker,owner,node,volume,active,host_registered)
        VALUES ('${row.id}','${row.marker}','${owner}','omm-drill','${disk.volume}',true,true);
      INSERT INTO omm_terminals(id,owner,purpose,sealed) VALUES(gen_random_uuid(),'${owner}','offline','disposable');
      INSERT INTO omm_browsers(slot,binding,until) VALUES('${label}','disposable',now());
      INSERT INTO omm_model_settings(owner,revision,sealed) VALUES('${owner}',1,'disposable');
      INSERT INTO omm_wakes(space_id,node,next_wake_at,dirty) VALUES('${row.id}','omm-drill',now(),false);
      INSERT INTO omm_charges(owner,occurrence,operation,period,reserved,actual,state)
        VALUES('${owner}','same','test','2027-01',0,0,'settled');
    `,
    );
    await ensureSpace(disk, row);
    row.active = true;
    let now = 100;
    const writer = await openWriter(
      disk,
      row,
      async () => "allow",
      () => now,
    );
    try {
      for (const [occurrence, dueAt] of [
        ["same", 200],
        ["pending", 400],
      ]) {
        await writer.submit(
          {
            occurrence,
            dueAt,
            grantId: randomUUID(),
            source: null,
            content: { kind: "receipt", body: "private-" + label },
          },
          occurrence,
        );
      }
      await writer.drain();
      now = 300;
      await writer.drain();
    } finally {
      await writer.close();
    }
    assert.equal((await viewReport(disk, row, "same")).body, "private-" + label);
    assert.equal((await viewReport(disk, row, "pending")).body, null);
    const path = join(disk.directory, "attachments", row.id);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "v1.txt"), label);
  }
}

export async function checkRuntime(directory, rows) {
  const disk = { directory, node: rows[0].node, volume: rows[0].volume };
  for (const row of rows) {
    assert.equal((await viewReport(disk, row, "same")).body, "private-" + row.owner[0]);
    const pending = await viewReport(disk, row, "pending");
    assert.equal(pending.status, "ready");
    assert.equal(pending.body, null);
  }
  await assert.rejects(viewReport(disk, { ...rows[0], marker: rows[1].marker }, "same"));
}
