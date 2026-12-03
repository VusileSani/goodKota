import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const hash = async path => createHash("sha256").update(await readFile(path)).digest("hex");
const gitSha = execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
if (process.env.GITHUB_SHA && process.env.GITHUB_SHA !== gitSha) throw new Error("Candidate SHA mismatch");
const imageId = process.env.CANDIDATE_IMAGE_ID;
if (!/^sha256:[a-f0-9]{64}$/.test(imageId || "")) throw new Error("Missing local image identity");
const listFiles = async dir => {
  const result = [];
  for (const entry of await readdir(dir,{withFileTypes:true})) {
    const path = join(dir,entry.name);
    if (entry.isDirectory()) result.push(...await listFiles(path));
    else if (entry.isFile()) result.push(path);
    else throw new Error("Unexpected nonregular Hosting asset");
  }
  return result;
};
const paths = (await listFiles("public")).sort();
for (const expected of ["public/index.html","public/js/firebase-client.bundle.js","public/service-worker.js"]) {
  if (!paths.includes(expected)) throw new Error("Required asset missing: "+expected);
}
const files = Object.fromEntries(await Promise.all(paths.map(async path => [path,await hash(path)])));
const pkg = JSON.parse(await readFile("package.json","utf8"));
const firebase = JSON.parse(await readFile("firebase.json","utf8"));
const manifest = {
  schemaVersion:1,
  status:"candidate-not-deployed",
  version:pkg.version,
  gitSha,
  build:{runId:process.env.GITHUB_RUN_ID || null,attempt:process.env.GITHUB_RUN_ATTEMPT || null,job:process.env.GITHUB_JOB || null,node:process.version,npm:execFileSync("npm",["--version"],{encoding:"utf8"}).trim()},
  sourceHashes:{lockfile:await hash("package-lock.json"),dockerfile:await hash("Dockerfile"),hostingConfig:await hash("firebase.json"),firestoreRules:await hash("firestore.rules")},
  hosting:{root:"public",files,rewrites:firebase.hosting.rewrites},
  image:{localImageId:imageId,registryDigest:null},
  expectedApi:{health:"GET /api/health",session:"GET /api/auth/session",capabilities:"GET /api/auth/capabilities",state:"GET /api/data",checkoutStatus:"GET /api/checkout/status",actions:"POST /api/actions",onlineCheckout:false},
  deployment:{hostingVersion:null,servingRevisions:[],rollbackPair:null},
  note:"Local image ID is not a registry digest. Deployment identity and rollback must be recorded and independently verified before release."
};
const json=JSON.stringify(manifest,null,2)+"\n";
if (process.argv[2]) await writeFile(process.argv[2],json,{flag:"wx"});
process.stdout.write(json);
