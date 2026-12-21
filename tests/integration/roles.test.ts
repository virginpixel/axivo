import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "node:child_process";

/**
 * Roles & permissions in Settings (Doc 00 §7): changing a role's
 * permissions, the fixed roles, and the seed not putting back a permission
 * an admin removed.
 */

const DB_NAME = "axivo_integration_roles";
const TEST_DB_URL = `postgresql://axivo:axivo@localhost:5432/${DB_NAME}?schema=public`;

(process.env as Record<string, string>).NODE_ENV = "test";
process.env.APP_URL = "http://localhost:3000";
process.env.DATABASE_URL = TEST_DB_URL;
process.env.REDIS_URL = "redis://localhost:6379";
process.env.SESSION_SECRET = "integration-session-secret-0123456789abcdef0123456789";
process.env.ENCRYPTION_KEY = "integration-encryption-key-0123456789abcdef0123456789";
process.env.TOKEN_SIGNING_KEY = "integration-token-key-0123456789abcdef0123456789abcd";
process.env.STORAGE_PATH = "./storage-integration-test";

let db: typeof import("@/shared/db").db;
let roles: typeof import("@/modules/roles/service");
const audit = { actorLabel: "integration-test" };

const seed = () =>
  execSync(`npx tsx prisma/seed.ts`, {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: TEST_DB_URL, SEED_ADMIN_USERNAME: "", SEED_ADMIN_EMAIL: "", SEED_ADMIN_PASSWORD: "" },
    stdio: "pipe",
  });

const permissionsOf = async (key: string) =>
  (await db.rolePermission.findMany({ where: { systemRole: { key } } })).map((row) => row.permission).sort();

beforeAll(async () => {
  execSync(
    `docker exec axivo-dev-pg psql -U axivo -d postgres -c "DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE);" -c "CREATE DATABASE ${DB_NAME};"`,
    { stdio: "pipe" },
  );
  execSync(`npx prisma migrate deploy`, { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: TEST_DB_URL }, stdio: "pipe" });
  seed();
  ({ db } = await import("@/shared/db"));
  roles = await import("@/modules/roles/service");
}, 240_000);

afterAll(async () => {
  await db?.$disconnect();
});

describe("roles and permissions", () => {
  it("lists the roles in order, with System Administrator holding everything", async () => {
    const list = await roles.listRoles();
    expect(list.map((role) => role.key)).toEqual(["SYSTEM_ADMINISTRATOR", "IT_ADMINISTRATOR", "IT_SUPPORT", "READ_ONLY", "STAFF"]);
    const { ALL_PERMISSIONS } = await import("@/shared/auth/permissions");
    expect(list[0]!.permissions).toHaveLength(ALL_PERMISSIONS.length);
    expect(list.filter((role) => role.locked).map((role) => role.key)).toEqual(["SYSTEM_ADMINISTRATOR", "STAFF"]);
    // Every permission sits under a heading.
    expect(roles.groupedPermissions().flatMap((group) => group.permissions).length).toBe(ALL_PERMISSIONS.length);
  });

  it("changes a role's permissions and records what changed", async () => {
    const support = await db.systemRole.findUniqueOrThrow({ where: { key: "IT_SUPPORT" } });
    const before = await permissionsOf("IT_SUPPORT");
    const wanted = [...before.filter((key) => key !== "documents.manage"), "reports.export"];
    const result = await roles.setRolePermissions(audit, support.id, wanted as never);
    expect(result).toEqual({ added: ["reports.export"], removed: ["documents.manage"] });
    expect(await permissionsOf("IT_SUPPORT")).toEqual([...wanted].sort());
    const event = await db.auditEvent.findFirstOrThrow({ where: { eventType: "role.permissions_changed", targetId: support.id }, include: { fieldChanges: true } });
    expect(event.fieldChanges.map((change) => [change.field, change.newValue]).sort()).toEqual([["documents.manage", "No"], ["reports.export", "Yes"]]);
    // Nothing changed, nothing recorded.
    await roles.setRolePermissions(audit, support.id, wanted as never);
    expect(await db.auditEvent.count({ where: { eventType: "role.permissions_changed" } })).toBe(1);
  });

  it("refuses to change System Administrator or Staff", async () => {
    for (const key of ["SYSTEM_ADMINISTRATOR", "STAFF"]) {
      const role = await db.systemRole.findUniqueOrThrow({ where: { key } });
      await expect(roles.setRolePermissions(audit, role.id, [])).rejects.toThrow(/cannot be changed/);
    }
  });

  it("keeps a removed permission removed when the seed runs again on an update", async () => {
    seed();
    const support = await permissionsOf("IT_SUPPORT");
    expect(support).not.toContain("documents.manage");
    expect(support).toContain("reports.export");

    // A permission new in a release is still given once.
    const admin = await db.systemRole.findUniqueOrThrow({ where: { key: "IT_ADMINISTRATOR" } });
    await db.rolePermission.deleteMany({ where: { systemRoleId: admin.id, permission: "tickets.work" } });
    const granted = await db.systemSetting.findFirstOrThrow({ where: { key: "rbac.defaults_granted" } });
    const value = granted.value as Record<string, string[]>;
    value.IT_ADMINISTRATOR = value.IT_ADMINISTRATOR!.filter((key) => key !== "tickets.work");
    await db.systemSetting.update({ where: { id: granted.id }, data: { value } });
    seed();
    expect(await permissionsOf("IT_ADMINISTRATOR")).toContain("tickets.work");
  }, 120_000);
});
