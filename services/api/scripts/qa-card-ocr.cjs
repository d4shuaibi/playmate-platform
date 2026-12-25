const assert = require("node:assert/strict");
if (
  process.env.NODE_ENV !== "test" ||
  !/^mysql:\/\/qa:[^@]+@127\.0\.0\.1:\d+\/isolated_qa$/.test(process.env.DATABASE_URL)
)
  throw Error("isolated QA database required");
const { PrismaClient } = require("@prisma/client"),
  db = new PrismaClient();
const { parseScan, checkValidity, adultAge } = require("../dist/modules/worker/card-ocr");
const { WorkerService } = require("../dist/modules/worker/worker.service"),
  svc = new WorkerService(db);
const { FilesService } = require("../dist/modules/files/files.service");
const { WorkerMiniController } = require("../dist/modules/worker/worker.mini.controller");
const ctl = new WorkerMiniController({}, svc, new FilesService(db));
process.env.TENCENT_OCR_SECRET_ID = process.env.TENCENT_OCR_SECRET_KEY = "mock";
const sdk = require("tencentcloud-sdk-nodejs-ocr");
let response;
sdk.ocr.v20181119.Client.prototype.IDCardOCR = async () => {
  if (response.code) throw response;
  return response;
};
const idNo = "11010519491231002X",
  front = { Name: "测试", IdNum: idNo },
  back = { Authority: "测试机关", ValidDate: "2020.01.01-长期" };
async function run() {
  assert.equal(adultAge(idNo, "19671231"), 18);
  assert.throws(() => adultAge(idNo, "19671230"));
  assert.throws(() => adultAge(idNo.slice(0, -1) + "1"));
  checkValidity("2020.01.01-2021.01.01", "20210101");
  for (const date of ["2020.01.01-2021.01.01", "2031.01.01-长期", "2020.02.30-长期"])
    assert.throws(() => checkValidity(date, "20260101"));
  assert.throws(() => parseScan("front", back));
  assert.throws(() => parseScan("back", front));
  assert.throws(() => parseScan("front", { ...front, AdvancedInfo: '{"WarnInfos":[-9107]}' }));
  async function photo(sub, side, r) {
    response = r;
    return (
      await ctl.uploadIdCard(
        { miniAuth: { sub } },
        { buffer: Buffer.from("ffd8ff01", "hex") },
        { side, consent: "yes" }
      )
    ).data;
  }
  assert.equal((await photo("qa", "front", { code: "InternalError" })).scan.manual, true);
  await assert.rejects(photo("qa", "front", { code: "FailedOperation.ImageNoIdCard" }));
  const users = [];
  for (const u of ["qa-a", "qa-b"]) {
    await db.user.create({ data: { id: u } });
    const a = await photo(u, "front", front),
      b = await photo(u, "back", back);
    users.push({
      userId: u,
      workerNickname: "北辰" + users.length,
      realName: front.Name,
      idNo,
      age: 1,
      phone: "13800000000",
      assessmentType: "moba",
      idCardFrontUrl: a.url,
      idCardBackUrl: b.url
    });
  }
  for (const patch of [
    { realName: "x" },
    { idCardBackUrl: users[1].idCardBackUrl },
    { idCardBackUrl: users[0].idCardFrontUrl }
  ])
    assert.equal((await svc.submitApplication({ ...users[0], ...patch })).code, 400);
  const results = await Promise.all(users.map((x) => svc.submitApplication(x)));
  assert.deepEqual(results.map((x) => x.code).sort(), [0, 409]);
  const idx = results.findIndex((x) => x.code === 0),
    id = results[idx].data.id;
  assert.equal(results[idx].data.status, "reviewing");
  assert.equal(await db.workerAccount.count(), 0);
  assert.equal((await svc.auditApplication({ id, action: "reject" })).code, 0);
  assert.equal((await svc.submitApplication(users[idx])).code, 0);
  assert.equal((await svc.auditApplication({ id, action: "approve" })).code, 0);
  assert.equal((await svc.submitApplication(users[1 - idx])).code, 409);
  assert.equal(await db.workerAccount.count(), 1);
  console.log(
    "PASS OCR mocks, dates, quality, manual fallback, document ownership, concurrent claims, resubmit and approval"
  );
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
