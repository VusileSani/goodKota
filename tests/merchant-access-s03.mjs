import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFirebaseIdentity } from "../server/firebase-auth.mjs";
import { createStateRepository } from "../server/state.mjs";

const dir = await mkdtemp(join(tmpdir(),"goodkota-s03-"));
try {
  const account = {email:"merchant@example.test",emailVerified:true,disabled:false};
  const roles = {merchants:{operator:{merchantId:"m1",email:account.email}},invites:[]};
  const auth = createFirebaseIdentity({adminAuth:{getUser:async()=>account,verifySessionCookie:async(token,checkRevoked)=>{assert.equal(checkRevoked,true);return {uid:"operator"};}},roleStorage:{read:async()=>structuredClone(roles)}});
  const repo = createStateRepository({dataDir:dir});
  const session = "synthetic-cookie";
  const actor = await auth.fromToken(session);
  assert.equal(actor.role,"merchant");
  assert.deepEqual((await repo.snapshot(actor)).merchants.map(m=>m.id),["m1"]);
  for (const invalid of [{...actor,emailVerified:false},{...actor,emailVerified:"true"},{...actor,merchantId:""},{...actor,merchantId:"missing"}]) {
    await assert.rejects(()=>repo.snapshot(invalid),/Merchant access unavailable/);
    await assert.rejects(()=>repo.apply(invalid,"merchant_availability_changed",{merchantId:invalid.merchantId,online:false}),/Verify your email|Merchant access unavailable/);
  }
  await assert.rejects(()=>repo.apply(actor,"merchant_availability_changed",{merchantId:"m2",online:false}),/not assigned/);
  delete roles.merchants.operator;
  const revoked = await auth.fromToken(session);
  assert.equal(revoked.role,"customer");
  assert.equal(revoked.merchantId,null);
  assert((await repo.snapshot(revoked)).merchants.every(m=>!("contact" in m)&&!("payfast" in m)));
  await assert.rejects(()=>repo.apply(revoked,"merchant_availability_changed",{merchantId:"m1",online:false}),/not assigned/);
  console.log("S03 merchant verification and offboarding boundary tests passed.");
} finally { await rm(dir,{recursive:true,force:true}); }
