import { describe, expect, it } from "vitest";
import { filterInboxRows, inboxCounts, type InboxRow } from "../src/features/staff/inbox-model";

const rows: InboxRow[] = [
  {
    id: "1",
    publicReference: "ABC234",
    locale: "en",
    serviceId: "business",
    stage: "New Discovery",
    ownerId: null,
    ownerName: null,
    createdAt: "2026-11-04T08:00:00.000Z",
    contactName: "Ada",
    contactEmail: "ada@example.com",
    projectName: "Acme",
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
    contactName: "Lina",
    contactEmail: "lina@example.com",
    projectName: "Shop",
  },
];

describe("inbox filters", () => {
  it("counts the queue and filters by stage, owner, and search", () => {
    expect(inboxCounts(rows).serviceId).toEqual({ business: 1, ecommerce: 1 });
    expect(inboxCounts(rows).stage["New Discovery"]).toBe(1);

    expect(
      filterInboxRows(rows, { q: "acme", stage: "", serviceId: "", owner: "" }).map((row) => row.id),
    ).toEqual(["1"]);
    expect(
      filterInboxRows(rows, { q: "", stage: "Proposal Sent", serviceId: "", owner: "" }).map(
        (row) => row.id,
      ),
    ).toEqual(["2"]);
    expect(
      filterInboxRows(rows, { q: "", stage: "", serviceId: "", owner: "unassigned" }).map(
        (row) => row.id,
      ),
    ).toEqual(["1"]);
  });
});
