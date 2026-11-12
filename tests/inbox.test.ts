import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import {
  filterInboxRows,
  inboxCounts,
  type InboxRow,
} from "../src/features/staff/inbox-model";

const sampleRows: InboxRow[] = [
  {
    id: "1",
    publicReference: "ABC234",
    locale: "en",
    serviceId: "business",
    stage: "New Discovery",
    ownerId: null,
    ownerName: null,
    createdAt: "2026-11-04T08:00:00.000Z",
    contactName: "Ada Lovelace",
    contactEmail: "ada@example.com",
    projectName: "Acme Portal",
  },
  {
    id: "2",
    publicReference: "XYZ789",
    locale: "ar",
    serviceId: "ecommerce",
    stage: "Proposal Sent",
    ownerId: "owner-1",
    ownerName: "Nour",
    createdAt: "2026-11-04T09:00:00.000Z",
    contactName: "Lina Hadid",
    contactEmail: "lina@effective.ae",
    projectName: "Desert Shop",
  },
  {
    id: "3",
    publicReference: "KLM456",
    locale: "en",
    serviceId: "business",
    stage: "Call Scheduled",
    ownerId: "owner-2",
    ownerName: "Zaid",
    createdAt: "2026-11-04T10:00:00.000Z",
    contactName: "Omar Sharif",
    contactEmail: "omar@cinema.org",
    projectName: "Global Ventures",
  },
];

describe("inbox filter model", () => {
  it("counts queue by service, locale, and stage without being altered by filters", () => {
    const counts = inboxCounts(sampleRows);
    expect(counts.serviceId).toEqual({ business: 2, ecommerce: 1 });
    expect(counts.locale).toEqual({ en: 2, ar: 1 });
    expect(counts.stage["New Discovery"]).toBe(1);
    expect(counts.stage["Proposal Sent"]).toBe(1);
    expect(counts.stage["Call Scheduled"]).toBe(1);
  });

  it("supports partial matching across reference, project name, contact name, and contact email", () => {
    // Partial reference
    expect(
      filterInboxRows(sampleRows, { q: "234", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["1"]);
    expect(
      filterInboxRows(sampleRows, { q: "xyz", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["2"]);

    // Partial project name
    expect(
      filterInboxRows(sampleRows, { q: "acme", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["1"]);
    expect(
      filterInboxRows(sampleRows, { q: "shop", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["2"]);

    // Partial contact name
    expect(
      filterInboxRows(sampleRows, { q: "lovelace", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["1"]);
    expect(
      filterInboxRows(sampleRows, { q: "lina", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["2"]);

    // Partial email
    expect(
      filterInboxRows(sampleRows, { q: "effective.ae", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["2"]);
    expect(
      filterInboxRows(sampleRows, { q: "cinema", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["3"]);
  });

  it("ignores surrounding whitespace and case", () => {
    expect(
      filterInboxRows(sampleRows, { q: "   ACME   ", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["1"]);
    expect(
      filterInboxRows(sampleRows, { q: "  LiNa@EFFECTIVE.AE  ", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["2"]);
    expect(
      filterInboxRows(sampleRows, { q: "  XyZ789 ", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["2"]);
  });

  it("combines search with stage, service, and owner filters", () => {
    // Matches search and stage
    expect(
      filterInboxRows(sampleRows, { q: "acme", stage: "New Discovery", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["1"]);

    // Matches search but stage does not match
    expect(
      filterInboxRows(sampleRows, { q: "acme", stage: "Proposal Sent", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual([]);

    // Matches search and serviceId
    expect(
      filterInboxRows(sampleRows, { q: "lina", stage: "", serviceId: "ecommerce", owner: "" }).map((r) => r.id),
    ).toEqual(["2"]);

    // Matches search but serviceId does not match
    expect(
      filterInboxRows(sampleRows, { q: "lina", stage: "", serviceId: "business", owner: "" }).map((r) => r.id),
    ).toEqual([]);

    // Matches search and owner
    expect(
      filterInboxRows(sampleRows, { q: "acme", stage: "", serviceId: "", owner: "unassigned" }).map((r) => r.id),
    ).toEqual(["1"]);
    expect(
      filterInboxRows(sampleRows, { q: "acme", stage: "", serviceId: "", owner: "owner-1" }).map((r) => r.id),
    ).toEqual([]);
    expect(
      filterInboxRows(sampleRows, { q: "lina", stage: "", serviceId: "", owner: "owner-1" }).map((r) => r.id),
    ).toEqual(["2"]);
  });

  it("clears search cleanly and returns records matching active filters or all", () => {
    // Clear search with no other filter returns all rows
    expect(
      filterInboxRows(sampleRows, { q: "", stage: "", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["1", "2", "3"]);

    // Clear search with active stage filter preserves the stage filter
    expect(
      filterInboxRows(sampleRows, { q: "", stage: "Proposal Sent", serviceId: "", owner: "" }).map((r) => r.id),
    ).toEqual(["2"]);
  });
});

describe("loadInbox database search and staff access restrictions", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { submission, user } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (userIds.length > 0) {
      await db.delete(user).where(inArray(user.id, userIds));
    }
  });

  it("searches all authorized records and preserves server-side staff restrictions", async () => {
    const { db } = await import("../src/server/db");
    const { questionnairePublication, submission, user } = await import("../src/server/db/schema");
    const { loadInbox } = await import("../src/server/staff/inbox");

    const [pub] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    if (!pub) throw new Error("Expected a published questionnaire");

    const now = new Date();
    const adminId = randomUUID();
    const staffId = randomUUID();
    const otherStaffId = randomUUID();
    const deactivatedWithOwnerId = randomUUID();
    const deactivatedNoBriefId = randomUUID();
    const archivedUserId = randomUUID();
    const invitedUserId = randomUUID();
    userIds.push(
      adminId,
      staffId,
      otherStaffId,
      deactivatedWithOwnerId,
      deactivatedNoBriefId,
      archivedUserId,
      invitedUserId,
    );

    await db.insert(user).values([
      {
        id: adminId,
        name: "Admin Reviewer",
        email: `inbox-admin-${adminId}@example.com`,
        emailVerified: true,
        role: "admin",
        status: "active",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: staffId,
        name: "Staff Member",
        email: `inbox-staff-${staffId}@example.com`,
        emailVerified: true,
        role: "staff",
        status: "active",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: otherStaffId,
        name: "Other Staff",
        email: `inbox-other-${otherStaffId}@example.com`,
        emailVerified: true,
        role: "staff",
        status: "active",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: deactivatedWithOwnerId,
        name: "Former Staff With Brief",
        email: `inbox-deact-owner-${deactivatedWithOwnerId}@example.com`,
        emailVerified: true,
        role: "staff",
        status: "deactivated",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: deactivatedNoBriefId,
        name: "Former Staff No Brief",
        email: `inbox-deact-nobrief-${deactivatedNoBriefId}@example.com`,
        emailVerified: true,
        role: "staff",
        status: "deactivated",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: archivedUserId,
        name: "Archived Staff",
        email: `inbox-archived-${archivedUserId}@example.com`,
        emailVerified: true,
        role: "staff",
        status: "archived",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: invitedUserId,
        name: "Invited Colleague",
        email: `inbox-invited-${invitedUserId}@example.com`,
        emailVerified: false,
        role: "staff",
        status: "invited",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const sub1Id = randomUUID();
    const sub2Id = randomUUID();
    const sub3Id = randomUUID();
    const sub4Id = randomUUID();
    submissionIds.push(sub1Id, sub2Id, sub3Id, sub4Id);

    const ref1 = "INBOXREFTEST0001";
    const ref2 = "INBOXREFTEST0002";
    const ref3 = "INBOXREFTEST0003";
    const ref4 = "INBOXREFTEST0004";

    await db.insert(submission).values([
      {
        id: sub1Id,
        publicReference: ref1,
        versionId: pub.versionId,
        locale: "en",
        serviceId: "business",
        answers: {
          b_name: "Apex Logistics Corp",
          contact_name: "Tariq Mansoor",
          contact_email: "tariq@apex-logistics.ae",
        },
        stage: "New Discovery",
        ownerId: staffId, // Assigned to staffId
        createdAt: new Date(now.getTime() - 4000),
      },
      {
        id: sub2Id,
        publicReference: ref2,
        versionId: pub.versionId,
        locale: "ar",
        serviceId: "business",
        answers: {
          b_name: "Falcon Retail Hub",
          contact_name: "Sara Al-Hashimi",
          contact_email: "sara@falcon-retail.com",
        },
        stage: "Call Scheduled",
        ownerId: otherStaffId, // Assigned to otherStaffId
        createdAt: new Date(now.getTime() - 3000),
      },
      {
        id: sub3Id,
        publicReference: ref3,
        versionId: pub.versionId,
        locale: "en",
        serviceId: "ecommerce",
        answers: {
          e_name: "Pearl Boutique Store",
          contact_name: "Layla Apex",
          contact_email: "layla@pearl-boutique.com",
        },
        stage: "Proposal Sent",
        ownerId: null, // Unassigned
        createdAt: new Date(now.getTime() - 2000),
      },
      {
        id: sub4Id,
        publicReference: ref4,
        versionId: pub.versionId,
        locale: "en",
        serviceId: "business",
        answers: {
          b_name: "Oasis Trading Co",
          contact_name: "Majid Noor",
          contact_email: "majid@oasis.ae",
        },
        stage: "New Discovery",
        ownerId: deactivatedWithOwnerId, // Owned by deactivated user
        createdAt: new Date(now.getTime() - 1000),
      },
    ]);

    // 1) Admin sees all records and can search across partial reference, project, name, email
    const adminInbox = await loadInbox(
      { id: adminId, role: "admin" },
      { q: "APEX", stage: "", serviceId: "", owner: "" },
    );
    expect(adminInbox.viewerIsAdmin).toBe(true);
    // Sub 1 (Apex Logistics Corp) and Sub 3 (Layla Apex) match "APEX"
    const adminMatchIds = adminInbox.rows.map((r) => r.id);
    expect(adminMatchIds).toContain(sub1Id);
    expect(adminMatchIds).toContain(sub3Id);
    expect(adminMatchIds).not.toContain(sub2Id);

    // Summary cards reflect counts of all viewer-authorized submissions, NOT reduced by the search filter
    expect(adminInbox.counts).not.toBeNull();
    // In counts, at least our 3 new submissions plus any existing ones are counted
    expect(adminInbox.counts!.serviceId.business).toBeGreaterThanOrEqual(2);
    expect(adminInbox.counts!.serviceId.ecommerce).toBeGreaterThanOrEqual(1);

    // Combined search and filters for admin
    const adminCombined = await loadInbox(
      { id: adminId, role: "admin" },
      { q: "apex", stage: "New Discovery", serviceId: "business", owner: staffId },
    );
    expect(adminCombined.rows.map((r) => r.id)).toEqual([sub1Id]);

    // Clearing search returns all items matching remaining filters (or all if empty)
    const adminCleared = await loadInbox(
      { id: adminId, role: "admin" },
      { q: "", stage: "", serviceId: "", owner: "" },
    );
    const clearedIds = adminCleared.rows.map((r) => r.id);
    expect(clearedIds).toContain(sub1Id);
    expect(clearedIds).toContain(sub2Id);
    expect(clearedIds).toContain(sub3Id);

    // 2) Inbox owner filter options
    // Admin sees active users + deactivated users who currently own briefs
    const ownerIds = adminInbox.owners.map((o) => o.id);
    expect(ownerIds).toContain(staffId);
    expect(ownerIds).toContain(otherStaffId);
    expect(ownerIds).toContain(adminId);
    expect(ownerIds).toContain(deactivatedWithOwnerId);

    // Deactivated user with a brief has deactivated flag set
    const deactOwner = adminInbox.owners.find((o) => o.id === deactivatedWithOwnerId);
    expect(deactOwner?.deactivated).toBe(true);

    const activeStaffOwner = adminInbox.owners.find((o) => o.id === staffId);
    expect(activeStaffOwner?.deactivated).toBe(false);

    // Excluded from filter:
    // - deactivated users who do NOT own any briefs
    expect(ownerIds).not.toContain(deactivatedNoBriefId);
    // - archived users
    expect(ownerIds).not.toContain(archivedUserId);
    // - invited users
    expect(ownerIds).not.toContain(invitedUserId);

    // Filter inbox by the deactivated owner
    const deactOwnerInbox = await loadInbox(
      { id: adminId, role: "admin" },
      { q: "", stage: "", serviceId: "", owner: deactivatedWithOwnerId },
    );
    expect(deactOwnerInbox.rows.map((r) => r.id)).toEqual([sub4Id]);

    // 3) Staff access restrictions are enforced on the server
    // Staff member searches for "Apex" - must only find sub1Id (their own project), never sub3Id (unassigned)
    const staffInbox = await loadInbox(
      { id: staffId, role: "staff" },
      { q: "apex", stage: "", serviceId: "", owner: "" },
    );
    expect(staffInbox.viewerIsAdmin).toBe(false);
    expect(staffInbox.rows.map((r) => r.id)).toEqual([sub1Id]);

    // Staff member searches for "Falcon" (owned by otherStaffId) -> returns 0 rows!
    const staffDeniedSearch = await loadInbox(
      { id: staffId, role: "staff" },
      { q: "Falcon", stage: "", serviceId: "", owner: "" },
    );
    expect(staffDeniedSearch.rows.find((r) => r.id === sub2Id)).toBeUndefined();
    expect(staffDeniedSearch.rows.length).toBe(0);

    // Staff member searching by publicReference of someone else's brief -> returns 0 rows!
    const staffRefSearch = await loadInbox(
      { id: staffId, role: "staff" },
      { q: ref2, stage: "", serviceId: "", owner: "" },
    );
    expect(staffRefSearch.rows.find((r) => r.id === sub2Id)).toBeUndefined();
    expect(staffRefSearch.rows.length).toBe(0);

    // Staff counts and owners are empty / null
    expect(staffInbox.counts).toBeNull();
    expect(staffInbox.owners).toEqual([]);

    // 4) Server-side assignment enforcement: active users only
    const { updateProject } = await import("../src/server/staff/project");
    const adminActor = { id: adminId, role: "admin" as const };

    // Assigning to an active staff succeeds
    const assignActive = await updateProject(adminActor, sub4Id, { ownerId: otherStaffId });
    expect(assignActive.kind).toBe("ok");

    // Assigning to a deactivated user is rejected server-side
    const assignDeactivated = await updateProject(adminActor, sub1Id, { ownerId: deactivatedWithOwnerId });
    expect(assignDeactivated.kind).toBe("invalid");

    // Assigning to an archived user is rejected server-side
    const assignArchived = await updateProject(adminActor, sub1Id, { ownerId: archivedUserId });
    expect(assignArchived.kind).toBe("invalid");

    // Assigning to an invited user is rejected server-side
    const assignInvited = await updateProject(adminActor, sub1Id, { ownerId: invitedUserId });
    expect(assignInvited.kind).toBe("invalid");
  });
});
